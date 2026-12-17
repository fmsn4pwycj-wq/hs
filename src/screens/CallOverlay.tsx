import { useEffect, useRef, useState } from 'react';
import { Icon, type IconName } from '../components/Icon';
import { Avatar } from '../components/ui';
import { formatDuration, useI18n } from '../i18n';
import { useApp } from '../lib/app';
import { useCall } from '../lib/call';
import type { StringKey } from '../i18n/strings';

function Btn({ icon, label, onClick, active, danger, big }: { icon: IconName; label: string; onClick: () => void; active?: boolean; danger?: boolean; big?: boolean }) {
  return (
    <button onClick={onClick} className="flex flex-col items-center gap-1.5 text-xs text-white/85">
      <span className={`flex items-center justify-center rounded-full transition active:scale-95 ${big ? 'h-16 w-16' : 'h-14 w-14'} ${danger ? 'bg-red-500' : active ? 'bg-white text-black' : 'bg-white/15 backdrop-blur'}`}>
        <Icon name={icon} size={big ? 28 : 24} />
      </span>
      {label}
    </button>
  );
}

export function CallOverlay() {
  const { t } = useI18n();
  const { partner, prefs } = useApp();
  const { state, localStream, remoteStream, accept, decline, hangup, toggleMute, toggleCam, flip } = useCall();
  const remoteAudio = useRef<HTMLAudioElement>(null);
  const [now, setNow] = useState(Date.now());
  const [sinks, setSinks] = useState<MediaDeviceInfo[]>([]);
  const [sinkIdx, setSinkIdx] = useState(0);
  const name = prefs.convName || partner?.displayName || '♥';

  useEffect(() => { if (remoteAudio.current) remoteAudio.current.srcObject = remoteStream; }, [remoteStream]);
  useEffect(() => { if (state.phase !== 'connected') return; const i = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(i); }, [state.phase]);

  // Audio output selection is only possible where the browser supports setSinkId (not iOS Safari).
  const canSink = typeof (HTMLMediaElement.prototype as any).setSinkId === 'function';
  useEffect(() => {
    if (!canSink || state.phase !== 'connected') return;
    navigator.mediaDevices.enumerateDevices().then((d) => setSinks(d.filter((x) => x.kind === 'audiooutput')));
  }, [canSink, state.phase]);
  const nextSink = async () => {
    if (!sinks.length) return;
    const i = (sinkIdx + 1) % sinks.length; setSinkIdx(i);
    await (remoteAudio.current as any)?.setSinkId?.(sinks[i].deviceId).catch(() => {});
  };

  if (state.phase === 'idle') return null;
  const video = state.media === 'video';
  const statusKey: Record<string, StringKey> = { outgoing: 'ringing', incoming: video ? 'incomingVideo' : 'incomingCall', connecting: 'connecting', reconnecting: 'reconnecting' };
  const statusText = state.phase === 'connected' ? formatDuration((now - (state.startedAt ?? now)) / 1000)
    : state.phase === 'ended' ? t((state.endReason as StringKey) || 'callEnded') : t(statusKey[state.phase] ?? 'connecting');
  const remoteHasVideo = video && !state.remoteCamOff && (remoteStream?.getVideoTracks().length ?? 0) > 0 && state.phase !== 'outgoing';

  return (
    <div className="fixed inset-0 z-[85] flex flex-col overflow-hidden bg-[#0b0b0d] text-white">
      <audio ref={remoteAudio} autoPlay playsInline />
      {remoteHasVideo ? <video ref={(el) => { if (el && el.srcObject !== remoteStream) el.srcObject = remoteStream; }} autoPlay playsInline muted className="absolute inset-0 h-full w-full object-cover" />
        : <div className="absolute inset-0" style={{ background: 'radial-gradient(circle at 50% 35%, rgb(var(--c-accent) / .25), transparent 60%)' }} />}

      <div className="relative z-10 flex flex-col items-center gap-3 pt-[max(3rem,env(safe-area-inset-top))]">
        {!remoteHasVideo && <div className={state.phase === 'incoming' || state.phase === 'outgoing' ? 'animate-beat' : ''}><Avatar path={prefs.convAvatarPath} name={name} size={112} /></div>}
        <h2 className="font-display text-3xl font-semibold drop-shadow">{name}</h2>
        <p className="text-sm text-white/75 drop-shadow">{statusText}</p>
        {state.turnConfigured === false && state.phase !== 'connected' && state.phase !== 'ended' && <p className="max-w-xs px-6 text-center text-[11px] text-amber-200/80">{t('noTurnWarning')}</p>}
      </div>

      {video && localStream && !state.camOff && (
        <video ref={(el) => { if (el && el.srcObject !== localStream) el.srcObject = localStream; }} autoPlay playsInline muted className="absolute end-4 top-[max(1rem,env(safe-area-inset-top))] z-20 h-40 w-28 rounded-2xl object-cover shadow-soft ring-1 ring-white/30"
          style={{ transform: state.facing === 'user' ? 'scaleX(-1)' : undefined }} />
      )}

      <div className="relative z-10 mt-auto pb-[max(2.5rem,env(safe-area-inset-bottom))]">
        {state.phase === 'incoming' ? (
          <div className="flex justify-around px-10">
            <Btn icon="phoneOff" label={t('decline')} onClick={decline} danger big />
            <button onClick={accept} className="flex flex-col items-center gap-1.5 text-xs text-white/85">
              <span className="flex h-16 w-16 animate-bounce items-center justify-center rounded-full bg-emerald-500"><Icon name={video ? 'video' : 'phone'} size={28} /></span>{t('accept')}
            </button>
          </div>
        ) : state.phase !== 'ended' ? (
          <div className="flex flex-wrap items-end justify-center gap-5 px-6">
            <Btn icon={state.muted ? 'micOff' : 'mic'} label={state.muted ? t('unmute') : t('mute')} onClick={toggleMute} active={state.muted} />
            {video && <Btn icon={state.camOff ? 'cameraOff' : 'camera'} label={state.camOff ? t('cameraOn') : t('cameraOff')} onClick={toggleCam} active={state.camOff} />}
            {video && <Btn icon="flip" label={t('flip')} onClick={flip} />}
            {canSink && sinks.length > 1 && <Btn icon="speaker" label={sinks[sinkIdx]?.label?.slice(0, 12) || t('speaker')} onClick={nextSink} />}
            <Btn icon="phoneOff" label={t('endCall')} onClick={hangup} danger big />
          </div>
        ) : null}
      </div>
    </div>
  );
}
