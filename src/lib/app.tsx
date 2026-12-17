import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { RealtimeChannel, Session } from '@supabase/supabase-js';
import { supabase } from './supabase';
import type { Identity, KeyRecord } from './crypto';
import type { ThemeId } from './themes';
import type { MessageSound, Ringtone } from './sounds';
import type { Lang } from '../i18n';

export interface Person { id: string; username: string; displayName: string; }

export interface Prefs {
  appTheme: ThemeId; chatTheme: ThemeId;
  wallpaperPath: string | null; wallpaperOpacity: number; fontScale: number; showWatermark: boolean;
  convName: string; convAvatarPath: string | null; hidePreview: boolean; showOnline: boolean;
  language: Lang;
  notifications: { muted: boolean; showKindInPush: boolean; messageSound: MessageSound; ringtone: Ringtone };
}

export const DEFAULT_PREFS: Prefs = {
  appTheme: 'gold', chatTheme: 'gold', wallpaperPath: null, wallpaperOpacity: 0.35, fontScale: 1, showWatermark: true,
  convName: '', convAvatarPath: null, hidePreview: false, showOnline: true, language: 'en',
  notifications: { muted: false, showKindInPush: false, messageSound: 'chime', ringtone: 'heartbeat' },
};

// Sends a short technical error note to the server (no message content) so problems can be diagnosed.
let lastDiag = 0;
export function reportDiag(kind: string, detail: string) {
  if (Date.now() - lastDiag < 5000) return;
  lastDiag = Date.now();
  supabase.from('client_diagnostics').insert({ kind, detail: detail.slice(0, 2000), user_agent: navigator.userAgent.slice(0, 400) }).then(() => {}, () => {});
}

type Handler = (payload: any) => void;
export class Bus {
  private m = new Map<string, Set<Handler>>();
  on(ev: string, h: Handler) { if (!this.m.has(ev)) this.m.set(ev, new Set()); this.m.get(ev)!.add(h); return () => { this.m.get(ev)?.delete(h); }; }
  emit(ev: string, p?: unknown) { this.m.get(ev)?.forEach((h) => { try { h(p); } catch (e) { console.error(e); } }); }
}

export interface AppCtx {
  session: Session; me: Person; partner: Person | null; conversationId: string;
  identity: Identity; myKey: KeyRecord; partnerKey: string | null;
  prefs: Prefs; updatePrefs: (p: Partial<Prefs>) => void;
  deviceId: string; bus: Bus; channel: RealtimeChannel | null; realtimeStatus: 'connecting' | 'live' | 'down';
  partnerOnline: boolean; partnerLastSeen: string | null; disappearSeconds: number | null;
  keyVerified: boolean; keyChanged: boolean; markVerified: () => void;
  sendBroadcast: (event: string, payload: unknown) => void;
  setMyDisplayName: (n: string) => Promise<void>;
  logout: () => Promise<void>; lockNow: () => void;
}

const Ctx = createContext<AppCtx>(null as unknown as AppCtx);
export const useApp = () => useContext(Ctx);

interface ProviderProps {
  children: ReactNode; session: Session; me: Person; partner: Person | null; conversationId: string;
  identity: Identity; myKey: KeyRecord; partnerKey: string | null; initialPrefs: Prefs; deviceId: string;
  initialDisappear: number | null; logout: () => Promise<void>; lockNow: () => void;
}

export function AppProvider(p: ProviderProps) {
  const [prefs, setPrefs] = useState<Prefs>(p.initialPrefs);
  const [me, setMe] = useState(p.me);
  const [partner, setPartner] = useState(p.partner);
  const [partnerKey, setPartnerKey] = useState(p.partnerKey);
  const [partnerOnline, setPartnerOnline] = useState(false);
  const [partnerLastSeen, setPartnerLastSeen] = useState<string | null>(null);
  const [disappearSeconds, setDisappear] = useState(p.initialDisappear);
  const [channel, setChannel] = useState<RealtimeChannel | null>(null);
  const [realtimeStatus, setStatus] = useState<AppCtx['realtimeStatus']>('connecting');
  const bus = useMemo(() => new Bus(), []);
  const saveTimer = useRef<number>();
  const chRef = useRef<RealtimeChannel | null>(null);

  // ---- Key pinning (trust-on-first-use + manual safety-number verification) ----
  const pinKey = `hs.pinnedKey.${p.me.id}`;
  const [pinned, setPinned] = useState<{ key: string; verified: boolean } | null>(() => {
    try { return JSON.parse(localStorage.getItem(pinKey) || 'null'); } catch { return null; }
  });
  useEffect(() => {
    if (partnerKey && !pinned) {
      const v = { key: partnerKey, verified: false };
      localStorage.setItem(pinKey, JSON.stringify(v)); setPinned(v);
    }
  }, [partnerKey, pinned, pinKey]);
  const keyChanged = Boolean(pinned && partnerKey && pinned.key !== partnerKey);
  const keyVerified = Boolean(pinned?.verified && !keyChanged);
  const markVerified = useCallback(() => {
    if (!partnerKey) return;
    const v = { key: partnerKey, verified: true };
    localStorage.setItem(pinKey, JSON.stringify(v)); setPinned(v);
  }, [partnerKey, pinKey]);

  const updatePrefs = useCallback((patch: Partial<Prefs>) => {
    setPrefs((cur) => {
      const next = { ...cur, ...patch, notifications: { ...cur.notifications, ...(patch.notifications ?? {}) } };
      window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(() => {
        supabase.from('user_preferences').upsert({ user_id: p.me.id, prefs: next, updated_at: new Date().toISOString() }).then(({ error }) => {
          if (error) console.error('prefs save failed', error.message);
        });
      }, 400);
      return next;
    });
  }, [p.me.id]);

  // ---- Realtime: one private channel per conversation, auto-reconnecting ----
  useEffect(() => {
    let disposed = false; let retry = 0; let timer: number | undefined;
    const partnerId = p.partner?.id;
    const connect = async () => {
      if (disposed) return;
      setStatus('connecting');
      // Let supabase-js supply (and refresh) the user's access token for private channels.
      // A manually pinned token would expire after an hour and silently close the channel.
      await supabase.auth.getSession();
      try { await supabase.realtime.setAuth(); } catch (e: any) { reportDiag('realtime-auth', String(e?.message ?? e)); }
      const ch = supabase.channel(`conv:${p.conversationId}`, {
        config: { private: true, broadcast: { self: false }, presence: { key: p.me.id } },
      });
      const fwd = (table: string) => (payload: any) => bus.emit(`db:${table}`, payload);
      const filt = `conversation_id=eq.${p.conversationId}`;
      ch.on('broadcast', { event: 'typing' }, ({ payload }) => bus.emit('typing', payload))
        .on('broadcast', { event: 'sig' }, ({ payload }) => bus.emit('sig', payload))
        .on('presence', { event: 'sync' }, () => {
          const st = ch.presenceState();
          setPartnerOnline(Boolean(partnerId && st[partnerId]?.length));
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'messages', filter: filt }, fwd('messages'))
        .on('postgres_changes', { event: '*', schema: 'public', table: 'message_attachments', filter: filt }, fwd('message_attachments'))
        .on('postgres_changes', { event: '*', schema: 'public', table: 'message_reactions' }, fwd('message_reactions'))
        .on('postgres_changes', { event: '*', schema: 'public', table: 'message_receipts', filter: filt }, fwd('message_receipts'))
        .on('postgres_changes', { event: '*', schema: 'public', table: 'call_sessions', filter: filt }, fwd('call_sessions'))
        .on('postgres_changes', { event: '*', schema: 'public', table: 'memory_albums', filter: filt }, fwd('memories'))
        .on('postgres_changes', { event: '*', schema: 'public', table: 'memory_items', filter: filt }, fwd('memories'))
        .on('postgres_changes', { event: '*', schema: 'public', table: 'important_dates', filter: filt }, fwd('memories'))
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'conversations', filter: `id=eq.${p.conversationId}` }, ({ new: row }: any) => setDisappear(row.disappear_after_seconds ?? null))
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'device_sessions', filter: `id=eq.${p.deviceId}` }, ({ new: row }: any) => { if (row.revoked_at) bus.emit('revoked'); })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'user_keys' }, ({ new: row }: any) => { if (row?.user_id === partnerId) setPartnerKey(row.public_key); })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'user_presence' }, ({ new: row }: any) => { if (row?.user_id === partnerId) setPartnerLastSeen(row.last_seen_at); });
      chRef.current = ch;
      ch.subscribe((status, err) => {
        if (disposed || chRef.current !== ch) return;
        if (status !== 'SUBSCRIBED') reportDiag('realtime', `${status}: ${err?.message ?? ''}`);
        if (status === 'SUBSCRIBED') {
          retry = 0; setStatus('live'); setChannel(ch); bus.emit('resync');
          if (prefsRef.current.showOnline && document.visibilityState === 'visible') ch.track({ at: Date.now() });
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
          setStatus('down'); setChannel(null);
          chRef.current = null;
          supabase.removeChannel(ch);
          window.clearTimeout(timer);
          timer = window.setTimeout(connect, Math.min(30000, 1000 * 2 ** retry++));
        }
      });
    };
    connect();
    const onOnline = () => { if (!chRef.current || realtimeStatusRef.current !== 'live') { window.clearTimeout(timer); retry = 0; if (chRef.current) supabase.removeChannel(chRef.current); connect(); } bus.emit('resync'); };
    window.addEventListener('online', onOnline);
    return () => { disposed = true; window.clearTimeout(timer); window.removeEventListener('online', onOnline); if (chRef.current) supabase.removeChannel(chRef.current); };
  }, [p.conversationId, p.me.id, p.partner?.id, p.deviceId, bus]);

  const prefsRef = useRef(prefs); prefsRef.current = prefs;
  const realtimeStatusRef = useRef(realtimeStatus); realtimeStatusRef.current = realtimeStatus;

  // Presence tracking follows visibility and the "show online" preference.
  useEffect(() => {
    const ch = channel; if (!ch) return;
    const apply = () => {
      if (prefs.showOnline && document.visibilityState === 'visible') ch.track({ at: Date.now() });
      else ch.untrack();
    };
    apply();
    document.addEventListener('visibilitychange', apply);
    return () => document.removeEventListener('visibilitychange', apply);
  }, [channel, prefs.showOnline]);

  // Last seen heartbeat + share preference
  useEffect(() => {
    supabase.from('user_presence').update({ share_last_seen: prefs.showOnline }).eq('user_id', p.me.id).then(() => {});
    const beat = () => { if (document.visibilityState === 'visible') supabase.rpc('touch_presence').then(() => {}); };
    beat();
    const t = window.setInterval(beat, 60000);
    const onHide = () => { if (document.visibilityState === 'hidden') supabase.rpc('touch_presence').then(() => {}); };
    document.addEventListener('visibilitychange', onHide);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', onHide); };
  }, [p.me.id, prefs.showOnline]);

  useEffect(() => {
    if (!p.partner) return;
    supabase.from('user_presence').select('last_seen_at').eq('user_id', p.partner.id).maybeSingle().then(({ data }) => setPartnerLastSeen(data?.last_seen_at ?? null));
  }, [p.partner]);

  const sendBroadcast = useCallback((event: string, payload: unknown) => {
    chRef.current?.send({ type: 'broadcast', event, payload });
  }, []);

  const setMyDisplayName = useCallback(async (n: string) => {
    const name = n.trim().slice(0, 60);
    const { error } = await supabase.from('profiles').update({ display_name: name, updated_at: new Date().toISOString() }).eq('user_id', p.me.id);
    if (error) throw error;
    setMe((m) => ({ ...m, displayName: name }));
  }, [p.me.id]);

  useEffect(() => bus.on('partner-profile', (pp: Person) => setPartner(pp)), [bus]);

  const value: AppCtx = {
    session: p.session, me, partner, conversationId: p.conversationId, identity: p.identity, myKey: p.myKey, partnerKey,
    prefs, updatePrefs, deviceId: p.deviceId, bus, channel, realtimeStatus, partnerOnline, partnerLastSeen, disappearSeconds,
    keyVerified, keyChanged, markVerified, sendBroadcast, setMyDisplayName, logout: p.logout, lockNow: p.lockNow,
  };
  return <Ctx.Provider value={value}>{p.children}</Ctx.Provider>;
}
