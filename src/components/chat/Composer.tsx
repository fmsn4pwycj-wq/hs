import { useEffect, useRef, useState } from 'react';
import { Icon } from '../Icon';
import { Segmented, Sheet, useToast } from '../ui';
import { AudioPlayer, Waveform } from './AudioPlayer';
import { useRecorder } from './useRecorder';
import { formatDuration, useI18n } from '../../i18n';
import { useChat, type MediaMode, type Msg } from '../../lib/chat';
import { useApp } from '../../lib/app';
import { categorize, validateFile } from '../../lib/media';

const EMOJI = '❤️ 😍 🥰 😘 😊 😂 🤣 😉 😌 🥺 😢 😭 😡 😮 🤔 🙈 🙏 👍 👏 🤍 💛 💜 🩷 💕 💖 💋 🌹 🌸 ✨ 🔥 🎉 🎂 ☕ 🌙 ⭐ 🤗 😴 🫶 💍 🏠'.split(' ');
const TIMED = [{ v: 3600, label: '1h' }, { v: 86400, label: '24h' }, { v: 604800, label: '7d' }];

interface Props { replyTo: Msg | null; editing: Msg | null; partnerName: string; onDone: () => void; }

export function Composer({ replyTo, editing, partnerName, onDone }: Props) {
  const { t, dir } = useI18n();
  const toast = useToast();
  const chat = useChat();
  const { me } = useApp();
  const [text, setText] = useState('');
  const [emoji, setEmoji] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [mode, setMode] = useState<MediaMode>('normal');
  const [timed, setTimed] = useState(86400);
  const [caption, setCaption] = useState('');
  const [attachMenu, setAttachMenu] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  const mediaIn = useRef<HTMLInputElement>(null);
  const fileIn = useRef<HTMLInputElement>(null);
  const camIn = useRef<HTMLInputElement>(null);
  const rec = useRecorder();
  const [locked, setLocked] = useState(false);
  const [preview, setPreview] = useState<{ blob: Blob; dur: number; wave: number[]; url: string } | null>(null);
  const hold = useRef<{ x: number; y: number; active: boolean } | null>(null);
  const [slide, setSlide] = useState(0);

  useEffect(() => { if (editing) { setText(editing.body?.t ?? ''); ta.current?.focus(); } }, [editing]);
  useEffect(() => { if (replyTo) ta.current?.focus(); }, [replyTo]);
  useEffect(() => {
    const el = ta.current; if (!el) return;
    el.style.height = 'auto'; el.style.height = `${Math.min(140, el.scrollHeight)}px`;
  }, [text]);

  const submit = async () => {
    const v = text.trim(); if (!v) return;
    if (editing) { try { await chat.edit(editing.id, v); } catch (e: any) { toast(e.message); } }
    else chat.sendText(v, replyTo?.id ?? null);
    setText(''); setEmoji(false); chat.setActivity(null); onDone();
  };

  const pick = (list: FileList | null) => {
    if (!list?.length) return;
    const ok: File[] = [];
    for (const f of Array.from(list).slice(0, 10)) {
      const e = validateFile(f, categorize(f));
      if (e) toast(`${f.name}: ${t(e)}`); else ok.push(f);
    }
    if (ok.length) { setFiles(ok); setMode('normal'); setCaption(''); }
  };

  const sendFiles = () => {
    chat.sendFiles(files, mode, mode === 'timed' ? timed : undefined, caption, replyTo?.id ?? null);
    setFiles([]); setCaption(''); onDone();
  };

  // ---------------- voice: press & hold, slide to cancel, slide up to lock
  const moveRef = useRef<(e: PointerEvent) => void>(() => {});
  const upRef = useRef<() => void>(() => {});
  const micDown = async (e: React.PointerEvent) => {
    e.preventDefault();
    hold.current = { x: e.clientX, y: e.clientY, active: true };
    const mv = (ev: PointerEvent) => moveRef.current(ev);
    const end = () => { window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end); upRef.current(); };
    window.addEventListener('pointermove', mv); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
    try { await rec.start(); if (!hold.current?.active) { rec.cancel(); return; } chat.setActivity('recording'); }
    catch { hold.current = null; toast(t('micDenied')); }
  };
  const micMove = (e: PointerEvent) => {
    const h = hold.current; if (!h?.active || locked) return;
    const dx = (e.clientX - h.x) * (dir === 'rtl' ? -1 : 1);
    setSlide(Math.min(0, dx));
    if (dx < -110) { h.active = false; rec.cancel(); setSlide(0); chat.setActivity(null); }
    else if (h.y - e.clientY > 70) { setLocked(true); setSlide(0); }
  };
  const micUp = async () => {
    const h = hold.current; hold.current = null; setSlide(0);
    if (!h?.active || locked) return;
    const r = await rec.stop(); chat.setActivity(null);
    if (r && r.dur >= 0.6) { chat.sendVoice(r.blob, r.dur, r.wave, replyTo?.id ?? null); onDone(); }
    URL.revokeObjectURL(r?.url ?? ''); rec.reset();
  };
  moveRef.current = micMove; upRef.current = () => { void micUp(); };
  const lockedStopToPreview = async () => { const r = await rec.stop(); chat.setActivity(null); setLocked(false); if (r) setPreview(r); };
  const lockedSend = async () => { const r = await rec.stop(); chat.setActivity(null); setLocked(false); if (r && r.dur >= 0.6) { chat.sendVoice(r.blob, r.dur, r.wave, replyTo?.id ?? null); onDone(); } rec.reset(); };
  const discardVoice = () => { rec.cancel(); setLocked(false); if (preview) URL.revokeObjectURL(preview.url); setPreview(null); chat.setActivity(null); };
  const sendPreview = () => { if (preview) { chat.sendVoice(preview.blob, preview.dur, preview.wave, replyTo?.id ?? null); setPreview(null); rec.reset(); onDone(); } };

  const recording = rec.state === 'recording';

  return (
    <div className="glass border-t border-ink/5 px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
      {(replyTo || editing) && (
        <div className="mb-2 flex items-center gap-2 rounded-2xl bg-bg/60 px-3 py-2 animate-fadeUp">
          <Icon name={editing ? 'edit' : 'reply'} size={18} className="text-accent" />
          <div className="min-w-0 flex-1 text-sm">
            <div className="font-semibold text-accent">{editing ? t('edit') : replyTo!.sender_id === me.id ? t('you') : partnerName}</div>
            <div className="truncate text-ink/70" dir="auto">{(editing ?? replyTo)!.body?.t || t('voiceMessage')}</div>
          </div>
          <button className="icon-btn h-8 w-8" onClick={() => { setText(''); onDone(); }}><Icon name="x" size={18} /></button>
        </div>
      )}

      {emoji && (
        <div className="mb-2 grid grid-cols-10 gap-1 rounded-2xl bg-bg/60 p-2 text-2xl animate-fadeUp">
          {EMOJI.map((e) => <button key={e} className="rounded-lg active:bg-ink/10" onClick={() => setText((x) => x + e)}>{e}</button>)}
        </div>
      )}

      {preview ? (
        <div className="flex items-center gap-2 px-1">
          <button className="icon-btn text-red-400" onClick={discardVoice}><Icon name="trash" /></button>
          <div className="flex-1 rounded-full bg-surface px-3 text-ink"><AudioPlayer att={{ path: '', key: { k: '', n: '' }, mime: preview.blob.type, size: preview.blob.size, cat: 'audio', dur: preview.dur, wave: preview.wave }} localUrl={preview.url} /></div>
          <button className="flex h-11 w-11 items-center justify-center rounded-full bg-accent text-bg" onClick={sendPreview}><Icon name="send" className="flip-rtl" /></button>
        </div>
      ) : recording ? (
        <div className="flex items-center gap-2 px-1" >
          {locked ? <button className="icon-btn text-red-400" onClick={discardVoice}><Icon name="trash" /></button>
            : <span className="h-3 w-3 shrink-0 animate-pulse rounded-full bg-red-500" />}
          <span className="w-12 text-sm tabular-nums">{formatDuration(rec.elapsed)}</span>
          <div className="flex-1 text-accent" style={{ transform: `translateX(${dir === 'rtl' ? -slide : slide}px)` }}>
            {locked ? <Waveform wave={rec.levels} progress={1} bars={40} /> : <span className="text-sm text-ink/60">‹ {t('slideToCancel')}</span>}
          </div>
          {locked ? (
            <>
              <button className="icon-btn" onClick={lockedStopToPreview} aria-label={t('preview')}><Icon name="pause" /></button>
              <button className="flex h-11 w-11 items-center justify-center rounded-full bg-accent text-bg" onClick={lockedSend}><Icon name="send" className="flip-rtl" /></button>
            </>
          ) : (
            <div className="flex flex-col items-center">
              <span className="mb-1 flex flex-col items-center text-[10px] text-ink/50"><Icon name="lock" size={14} />▲</span>
              <span className="flex h-12 w-12 scale-110 items-center justify-center rounded-full bg-accent text-bg"><Icon name="mic" /></span>
            </div>
          )}
        </div>
      ) : (
        <div className="flex items-end gap-1.5">
          <button className="icon-btn shrink-0" onClick={() => setEmoji((x) => !x)} aria-label="emoji"><Icon name="smile" /></button>
          <button className="icon-btn shrink-0" onClick={() => setAttachMenu(true)} aria-label={t('attach')} disabled={!!editing}><Icon name="paperclip" /></button>
          <textarea ref={ta} rows={1} value={text} dir="auto" placeholder={t('typeMessage')}
            onChange={(e) => { setText(e.target.value); if (e.target.value) chat.setActivity('typing'); }}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) { e.preventDefault(); void submit(); } }}
            onBlur={() => chat.setActivity(null)}
            className="max-h-36 min-h-[44px] flex-1 resize-none rounded-3xl bg-surface px-4 py-2.5 text-ink outline-none placeholder:text-ink/40" />
          {text.trim() || editing ? (
            <button className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent text-bg shadow-soft active:scale-95" onClick={submit} aria-label={t('send')}>
              <Icon name={editing ? 'check' : 'send'} className="flip-rtl" />
            </button>
          ) : (
            <button className="flex h-11 w-11 shrink-0 touch-none items-center justify-center rounded-full bg-accent text-bg shadow-soft"
              onPointerDown={micDown} onContextMenu={(e) => e.preventDefault()} aria-label={t('voiceMessage')}>
              <Icon name="mic" />
            </button>
          )}
        </div>
      )}

      <input ref={mediaIn} type="file" accept="image/*,video/*" multiple hidden onChange={(e) => { pick(e.target.files); e.target.value = ''; }} />
      <input ref={camIn} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { pick(e.target.files); e.target.value = ''; }} />
      <input ref={fileIn} type="file" multiple hidden onChange={(e) => { pick(e.target.files); e.target.value = ''; }} />

      <Sheet open={attachMenu} onClose={() => setAttachMenu(false)}>
        <div className="grid grid-cols-3 gap-3">
          {([['image', 'photo', mediaIn], ['camera', 'camera', camIn], ['file', 'file', fileIn]] as const).map(([icon, label, ref]) => (
            <button key={label} className="flex flex-col items-center gap-2 rounded-2xl bg-bg/50 py-4" onClick={() => { setAttachMenu(false); ref.current?.click(); }}>
              <span className="flex h-12 w-12 items-center justify-center rounded-full bg-accent/20 text-accent"><Icon name={icon} /></span>
              <span className="text-sm">{t(label)}</span>
            </button>
          ))}
        </div>
      </Sheet>

      <Sheet open={files.length > 0} onClose={() => setFiles([])} title={`${files.length} × ${t('attach')}`}>
        <div className="mb-4 flex gap-2 overflow-x-auto">
          {files.map((f, i) => <FileThumb key={i} f={f} />)}
        </div>
        {files.some((f) => /^(image|video)\//.test(f.type)) && (
          <div className="mb-3 space-y-2">
            <p className="text-sm text-ink/60">{t('mediaMode')}</p>
            <Segmented value={mode} onChange={setMode} options={[{ v: 'normal', label: t('normal') }, { v: 'view_once', label: t('viewOnce') }, { v: 'timed', label: t('timed') }]} />
            {mode === 'timed' && <Segmented value={timed} onChange={setTimed} options={TIMED} />}
            {mode !== 'normal' && <p className="text-xs text-ink/50">{t('viewOnceNote')}</p>}
          </div>
        )}
        <input className="input mb-3" placeholder={t('caption')} value={caption} onChange={(e) => setCaption(e.target.value)} dir="auto" />
        <button className="btn-accent w-full" onClick={sendFiles}><Icon name="send" className="flip-rtl" /> {t('send')}</button>
      </Sheet>
    </div>
  );
}

function FileThumb({ f }: { f: File }) {
  const [url] = useState(() => (/^(image|video)\//.test(f.type) ? URL.createObjectURL(f) : null));
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  return (
    <div className="h-24 w-24 shrink-0 overflow-hidden rounded-2xl bg-bg/60">
      {url && f.type.startsWith('image/') && <img src={url} className="h-full w-full object-cover" alt="" />}
      {url && f.type.startsWith('video/') && <video src={url} className="h-full w-full object-cover" muted playsInline />}
      {!url && <div className="flex h-full flex-col items-center justify-center p-2 text-center text-[10px]"><Icon name="file" /><span className="line-clamp-2 break-all">{f.name}</span></div>}
    </div>
  );
}
