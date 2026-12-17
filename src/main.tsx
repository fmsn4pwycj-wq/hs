import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import './styles/index.css';

// Keep the layout height equal to the *visible* viewport so the on-screen keyboard
// (notably on iOS Safari) never covers the message composer.
const vv = window.visualViewport;
const setH = () => {
  // Only shrink the layout while the on-screen keyboard is open; otherwise use the full screen (100dvh).
  const keyboardOpen = vv && window.innerHeight - vv.height > 120;
  if (keyboardOpen) document.documentElement.style.setProperty('--app-h', `${vv!.height}px`);
  else document.documentElement.style.removeProperty('--app-h');
  if (vv && vv.offsetTop > 0) window.scrollTo(0, 0);
};
setH();
vv?.addEventListener('resize', setH);
vv?.addEventListener('scroll', setH);
window.addEventListener('orientationchange', () => setTimeout(setH, 300));

export const updateSW = registerSW({
  immediate: true,
  onNeedRefresh() { updateSW(true); },
  onRegisteredSW(_url, reg) { if (reg) setInterval(() => reg.update().catch(() => {}), 30 * 60 * 1000); },
});
// Reload once when a new service worker takes control (new version deployed).
// If this page was already controlled by an older version, reload as soon as the new one takes over.
const hadController = !!navigator.serviceWorker?.controller;
let reloading = false;
navigator.serviceWorker?.addEventListener('controllerchange', () => { if (hadController && !reloading) { reloading = true; location.reload(); } });
// Check for a new version whenever the app comes back to the foreground.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') navigator.serviceWorker?.getRegistration().then((r) => r?.update()).catch(() => {});
});

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
