import { useState, type FormEvent } from 'react';
import { Icon } from '../components/Icon';
import { Logo, Spinner } from '../components/ui';
import { useI18n } from '../i18n';
import { createIdentity, storeIdentityOnDevice, unlockIdentity, type Identity, type KeyRecord } from '../lib/crypto';
import { supabase } from '../lib/supabase';

/** Create (first device) or unlock (new device) the user's end-to-end encryption identity. */
export function KeySetup({ userId, existing, onReady, onLogout }: { userId: string; existing: KeyRecord | null; onReady: (id: Identity, rec: KeyRecord) => void; onLogout: () => void }) {
  const { t } = useI18n();
  const [mode, setMode] = useState<'create' | 'unlock'>(existing ? 'unlock' : 'create');
  const [p1, setP1] = useState('');
  const [p2, setP2] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr(null);
    if (mode === 'create') {
      if (p1.length < 10) return setErr(t('passphraseShort'));
      if (p1 !== p2) return setErr(t('passphraseMismatch'));
    }
    setBusy(true);
    await new Promise((r) => setTimeout(r, 30)); // let the spinner paint before Argon2id runs
    try {
      if (mode === 'unlock' && existing) {
        const id = await unlockIdentity(existing, p1);
        await storeIdentityOnDevice(userId, id);
        onReady(id, existing);
      } else {
        const { identity, record } = await createIdentity(p1);
        const row = { user_id: userId, ...record, updated_at: new Date().toISOString(), key_version: (existing ? 2 : 1) };
        const { error } = existing ? await supabase.from('user_keys').update(row).eq('user_id', userId) : await supabase.from('user_keys').insert(row);
        if (error) throw error;
        await storeIdentityOnDevice(userId, identity);
        onReady(identity, record);
      }
    } catch (e: any) {
      setErr(e?.message === 'WRONG_PASSPHRASE' ? t('wrongPassphrase') : (e?.message ?? 'Error'));
    } finally { setBusy(false); }
  };

  return (
    <div className="app-h scroll-y flex flex-col items-center justify-center px-6 pt-safe pb-safe">
      <Logo size={48} />
      <div className="mt-6 flex items-center gap-2 text-accent"><Icon name="shield" /><span className="font-medium">{t('encryption')}</span></div>
      <h1 className="mt-3 text-center font-display text-2xl font-semibold">{mode === 'create' ? t('e2eSetupTitle') : t('e2eUnlockTitle')}</h1>
      <p className="mt-2 max-w-sm text-center text-sm text-ink/65">{mode === 'create' ? t('e2eSetupBody') : t('e2eUnlockBody')}</p>
      <form onSubmit={submit} className="mt-6 w-full max-w-sm space-y-3">
        <input className="input" type="password" autoComplete="new-password" placeholder={t('passphrase')} value={p1} onChange={(e) => setP1(e.target.value)} dir="ltr" />
        {mode === 'create' && <input className="input" type="password" autoComplete="new-password" placeholder={t('confirmPassphrase')} value={p2} onChange={(e) => setP2(e.target.value)} dir="ltr" />}
        {err && <p className="text-center text-sm text-red-400">{err}</p>}
        <button className="btn-accent w-full" disabled={busy}>{busy ? <><Spinner size={16} /> {t('deriving')}</> : mode === 'create' ? t('save') : t('unlock')}</button>
      </form>
      {mode === 'unlock' && (
        <button className="mt-6 text-xs text-ink/50 underline" onClick={() => { if (confirm(t('resetKeysWarning'))) { setMode('create'); setP1(''); setP2(''); } }}>{t('forgotPassphrase')}</button>
      )}
      <button className="mt-4 text-sm text-ink/60" onClick={onLogout}>{t('logout')}</button>
    </div>
  );
}
