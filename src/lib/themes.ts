export type ThemeId = 'gold' | 'cream' | 'navy' | 'burgundy';

export interface Theme { id: ThemeId; bg: string; surface: string; accent: string; bubble: string; text: string; dark: boolean; }

export const THEMES: Record<ThemeId, Theme> = {
  gold:     { id: 'gold',     bg: '#111113', surface: '#202024', accent: '#D6B36B', bubble: '#6D552E', text: '#F7F2E9', dark: true },
  cream:    { id: 'cream',    bg: '#F6EDDF', surface: '#E9DAC5', accent: '#946D47', bubble: '#B18B66', text: '#503C2B', dark: false },
  navy:     { id: 'navy',     bg: '#13152B', surface: '#252842', accent: '#AD99FA', bubble: '#6D55B3', text: '#F1EDFF', dark: true },
  burgundy: { id: 'burgundy', bg: '#FAEDF0', surface: '#EFD5DD', accent: '#963B59', bubble: '#963B59', text: '#63263E', dark: false },
};

const rgb = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return `${(n >> 16) & 255} ${(n >> 8) & 255} ${n & 255}`;
};

/** CSS variables for a theme; applied to :root (outer UI) or a chat container (inner theme). */
export function themeVars(id: ThemeId): Record<string, string> {
  const t = THEMES[id] ?? THEMES.gold;
  return {
    '--c-bg': rgb(t.bg), '--c-surface': rgb(t.surface), '--c-accent': rgb(t.accent),
    '--c-bubble': rgb(t.bubble), '--c-text': rgb(t.text),
  };
}

export function applyRootTheme(id: ThemeId) {
  const vars = themeVars(id);
  for (const [k, v] of Object.entries(vars)) document.documentElement.style.setProperty(k, v);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEMES[id].bg);
}

/** Text colour on top of own bubbles (light bubbles on dark themes etc.) */
export const OWN_BUBBLE_TEXT: Record<ThemeId, string> = { gold: '#F7F2E9', cream: '#FFFDF8', navy: '#F1EDFF', burgundy: '#FFF5F8' };
