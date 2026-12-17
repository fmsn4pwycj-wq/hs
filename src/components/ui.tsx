import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Heart, Icon } from './Icon';
import { getPersonalUrl } from '../lib/media';

export function Logo({ size = 40, className = '' }: { size?: number; className?: string }) {
  return (
    <div className={`flex items-center gap-1 font-display font-semibold text-accent ${className}`} style={{ fontSize: size, lineHeight: 1 }} dir="ltr" aria-label="H♥S">
      <span>H</span><Heart size={size * 0.62} className="animate-beat" /><span>S</span>
    </div>
  );
}

export function Splash({ subtitle }: { subtitle: string }) {
  return (
    <div className="app-h flex flex-col items-center justify-center gap-6 bg-bg px-8 text-center">
      <div className="relative">
        <div className="absolute inset-0 -z-10 blur-3xl opacity-40" style={{ background: 'radial-gradient(circle, #D7263D55, transparent 70%)' }} />
        <Logo size={72} />
      </div>
      <p className="font-display text-2xl italic text-ink/80 animate-fadeUp">{subtitle}</p>
      <p className="absolute bottom-[max(2rem,env(safe-area-inset-bottom))] text-xs tracking-wide text-ink/45">Designed by Saleh Baraa Mahasna</p>
    </div>
  );
}

export function Avatar({ path, name, size = 48, online }: { path?: string | null; name: string; size?: number; online?: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => { let on = true; setUrl(null); if (path) getPersonalUrl(path).then((u) => on && setUrl(u)).catch(() => {}); return () => { on = false; }; }, [path]);
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      {url ? <img src={url} alt="" className="h-full w-full rounded-full object-cover ring-2 ring-accent/40" />
        : <div className="flex h-full w-full items-center justify-center rounded-full bg-accent/20 font-display text-accent ring-2 ring-accent/30" style={{ fontSize: size * 0.42 }}>{(name || '♥').slice(0, 1).toUpperCase()}</div>}
      {online && <span className="absolute bottom-0 end-0 h-3.5 w-3.5 rounded-full border-2 border-bg bg-emerald-400" />}
    </div>
  );
}

export function Sheet({ open, onClose, children, title }: { open: boolean; onClose: () => void; children: ReactNode; title?: string }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 animate-fadeUp sm:items-center" onClick={onClose}>
      <div className="max-h-[85dvh] w-full max-w-lg overflow-y-auto rounded-t-3xl bg-surface p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-soft sm:rounded-3xl" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal>
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-ink/20 sm:hidden" />
        {title && <h3 className="mb-3 font-display text-xl font-semibold text-accent">{title}</h3>}
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function Toggle({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  return (
    <label className={`flex items-center justify-between gap-4 py-3 ${disabled ? 'opacity-50' : ''}`}>
      <span><span className="block">{label}</span>{hint && <span className="block text-xs text-ink/55">{hint}</span>}</span>
      <button type="button" role="switch" aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)}
        className={`relative h-7 w-12 shrink-0 rounded-full transition ${checked ? 'bg-accent' : 'bg-ink/20'}`}>
        <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-all ${checked ? 'start-6' : 'start-1'}`} />
      </button>
    </label>
  );
}

export function Segmented<T extends string | number>({ value, options, onChange }: { value: T; options: { v: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap gap-1 rounded-2xl bg-bg/60 p-1">
      {options.map((o) => (
        <button key={String(o.v)} type="button" onClick={() => onChange(o.v)}
          className={`flex-1 rounded-xl px-3 py-2 text-sm transition ${o.v === value ? 'bg-accent text-bg shadow-soft' : 'text-ink/75'}`}>{o.label}</button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- toasts
const ToastCtx = createContext<(msg: string) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<{ id: number; msg: string }[]>([]);
  const push = useCallback((msg: string) => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, msg }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), 3200);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 top-[max(1rem,env(safe-area-inset-top))] z-[80] flex flex-col items-center gap-2 px-4">
        {items.map((i) => <div key={i.id} className="glass animate-fadeUp rounded-full px-4 py-2 text-sm shadow-soft">{i.msg}</div>)}
      </div>
    </ToastCtx.Provider>
  );
}

export function FloatingHearts({ trigger }: { trigger: number }) {
  const [hearts, setHearts] = useState<number[]>([]);
  useEffect(() => {
    if (!trigger) return;
    const id = trigger; setHearts((h) => [...h, id]);
    const t = setTimeout(() => setHearts((h) => h.filter((x) => x !== id)), 1300);
    return () => clearTimeout(t);
  }, [trigger]);
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      {hearts.map((h) => <div key={h} className="absolute bottom-24 animate-floatHeart" style={{ insetInlineEnd: `${20 + (h % 40)}px` }}><Heart size={22} /></div>)}
    </div>
  );
}

export function Row({ icon, label, value, onClick, danger }: { icon?: Parameters<typeof Icon>[0]['name']; label: string; value?: ReactNode; onClick?: () => void; danger?: boolean }) {
  return (
    <button type="button" onClick={onClick} className={`flex w-full items-center gap-3 px-4 py-3.5 text-start transition active:bg-ink/5 ${danger ? 'text-red-400' : ''}`}>
      {icon && <Icon name={icon} className={danger ? '' : 'text-accent'} />}
      <span className="flex-1">{label}</span>
      {value !== undefined && <span className="text-sm text-ink/55">{value}</span>}
      {onClick && <Icon name="chevron" size={18} className="flip-rtl text-ink/35" />}
    </button>
  );
}

export function Spinner({ size = 20 }: { size?: number }) {
  return <span className="inline-block animate-spin rounded-full border-2 border-accent/30 border-t-accent" style={{ width: size, height: size }} />;
}
