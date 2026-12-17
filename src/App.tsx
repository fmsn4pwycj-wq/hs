import { useCallback, useEffect, useRef, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import type { Session } from '@supabase/supabase-js';
import { I18nProvider, useI18n } from './i18n';
import { Splash, ToastProvider, useToast } from './components/ui';
import { configured, supabase } from './lib/supabase';
import { AppProvider, DEFAULT_PREFS, useApp, type Person, type Prefs } from './lib/app';
import { loadIdentityFromDevice, sodiumReady, wipeDeviceKeys, type Identity, type KeyRecord } from './lib/crypto';
import { clearMediaCache } from './lib/media';
import { getLockSettings, lockEnabled } from './lib/lock';
import { disablePush } from './lib/push';
import { applyRootTheme } from './lib/themes';
import { unlockAudio } from './lib/sounds';
import { ChatProvider } from './lib/chat';
import { CallProvider } from './lib/call';
import { Login } from './screens/Login';
import { KeySetup } from './screens/KeySetup';
import { LockScreen } from './screens/LockScreen';
import { Home } from './screens/Home';
import { ChatScreen } from './screens/Chat';
import { Memories } from './screens/Memories';
import { Settings } from './screens/Settings';
import { CallOverlay } from './screens/CallOverlay';
import { BottomNav } from './components/BottomNav';

export default function App() {
  return (
    <I18nProvider>
      <ToastProvider>
        <Root />
      </ToastProvider>
    </I18nProvider>
  );
}

function Root() {
  const { t } = useI18n();
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [splash, setSplash] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    applyRootTheme((localStorage.getItem('hs.theme') as Prefs['appTheme']) || 'gold');
    const tm = setTimeout(() => setSplash(false), 1500);
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    const unlock = () => unlockAudio();
    window.addEventListener('pointerdown', unlock, { once: true });
    return () => { clearTimeout(tm); sub.subscription.unsubscribe(); };
  }, []);

  if (!configured) return <div className="app-h flex items-center justify-center p-8 text-center">{t('notConfigured')}</div>;
  if (splash || session === undefined) return <Splash subtitle={t('slogan')} />;
  if (!session) return <Login notice={notice} />;
  return <Boot key={session.user.id} session={session} onNotice={setNotice} />;
}

async function wipeLocal() {
  clearMediaCache();
  await disablePush().catch(() => {});
  await wipeDeviceKeys().catch(() => {});
  for (const k of Object.keys(localStorage)) if (k.startsWith('hs.') && k !== 'hs.lang') localStorage.removeItem(k);
}

interface BootData {
  me: Person; partner: Person | null; conversationId: string; disappear: number | null; deviceId: string;
  myKey: KeyRecord | null; partnerKey: string | null; prefs: Prefs;
}

function Boot({ session, onNotice }: { session: Session; onNotice: (s: string | null) => void }) {
  const { t, setLang } = useI18n();
  const [data, setData] = useState<BootData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [identityChecked, setIdentityChecked] = useState(false);
  const [locked, setLocked] = useState(lockEnabled());

  const hardSignOut = useCallback(async (msg: string | null) => {
    await wipeLocal();
    onNotice(msg);
    await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
  }, [onNotice]);

  useEffect(() => {
    (async () => {
      await sodiumReady();
      const uid = session.user.id;
      const { data: au, error: e1 } = await supabase.from('authorized_users').select('user_id, username');
      if (e1 || !au?.some((a) => a.user_id === uid)) { await hardSignOut(t('notAuthorized')); return; }
      const ua = navigator.userAgent;
      const label = /iPhone|iPad/.test(ua) ? 'iPhone / iPad' : /Android/.test(ua) ? 'Android' : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : 'Browser';
      const dev = await supabase.rpc('register_device', { p_label: label, p_user_agent: ua.slice(0, 400) });
      if (dev.error) { await hardSignOut(t('revoked')); return; }
      const [mem, profiles, keys, prefRow] = await Promise.all([
        supabase.from('conversation_members').select('conversation_id, user_id, conversations(disappear_after_seconds)'),
        supabase.from('profiles').select('user_id, display_name'),
        supabase.from('user_keys').select('*'),
        supabase.from('user_preferences').select('prefs').eq('user_id', uid).maybeSingle(),
      ]);
      const mine = mem.data?.find((m) => m.user_id === uid);
      if (!mine) { setError('No conversation found. Run the account setup script (see README).'); return; }
      const person = (id: string): Person => ({
        id, username: au.find((a) => a.user_id === id)?.username ?? '',
        displayName: profiles.data?.find((p) => p.user_id === id)?.display_name || au.find((a) => a.user_id === id)?.username || '',
      });
      const partnerId = au.find((a) => a.user_id !== uid)?.user_id ?? null;
      const prefs: Prefs = { ...DEFAULT_PREFS, ...((prefRow.data?.prefs as Partial<Prefs>) ?? {}), notifications: { ...DEFAULT_PREFS.notifications, ...((prefRow.data?.prefs as any)?.notifications ?? {}) } };
      if (prefRow.data?.prefs && (prefRow.data.prefs as any).language) setLang(prefs.language);
      const myKey = (keys.data?.find((k) => k.user_id === uid) as KeyRecord | undefined) ?? null;
      const conv = (mine as any).conversations;
      const d: BootData = {
        me: person(uid), partner: partnerId ? person(partnerId) : null, conversationId: mine.conversation_id,
        disappear: (Array.isArray(conv) ? conv[0] : conv)?.disappear_after_seconds ?? null, deviceId: (dev.data as any).id,
        myKey, partnerKey: (keys.data?.find((k) => k.user_id === partnerId)?.public_key as string) ?? null, prefs,
      };
      if (myKey) setIdentity(await loadIdentityFromDevice(uid, myKey.public_key));
      setIdentityChecked(true);
      setData(d);
    })().catch((e) => setError(String(e?.message ?? e)));
  }, [session.user.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const logout = useCallback(async () => {
    if (data) await supabase.rpc('revoke_device', { p_device_id: data.deviceId }).then(() => {}, () => {});
    await hardSignOut(null);
  }, [data, hardSignOut]);

  if (error) return <div className="app-h flex flex-col items-center justify-center gap-4 p-8 text-center"><p>{error}</p><button className="btn-ghost" onClick={() => hardSignOut(null)}>{t('logout')}</button></div>;
  if (!data || !identityChecked) return <Splash subtitle={t('slogan')} />;
  if (!identity || !data.myKey) {
    return <KeySetup userId={data.me.id} existing={data.myKey} onLogout={logout} onReady={(id, rec) => { setData({ ...data, myKey: rec }); setIdentity(id); }} />;
  }
  return (
    <AppProvider session={session} me={data.me} partner={data.partner} conversationId={data.conversationId} identity={identity}
      myKey={data.myKey} partnerKey={data.partnerKey} initialPrefs={data.prefs} deviceId={data.deviceId}
      initialDisappear={data.disappear} logout={logout} lockNow={() => { if (lockEnabled()) setLocked(true); }}>
      <ChatProvider>
        <CallProvider>
          <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, '') || '/'}>
            <Shell onRevoked={() => hardSignOut(t('revoked'))} locked={locked} setLocked={setLocked} />
          </BrowserRouter>
        </CallProvider>
      </ChatProvider>
    </AppProvider>
  );
}

function Shell({ onRevoked, locked, setLocked }: { onRevoked: () => void; locked: boolean; setLocked: (b: boolean) => void }) {
  const { bus, prefs } = useApp();
  const { t } = useI18n();
  const toast = useToast();
  const hiddenAt = useRef<number | null>(null);
  const lastActivity = useRef(Date.now());

  useEffect(() => bus.on('revoked', onRevoked), [bus, onRevoked]);
  useEffect(() => { applyRootTheme(prefs.appTheme); localStorage.setItem('hs.theme', prefs.appTheme); }, [prefs.appTheme]);
  useEffect(() => { document.documentElement.style.setProperty('--font-scale', String(prefs.fontScale)); }, [prefs.fontScale]);
  useEffect(() => { const h = () => toast(t('updateAvailable')); window.addEventListener('hs:update', h); return () => window.removeEventListener('hs:update', h); }, [toast, t]);

  // Auto-lock: after inactivity, or when returning from background past the timeout.
  useEffect(() => {
    const lock = () => { if (lockEnabled()) { clearMediaCache(); setLocked(true); } };
    const act = () => { lastActivity.current = Date.now(); };
    const vis = () => {
      const min = getLockSettings().autoLockMin;
      if (document.visibilityState === 'hidden') { hiddenAt.current = Date.now(); if (min === 0) lock(); }
      else if (hiddenAt.current && min >= 0 && Date.now() - hiddenAt.current >= min * 60000) lock();
    };
    const tick = window.setInterval(() => {
      const min = getLockSettings().autoLockMin;
      if (min > 0 && Date.now() - lastActivity.current > min * 60000) lock();
    }, 15000);
    ['pointerdown', 'keydown', 'scroll'].forEach((e) => window.addEventListener(e, act, { passive: true }));
    document.addEventListener('visibilitychange', vis);
    return () => { clearInterval(tick); ['pointerdown', 'keydown', 'scroll'].forEach((e) => window.removeEventListener(e, act)); document.removeEventListener('visibilitychange', vis); };
  }, [setLocked]);

  return (
    <>
      <Routes>
        <Route path="/" element={<WithNav><Home /></WithNav>} />
        <Route path="/chat" element={<ChatScreen />} />
        <Route path="/memories/*" element={<WithNav><Memories /></WithNav>} />
        <Route path="/settings/*" element={<WithNav><Settings /></WithNav>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      <CallOverlay />
      {locked && <LockScreen onUnlock={() => { lastActivity.current = Date.now(); setLocked(false); }} />}
    </>
  );
}

function WithNav({ children }: { children: React.ReactNode }) {
  return (
    <div className="app-h flex flex-col">
      <div className="min-h-0 flex-1">{children}</div>
      <BottomNav />
    </div>
  );
}
