import { memo, useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon } from '../Icon';
import { AudioPlayer } from './AudioPlayer';
import { MediaViewer } from './MediaViewer';
import { formatTime, useI18n } from '../../i18n';
import type { AttRow, Msg } from '../../lib/chat';
import { getDecryptedUrl, humanSize, openViewOnce, type AttMeta } from '../../lib/media';
import { useToast } from '../ui';

const URL_RE = /(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g;

/** Text is rendered as React text nodes (auto-escaped). Only http(s) links become anchors. */
function RichText({ text }: { text: string }) {
  const parts = text.split(URL_RE);
  return (
    <span dir="auto" className="whitespace-pre-wrap break-words">
      {parts.map((p, i) => (i % 2 === 1
        ? <a key={i} href={p} target="_blank" rel="noopener noreferrer nofollow" className="underline underline-offset-2">{p}</a>
        : <span key={i}>{p}</span>))}
    </span>
  );
}

function useVisible<T extends Element>() {
  const ref = useRef<T>(null);
  const [vis, setVis] = useState(false);
  useEffect(() => {
    const el = ref.current; if (!el || vis) return;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { setVis(true); io.disconnect(); } }, { rootMargin: '300px' });
    io.observe(el); return () => io.disconnect();
  }, [vis]);
  return [ref, vis] as const;
}

function Media({ m, att, row, mine }: { m: Msg; att: AttMeta; row?: AttRow; mine: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const [ref, visible] = useVisible<HTMLDivElement>();
  const [url, setUrl] = useState<string | null>(att.localUrl ?? null);
  const [viewer, setViewer] = useState<{ url: string; revoke: boolean } | null>(null);
  const isPrivate = m.media_mode !== 'normal';
  const expired = row?.expires_at ? new Date(row.expires_at).getTime() < Date.now() : false;

  useEffect(() => {
    if (!visible || url || !att.path || m.media_mode === 'view_once' || expired) return;
    if (att.cat === 'image') getDecryptedUrl(att).then(setUrl).catch(() => {});
  }, [visible, url, att, m.media_mode, expired]);

  const ratio = att.w && att.h ? Math.min(1.6, Math.max(0.6, att.h / att.w)) : 0.75;

  if (m.media_mode === 'view_once') {
    const opened = !!row?.viewed_at;
    const canOpen = !mine && !opened && !!row && !expired;
    return (
      <>
        <button ref={ref as any} disabled={!canOpen} onClick={async () => {
          try { const u = await openViewOnce(row!.id, att); setViewer({ url: u, revoke: true }); }
          catch { toast(t('expired')); }
        }} className="flex items-center gap-2 rounded-2xl bg-cur-15 px-4 py-3">
          <Icon name="once" />
          <span className="text-sm">{mine ? `${t('viewOnce')} · ${att.cat === 'video' ? t('video') : t('photo')}` : opened ? t('opened') : expired ? t('expired') : t('tapToView')}</span>
        </button>
        {viewer && <MediaViewer url={viewer.url} mime={att.mime} privateMedia onClose={() => { URL.revokeObjectURL(viewer.url); setViewer(null); }} />}
      </>
    );
  }

  if (expired) return <div className="flex items-center gap-2 rounded-2xl bg-cur-15 px-4 py-3 text-sm"><Icon name="timer" />{t('expired')}</div>;

  const open = async () => {
    try { const u = url ?? (await getDecryptedUrl(att)); setUrl(att.cat === 'image' ? u : url); setViewer({ url: u, revoke: false }); }
    catch { toast(t('expired')); }
  };

  if (att.cat === 'image' || att.cat === 'video') {
    return (
      <>
        <div ref={ref} onClick={open} className="relative -mx-1 -mt-1 mb-1 cursor-pointer overflow-hidden rounded-2xl bg-black/20" style={{ width: 'min(68vw, 280px)', aspectRatio: `1 / ${ratio}` }}>
          {att.thumb && <img src={att.thumb} alt="" className="absolute inset-0 h-full w-full scale-110 object-cover blur-md" />}
          {url && att.cat === 'image' && <img src={url} alt="" className={`absolute inset-0 h-full w-full object-cover ${isPrivate ? 'private-media' : ''}`} draggable={false} />}
          {att.cat === 'video' && <div className="absolute inset-0 flex items-center justify-center"><span className="flex h-12 w-12 items-center justify-center rounded-full bg-black/55 text-white"><Icon name="play" /></span></div>}
          {m.media_mode === 'timed' && <span className="absolute start-2 top-2 flex items-center gap-1 rounded-full bg-black/55 px-2 py-0.5 text-[11px] text-white"><Icon name="timer" size={12} />{t('timed')}</span>}
          {m.status === 'sending' && <div className="absolute inset-0 flex items-center justify-center bg-black/30"><span className="h-8 w-8 animate-spin rounded-full border-2 border-white border-t-transparent" /></div>}
        </div>
        {viewer && <MediaViewer url={viewer.url} mime={att.mime} name={att.name} privateMedia={isPrivate} caption={m.body?.t} onClose={() => setViewer(null)} />}
      </>
    );
  }

  if (att.cat === 'audio') return <AudioPlayer att={att} localUrl={att.localUrl} />;

  return (
    <button onClick={async () => {
      try {
        const u = await getDecryptedUrl(att);
        const a = document.createElement('a'); a.href = u; a.download = att.name || 'file'; a.rel = 'noopener'; a.click();
      } catch { toast(t('expired')); }
    }} className="flex min-w-[200px] items-center gap-3 rounded-2xl bg-cur-15 px-3 py-2.5 text-start">
      <Icon name="file" size={28} />
      <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium" dir="auto">{att.name || t('file')}</span><span className="text-[11px] opacity-70">{humanSize(att.size)}</span></span>
      <Icon name="download" size={18} />
    </button>
  );
}

interface Props {
  m: Msg; mine: boolean; atts?: AttRow[]; reactions?: Record<string, string>; replyTo?: Msg | null; partnerName: string;
  read: boolean; delivered: boolean; favorite: boolean; highlight: boolean; ownText: string;
  onLongPress: (m: Msg) => void; onRetry: (m: Msg) => void; onReplyClick: (id: string) => void; onReact: (m: Msg) => void;
}

function Ticks({ m, read, delivered }: { m: Msg; read: boolean; delivered: boolean }) {
  if (m.status === 'sending') return <Icon name="clock" size={13} />;
  if (m.status === 'failed') return <span className="font-bold text-red-300">!</span>;
  if (read) return <Icon name="checks" size={15} className="text-sky-300" />;
  if (delivered) return <Icon name="checks" size={15} />;
  return <Icon name="check" size={14} />;
}

function Bubble({ m, mine, atts, reactions, replyTo, partnerName, read, delivered, favorite, highlight, ownText, onLongPress, onRetry, onReplyClick, onReact }: Props) {
  const { t, locale } = useI18n();
  const timer = useRef<number>();
  const start = useRef<{ x: number; y: number } | null>(null);

  const down = (e: React.PointerEvent) => {
    start.current = { x: e.clientX, y: e.clientY };
    timer.current = window.setTimeout(() => { if ('vibrate' in navigator) navigator.vibrate?.(15); onLongPress(m); }, 450);
  };
  const move = (e: React.PointerEvent) => { if (start.current && Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > 10) clearTimeout(timer.current); };
  const up = () => { clearTimeout(timer.current); start.current = null; };

  const reactionList = Object.values(reactions ?? {});
  let content: ReactNode;
  if (m.deleted_at) content = <span className="italic opacity-70">⊘ {t('messageDeleted')}</span>;
  else if (m.decryptError) content = <span className="italic opacity-70">🔒 {t('cannotDecrypt')}</span>;
  else content = (
    <>
      {m.body?.att?.map((a, i) => <Media key={a.path || i} m={m} att={a} row={atts?.find((r) => r.storage_path === a.path)} mine={mine} />)}
      {m.body?.t && <RichText text={m.body.t} />}
    </>
  );

  return (
    <div id={`msg-${m.id}`} className={`flex px-3 py-0.5 ${mine ? 'justify-end' : 'justify-start'} animate-fadeUp`}>
      <div data-msg={m.id} className="relative max-w-[82%] sm:max-w-[65%]">
        <div
          onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={up}
          onContextMenu={(e) => { e.preventDefault(); onLongPress(m); }}
          onDoubleClick={() => onReact(m)}
          onClick={() => m.status === 'failed' && onRetry(m)}
          className={`no-select rounded-[20px] px-3 py-2 shadow-soft transition ${highlight ? 'ring-2 ring-accent' : ''} ${mine ? 'rounded-ee-md bg-bubble' : 'rounded-es-md bg-surface text-ink'}`}
          style={mine ? { color: ownText } : undefined}
        >
          {m.pinned_at && <div className="mb-0.5 flex items-center gap-1 text-[10px] opacity-70"><Icon name="pin" size={11} />{t('pinned')}</div>}
          {replyTo !== undefined && m.reply_to_id && (
            <button onClick={(e) => { e.stopPropagation(); onReplyClick(m.reply_to_id!); }} className="mb-1 block w-full rounded-xl border-s-4 border-accent bg-cur-10 px-2 py-1 text-start text-xs">
              <span className="block font-semibold text-accent">{replyTo ? (replyTo.sender_id === m.sender_id ? (mine ? t('you') : partnerName) : (mine ? partnerName : t('you'))) : ''}</span>
              <span className="line-clamp-2 opacity-80" dir="auto">{replyTo ? (replyTo.deleted_at ? t('messageDeleted') : replyTo.body?.t || (replyTo.kind === 'audio' ? t('voiceMessage') : replyTo.kind === 'image' ? t('photo') : replyTo.kind === 'video' ? t('video') : t('file'))) : '…'}</span>
            </button>
          )}
          {content}
          <div className="mt-0.5 flex items-center justify-end gap-1 text-[10.5px] opacity-70" dir="ltr">
            {favorite && <Icon name="star" size={11} />}
            {m.edited_at && !m.deleted_at && <span>{t('edited')}</span>}
            {m.expires_at && <Icon name="timer" size={11} />}
            <span>{formatTime(m.created_at, locale)}</span>
            {mine && <Ticks m={m} read={read} delivered={delivered} />}
          </div>
          {m.status === 'failed' && <div className="text-[11px] text-red-200">{t('failed')}</div>}
        </div>
        {reactionList.length > 0 && (
          <button onClick={() => onReact(m)} className={`absolute -bottom-3 ${mine ? 'end-2' : 'start-2'} flex gap-0.5 rounded-full bg-surface px-1.5 py-0.5 text-sm shadow-soft ring-1 ring-bg`}>
            {reactionList.map((e, i) => <span key={i}>{e}</span>)}
          </button>
        )}
        {reactionList.length > 0 && <div className="h-3" />}
      </div>
    </div>
  );
}

export const MessageBubble = memo(Bubble);
