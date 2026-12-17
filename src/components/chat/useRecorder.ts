import { useCallback, useRef, useState } from 'react';

const MIME_PREFS = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/aac'];

/** iOS 17+: tell Safari what the audio is for, so playback uses the loud speaker, not the earpiece. */
export function setAudioSession(type: 'play-and-record' | 'playback' | 'auto') {
  try { const s = (navigator as any).audioSession; if (s && s.type !== type) s.type = type; } catch { /* unsupported */ }
}

export interface Recording { blob: Blob; dur: number; wave: number[]; url: string; }

/** Microphone recording with live level sampling for the animated waveform. */
export function useRecorder() {
  const [state, setState] = useState<'idle' | 'recording' | 'stopped'>('idle');
  const [elapsed, setElapsed] = useState(0);
  const [levels, setLevels] = useState<number[]>([]);
  const rec = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const stream = useRef<MediaStream | null>(null);
  const ctx = useRef<AudioContext | null>(null);
  const timer = useRef<number>();
  const startedAt = useRef(0);
  const samples = useRef<number[]>([]);
  const result = useRef<Recording | null>(null);

  const cleanupStream = () => {
    clearInterval(timer.current);
    stream.current?.getTracks().forEach((t) => t.stop()); stream.current = null;
    ctx.current?.close().catch(() => {}); ctx.current = null;
    setAudioSession('playback');
  };

  const start = useCallback(async () => {
    setAudioSession('play-and-record');
    // Echo cancellation makes voice notes sound distant/metallic on iPhone; it is only needed for calls.
    const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true, channelCount: 1, sampleRate: 48000 } });
    stream.current = s;
    const mime = MIME_PREFS.find((m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) ?? '';
    const r = new MediaRecorder(s, { ...(mime ? { mimeType: mime } : {}), audioBitsPerSecond: 64000 });
    chunks.current = []; samples.current = []; result.current = null;
    r.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
    r.start(250);
    rec.current = r;
    const AC = window.AudioContext || (window as any).webkitAudioContext;
    const ac = new AC(); ctx.current = ac;
    const an = ac.createAnalyser(); an.fftSize = 512;
    ac.createMediaStreamSource(s).connect(an);
    const buf = new Uint8Array(an.fftSize);
    startedAt.current = Date.now();
    setState('recording'); setElapsed(0); setLevels([]);
    timer.current = window.setInterval(() => {
      an.getByteTimeDomainData(buf);
      let sum = 0; for (const v of buf) sum += ((v - 128) / 128) ** 2;
      const lvl = Math.min(1, Math.sqrt(sum / buf.length) * 4);
      samples.current.push(lvl);
      setLevels((l) => [...l.slice(-39), lvl]);
      setElapsed((Date.now() - startedAt.current) / 1000);
    }, 100);
  }, []);

  const stop = useCallback((): Promise<Recording | null> => new Promise((resolve) => {
    const r = rec.current;
    if (!r || r.state === 'inactive') { resolve(result.current); return; }
    r.onstop = () => {
      const blob = new Blob(chunks.current, { type: r.mimeType || 'audio/webm' });
      const dur = (Date.now() - startedAt.current) / 1000;
      const s = samples.current; const n = 48;
      const wave = Array.from({ length: n }, (_, i) => {
        const seg = s.slice(Math.floor((i * s.length) / n), Math.floor(((i + 1) * s.length) / n));
        return seg.length ? Math.round((seg.reduce((a, b) => Math.max(a, b), 0)) * 100) / 100 : 0.05;
      });
      const peak = Math.max(0.05, ...wave);
      result.current = { blob, dur, wave: wave.map((w) => Math.round((w / peak) * 100) / 100), url: URL.createObjectURL(blob) };
      cleanupStream(); rec.current = null;
      setState('stopped');
      resolve(result.current);
    };
    r.stop();
  }), []);

  const cancel = useCallback(() => {
    const r = rec.current;
    if (r && r.state !== 'inactive') { r.onstop = null; r.stop(); }
    rec.current = null; cleanupStream();
    if (result.current) URL.revokeObjectURL(result.current.url);
    result.current = null; setState('idle'); setElapsed(0); setLevels([]);
  }, []);

  const reset = useCallback(() => { result.current = null; setState('idle'); setElapsed(0); setLevels([]); }, []);

  return { state, elapsed, levels, start, stop, cancel, reset };
}
