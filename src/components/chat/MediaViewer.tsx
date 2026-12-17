import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../Icon';

/** Full-screen viewer. Private media (view-once / timed) has no download/share controls.
 *  Note: no web app can technically prevent screenshots or screen recording. */
export function MediaViewer({ url, mime, name, privateMedia, onClose, caption }: { url: string; mime: string; name?: string; privateMedia: boolean; onClose: () => void; caption?: string }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  const isVideo = mime.startsWith('video/');
  // Rendered into <body> so no parent (animations, scroll areas) can shrink or clip it.
  return createPortal(
    <div className="fixed inset-0 z-[95] flex flex-col bg-black" style={{ height: '100dvh' }} onContextMenu={(e) => privateMedia && e.preventDefault()} onClick={onClose}>
      <div className="absolute inset-x-0 top-0 z-10 flex items-center justify-between bg-gradient-to-b from-black/60 to-transparent p-3 pt-[max(0.75rem,env(safe-area-inset-top))] text-white" onClick={(e) => e.stopPropagation()}>
        <button className="icon-btn text-white" onClick={onClose} aria-label="close"><Icon name="x" /></button>
        {!privateMedia && <a className="icon-btn text-white" href={url} download={name || (isVideo ? 'video' : 'photo')} aria-label="download"><Icon name="download" /></a>}
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center">
        {isVideo
          ? <video src={url} controls autoPlay playsInline onClick={(e) => e.stopPropagation()} className="h-full w-full object-contain" controlsList={privateMedia ? 'nodownload noplaybackrate' : undefined} disablePictureInPicture={privateMedia} />
          : <img src={url} alt="" onClick={(e) => e.stopPropagation()} className={`h-full w-full object-contain ${privateMedia ? 'private-media' : ''}`} draggable={!privateMedia} />}
      </div>
      {caption && <p className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent p-4 pb-[max(1rem,env(safe-area-inset-bottom))] text-center text-white/90" dir="auto">{caption}</p>}
    </div>,
    document.body,
  );
}
