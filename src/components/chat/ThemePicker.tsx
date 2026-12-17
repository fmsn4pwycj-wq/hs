import { useNavigate } from 'react-router-dom';
import { Sheet } from '../ui';
import { useI18n } from '../../i18n';
import { useApp } from '../../lib/app';
import { THEMES, type ThemeId } from '../../lib/themes';
import type { StringKey } from '../../i18n/strings';

const NAMES: Record<ThemeId, StringKey> = { gold: 'themeGold', cream: 'themeCream', navy: 'themeNavy', burgundy: 'themeBurgundy' };

export function ThemeSwatches({ value, onChange }: { value: ThemeId; onChange: (t: ThemeId) => void }) {
  const { t } = useI18n();
  return (
    <div className="grid grid-cols-4 gap-2">
      {(Object.keys(THEMES) as ThemeId[]).map((id) => {
        const th = THEMES[id];
        return (
          <button key={id} onClick={() => onChange(id)} className={`flex flex-col items-center gap-1.5 rounded-2xl p-2 transition ${value === id ? 'ring-2 ring-accent' : ''}`}>
            <span className="relative h-14 w-14 overflow-hidden rounded-2xl shadow-soft" style={{ background: th.bg }}>
              <span className="absolute bottom-2 start-2 h-3 w-7 rounded-full" style={{ background: th.surface }} />
              <span className="absolute end-2 top-2 h-3 w-7 rounded-full" style={{ background: th.bubble }} />
              <span className="absolute bottom-2 end-2 h-3 w-3 rounded-full" style={{ background: th.accent }} />
            </span>
            <span className="text-center text-[10.5px] leading-tight">{t(NAMES[id])}</span>
          </button>
        );
      })}
    </div>
  );
}

export function ThemePicker({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const nav = useNavigate();
  const { prefs, updatePrefs } = useApp();
  return (
    <Sheet open={open} onClose={onClose} title={t('themes')}>
      <p className="mb-2 text-sm text-ink/60">{t('chatTheme')}</p>
      <ThemeSwatches value={prefs.chatTheme} onChange={(v) => updatePrefs({ chatTheme: v })} />
      <p className="mb-2 mt-4 text-sm text-ink/60">{t('appTheme')}</p>
      <ThemeSwatches value={prefs.appTheme} onChange={(v) => updatePrefs({ appTheme: v })} />
      {prefs.wallpaperPath && (
        <label className="mt-4 flex items-center gap-3 text-sm">{t('wallpaperOpacity')}
          <input type="range" min={0.05} max={1} step={0.05} value={prefs.wallpaperOpacity} onChange={(e) => updatePrefs({ wallpaperOpacity: Number(e.target.value) })} className="flex-1 accent-[rgb(var(--c-accent))]" />
        </label>
      )}
      <button className="btn-ghost mt-4 w-full" onClick={() => { onClose(); nav('/settings/appearance'); }}>{t('wallpaper')} · {t('fontSize')}</button>
    </Sheet>
  );
}
