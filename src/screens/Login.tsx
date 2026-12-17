import { useState, type FormEvent } from 'react';
import { Logo, Spinner } from '../components/ui';
import { useI18n } from '../i18n';
import { supabase, usernameToEmail } from '../lib/supabase';

export function Login({ notice }: { notice?: string | null }) {
  const { t, lang, setLang } = useI18n();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(notice ?? null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!/^[a-zA-Z0-9_.@-]{3,80}$/.test(username.trim()) || password.length < 1) { setErr(t('invalidLogin')); return; }
    setBusy(true); setErr(null);
    const { error } = await supabase.auth.signInWithPassword({ email: usernameToEmail(username), password });
    setBusy(false);
    if (error) setErr(error.status === 429 ? error.message : t('invalidLogin'));
  };

  return (
    <div className="app-h flex flex-col items-center justify-center px-6 pt-safe pb-safe">
      <button className="absolute end-4 top-[max(1rem,env(safe-area-inset-top))] text-sm text-ink/60" onClick={() => setLang(lang === 'en' ? 'ar' : 'en')}>{lang === 'en' ? 'العربية' : 'English'}</button>
      <Logo size={64} />
      <p className="mt-3 font-display text-xl italic text-ink/70">{t('slogan')}</p>
      <form onSubmit={submit} className="mt-10 w-full max-w-sm space-y-3 animate-fadeUp">
        <input className="input" autoComplete="username" autoCapitalize="none" spellCheck={false} placeholder={t('username')} value={username} onChange={(e) => setUsername(e.target.value)} dir="ltr" />
        <input className="input" type="password" autoComplete="current-password" placeholder={t('password')} value={password} onChange={(e) => setPassword(e.target.value)} dir="ltr" />
        {err && <p className="text-center text-sm text-red-400" role="alert">{err}</p>}
        <button className="btn-accent w-full" disabled={busy}>{busy ? <><Spinner size={16} /> {t('signingIn')}</> : t('signIn')}</button>
      </form>
      <p className="absolute bottom-[max(1.5rem,env(safe-area-inset-bottom))] text-xs text-ink/40">{t('designedBy')}</p>
    </div>
  );
}
