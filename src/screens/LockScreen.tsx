import { useEffect, useState } from 'react';
import { Icon } from '../components/Icon';
import { Logo } from '../components/ui';
import { useI18n } from '../i18n';
import { getLockSettings, pinBackoffMs, recordPinResult, verifyBiometrics, verifyPin } from '../lib/lock';

export function LockScreen({ onUnlock }: { onUnlock: () => void }) {
  const { t } = useI18n();
  const s = getLockSettings();
  const len = s.pinLength ?? 4;
  const [pin, setPin] = useState('');
  const [err, setErr] = useState(false);
  const [wait, setWait] = useState(pinBackoffMs());

  const bio = async () => { if (s.bioCredId && (await verifyBiometrics(s.bioCredId))) { recordPinResult(true); onUnlock(); } };
  useEffect(() => { if (s.bioCredId) void bio(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (wait <= 0) return; const i = setInterval(() => setWait(pinBackoffMs()), 1000); return () => clearInterval(i); }, [wait]);

  useEffect(() => {
    if (pin.length !== len || !s.pinHash) return;
    verifyPin(pin, s.pinHash).then((ok) => {
      recordPinResult(ok);
      if (ok) onUnlock(); else { setErr(true); setPin(''); setWait(pinBackoffMs()); if ('vibrate' in navigator) navigator.vibrate?.(200); }
    });
  }, [pin]); // eslint-disable-line react-hooks/exhaustive-deps

  const press = (d: string) => { if (wait > 0) return; setErr(false); setPin((p) => (p.length < len ? p + d : p)); };

  return (
    <div className="app-h fixed inset-0 z-[90] flex flex-col items-center justify-center gap-6 bg-bg pt-safe pb-safe">
      <Logo size={48} />
      {s.pinHash && <>
        <p className={err ? 'text-red-400' : 'text-ink/70'}>{err ? t('wrongPin') : wait > 0 ? `${Math.ceil(wait / 1000)}s` : t('enterPin')}</p>
        <div className="flex gap-3" dir="ltr">{Array.from({ length: len }).map((_, i) => <span key={i} className={`h-3.5 w-3.5 rounded-full border border-accent ${i < pin.length ? 'bg-accent' : ''}`} />)}</div>
        <div className="grid grid-cols-3 gap-4" dir="ltr">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => <button key={d} className="h-16 w-16 rounded-full bg-surface text-2xl active:bg-accent/30" onClick={() => press(d)}>{d}</button>)}
          <button className="h-16 w-16 rounded-full text-accent" onClick={bio} aria-label={t('useBiometrics')} disabled={!s.bioCredId}>{s.bioCredId && <Icon name="eye" size={26} />}</button>
          <button className="h-16 w-16 rounded-full bg-surface text-2xl active:bg-accent/30" onClick={() => press('0')}>0</button>
          <button className="h-16 w-16 rounded-full text-ink/60" onClick={() => setPin((p) => p.slice(0, -1))} aria-label="delete"><Icon name="back" /></button>
        </div>
      </>}
      {!s.pinHash && s.bioCredId && <button className="btn-accent" onClick={bio}><Icon name="lock" /> {t('useBiometrics')}</button>}
    </div>
  );
}
