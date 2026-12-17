import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Route, Routes, useNavigate } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { Avatar, Logo, Row, Segmented, Spinner, Toggle, useToast } from '../components/ui';
import { ImageCropper } from '../components/ImageCropper';
import { ThemeSwatches } from '../components/chat/ThemePicker';
import { formatShort, useI18n } from '../i18n';
import { useApp } from '../lib/app';
import { safetyNumber } from '../lib/crypto';
import { APP_VERSION, LIMITS } from '../lib/config';
import { compressImage, humanSize, removePersonal, uploadPersonal } from '../lib/media';
import { biometricsAvailable, getLockSettings, hashPin, registerBiometrics, saveLockSettings, type LockSettings } from '../lib/lock';
import { enablePush, disablePush, isIOS, isStandalone, pushStatus } from '../lib/push';
import { playMessageSound, setCustomRingtone, startRingtone, stopRingtone, type MessageSound, type Ringtone } from '../lib/sounds';
import { supabase } from '../lib/supabase';
import type { StringKey } from '../i18n/strings';
import { fmtDisappear } from './Chat';

export function Settings() {
  return (
    <Routes>
      <Route index element={<Index />} />
      <Route path="profile" element={<Page title="profile"><Profile /></Page>} />
      <Route path="conversation" element={<Page title="personalization"><Conversation /></Page>} />
      <Route path="appearance" element={<Page title="appearance"><Appearance /></Page>} />
      <Route path="language" element={<Page title="language"><Language /></Page>} />
      <Route path="notifications" element={<Page title="notifications"><Notifications /></Page>} />
      <Route path="security" element={<Page title="security"><Security /></Page>} />
      <Route path="lock" element={<Page title="lockSettings"><Lock /></Page>} />
      <Route path="devices" element={<Page title="devices"><Devices /></Page>} />
      <Route path="disappearing" element={<Page title="disappearing"><Disappearing /></Page>} />
      <Route path="storage" element={<Page title="storage"><Storage /></Page>} />
      <Route path="about" element={<Page title="about"><About /></Page>} />
    </Routes>
  );
}

function Page({ title, children }: { title: StringKey; children: ReactNode }) {
  const { t } = useI18n(); const nav = useNavigate();
  return (
    <div className="flex h-full flex-col pt-safe px-safe">
      <header className="flex items-center gap-2 px-3 pb-2 pt-3">
        <button className="icon-btn" onClick={() => nav('/settings')}><Icon name="back" className="flip-rtl" /></button>
        <h1 className="font-display text-2xl font-semibold">{t(title)}</h1>
      </header>
      <div className="scroll-y min-h-0 flex-1 px-4 pb-8">{children}</div>
    </div>
  );
}

const Card = ({ children, className = '' }: { children: ReactNode; className?: string }) => <div className={`card mb-4 overflow-hidden ${className}`}>{children}</div>;
const Pad = ({ children }: { children: ReactNode }) => <div className="px-4 py-2">{children}</div>;

function Index() {
  const { t, lang } = useI18n(); const nav = useNavigate();
  const { me, logout, lockNow } = useApp();
  return (
    <div className="flex h-full flex-col pt-safe px-safe">
      <header className="px-5 pb-3 pt-4"><h1 className="font-display text-3xl font-semibold text-accent">{t('settings')}</h1></header>
      <div className="scroll-y min-h-0 flex-1 px-4 pb-8">
        <Card><button onClick={() => nav('profile')} className="flex w-full items-center gap-3 p-4 text-start"><Avatar name={me.displayName} size={52} /><div><div className="font-display text-xl font-semibold">{me.displayName}</div><div className="text-sm text-ink/50" dir="ltr">@{me.username}</div></div></button></Card>
        <Card>
          <Row icon="chat" label={t('personalization')} onClick={() => nav('conversation')} />
          <Row icon="palette" label={t('appearance')} onClick={() => nav('appearance')} />
          <Row icon="globe" label={t('language')} value={lang === 'ar' ? 'العربية' : 'English'} onClick={() => nav('language')} />
          <Row icon="bell" label={t('notifications')} onClick={() => nav('notifications')} />
        </Card>
        <Card>
          <Row icon="shield" label={t('security')} onClick={() => nav('security')} />
          <Row icon="lock" label={t('lockSettings')} onClick={() => nav('lock')} />
          <Row icon="devices" label={t('devices')} onClick={() => nav('devices')} />
          <Row icon="timer" label={t('disappearing')} onClick={() => nav('disappearing')} />
          <Row icon="database" label={t('storage')} onClick={() => nav('storage')} />
        </Card>
        <Card>
          <Row icon="info" label={t('about')} onClick={() => nav('about')} />
          {getLockSettings().pinHash || getLockSettings().bioCredId ? <Row icon="lock" label={t('lockNow')} onClick={lockNow} /> : null}
          <Row icon="logout" label={t('logout')} danger onClick={() => { if (confirm(`${t('logout')}?`)) void logout(); }} />
        </Card>
        <p className="mt-6 text-center text-xs text-ink/40">{t('designedBy')}</p>
      </div>
    </div>
  );
}

function Profile() {
  const { t } = useI18n(); const toast = useToast();
  const { me, setMyDisplayName } = useApp();
  const [name, setName] = useState(me.displayName);
  return (
    <Card><Pad>
      <label className="mb-1 block text-sm text-ink/60">{t('displayName')}</label>
      <input className="input mb-3" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} dir="auto" />
      <button className="btn-accent w-full" onClick={async () => { try { await setMyDisplayName(name); toast(t('done')); } catch (e: any) { toast(e.message); } }}>{t('save')}</button>
    </Pad></Card>
  );
}

function Conversation() {
  const { t } = useI18n(); const toast = useToast();
  const { me, prefs, updatePrefs, partner } = useApp();
  const [name, setName] = useState(prefs.convName);
  const [crop, setCrop] = useState<File | null>(null);
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <Card><Pad>
        <div className="flex flex-col items-center gap-3 py-2">
          <Avatar path={prefs.convAvatarPath} name={prefs.convName || partner?.displayName || '♥'} size={96} />
          <div className="flex gap-2">
            <button className="btn-ghost text-sm" onClick={() => input.current?.click()}>{t('changePhoto')}</button>
            {prefs.convAvatarPath && <button className="btn-ghost text-sm text-red-400" onClick={async () => { await removePersonal(prefs.convAvatarPath); updatePrefs({ convAvatarPath: null }); }}>{t('removePhoto')}</button>}
          </div>
          <input ref={input} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) setCrop(f); e.target.value = ''; }} />
        </div>
        <label className="mb-1 mt-2 block text-sm text-ink/60">{t('conversationName')}</label>
        <div className="flex gap-2">
          <input className="input" value={name} maxLength={60} placeholder={partner?.displayName} onChange={(e) => setName(e.target.value)} dir="auto" />
          <button className="btn-accent" onClick={() => { updatePrefs({ convName: name.trim() }); toast(t('done')); }}>{t('save')}</button>
        </div>
      </Pad></Card>
      <Card><Pad>
        <Toggle checked={prefs.hidePreview} onChange={(v) => updatePrefs({ hidePreview: v })} label={t('hidePreview')} />
        <Toggle checked={prefs.showOnline} onChange={(v) => updatePrefs({ showOnline: v })} label={t('showOnline')} />
      </Pad></Card>
      {crop && <ImageCropper file={crop} onCancel={() => setCrop(null)} onDone={async (b) => {
        setCrop(null);
        try { const path = await uploadPersonal(me.id, 'avatar', b); await removePersonal(prefs.convAvatarPath); updatePrefs({ convAvatarPath: path }); }
        catch (e: any) { toast(e.message); }
      }} />}
    </>
  );
}

function Appearance() {
  const { t } = useI18n(); const toast = useToast();
  const { me, prefs, updatePrefs } = useApp();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <Card><Pad><p className="mb-2 text-sm text-ink/60">{t('appTheme')}</p><ThemeSwatches value={prefs.appTheme} onChange={(v) => updatePrefs({ appTheme: v })} /></Pad></Card>
      <Card><Pad><p className="mb-2 text-sm text-ink/60">{t('chatTheme')}</p><ThemeSwatches value={prefs.chatTheme} onChange={(v) => updatePrefs({ chatTheme: v })} /></Pad></Card>
      <Card><Pad>
        <p className="mb-2 text-sm text-ink/60">{t('wallpaper')}</p>
        <div className="flex gap-2">
          <button className="btn-ghost flex-1" disabled={busy} onClick={() => input.current?.click()}>{busy ? <Spinner size={16} /> : <Icon name="image" />} {t('uploadWallpaper')}</button>
          {prefs.wallpaperPath && <button className="btn-ghost text-red-400" onClick={async () => { await removePersonal(prefs.wallpaperPath); updatePrefs({ wallpaperPath: null }); }}><Icon name="trash" /></button>}
        </div>
        <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={async (e) => {
          const f = e.target.files?.[0]; e.target.value = ''; if (!f) return;
          setBusy(true);
          try { const c = await compressImage(f, 1600, 0.8); const path = await uploadPersonal(me.id, 'wallpaper', c.blob); await removePersonal(prefs.wallpaperPath); updatePrefs({ wallpaperPath: path }); }
          catch (err: any) { toast(err.message); } finally { setBusy(false); }
        }} />
        {prefs.wallpaperPath && <label className="mt-3 flex items-center gap-3 text-sm">{t('wallpaperOpacity')}<input type="range" min={0.05} max={1} step={0.05} value={prefs.wallpaperOpacity} onChange={(e) => updatePrefs({ wallpaperOpacity: Number(e.target.value) })} className="flex-1" /></label>}
        <Toggle checked={prefs.showWatermark} onChange={(v) => updatePrefs({ showWatermark: v })} label={t('watermark')} />
      </Pad></Card>
      <Card><Pad>
        <p className="mb-2 text-sm text-ink/60">{t('fontSize')}</p>
        <Segmented value={prefs.fontScale} onChange={(v) => updatePrefs({ fontScale: v })} options={[{ v: 0.9, label: 'A−' }, { v: 1, label: 'A' }, { v: 1.12, label: 'A+' }, { v: 1.25, label: 'A++' }]} />
      </Pad></Card>
    </>
  );
}

function Language() {
  const { lang, setLang } = useI18n(); const { updatePrefs } = useApp();
  return <Card><Pad><Segmented value={lang} onChange={(v) => { setLang(v); updatePrefs({ language: v }); }} options={[{ v: 'en', label: 'English' }, { v: 'ar', label: 'العربية' }]} /></Pad></Card>;
}

function Notifications() {
  const { t } = useI18n(); const toast = useToast();
  const { me, deviceId, prefs, updatePrefs } = useApp();
  const [status, setStatus] = useState<string>('…');
  const ringIn = useRef<HTMLInputElement>(null);
  useEffect(() => { pushStatus().then(setStatus); }, []);
  const n = prefs.notifications;
  return (
    <>
      <Card><Pad>
        <p className="py-2 text-sm">{status === 'enabled' ? t('notifEnabled') : status === 'denied' ? t('notifBlocked') : status === 'unsupported' ? t('notifUnsupported') : ''}</p>
        {isIOS() && !isStandalone() && <p className="mb-2 rounded-xl bg-accent/10 p-3 text-xs">{t('iosPushHint')}</p>}
        {status === 'off' && <button className="btn-accent mb-2 w-full" onClick={async () => { const r = await enablePush(me.id, deviceId); setStatus(r === 'enabled' ? 'enabled' : r === 'denied' ? 'denied' : 'off'); if (r === 'error') toast('Error'); }}>{t('enableNotifications')}</button>}
        {status === 'enabled' && <button className="btn-ghost mb-2 w-full" onClick={async () => { await disablePush(); setStatus('off'); }}>{t('off')}</button>}
        <Toggle checked={n.muted} onChange={(v) => updatePrefs({ notifications: { ...n, muted: v } })} label={t('muteNotifications')} />
        <Toggle checked={n.showKindInPush} onChange={(v) => updatePrefs({ notifications: { ...n, showKindInPush: v } })} label={t('showKindInPush')} />
      </Pad></Card>
      <Card><Pad>
        <p className="mb-2 text-sm text-ink/60">{t('messageSound')}</p>
        <Segmented value={n.messageSound} onChange={(v: MessageSound) => { updatePrefs({ notifications: { ...n, messageSound: v } }); playMessageSound(v); }}
          options={[{ v: 'chime', label: 'Chime' }, { v: 'soft', label: 'Soft' }, { v: 'pop', label: 'Pop' }, { v: 'none', label: t('off') }]} />
        <p className="mb-2 mt-4 text-sm text-ink/60">{t('ringtone')}</p>
        <Segmented value={n.ringtone} onChange={(v: Ringtone) => { updatePrefs({ notifications: { ...n, ringtone: v } }); void startRingtone(v); setTimeout(stopRingtone, 2500); }}
          options={[{ v: 'heartbeat', label: '♥' }, { v: 'classic', label: 'Classic' }, { v: 'melody', label: 'Melody' }, { v: 'custom', label: '♪ …' }, { v: 'none', label: t('off') }]} />
        {n.ringtone === 'custom' && <button className="btn-ghost mt-2 w-full text-sm" onClick={() => ringIn.current?.click()}>♪ {t('add')}</button>}
        <input ref={ringIn} type="file" accept="audio/*" hidden onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; try { await setCustomRingtone(f); toast(t('done')); } catch { toast(t('fileTypeNotAllowed')); } }} />
        <p className="mt-3 text-xs text-ink/50">{t('soundsNote')}</p>
      </Pad></Card>
    </>
  );
}

function Security() {
  const { t } = useI18n();
  const { myKey, partnerKey, keyVerified, keyChanged, markVerified } = useApp();
  return (
    <Card><Pad>
      <div className="flex items-center gap-2 py-2 text-accent"><Icon name="shield" /><span className="font-medium">{t('encryption')}</span></div>
      <p className="mb-3 text-sm text-ink/65">{t('aboutText')}</p>
      {partnerKey ? <>
        <p className="mb-1 text-sm text-ink/60">{t('safetyNumber')}</p>
        <p className="mb-2 rounded-2xl bg-bg/50 p-4 text-center font-mono text-lg tracking-wider" dir="ltr">{safetyNumber(myKey.public_key, partnerKey)}</p>
        <p className="mb-3 text-xs text-ink/55">{t('verifyHint')}</p>
        {keyChanged && <p className="mb-3 text-sm text-red-400">{t('keyChanged')}</p>}
        {keyVerified ? <p className="flex items-center gap-2 text-emerald-400"><Icon name="check" /> {t('verified')}</p>
          : <button className="btn-accent w-full" onClick={markVerified}>{t('markVerified')}</button>}
      </> : <p className="text-sm">{t('waitingPartnerKeys')}</p>}
    </Pad></Card>
  );
}

function Lock() {
  const { t } = useI18n(); const toast = useToast();
  const { me } = useApp();
  const [s, setS] = useState<LockSettings>(getLockSettings());
  const [bioOk, setBioOk] = useState(false);
  const [pinLen, setPinLen] = useState<4 | 6>(s.pinLength ?? 4);
  const [p1, setP1] = useState(''); const [p2, setP2] = useState('');
  const [editing, setEditing] = useState(false);
  useEffect(() => { biometricsAvailable().then(setBioOk); }, []);
  const save = (n: LockSettings) => { saveLockSettings(n); setS(n); };
  return (
    <>
      <Card><Pad>
        <p className="py-2 font-medium">{t('appPin')}</p>
        {!editing ? (
          <div className="flex gap-2 pb-2">
            <button className="btn-accent flex-1" onClick={() => setEditing(true)}>{s.pinHash ? t('changePin') : t('setPin')}</button>
            {s.pinHash && <button className="btn-ghost text-red-400" onClick={() => save({ ...s, pinHash: undefined })}>{t('removePin')}</button>}
          </div>
        ) : (
          <div className="space-y-2 pb-2">
            <Segmented value={pinLen} onChange={setPinLen} options={[{ v: 4, label: '4' }, { v: 6, label: '6' }]} />
            <input className="input" inputMode="numeric" type="password" maxLength={pinLen} placeholder={t('enterPin')} value={p1} onChange={(e) => setP1(e.target.value.replace(/\D/g, ''))} dir="ltr" />
            <input className="input" inputMode="numeric" type="password" maxLength={pinLen} placeholder={t('confirmPin')} value={p2} onChange={(e) => setP2(e.target.value.replace(/\D/g, ''))} dir="ltr" />
            <button className="btn-accent w-full" onClick={async () => {
              if (p1.length !== pinLen || p1 !== p2) { toast(t('wrongPin')); return; }
              save({ ...s, pinHash: await hashPin(p1), pinLength: pinLen }); setEditing(false); setP1(''); setP2(''); toast(t('done'));
            }}>{t('save')}</button>
          </div>
        )}
      </Pad></Card>
      <Card><Pad>
        <Toggle label={t('biometrics')} hint={bioOk ? undefined : t('biometricsUnsupported')} disabled={!bioOk} checked={!!s.bioCredId}
          onChange={async (v) => {
            if (!v) { save({ ...s, bioCredId: undefined }); return; }
            try { const id = await registerBiometrics(me.id, me.username); save({ ...s, bioCredId: id }); } catch (e: any) { toast(e.message ?? 'Error'); }
          }} />
      </Pad></Card>
      <Card><Pad>
        <p className="mb-2 text-sm text-ink/60">{t('autoLock')}</p>
        <Segmented value={s.autoLockMin} onChange={(v) => save({ ...s, autoLockMin: v })}
          options={[{ v: 0, label: t('immediately') }, { v: 1, label: `1 ${t('minutes')}` }, { v: 5, label: `5 ${t('minutes')}` }, { v: 15, label: `15 ${t('minutes')}` }, { v: -1, label: t('never') }]} />
      </Pad></Card>
    </>
  );
}

interface Device { id: string; label: string; user_agent: string; created_at: string; last_active_at: string; revoked_at: string | null; }
function Devices() {
  const { t, locale } = useI18n(); const toast = useToast();
  const { deviceId } = useApp();
  const [list, setList] = useState<Device[] | null>(null);
  const load = () => supabase.from('device_sessions').select('*').is('revoked_at', null).order('last_active_at', { ascending: false }).then(({ data }) => setList((data ?? []) as Device[]));
  useEffect(() => { void load(); }, []);
  if (!list) return <div className="flex justify-center p-6"><Spinner /></div>;
  return (
    <Card>
      {list.map((d) => (
        <div key={d.id} className="flex items-center gap-3 border-b border-ink/5 px-4 py-3 last:border-0">
          <Icon name="devices" className="text-accent" />
          <div className="min-w-0 flex-1">
            <div className="font-medium">{d.label}{d.id === deviceId && <span className="ms-2 rounded-full bg-accent/20 px-2 text-xs text-accent">{t('thisDevice')}</span>}</div>
            <div className="truncate text-xs text-ink/50">{t('lastActive')}: {formatShort(d.last_active_at, locale, t)}</div>
          </div>
          {d.id !== deviceId && <button className="btn-ghost px-3 py-1.5 text-xs text-red-400" onClick={async () => {
            if (!confirm(`${t('revoke')}?`)) return;
            const { error } = await supabase.rpc('revoke_device', { p_device_id: d.id });
            if (error) toast(error.message); else void load();
          }}>{t('revoke')}</button>}
        </div>
      ))}
    </Card>
  );
}

function Disappearing() {
  const { t } = useI18n(); const toast = useToast();
  const { conversationId, disappearSeconds } = useApp();
  const opts = [0, 3600, 86400, 604800, 7776000];
  return (
    <Card><Pad>
      <p className="mb-3 text-sm text-ink/65">{t('disappearingNote')}</p>
      <div className="space-y-1">
        {opts.map((o) => (
          <button key={o} onClick={async () => { const { error } = await supabase.rpc('set_disappearing', { p_conversation_id: conversationId, p_seconds: o || null }); if (error) toast(error.message); }}
            className={`flex w-full items-center justify-between rounded-2xl px-4 py-3 ${((disappearSeconds ?? 0) === o) ? 'bg-accent/20 text-accent' : 'bg-bg/40'}`}>
            <span>{o === 0 ? t('off') : fmtDisappear(o)}</span>{(disappearSeconds ?? 0) === o && <Icon name="check" />}
          </button>
        ))}
      </div>
    </Pad></Card>
  );
}

function Storage() {
  const { t } = useI18n();
  const [rows, setRows] = useState<{ category: string; bytes: number; files: number }[] | null>(null);
  useEffect(() => { supabase.rpc('storage_usage').then(({ data }) => setRows((data ?? []) as any)); }, []);
  if (!rows) return <div className="flex justify-center p-6"><Spinner /></div>;
  const total = rows.reduce((a, r) => a + Number(r.bytes), 0);
  const quota = LIMITS.storageQuotaMB * 1048576;
  const pct = Math.min(100, (total / quota) * 100);
  return (
    <Card><Pad>
      <p className="py-2 text-sm text-ink/60">{t('storageUsed')}</p>
      <p className="font-display text-3xl font-semibold">{humanSize(total)} <span className="text-base text-ink/50">/ {humanSize(quota)}</span></p>
      <div className="my-3 h-2.5 overflow-hidden rounded-full bg-bg/60"><div className={`h-full rounded-full ${pct > 80 ? 'bg-red-400' : 'bg-accent'}`} style={{ width: `${pct}%` }} /></div>
      {pct > 80 && <p className="mb-2 text-sm text-red-400">{t('storageWarning')}</p>}
      {rows.map((r) => <div key={r.category} className="flex justify-between border-t border-ink/5 py-2 text-sm"><span className="capitalize">{r.category}</span><span className="text-ink/60">{r.files} · {humanSize(Number(r.bytes))}</span></div>)}
      <p className="mt-2 text-xs text-ink/45">{t('storageLimit')}: {humanSize(quota)}</p>
    </Pad></Card>
  );
}

function About() {
  const { t } = useI18n();
  return (
    <div className="flex flex-col items-center gap-3 py-8 text-center">
      <Logo size={64} />
      <p className="font-display text-xl italic text-ink/70">{t('slogan')}</p>
      <p className="max-w-sm text-sm text-ink/60">{t('aboutText')}</p>
      <p className="text-xs text-ink/45">{t('version')} {APP_VERSION}</p>
      {!isStandalone() && <p className="max-w-sm rounded-2xl bg-surface p-4 text-sm">{isIOS() ? t('iosPushHint') : t('installHint')}</p>}
      <p className="mt-6 font-display text-lg text-accent">{t('designedBy')}</p>
    </div>
  );
}
