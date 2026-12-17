import { useEffect, useRef, useState } from 'react';
import { Icon } from '../Icon';
import { formatDuration } from '../../i18n';
import { getDecryptedUrl, type AttMeta } from '../../lib/media';
import { setAudioSession } from './useRecorder';

const SPEEDS = [1, 1.5, 2];

export function Waveform({ wave, progress, playing, bars = 40 }: { wave?: number[]; progress: number; playing?: boolean; bars?: number }) {
  const w = wave?.length ? wave : Array.from({ length: bars }, (_, i) => 0.3 + 0.25 * Math.abs(Math.sin(i * 1.7)));
  const step = w.length / bars;
  const vals = Array.from({ length: bars }, (_, i) => w[Math.floor(i * step)] ?? 0.2);
  return (
    <div className="flex h-8 w-full items-center gap-[2px]" dir="ltr">
      {vals.map((v, i) => (
        <span key={i} className={`w-[3px] rounded-full transition-colors ${i / bars <= progress ? 'bg-current' : 'bg-current'} ${playing && Math.abs(i / bars - progress) < 0.05 ? 'animate-pulse' : ''}`}
          style={{ height: `${Math.max(12, Math.min(100, v * 100))}%`, opacity: i / bars <= progress ? 1 : 0.4 }} />
      ))}
    </div>
  );
}

export function AudioPlayer({ att, localUrl }: { att: AttMeta; localUrl?: string }) {
  const audio = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [time, setTime] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState(false);
  const dur = att.dur || audio.current?.duration || 0;

  useEffect(() => () => { audio.current?.pause(); }, []);

  const toggle = async () => {
    if (!audio.current) {
      setLoading(true);
      try {
        const url = localUrl ?? (await getDecryptedUrl(att));
        const a = new Audio(url);
        a.preload = 'auto';
        a.ontimeupdate = () => { setTime(a.currentTime); setProgress(a.duration && isFinite(a.duration) ? a.currentTime / a.duration : a.currentTime / (att.dur || 1)); };
        a.onended = () => { setPlaying(false); setProgress(0); setTime(0); };
        a.onpause = () => setPlaying(false);
        a.onplay = () => setPlaying(true);
        audio.current = a;
      } catch { setErr(true); setLoading(false); return; }
      setLoading(false);
    }
    const a = audio.current!;
    setAudioSession('playback');
    a.playbackRate = speed;
    a.volume = 1;
    if (a.paused) await a.play().catch(() => setErr(true)); else a.pause();
  };

  const seek = (e: React.PointerEvent<HTMLDivElement>) => {
    const a = audio.current; if (!a) return;
    const r = e.currentTarget.getBoundingClientRect();
    const d = a.duration && isFinite(a.duration) ? a.duration : att.dur || 0;
    a.currentTime = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * d;
  };

  const cycle = () => { const n = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]; setSpeed(n); if (audio.current) audio.current.playbackRate = n; };

  return (
    <div className="flex min-w-[220px] items-center gap-2 py-1">
      <button onClick={toggle} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-cur-15" aria-label="play">
        {loading ? <span className="h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" /> : <Icon name={playing ? 'pause' : 'play'} size={18} />}
      </button>
      <div className="flex flex-1 flex-col" onPointerDown={seek}>
        <Waveform wave={att.wave} progress={progress} playing={playing} />
        <span className="text-[11px] opacity-70">{err ? '⚠︎' : formatDuration(playing || time ? time : dur)}</span>
      </div>
      <button onClick={cycle} className="rounded-full bg-cur-15 px-2 py-0.5 text-[11px] font-semibold">{speed}×</button>
    </div>
  );
}
