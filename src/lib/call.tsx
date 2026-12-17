/**
 * WebRTC voice/video calls. Media flows peer-to-peer (DTLS-SRTP); a TURN relay is only used
 * when a direct path is impossible (and even then it relays encrypted packets).
 * Signalling travels over the private Realtime channel, and every signalling payload is
 * crypto_box-encrypted between the two identity keys so the server cannot alter SDP/DTLS
 * fingerprints. Calls are never recorded or stored.
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useApp } from './app';
import { boxTo, unboxFrom } from './crypto';
import { callFunction, supabase } from './supabase';
import { startRingback, startRingtone, stopRingtone } from './sounds';

export type Phase = 'idle' | 'outgoing' | 'incoming' | 'connecting' | 'connected' | 'reconnecting' | 'ended';
export type CallMedia = 'voice' | 'video';

interface Sig {
  t: 'invite' | 'accept' | 'decline' | 'offer' | 'answer' | 'ice' | 'hangup' | 'cam';
  callId: string; ts: number; dev: string; media?: CallMedia; sdp?: RTCSessionDescriptionInit; c?: RTCIceCandidateInit; on?: boolean; reason?: string;
}

export interface CallState {
  phase: Phase; media: CallMedia; callId: string | null; direction: 'out' | 'in'; startedAt: number | null;
  muted: boolean; camOff: boolean; remoteCamOff: boolean; facing: 'user' | 'environment'; endReason: string | null; turnConfigured: boolean | null;
}

interface CallCtx {
  state: CallState; localStream: MediaStream | null; remoteStream: MediaStream | null;
  start: (m: CallMedia) => Promise<void>; accept: () => Promise<void>; decline: () => void; hangup: () => void;
  toggleMute: () => void; toggleCam: () => void; flip: () => Promise<void>;
}

const Ctx = createContext<CallCtx>(null as unknown as CallCtx);
export const useCall = () => useContext(Ctx);

const INITIAL: CallState = { phase: 'idle', media: 'voice', callId: null, direction: 'out', startedAt: null, muted: false, camOff: false, remoteCamOff: false, facing: 'user', endReason: null, turnConfigured: null };
const FALLBACK_ICE: RTCIceServer[] = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];

export function CallProvider({ children }: { children: ReactNode }) {
  const { me, partner, partnerKey, identity, bus, sendBroadcast, conversationId, deviceId, prefs } = useApp();
  const [state, setState] = useState<CallState>(INITIAL);
  const [localStream, setLocal] = useState<MediaStream | null>(null);
  const [remoteStream, setRemote] = useState<MediaStream | null>(null);
  const st = useRef(state); st.current = state;
  const pc = useRef<RTCPeerConnection | null>(null);
  const local = useRef<MediaStream | null>(null);
  const peerDev = useRef<string | null>(null);
  const pendingIce = useRef<RTCIceCandidateInit[]>([]);
  const timers = useRef<number[]>([]);
  const iceServers = useRef<RTCIceServer[] | null>(null);
  const failTimer = useRef<number>();
  const ringtone = useRef(prefs.notifications.ringtone); ringtone.current = prefs.notifications.ringtone;

  const patch = (p: Partial<CallState>) => setState((s) => ({ ...s, ...p }));
  const clearTimers = () => { timers.current.forEach((t) => clearTimeout(t)); timers.current = []; clearTimeout(failTimer.current); };

  const send = useCallback((sig: Omit<Sig, 'ts' | 'dev'>, toDev?: string | null) => {
    if (!partner || !partnerKey) return;
    const full: Sig = { ...sig, ts: Date.now(), dev: deviceId };
    sendBroadcast('sig', { from: me.id, to: partner.id, toDev: toDev ?? null, box: boxTo(full, identity, partnerKey) });
  }, [partner, partnerKey, identity, me.id, deviceId, sendBroadcast]);

  const loadIce = async () => {
    if (iceServers.current) return iceServers.current;
    try {
      const r = await callFunction('ice-servers', {});
      if (r.ok) { const j = await r.json(); iceServers.current = j.iceServers; patch({ turnConfigured: !!j.turnConfigured }); return j.iceServers as RTCIceServer[]; }
    } catch { /* fall through */ }
    patch({ turnConfigured: false });
    return FALLBACK_ICE;
  };

  const getMedia = async (media: CallMedia, facing: 'user' | 'environment' = 'user') => {
    const s = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: media === 'video' ? { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } } : false,
    });
    local.current = s; setLocal(s);
    return s;
  };

  const cleanup = useCallback((reason: string | null) => {
    clearTimers(); stopRingtone();
    pc.current?.getSenders().forEach((s) => s.track?.stop());
    pc.current?.close(); pc.current = null;
    local.current?.getTracks().forEach((t) => t.stop()); local.current = null;
    setLocal(null); setRemote(null); pendingIce.current = []; peerDev.current = null;
    setState((s) => ({ ...s, phase: 'ended', endReason: reason }));
    timers.current.push(window.setTimeout(() => setState(INITIAL), 1600));
  }, []);

  const setStatus = (callId: string, status: string, extra: Record<string, unknown> = {}) =>
    supabase.from('call_sessions').update({ status, ...extra }).eq('id', callId).then(() => {});

  const makePc = async () => {
    const servers = await loadIce();
    const p = new RTCPeerConnection({ iceServers: servers, iceCandidatePoolSize: 2 });
    pc.current = p;
    local.current?.getTracks().forEach((t) => p.addTrack(t, local.current!));
    const remote = new MediaStream(); setRemote(remote);
    p.ontrack = (e) => { e.streams[0]?.getTracks().forEach((t) => { if (!remote.getTracks().includes(t)) remote.addTrack(t); }); setRemote(new MediaStream(remote.getTracks())); };
    p.onicecandidate = (e) => { if (e.candidate && st.current.callId) send({ t: 'ice', callId: st.current.callId, c: e.candidate.toJSON() }, peerDev.current); };
    p.onconnectionstatechange = () => {
      const cs = p.connectionState;
      if (cs === 'connected') { clearTimeout(failTimer.current); setState((s) => ({ ...s, phase: 'connected', startedAt: s.startedAt ?? Date.now() })); }
      if (cs === 'disconnected') {
        patch({ phase: 'reconnecting' });
        clearTimeout(failTimer.current);
        failTimer.current = window.setTimeout(() => restart(), 4000);
      }
      if (cs === 'failed') restart();
    };
    return p;
  };

  const restartCount = useRef(0);
  const restart = async () => {
    const p = pc.current; const id = st.current.callId;
    if (!p || !id) return;
    if (restartCount.current++ > 3) { setStatus(id, 'failed', { ended_at: new Date().toISOString() }); send({ t: 'hangup', callId: id }, peerDev.current); cleanup('callFailed'); return; }
    patch({ phase: 'reconnecting' });
    if (st.current.direction === 'out') {
      const offer = await p.createOffer({ iceRestart: true });
      await p.setLocalDescription(offer);
      send({ t: 'offer', callId: id, sdp: p.localDescription!.toJSON() }, peerDev.current);
    }
    clearTimeout(failTimer.current);
    failTimer.current = window.setTimeout(() => { if (pc.current?.connectionState !== 'connected') restart(); }, 12000);
  };

  const flushIce = async () => {
    const p = pc.current; if (!p?.remoteDescription) return;
    for (const c of pendingIce.current.splice(0)) { try { await p.addIceCandidate(c); } catch { /* stale */ } }
  };

  // ---------------------------------------------------------------- outgoing
  const start = useCallback(async (media: CallMedia) => {
    if (!partner || !partnerKey || st.current.phase !== 'idle') return;
    restartCount.current = 0;
    setState({ ...INITIAL, phase: 'outgoing', media, direction: 'out' });
    try {
      void loadIce();
      await getMedia(media);
    } catch { cleanup(media === 'video' ? 'camDenied' : 'micDenied'); return; }
    const { data, error } = await supabase.from('call_sessions').insert({ conversation_id: conversationId, callee_id: partner.id, media }).select('id').single();
    if (error || !data) { cleanup('callFailed'); return; }
    const callId = data.id as string;
    patch({ callId });
    startRingback();
    const invite = () => { if (st.current.phase === 'outgoing' && st.current.callId === callId) send({ t: 'invite', callId, media }); };
    invite();
    for (let i = 1; i <= 8; i++) timers.current.push(window.setTimeout(invite, i * 5000));
    timers.current.push(window.setTimeout(() => {
      if (st.current.phase === 'outgoing' && st.current.callId === callId) {
        setStatus(callId, 'missed', { ended_at: new Date().toISOString() });
        send({ t: 'hangup', callId });
        cleanup('missedCall');
      }
    }, 45000));
  }, [partner, partnerKey, conversationId, send, cleanup]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------------------------------------------------------------- incoming
  const accept = useCallback(async () => {
    const s = st.current; if (s.phase !== 'incoming' || !s.callId) return;
    stopRingtone(); restartCount.current = 0;
    patch({ phase: 'connecting' });
    try { await getMedia(s.media); } catch { decline(); return; }
    await makePc();
    setStatus(s.callId, 'accepted', { answered_at: new Date().toISOString() });
    send({ t: 'accept', callId: s.callId }, peerDev.current);
    failTimer.current = window.setTimeout(() => { if (pc.current?.connectionState !== 'connected') restart(); }, 20000);
  }, [send]); // eslint-disable-line react-hooks/exhaustive-deps

  const decline = useCallback(() => {
    const s = st.current; if (!s.callId) return;
    send({ t: 'decline', callId: s.callId }, peerDev.current);
    setStatus(s.callId, 'declined', { ended_at: new Date().toISOString() });
    cleanup('callDeclined');
  }, [send, cleanup]);

  const hangup = useCallback(() => {
    const s = st.current; if (!s.callId) { cleanup(null); return; }
    send({ t: 'hangup', callId: s.callId }, peerDev.current);
    if (s.phase === 'outgoing') setStatus(s.callId, 'missed', { ended_at: new Date().toISOString() });
    else setStatus(s.callId, 'ended', { ended_at: new Date().toISOString() });
    cleanup('callEnded');
  }, [send, cleanup]);

  // ---------------------------------------------------------------- signalling
  useEffect(() => bus.on('sig', async (payload: any) => {
    if (!partner || !partnerKey || payload?.from !== partner.id || payload?.to !== me.id) return;
    if (payload.toDev && payload.toDev !== deviceId) return;
    let sig: Sig;
    try { sig = unboxFrom<Sig>(payload.box, identity, partnerKey); } catch { return; }
    if (Math.abs(Date.now() - sig.ts) > 90000) return; // stale / replayed
    const s = st.current;

    if (sig.t === 'invite') {
      if (s.phase !== 'idle') {
        if (s.callId !== sig.callId) send({ t: 'decline', callId: sig.callId, reason: 'busy' }, sig.dev);
        return;
      }
      const { data } = await supabase.from('call_sessions').select('status').eq('id', sig.callId).maybeSingle();
      if (data?.status !== 'ringing') return;
      peerDev.current = sig.dev;
      setState({ ...INITIAL, phase: 'incoming', media: sig.media ?? 'voice', callId: sig.callId, direction: 'in' });
      void startRingtone(ringtone.current);
      void loadIce();
      return;
    }
    if (sig.callId !== s.callId) return;

    switch (sig.t) {
      case 'accept': {
        if (s.phase !== 'outgoing') return;
        clearTimers(); stopRingtone();
        peerDev.current = sig.dev;
        patch({ phase: 'connecting' });
        const p = await makePc();
        const offer = await p.createOffer();
        await p.setLocalDescription(offer);
        send({ t: 'offer', callId: s.callId!, sdp: p.localDescription!.toJSON() }, peerDev.current);
        failTimer.current = window.setTimeout(() => { if (pc.current?.connectionState !== 'connected') restart(); }, 20000);
        break;
      }
      case 'offer': {
        const p = pc.current; if (!p || !sig.sdp) return;
        await p.setRemoteDescription(sig.sdp);
        await flushIce();
        const ans = await p.createAnswer();
        await p.setLocalDescription(ans);
        send({ t: 'answer', callId: s.callId!, sdp: p.localDescription!.toJSON() }, peerDev.current);
        break;
      }
      case 'answer': {
        const p = pc.current; if (!p || !sig.sdp || p.signalingState !== 'have-local-offer') return;
        await p.setRemoteDescription(sig.sdp);
        await flushIce();
        break;
      }
      case 'ice': {
        if (!sig.c) return;
        if (pc.current?.remoteDescription) { try { await pc.current.addIceCandidate(sig.c); } catch { /* */ } }
        else pendingIce.current.push(sig.c);
        break;
      }
      case 'cam': patch({ remoteCamOff: !sig.on }); break;
      case 'decline': cleanup(sig.reason === 'busy' ? 'callDeclined' : 'callDeclined'); break;
      case 'hangup': cleanup(s.phase === 'incoming' ? 'missedCall' : 'callEnded'); break;
    }
  }), [bus, partner, partnerKey, me.id, deviceId, identity, send, cleanup]); // eslint-disable-line react-hooks/exhaustive-deps

  // Another of my devices answered/declined, or the call ended server-side.
  useEffect(() => bus.on('db:call_sessions', (p: any) => {
    const r = p.new; const s = st.current;
    if (!r || r.id !== s.callId) return;
    if (s.phase === 'incoming' && r.status !== 'ringing') { stopRingtone(); setState(INITIAL); }
  }), [bus]);

  // ---------------------------------------------------------------- controls
  const toggleMute = () => { const a = local.current?.getAudioTracks()[0]; if (!a) return; a.enabled = !a.enabled; patch({ muted: !a.enabled }); };
  const toggleCam = () => {
    const v = local.current?.getVideoTracks()[0]; if (!v) return; v.enabled = !v.enabled; patch({ camOff: !v.enabled });
    if (st.current.callId) send({ t: 'cam', callId: st.current.callId, on: v.enabled }, peerDev.current);
  };
  const flip = async () => {
    const facing = st.current.facing === 'user' ? 'environment' : 'user';
    try {
      const ns = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { exact: facing } } });
      const nt = ns.getVideoTracks()[0];
      const sender = pc.current?.getSenders().find((s) => s.track?.kind === 'video');
      await sender?.replaceTrack(nt);
      const old = local.current?.getVideoTracks()[0];
      if (old) { local.current!.removeTrack(old); old.stop(); }
      local.current?.addTrack(nt);
      setLocal(new MediaStream(local.current?.getTracks() ?? []));
      patch({ facing, camOff: false });
    } catch { /* device has a single camera */ }
  };

  // Hang up cleanly if the tab is closed mid-call
  useEffect(() => {
    const h = () => { if (st.current.callId && st.current.phase !== 'idle' && st.current.phase !== 'ended') hangup(); };
    window.addEventListener('pagehide', h);
    return () => window.removeEventListener('pagehide', h);
  }, [hangup]);

  return <Ctx.Provider value={{ state, localStream, remoteStream, start, accept, decline, hangup, toggleMute, toggleCam, flip }}>{children}</Ctx.Provider>;
}
