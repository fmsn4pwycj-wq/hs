import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App';
import './styles/index.css';

// Keep the layout height equal to the *visible* viewport so the on-screen keyboard
// (notably on iOS Safari) never covers the message composer.
const vv = window.visualViewport;
const setH = () => {
  document.documentElement.style.setProperty('--app-h', `${vv ? vv.height : window.innerHeight}px`);
  if (vv && vv.offsetTop > 0) window.scrollTo(0, 0);
};
setH();
vv?.addEventListener('resize', setH);
vv?.addEventListener('scroll', setH);
window.addEventListener('orientationchange', () => setTimeout(setH, 300));

export const updateSW = registerSW({
  onNeedRefresh() { window.dispatchEvent(new CustomEvent('hs:update')); },
});

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
