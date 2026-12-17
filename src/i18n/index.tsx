import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ar, en, type StringKey } from './strings';

export type Lang = 'en' | 'ar';
interface I18n { lang: Lang; dir: 'ltr' | 'rtl'; t: (k: StringKey) => string; setLang: (l: Lang) => void; locale: string; }

const Ctx = createContext<I18n>(null as unknown as I18n);

export function I18nProvider({ children, initial }: { children: ReactNode; initial?: Lang }) {
  const [lang, setLangState] = useState<Lang>(() => initial ?? ((localStorage.getItem('hs.lang') as Lang) || (navigator.language.startsWith('ar') ? 'ar' : 'en')));
  const dir = lang === 'ar' ? 'rtl' : 'ltr';
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = dir;
    localStorage.setItem('hs.lang', lang);
  }, [lang, dir]);
  const t = useCallback((k: StringKey) => (lang === 'ar' ? ar[k] : en[k]) ?? k, [lang]);
  const value = useMemo(() => ({ lang, dir, t, setLang: setLangState, locale: lang === 'ar' ? 'ar' : 'en' }), [lang, dir, t]) as I18n;
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useI18n = () => useContext(Ctx);

export function formatTime(d: Date | string, locale: string) {
  return new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(new Date(d));
}

export function formatDay(d: Date | string, locale: string, t: (k: StringKey) => string) {
  const date = new Date(d);
  const now = new Date();
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = (startOf(now) - startOf(date)) / 86400000;
  if (diff === 0) return t('today');
  if (diff === 1) return t('yesterday');
  return new Intl.DateTimeFormat(locale, { weekday: diff < 7 ? 'long' : undefined, day: 'numeric', month: 'long', year: date.getFullYear() !== now.getFullYear() ? 'numeric' : undefined }).format(date);
}

export function formatShort(d: Date | string, locale: string, t: (k: StringKey) => string) {
  const date = new Date(d);
  const diff = (Date.now() - date.getTime()) / 86400000;
  if (new Date().toDateString() === date.toDateString()) return formatTime(date, locale);
  if (diff < 2) return t('yesterday');
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' }).format(date);
}

export function formatDuration(sec: number) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + `:${String(r).padStart(2, '0')}`;
}
