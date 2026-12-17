/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        bg: 'rgb(var(--c-bg) / <alpha-value>)',
        surface: 'rgb(var(--c-surface) / <alpha-value>)',
        accent: 'rgb(var(--c-accent) / <alpha-value>)',
        bubble: 'rgb(var(--c-bubble) / <alpha-value>)',
        ink: 'rgb(var(--c-text) / <alpha-value>)',
        heart: '#D7263D',
      },
      fontFamily: {
        display: ['"Cormorant Garamond"', '"Noto Naskh Arabic"', 'serif'],
        body: ['"Inter"', '"Noto Sans Arabic"', 'system-ui', 'sans-serif'],
      },
      boxShadow: { soft: '0 6px 24px -8px rgb(0 0 0 / 0.35)' },
      keyframes: {
        beat: { '0%,100%': { transform: 'scale(1)' }, '15%': { transform: 'scale(1.18)' }, '30%': { transform: 'scale(1)' }, '45%': { transform: 'scale(1.12)' } },
        fadeUp: { from: { opacity: '0', transform: 'translateY(8px)' }, to: { opacity: '1', transform: 'none' } },
        floatHeart: { '0%': { opacity: '0', transform: 'translateY(0) scale(.6)' }, '20%': { opacity: '1' }, '100%': { opacity: '0', transform: 'translateY(-60px) scale(1.1)' } },
      },
      animation: {
        beat: 'beat 1.4s ease-in-out infinite',
        fadeUp: 'fadeUp .28s ease-out both',
        floatHeart: 'floatHeart 1.2s ease-out forwards',
      },
    },
  },
  plugins: [],
};
