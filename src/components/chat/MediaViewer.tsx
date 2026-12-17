import { useEffect } from 'react';
import { Icon } from '../Icon';

/** Full-screen viewer. Private media (view-once / timed) has no download/share controls.
 *  Note: no web app can technically prevent screenshots or screen recording. */
export function MediaViewer({ url, mime, name, privateMedia, onClose, caption }: { url: string; mime: string; name?: string; privateMedia: boolean; onClose: () => void; caption?: string }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  const isVideo = mime.startsWith('video/');
  return (
    <div className="fixed inset-0 z-[75] flex flex-col bg-black pt-safe pb-safe" onContextMenu={(e) => privateMedia && e.preventDefault()}>
      <div className="flex items-center justify-between p-3 text-white">
        <button className="icon-btn text-white" onClick={onClose} aria-label="close"><Icon name="x" /></button>
        {!privateMedia && <a className="icon-btn text-white" href={url} download={name || (isVideo ? 'video' : 'photo')} aria-label="download"><Icon name="download" /></a>}
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center p-2">
        {isVideo
          ? <video src={url} controls autoPlay playsInline className="max-h-full max-w-full" controlsList={privateMedia ? 'nodownload noplaybackrate' : undefined} disablePictureInPicture={privateMedia} />
          : <img src={url} alt="" className={`max-h-full max-w-full object-contain ${privateMedia ? 'private-media' : ''}`} draggable={!privateMedia} />}
      </div>
      {caption && <p className="p-4 text-center text-white/90" dir="auto">{caption}</p>}
    </div>
  );
}
