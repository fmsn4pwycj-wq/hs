import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../i18n';

/** Square crop with drag + zoom; outputs a 512px JPEG blob. */
export function ImageCropper({ file, onDone, onCancel, round = true, aspect = 1 }: { file: File; onDone: (b: Blob) => void; onCancel: () => void; round?: boolean; aspect?: number }) {
  const { t } = useI18n();
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [zoom, setZoom] = useState(1);
  const [off, setOff] = useState({ x: 0, y: 0 });
  const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const box = 280; const bw = aspect >= 1 ? box : box * aspect; const bh = aspect >= 1 ? box / aspect : box;

  useEffect(() => {
    const url = URL.createObjectURL(file); const i = new Image();
    i.onload = () => setImg(i); i.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const base = img ? Math.max(bw / img.width, bh / img.height) : 1;
  const s = base * zoom;

  const finish = () => {
    if (!img) return;
    const outW = aspect >= 1 ? 1080 : Math.round(1080 * aspect); const outH = aspect >= 1 ? Math.round(1080 / aspect) : 1080;
    const scaleOut = outW / bw;
    const c = document.createElement('canvas'); c.width = outW; c.height = outH;
    const ctx = c.getContext('2d')!;
    const dw = img.width * s * scaleOut, dh = img.height * s * scaleOut;
    ctx.drawImage(img, (outW - dw) / 2 + off.x * scaleOut, (outH - dh) / 2 + off.y * scaleOut, dw, dh);
    c.toBlob((b) => b && onDone(b), 'image/jpeg', 0.86);
  };

  return (
    <div className="fixed inset-0 z-[70] flex flex-col items-center justify-center gap-6 bg-black/90 p-6" dir="ltr">
      <div className="relative overflow-hidden touch-none" style={{ width: bw, height: bh, borderRadius: round ? '50%' : 24 }}
        onPointerDown={(e) => { (e.target as Element).setPointerCapture(e.pointerId); drag.current = { x: e.clientX, y: e.clientY, ox: off.x, oy: off.y }; }}
        onPointerMove={(e) => { if (drag.current) setOff({ x: drag.current.ox + e.clientX - drag.current.x, y: drag.current.oy + e.clientY - drag.current.y }); }}
        onPointerUp={() => { drag.current = null; }}>
        {img && <img src={img.src} alt="" draggable={false} className="absolute left-1/2 top-1/2 max-w-none select-none"
          style={{ width: img.width * s, height: img.height * s, transform: `translate(calc(-50% + ${off.x}px), calc(-50% + ${off.y}px))` }} />}
        <div className="pointer-events-none absolute inset-0 ring-2 ring-white/70" style={{ borderRadius: round ? '50%' : 24 }} />
      </div>
      <label className="flex w-64 items-center gap-3 text-sm text-white/80">{t('zoom')}
        <input type="range" min={1} max={4} step={0.01} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} className="flex-1 accent-[#D6B36B]" />
      </label>
      <div className="flex gap-3">
        <button className="btn bg-white/10 text-white" onClick={onCancel}>{t('cancel')}</button>
        <button className="btn bg-[#D6B36B] text-black" onClick={finish}>{t('crop')}</button>
      </div>
    </div>
  );
}
