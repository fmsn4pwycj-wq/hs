import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useApp } from './app';
import { open, randomId, seal, type Envelope } from './crypto';
import { LIMITS } from './config';
import { compressImage, uploadEncrypted, videoInfo, type AttMeta, type Category } from './media';
import { supabase } from './supabase';
import { playMessageSound } from './sounds';

export type Kind = 'text' | 'image' | 'video' | 'file' | 'audio' | 'call';
export type MediaMode = 'normal' | 'view_once' | 'timed';

export interface Body { t?: string; att?: AttMeta[]; voice?: { dur: number; wave: number[] }; }

export interface Row {
  id: string; seq: number; conversation_id: string; sender_id: string; client_id: string; kind: Kind; media_mode: MediaMode;
  ciphertext: string | null; nonce: string | null; wrapped_keys: Record<string, string> | null; reply_to_id: string | null;
  created_at: string; edited_at: string | null; deleted_at: string | null; pinned_at: string | null; pinned_by: string | null; expires_at: string | null;
}

export interface Msg extends Omit<Row, 'ciphertext' | 'nonce' | 'wrapped_keys' | 'seq'> {
  seq: number | null; body: Body | null; decryptError?: boolean; status: 'sending' | 'failed' | 'sent'; progress?: number;
  localUrls?: string[];
}

export interface AttRow { id: string; message_id: string; storage_path: string; view_once: boolean; viewed_at: string | null; expires_at: string | null; category: Category; }
export interface CallRow { id: string; caller_id: string; callee_id: string; media: 'voice' | 'video'; status: string; created_at: string; answered_at: string | null; ended_at: string | null; }

interface OutboxItem {
  kind: Kind; mode: MediaMode; timedSeconds?: number; replyTo: string | null; body: Body;
  files?: { blob: Blob; cat: Category; name?: string; mime: string; voice?: { dur: number; wave: number[] } }[];
  uploaded?: AttMeta[];
}

interface ChatCtx {
  messages: Msg[]; byId: Record<string, Msg>; atts: Record<string, AttRow[]>; reactions: Record<string, Record<string, string>>;
  myState: Record<string, { favorite: boolean; hidden: boolean }>; calls: CallRow[];
  partnerRead: number; partnerDelivered: number; myRead: number; unread: number; hasMore: boolean; loading: boolean; loadingOlder: boolean;
  partnerActivity: 'typing' | 'recording' | null; lastMessage: Msg | null;
  loadOlder: () => Promise<void>; loadAll: () => Promise<void>;
  sendText: (text: string, replyTo: string | null) => void;
  sendFiles: (files: File[], mode: MediaMode, timedSeconds: number | undefined, caption: string, replyTo: string | null) => void;
  sendVoice: (blob: Blob, dur: number, wave: number[], replyTo: string | null) => void;
  retry: (clientId: string) => void; discard: (clientId: string) => void;
  edit: (id: string, text: string) => Promise<void>; deleteForMe: (id: string) => Promise<void>; deleteForEveryone: (id: string) => Promise<void>;
  togglePin: (id: string) => Promise<void>; toggleFavorite: (id: string) => Promise<void>; react: (id: string, emoji: string | null) => Promise<void>;
  setActive: (a: boolean) => void; markRead: () => void; setActivity: (a: 'typing' | 'recording' | null) => void;
  decryptRow: (r: Row) => Msg;
  lastError: string | null;
}

const Ctx = createContext<ChatCtx>(null as unknown as ChatCtx);
export const useChat = () => useContext(Ctx);

export function ChatProvider({ children }: { children: ReactNode }) {
  const app = useApp();
  const { me, partner, conversationId, identity, myKey, partnerKey, bus } = app;
  const [byId, setById] = useState<Record<string, Msg>>({});
  const [atts, setAtts] = useState<Record<string, AttRow[]>>({});
  const [reactions, setReactions] = useState<Record<string, Record<string, string>>>({});
  const [myState, setMyState] = useState<Record<string, { favorite: boolean; hidden: boolean }>>({});
  const [calls, setCalls] = useState<CallRow[]>([]);
  const [partnerRead, setPartnerRead] = useState(0);
  const [partnerDelivered, setPartnerDelivered] = useState(0);
  const [myRead, setMyRead] = useState(0);
  const [hasMore, setHasMore] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [partnerActivity, setPartnerActivity] = useState<'typing' | 'recording' | null>(null);
  const [lastError, setLastError] = useState<string | null>(null);
  const outbox = useRef(new Map<string, OutboxItem>());
  const rawRef = useRef(new Map<string, Row>());
  const active = useRef(false);
  const byIdRef = useRef(byId); byIdRef.current = byId;
  const myReadRef = useRef(myRead); myReadRef.current = myRead;
  const prefsRef = useRef(app.prefs); prefsRef.current = app.prefs;

  const pubFor = useCallback((uid: string) => (uid === me.id ? myKey.public_key : partnerKey), [me.id, myKey.public_key, partnerKey]);

  const decryptRow = useCallback((r: Row): Msg => {
    const { ciphertext, nonce, wrapped_keys, ...rest } = r;
    let body: Body | null = null; let decryptError = false;
    if (!r.deleted_at && ciphertext && nonce && wrapped_keys) {
      const pub = pubFor(r.sender_id);
      try { if (!pub) throw new Error('nokey'); body = open<Body>({ ciphertext, nonce, wrapped_keys }, me.id, identity, pub); }
      catch { decryptError = true; }
    }
    return { ...rest, body, decryptError, status: 'sent' };
  }, [identity, me.id, pubFor]);

  const loadSide = useCallback(async (ids: string[]) => {
    if (!ids.length) return;
    const [a, r, s] = await Promise.all([
      supabase.from('message_attachments').select('id,message_id,storage_path,view_once,viewed_at,expires_at,category').in('message_id', ids),
      supabase.from('message_reactions').select('message_id,user_id,emoji').in('message_id', ids),
      supabase.from('message_user_state').select('message_id,favorite,hidden').eq('user_id', me.id).in('message_id', ids),
    ]);
    if (a.data) setAtts((cur) => { const n = { ...cur }; for (const id of ids) delete n[id]; for (const row of a.data as AttRow[]) (n[row.message_id] ??= []).push(row); return n; });
    if (r.data) setReactions((cur) => { const n = { ...cur }; for (const id of ids) delete n[id]; for (const row of r.data) (n[row.message_id] ??= {})[row.user_id] = row.emoji; return n; });
    if (s.data) setMyState((cur) => { const n = { ...cur }; for (const row of s.data) n[row.message_id] = { favorite: row.favorite, hidden: row.hidden }; return n; });
  }, [me.id]);

  const mergeRows = useCallback((rows: Row[]) => {
    if (!rows.length) return;
    setById((cur) => {
      const n = { ...cur };
      for (const r of rows) {
        const local = Object.values(n).find((m) => m.client_id === r.client_id && m.sender_id === r.sender_id && m.id !== r.id);
        if (local) { local.localUrls?.forEach((u) => URL.revokeObjectURL(u)); delete n[local.id]; outbox.current.delete(r.client_id); }
        rawRef.current.set(r.id, r);
        n[r.id] = decryptRow(r);
      }
      return n;
    });
  }, [decryptRow]);

  const fetchPage = useCallback(async (beforeSeq?: number) => {
    let q = supabase.from('messages').select('*').eq('conversation_id', conversationId).order('seq', { ascending: false }).limit(LIMITS.pageSize);
    if (beforeSeq) q = q.lt('seq', beforeSeq);
    const { data, error } = await q;
    if (error) { setLastError(error.message); return 0; }
    const rows = (data ?? []) as Row[];
    mergeRows(rows);
    await loadSide(rows.map((r) => r.id));
    if (rows.length < LIMITS.pageSize) setHasMore(false);
    return rows.length;
  }, [conversationId, loadSide, mergeRows]);

  const markReceipts = useRef<number>();
  const pushReceipts = useCallback((readUpTo?: number) => {
    window.clearTimeout(markReceipts.current);
    markReceipts.current = window.setTimeout(() => {
      const all = Object.values(byIdRef.current).filter((m) => m.seq && m.sender_id !== me.id);
      const maxSeq = all.reduce((a, m) => Math.max(a, m.seq ?? 0), 0);
      const read = Math.max(myReadRef.current, readUpTo ?? 0);
      if (!maxSeq) return;
      supabase.rpc('mark_receipts', { p_conversation_id: conversationId, p_delivered_seq: maxSeq, p_read_seq: read }).then(({ error }) => { if (!error) setMyRead(read); });
    }, 400);
  }, [conversationId, me.id]);

  const refreshMeta = useCallback(async () => {
    const [rc, cs] = await Promise.all([
      supabase.from('message_receipts').select('user_id,delivered_seq,read_seq').eq('conversation_id', conversationId),
      supabase.from('call_sessions').select('*').eq('conversation_id', conversationId).order('created_at', { ascending: false }).limit(100),
    ]);
    for (const r of rc.data ?? []) {
      if (r.user_id === me.id) setMyRead((x) => Math.max(x, r.read_seq)); else { setPartnerRead(r.read_seq); setPartnerDelivered(r.delivered_seq); }
    }
    if (cs.data) setCalls(cs.data as CallRow[]);
  }, [conversationId, me.id]);

  // Initial load
  useEffect(() => {
    (async () => {
      setLoading(true);
      await Promise.all([fetchPage(), refreshMeta()]);
      setLoading(false);
      pushReceipts();
    })();
  }, [fetchPage, refreshMeta, pushReceipts]);

  // Re-decrypt messages that failed once the partner key becomes available/changes
  useEffect(() => {
    setById((cur) => {
      let changed = false; const n = { ...cur };
      for (const m of Object.values(cur)) {
        const raw = rawRef.current.get(m.id);
        if (m.decryptError && raw) { n[m.id] = decryptRow(raw); changed = true; }
      }
      return changed ? n : cur;
    });
  }, [decryptRow]);

  // Gap fill after reconnect: everything newer than what we have + refresh the newest page (edits/deletes).
  useEffect(() => bus.on('resync', async () => {
    const maxSeq = Object.values(byIdRef.current).reduce((a, m) => Math.max(a, m.seq ?? 0), 0);
    if (maxSeq) {
      const { data } = await supabase.from('messages').select('*').eq('conversation_id', conversationId).gt('seq', maxSeq).order('seq').limit(500);
      if (data?.length) { mergeRows(data as Row[]); await loadSide(data.map((r) => r.id)); }
    }
    await fetchPage();
    await refreshMeta();
    for (const [cid, item] of outbox.current) {
      const m = Object.values(byIdRef.current).find((x) => x.client_id === cid);
      if (m?.status === 'failed' && navigator.onLine) void doSend(cid, item);
    }
    pushReceipts();
  }), [bus, conversationId, fetchPage, loadSide, mergeRows, refreshMeta, pushReceipts]); // eslint-disable-line react-hooks/exhaustive-deps

  // Realtime row changes
  useEffect(() => {
    const offs = [
      bus.on('db:messages', (p: any) => {
        if (p.eventType === 'DELETE') { setById((cur) => { const n = { ...cur }; delete n[p.old.id]; return n; }); return; }
        const row = p.new as Row;
        const isNew = p.eventType === 'INSERT' && !byIdRef.current[row.id];
        mergeRows([row]);
        if (p.eventType === 'INSERT') void loadSide([row.id]);
        if (isNew && row.sender_id !== me.id) {
          const visible = active.current && document.visibilityState === 'visible';
          if (!visible && !prefsRef.current.notifications.muted) playMessageSound(prefsRef.current.notifications.messageSound);
          pushReceipts(visible ? row.seq : undefined);
          bus.emit('incoming', row);
        }
      }),
      bus.on('db:message_attachments', (p: any) => {
        const row = (p.new && Object.keys(p.new).length ? p.new : p.old) as AttRow;
        if (!row?.message_id) { void fetchPage(); return; }
        setAtts((cur) => {
          const list = (cur[row.message_id] ?? []).filter((a) => a.id !== row.id);
          if (p.eventType !== 'DELETE') list.push(row);
          return { ...cur, [row.message_id]: list };
        });
      }),
      bus.on('db:message_reactions', (p: any) => {
        const row = p.eventType === 'DELETE' ? p.old : p.new;
        if (!row?.message_id) return;
        setReactions((cur) => {
          const r = { ...(cur[row.message_id] ?? {}) };
          if (p.eventType === 'DELETE') delete r[row.user_id]; else r[row.user_id] = row.emoji;
          return { ...cur, [row.message_id]: r };
        });
      }),
      bus.on('db:message_receipts', (p: any) => {
        const r = p.new; if (!r) return;
        if (r.user_id === me.id) setMyRead((x) => Math.max(x, r.read_seq)); else { setPartnerRead(r.read_seq); setPartnerDelivered(r.delivered_seq); }
      }),
      bus.on('db:call_sessions', (p: any) => {
        const r = p.new as CallRow; if (!r?.id) return;
        setCalls((cur) => [r, ...cur.filter((c) => c.id !== r.id)].sort((a, b) => b.created_at.localeCompare(a.created_at)));
      }),
      bus.on('typing', (p: any) => {
        if (p?.from !== partner?.id) return;
        setPartnerActivity(p.state ?? null);
        window.clearTimeout(typingTimer.current);
        if (p.state) typingTimer.current = window.setTimeout(() => setPartnerActivity(null), 6000);
      }),
    ];
    return () => offs.forEach((o) => o());
  }, [bus, me.id, partner?.id, mergeRows, loadSide, pushReceipts, fetchPage]);
  const typingTimer = useRef<number>();

  // Client-side expiry sweep (the server purges too, and RLS already hides expired rows)
  useEffect(() => {
    const t = window.setInterval(() => {
      const now = Date.now();
      setById((cur) => {
        let changed = false; const n = { ...cur };
        for (const m of Object.values(n)) if (m.expires_at && new Date(m.expires_at).getTime() <= now) { delete n[m.id]; changed = true; }
        return changed ? n : cur;
      });
    }, 5000);
    return () => clearInterval(t);
  }, []);

  // ------------------------------------------------------------------ sending
  const members = useCallback((): Record<string, string> | null => {
    if (!partner || !partnerKey) return null;
    return { [me.id]: myKey.public_key, [partner.id]: partnerKey };
  }, [me.id, myKey.public_key, partner, partnerKey]);

  const patchLocal = (clientId: string, patch: Partial<Msg>) =>
    setById((cur) => {
      const m = Object.values(cur).find((x) => x.client_id === clientId && x.status !== 'sent');
      return m ? { ...cur, [m.id]: { ...m, ...patch } } : cur;
    });

  const doSend = useCallback(async (clientId: string, item: OutboxItem) => {
    patchLocal(clientId, { status: 'sending' });
    try {
      const mem = members();
      if (!mem) throw new Error('waitingPartnerKeys');
      if (item.files?.length && !item.uploaded) {
        const metas: AttMeta[] = [];
        for (const f of item.files) {
          let blob = f.blob; const meta: Partial<AttMeta> = { mime: f.mime, cat: f.cat, name: f.name };
          if (f.cat === 'image' && f.mime !== 'image/gif') {
            const c = await compressImage(f.blob); blob = c.blob; meta.mime = c.blob.type || 'image/jpeg'; meta.w = c.w; meta.h = c.h; meta.thumb = c.thumb;
          } else if (f.cat === 'video') {
            const v = await videoInfo(f.blob); meta.w = v.w; meta.h = v.h; meta.dur = v.dur; meta.thumb = v.thumb;
          } else if (f.cat === 'audio' && f.voice) { meta.dur = f.voice.dur; meta.wave = f.voice.wave; }
          const up = await uploadEncrypted('chat', conversationId, me.id, blob, (pr) => patchLocal(clientId, { progress: pr }));
          metas.push({ ...(meta as AttMeta), path: up.path, key: up.key, size: up.size });
        }
        item.uploaded = metas;
      }
      const body: Body = { ...item.body, att: item.uploaded };
      const env: Envelope = seal(body, identity, mem);
      const { data, error } = await supabase.rpc('send_message', {
        p_conversation_id: conversationId, p_client_id: clientId, p_kind: item.kind,
        p_ciphertext: env.ciphertext, p_nonce: env.nonce, p_wrapped_keys: env.wrapped_keys,
        p_reply_to: item.replyTo, p_media_mode: item.mode, p_timed_seconds: item.timedSeconds ?? null,
        p_attachments: (item.uploaded ?? []).map((a) => ({ storage_path: a.path, category: a.cat, size_bytes: a.size })),
      });
      if (error) throw error;
      mergeRows([data as Row]);
      void loadSide([(data as Row).id]);
      outbox.current.delete(clientId);
    } catch (e: any) {
      setLastError(e?.message ?? String(e));
      patchLocal(clientId, { status: 'failed' });
    }
  }, [conversationId, identity, me.id, members, mergeRows, loadSide]);

  const enqueue = useCallback((item: OutboxItem, localUrls?: string[]) => {
    const clientId = randomId();
    const local: Msg = {
      id: `local-${clientId}`, seq: null, conversation_id: conversationId, sender_id: me.id, client_id: clientId, kind: item.kind,
      media_mode: item.mode, reply_to_id: item.replyTo, created_at: new Date().toISOString(), edited_at: null, deleted_at: null,
      pinned_at: null, pinned_by: null, expires_at: null, body: item.body, status: 'sending', localUrls,
    };
    setById((cur) => ({ ...cur, [local.id]: local }));
    outbox.current.set(clientId, item);
    void doSend(clientId, item);
  }, [conversationId, doSend, me.id]);

  const sendText = useCallback((text: string, replyTo: string | null) => {
    const t = text.trim(); if (!t) return;
    for (let i = 0; i < t.length; i += 8000) enqueue({ kind: 'text', mode: 'normal', replyTo, body: { t: t.slice(i, i + 8000) } });
  }, [enqueue]);

  const sendFiles = useCallback((files: File[], mode: MediaMode, timedSeconds: number | undefined, caption: string, replyTo: string | null) => {
    files.forEach((f, i) => {
      const cat: Category = f.type.startsWith('image/') ? 'image' : f.type.startsWith('video/') ? 'video' : 'file';
      const url = URL.createObjectURL(f);
      const m: MediaMode = cat === 'file' ? 'normal' : mode;
      enqueue({
        kind: cat, mode: m, timedSeconds, replyTo: i === 0 ? replyTo : null,
        body: { t: i === 0 && caption.trim() ? caption.trim() : undefined, att: [{ path: '', key: { k: '', n: '' }, mime: f.type, size: f.size, cat, name: f.name, localUrl: url }] },
        files: [{ blob: f, cat, name: f.name, mime: f.type }],
      }, [url]);
    });
  }, [enqueue]);

  const sendVoice = useCallback((blob: Blob, dur: number, wave: number[], replyTo: string | null) => {
    const url = URL.createObjectURL(blob);
    enqueue({
      kind: 'audio', mode: 'normal', replyTo, body: { voice: { dur, wave }, att: [{ path: '', key: { k: '', n: '' }, mime: blob.type, size: blob.size, cat: 'audio', dur, wave, localUrl: url }] },
      files: [{ blob, cat: 'audio', mime: blob.type, voice: { dur, wave } }],
    }, [url]);
  }, [enqueue]);

  const retry = useCallback((clientId: string) => { const it = outbox.current.get(clientId); if (it) void doSend(clientId, it); }, [doSend]);
  const discard = useCallback((clientId: string) => {
    outbox.current.delete(clientId);
    setById((cur) => { const n = { ...cur }; for (const m of Object.values(n)) if (m.client_id === clientId && m.status !== 'sent') { m.localUrls?.forEach((u) => URL.revokeObjectURL(u)); delete n[m.id]; } return n; });
  }, []);

  useEffect(() => {
    const on = () => { for (const [cid, it] of outbox.current) void doSend(cid, it); };
    window.addEventListener('online', on);
    return () => window.removeEventListener('online', on);
  }, [doSend]);

  // ------------------------------------------------------------------ actions
  const edit = useCallback(async (id: string, text: string) => {
    const m = byIdRef.current[id]; const mem = members();
    if (!m || !mem || !text.trim()) return;
    const env = seal({ ...(m.body ?? {}), t: text.trim() }, identity, mem);
    const { error } = await supabase.rpc('edit_message', { p_id: id, p_ciphertext: env.ciphertext, p_nonce: env.nonce, p_wrapped_keys: env.wrapped_keys });
    if (error) throw error;
  }, [identity, members]);

  const deleteForMe = useCallback(async (id: string) => {
    const { error } = await supabase.from('message_user_state').upsert({ message_id: id, user_id: me.id, hidden: true, favorite: myState[id]?.favorite ?? false, updated_at: new Date().toISOString() });
    if (error) throw error;
    setById((cur) => { const n = { ...cur }; delete n[id]; return n; });
  }, [me.id, myState]);

  const deleteForEveryone = useCallback(async (id: string) => {
    const { error } = await supabase.rpc('delete_for_everyone', { p_id: id });
    if (error) throw error;
  }, []);

  const togglePin = useCallback(async (id: string) => {
    const m = byIdRef.current[id]; if (!m) return;
    const { error } = await supabase.rpc('set_pinned', { p_id: id, p_pinned: !m.pinned_at });
    if (error) throw error;
  }, []);

  const toggleFavorite = useCallback(async (id: string) => {
    const fav = !(myState[id]?.favorite);
    const { error } = await supabase.from('message_user_state').upsert({ message_id: id, user_id: me.id, favorite: fav, hidden: myState[id]?.hidden ?? false, updated_at: new Date().toISOString() });
    if (error) throw error;
    setMyState((cur) => ({ ...cur, [id]: { hidden: cur[id]?.hidden ?? false, favorite: fav } }));
  }, [me.id, myState]);

  const react = useCallback(async (id: string, emoji: string | null) => {
    if (emoji) {
      const { error } = await supabase.from('message_reactions').upsert({ message_id: id, user_id: me.id, emoji });
      if (error) throw error;
      setReactions((cur) => ({ ...cur, [id]: { ...(cur[id] ?? {}), [me.id]: emoji } }));
    } else {
      await supabase.from('message_reactions').delete().eq('message_id', id).eq('user_id', me.id);
      setReactions((cur) => { const r = { ...(cur[id] ?? {}) }; delete r[me.id]; return { ...cur, [id]: r }; });
    }
  }, [me.id]);

  const loadOlder = useCallback(async () => {
    if (!hasMore || loadingOlder) return;
    setLoadingOlder(true);
    const minSeq = Object.values(byIdRef.current).reduce((a, m) => (m.seq && m.seq < a ? m.seq : a), Number.MAX_SAFE_INTEGER);
    await fetchPage(minSeq === Number.MAX_SAFE_INTEGER ? undefined : minSeq);
    setLoadingOlder(false);
  }, [fetchPage, hasMore, loadingOlder]);

  const loadAll = useCallback(async () => {
    let more = true; let guard = 0;
    while (more && guard++ < 100) {
      const minSeq = Object.values(byIdRef.current).reduce((a, m) => (m.seq && m.seq < a ? m.seq : a), Number.MAX_SAFE_INTEGER);
      const n = await fetchPage(minSeq === Number.MAX_SAFE_INTEGER ? undefined : minSeq);
      more = n === LIMITS.pageSize;
      await new Promise((r) => setTimeout(r, 0));
    }
  }, [fetchPage]);

  const setActive = useCallback((a: boolean) => { active.current = a; }, []);
  const markRead = useCallback(() => {
    const maxSeq = Object.values(byIdRef.current).reduce((a, m) => (m.sender_id !== me.id ? Math.max(a, m.seq ?? 0) : a), 0);
    if (maxSeq > myReadRef.current) pushReceipts(maxSeq);
  }, [me.id, pushReceipts]);

  const lastAct = useRef<{ s: string | null; t: number }>({ s: null, t: 0 });
  const setActivity = useCallback((s: 'typing' | 'recording' | null) => {
    const now = Date.now();
    if (s === lastAct.current.s && now - lastAct.current.t < 2500) return;
    lastAct.current = { s, t: now };
    app.sendBroadcast('typing', { from: me.id, state: s });
  }, [app, me.id]);

  const messages = useMemo(() => Object.values(byId).filter((m) => !myState[m.id]?.hidden).sort((a, b) => {
    if (a.seq != null && b.seq != null) return a.seq - b.seq;
    if (a.seq == null && b.seq == null) return a.created_at.localeCompare(b.created_at);
    return a.seq == null ? 1 : -1;
  }), [byId, myState]);

  const unread = useMemo(() => messages.filter((m) => m.sender_id !== me.id && (m.seq ?? 0) > myRead).length, [messages, me.id, myRead]);
  const lastMessage = messages.length ? messages[messages.length - 1] : null;

  const value: ChatCtx = {
    messages, byId, atts, reactions, myState, calls, partnerRead, partnerDelivered, myRead, unread, hasMore, loading, loadingOlder,
    partnerActivity, lastMessage, loadOlder, loadAll, sendText, sendFiles, sendVoice, retry, discard, edit, deleteForMe, deleteForEveryone,
    togglePin, toggleFavorite, react, setActive, markRead, setActivity, decryptRow, lastError,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
