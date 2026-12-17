// In-app sounds are synthesized with Web Audio (no audio assets, no network).
// A custom ringtone can be chosen from a local file; it is stored on this device only.
import { idbGet, idbSet } from './idb';

export type MessageSound = 'chime' | 'soft' | 'pop' | 'none';
export type Ringtone = 'heartbeat' | 'classic' | 'melody' | 'custom' | 'none';

let ctx: AudioContext | null = null;
const ac = () => (ctx ??= new (window.AudioContext || (window as any).webkitAudioContext)());

/** Must be called from a user gesture once (iOS) so later sounds may play. */
export function unlockAudio() { try { const c = ac(); if (c.state === 'suspended') c.resume(); } catch { /* ignore */ } }

function tone(freq: number, start: number, dur: number, gain = 0.15, type: OscillatorType = 'sine') {
  const c = ac(); const o = c.createOscillator(); const g = c.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(0, c.currentTime + start);
  g.gain.linearRampToValueAtTime(gain, c.currentTime + start + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, c.currentTime + start + dur);
  o.connect(g).connect(c.destination); o.start(c.currentTime + start); o.stop(c.currentTime + start + dur + 0.05);
}

export function playMessageSound(s: MessageSound) {
  try {
    if (s === 'none') return;
    if (s === 'chime') { tone(880, 0, 0.25); tone(1318.5, 0.09, 0.35); }
    if (s === 'soft') { tone(523.25, 0, 0.4, 0.12, 'triangle'); }
    if (s === 'pop') { tone(660, 0, 0.08, 0.2, 'square'); }
  } catch { /* ignore */ }
}

let ringTimer: number | null = null;
let customEl: HTMLAudioElement | null = null;

function ringOnce(r: Ringtone) {
  if (r === 'heartbeat') { tone(70, 0, 0.18, 0.5); tone(65, 0.22, 0.2, 0.4); tone(880, 0, 0.12, 0.05); }
  if (r === 'classic') { for (let i = 0; i < 8; i++) { tone(440, i * 0.1, 0.09, 0.1, 'square'); tone(480, i * 0.1, 0.09, 0.1, 'square'); } }
  if (r === 'melody') { [659.25, 783.99, 987.77, 783.99].forEach((f, i) => tone(f, i * 0.18, 0.3, 0.13, 'triangle')); }
}

export async function startRingtone(r: Ringtone) {
  stopRingtone();
  if (r === 'none') return;
  if (r === 'custom') {
    const blob = await idbGet<Blob>('ringtone:custom');
    if (blob) { customEl = new Audio(URL.createObjectURL(blob)); customEl.loop = true; customEl.play().catch(() => {}); return; }
    r = 'heartbeat';
  }
  try { ringOnce(r); ringTimer = window.setInterval(() => ringOnce(r), 2200); } catch { /* ignore */ }
  if ('vibrate' in navigator) navigator.vibrate?.([300, 200, 300]);
}

export function startRingback() {
  stopRingtone();
  const once = () => { try { tone(425, 0, 1.0, 0.06); } catch { /* */ } };
  once(); ringTimer = window.setInterval(once, 3000);
}

export function stopRingtone() {
  if (ringTimer) { clearInterval(ringTimer); ringTimer = null; }
  if (customEl) { customEl.pause(); URL.revokeObjectURL(customEl.src); customEl = null; }
}

export async function setCustomRingtone(file: File) {
  if (!file.type.startsWith('audio/') || file.size > 3 * 1048576) throw new Error('fileTypeNotAllowed');
  await idbSet('ringtone:custom', file);
}
