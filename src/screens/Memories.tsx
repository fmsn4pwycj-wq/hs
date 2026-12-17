import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { Segmented, Sheet, Spinner, Toggle, useToast } from '../components/ui';
import { MediaViewer } from '../components/chat/MediaViewer';
import { formatShort, useI18n } from '../i18n';
import { useApp } from '../lib/app';
import { useChat, type Msg, type Row } from '../lib/chat';
import { open as openEnv, seal } from '../lib/crypto';
import { compressImage, getDecryptedUrl, uploadEncrypted, validateFile, videoInfo, type AttMeta } from '../lib/media';
import { supabase } from '../lib/supabase';
import type { StringKey } from '../i18n/strings';

interface Enc { ciphertext: string; nonce: string; wrapped_keys: Record<string, string>; created_by: string; encrypted_by: string; }
interface Album extends Enc { id: string; kind: 'photo' | 'video'; cover_item_id: string | null; created_at: string; }
interface Item extends Enc { id: string; album_id: string; storage_path: string; category: 'image' | 'video'; size_bytes: number; created_at: string; }
interface DateRow extends Enc { id: string; occasion_date: string; kind: 'anniversary' | 'birthday' | 'special' | 'other'; recurring: boolean; }
type ItemBody = { caption?: string; att: AttMeta };

function useCrypto() {
  const { me, partner, identity, myKey, partnerKey } = useApp();
  const members = useMemo(() => (partner && partnerKey ? { [me.id]: myKey.public_key, [partner.id]: partnerKey } : null), [me.id, partner, partnerKey, myKey.public_key]);
  const dec = useCallback(<T,>(r: Enc): T | null => {
    const pub = r.encrypted_by === me.id ? myKey.public_key : partnerKey;
    if (!pub) return null;
    try { return openEnv<T>(r, me.id, identity, pub); } catch { return null; }
  }, [me.id, identity, myKey.public_key, partnerKey]);
  const enc = useCallback((payload: unknown) => { if (!members) throw new Error('waitingPartnerKeys'); return { ...seal(payload, identity, members), encrypted_by: me.id }; }, [identity, members, me.id]);
  return { dec, enc, ready: !!members };
}

export function Memories() {
  const { t } = useI18n();
  const [tab, setTab] = useState<'albums' | 'favorites' | 'dates'>('albums');
  return (
    <div className="flex h-full flex-col pt-safe px-safe">
      <header className="px-5 pb-3 pt-4">
        <h1 className="font-display text-3xl font-semibold text-accent">{t('memories')}</h1>
      </header>
      <div className="px-4 pb-3">
        <Segmented value={tab} onChange={setTab} options={[{ v: 'albums', label: t('albums') }, { v: 'favorites', label: t('favorites') }, { v: 'dates', label: t('dates') }]} />
      </div>
      <div className="scroll-y min-h-0 flex-1 px-4 pb-6">
        {tab === 'albums' && <Albums />}
        {tab === 'favorites' && <Favorites />}
        {tab === 'dates' && <Dates />}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ albums
function Albums() {
  const { t } = useI18n();
  const toast = useToast();
  const { conversationId, bus } = useApp();
  const { dec, enc, ready } = useCrypto();
  const [albums, setAlbums] = useState<Album[]>([]);
  const [items, setItems] = useState<Item[]>([]);
  const [kind, setKind] = useState<'photo' | 'video'>('photo');
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const [a, i] = await Promise.all([
      supabase.from('memory_albums').select('*').eq('conversation_id', conversationId).order('created_at', { ascending: false }),
      supabase.from('memory_items').select('*').eq('conversation_id', conversationId).order('created_at', { ascending: false }),
    ]);
    setAlbums((a.data ?? []) as Album[]); setItems((i.data ?? []) as Item[]); setLoading(false);
  }, [conversationId]);
  useEffect(() => { void load(); return bus.on('db:memories', () => void load()); }, [load, bus]);

  const create = async () => {
    try {
      const e = enc({ title: title.trim() || t('newAlbum') });
      const { error } = await supabase.from('memory_albums').insert({ conversation_id: conversationId, kind, ...e });
      if (error) throw error;
      setCreating(false); setTitle(''); void load();
    } catch (e: any) { toast(e.message); }
  };

  const album = albums.find((a) => a.id === openId);
  if (album) return <AlbumView album={album} items={items.filter((i) => i.album_id === album.id)} onBack={() => setOpenId(null)} reload={load} />;

  const list = albums.filter((a) => a.kind === kind);
  return (
    <>
      <div className="mb-4 flex items-center gap-2">
        <div className="flex-1"><Segmented value={kind} onChange={setKind} options={[{ v: 'photo', label: t('photoAlbums') }, { v: 'video', label: t('videoAlbums') }]} /></div>
        <button className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent text-bg shadow-soft transition active:scale-95 disabled:opacity-50" disabled={!ready} onClick={() => setCreating(true)} aria-label={t('newAlbum')}><Icon name="plus" /></button>
      </div>
      {loading ? <div className="flex justify-center p-6"><Spinner /></div> : list.length === 0 ? <Empty /> : (
        <div className="grid grid-cols-2 gap-3">
          {list.map((a) => {
            const meta = dec<{ title: string }>(a);
            const its = items.filter((i) => i.album_id === a.id);
            const cover = its.find((i) => i.id === a.cover_item_id) ?? its[0];
            const coverBody = cover ? dec<ItemBody>(cover) : null;
            return (
              <button key={a.id} onClick={() => setOpenId(a.id)} className="card overflow-hidden text-start animate-fadeUp">
                <div className="relative aspect-square bg-bg/50">
                  {coverBody?.att.thumb ? <CoverImg att={coverBody.att} /> : <div className="flex h-full items-center justify-center text-accent/50"><Icon name="gallery" size={36} /></div>}
                </div>
                <div className="p-3"><div className="truncate font-display text-lg font-semibold" dir="auto">{meta?.title ?? '🔒'}</div><div className="text-xs text-ink/50">{its.length}</div></div>
              </button>
            );
          })}
        </div>
      )}
      <Sheet open={creating} onClose={() => setCreating(false)} title={t('newAlbum')}>
        <input className="input mb-3" placeholder={t('albumTitle')} value={title} onChange={(e) => setTitle(e.target.value)} dir="auto" autoFocus />
        <div className="mb-3"><Segmented value={kind} onChange={setKind} options={[{ v: 'photo', label: t('photo') }, { v: 'video', label: t('video') }]} /></div>
        <button className="btn-accent w-full" onClick={create}>{t('save')}</button>
      </Sheet>
    </>
  );
}

function CoverImg({ att }: { att: AttMeta }) {
  const [url, setUrl] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (att.cat !== 'image') return;
    const el = ref.current; if (!el) return;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { io.disconnect(); getDecryptedUrl(att).then(setUrl).catch(() => {}); } }, { rootMargin: '200px' });
    io.observe(el); return () => io.disconnect();
  }, [att]);
  return (
    <div ref={ref} className="absolute inset-0">
      {att.thumb && <img src={att.thumb} alt="" className="absolute inset-0 h-full w-full scale-110 object-cover blur-sm" />}
      {url && <img src={url} alt="" className="absolute inset-0 h-full w-full object-cover" />}
      {att.cat === 'video' && <span className="absolute inset-0 flex items-center justify-center text-white"><Icon name="play" /></span>}
    </div>
  );
}

function AlbumView({ album, items, onBack, reload }: { album: Album; items: Item[]; onBack: () => void; reload: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const { conversationId, me } = useApp();
  const { dec, enc } = useCrypto();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(0);
  const [viewer, setViewer] = useState<{ item: Item; body: ItemBody; url: string } | null>(null);
  const [caption, setCaption] = useState('');
  const meta = dec<{ title: string }>(album);

  const add = async (files: FileList | null) => {
    if (!files) return;
    const list = Array.from(files).slice(0, 30);
    setBusy(list.length);
    for (const f of list) {
      try {
        const cat = f.type.startsWith('video/') ? 'video' : 'image';
        const err = validateFile(f, cat); if (err) { toast(`${f.name}: ${t(err)}`); continue; }
        let blob: Blob = f; const att: Partial<AttMeta> = { mime: f.type, cat, name: f.name };
        if (cat === 'image') { const c = await compressImage(f); blob = c.blob; att.mime = c.blob.type || 'image/jpeg'; att.w = c.w; att.h = c.h; att.thumb = c.thumb; }
        else { const v = await videoInfo(f); att.w = v.w; att.h = v.h; att.dur = v.dur; att.thumb = v.thumb; }
        const up = await uploadEncrypted('memories', conversationId, me.id, blob);
        const body: ItemBody = { att: { ...(att as AttMeta), path: up.path, key: up.key, size: up.size } };
        const { error } = await supabase.from('memory_items').insert({ album_id: album.id, conversation_id: conversationId, storage_path: up.path, category: cat, size_bytes: up.size, ...enc(body) });
        if (error) { await supabase.storage.from('vault').remove([up.path]); throw error; }
      } catch (e: any) { toast(e.message ?? 'Error'); }
      setBusy((b) => b - 1);
    }
    reload();
  };

  const openItem = async (item: Item) => {
    const body = dec<ItemBody>(item); if (!body) return;
    try { const url = await getDecryptedUrl(body.att); setViewer({ item, body, url }); setCaption(body.caption ?? ''); } catch { toast('Error'); }
  };

  const saveCaption = async () => {
    if (!viewer) return;
    const { error } = await supabase.from('memory_items').update(enc({ ...viewer.body, caption: caption.trim() })).eq('id', viewer.item.id);
    if (error) toast(error.message); else { toast(t('done')); reload(); }
  };

  return (
    <div>
      <div className="mb-4 flex items-center gap-2">
        <button className="icon-btn" onClick={onBack}><Icon name="back" className="flip-rtl" /></button>
        <h2 className="flex-1 truncate font-display text-2xl font-semibold" dir="auto">{meta?.title ?? '🔒'}</h2>
        <button className="icon-btn text-red-400" onClick={async () => {
          if (!confirm(t('confirmDelete'))) return;
          const { error } = await supabase.from('memory_albums').delete().eq('id', album.id);
          if (error) toast(error.message); else { onBack(); reload(); }
        }}><Icon name="trash" /></button>
        <button className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent text-bg shadow-soft transition active:scale-95 disabled:opacity-50" onClick={() => input.current?.click()} aria-label={t('addMedia')}><Icon name="plus" size={24} /></button>
      </div>
      <input ref={input} type="file" hidden multiple accept="image/*,video/*" onChange={(e) => { void add(e.target.files); e.target.value = ''; }} />
      {busy > 0 && <div className="mb-3 flex items-center gap-2 text-sm text-ink/60"><Spinner size={16} /> {t('uploading')} ({busy})</div>}
      {items.length === 0 && !busy ? (
        <button onClick={() => input.current?.click()} className="flex w-full flex-col items-center gap-3 rounded-3xl border-2 border-dashed border-accent/40 py-16 text-accent">
          <Icon name="plus" size={36} /><span>{t('addMedia')}</span>
        </button>
      ) : (
        <div className="grid grid-cols-3 gap-1.5">
          {items.map((i) => {
            const b = dec<ItemBody>(i);
            return <button key={i.id} onClick={() => openItem(i)} className="relative aspect-square overflow-hidden rounded-xl bg-bg/50">{b && <CoverImg att={b.att} />}</button>;
          })}
        </div>
      )}
      {viewer && (
        <>
          <MediaViewer url={viewer.url} mime={viewer.body.att.mime} name={viewer.body.att.name} privateMedia={false} caption={viewer.body.caption} onClose={() => setViewer(null)} />
          <div className="fixed inset-x-0 bottom-0 z-[96] flex flex-col gap-2 bg-black/80 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <div className="flex gap-2">
              <input className="input flex-1 py-2" placeholder={t('caption')} value={caption} onChange={(e) => setCaption(e.target.value)} dir="auto" />
              <button className="btn-accent px-4 py-2" onClick={saveCaption}>{t('save')}</button>
            </div>
            <div className="flex justify-center gap-2">
              <button className="btn bg-white/10 px-3 py-1.5 text-sm text-white" onClick={async () => { const { error } = await supabase.from('memory_albums').update({ cover_item_id: viewer.item.id, ...enc(meta ?? { title: '' }) }).eq('id', album.id); toast(error ? error.message : t('done')); reload(); }}>{t('setCover')}</button>
              <button className="btn bg-red-500/80 px-3 py-1.5 text-sm text-white" onClick={async () => { if (!confirm(t('confirmDelete'))) return; await supabase.from('memory_items').delete().eq('id', viewer.item.id); setViewer(null); reload(); }}>{t('delete')}</button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ favorites
function Favorites() {
  const { t, locale } = useI18n();
  const nav = useNavigate();
  const { me, prefs, partner } = useApp();
  const { decryptRow, myState } = useChat();
  const [list, setList] = useState<Msg[] | null>(null);
  useEffect(() => {
    (async () => {
      const { data: s } = await supabase.from('message_user_state').select('message_id').eq('user_id', me.id).eq('favorite', true);
      const ids = (s ?? []).map((x) => x.message_id);
      if (!ids.length) { setList([]); return; }
      const { data } = await supabase.from('messages').select('*').in('id', ids).order('seq', { ascending: false });
      setList(((data ?? []) as Row[]).map(decryptRow).filter((m) => !m.deleted_at));
    })();
  }, [me.id, decryptRow, myState]);
  if (!list) return <div className="flex justify-center p-6"><Spinner /></div>;
  if (!list.length) return <Empty />;
  return (
    <div className="space-y-2">
      {list.map((m) => (
        <button key={m.id} onClick={() => nav('/chat')} className="card block w-full p-4 text-start animate-fadeUp">
          <div className="mb-1 flex justify-between text-xs text-accent"><span>{m.sender_id === me.id ? t('you') : prefs.convName || partner?.displayName}</span><span className="text-ink/50">{formatShort(m.created_at, locale, t)}</span></div>
          <p className="line-clamp-4 whitespace-pre-wrap" dir="auto">{m.body?.t || (m.kind === 'audio' ? `🎤 ${t('voiceMessage')}` : m.kind === 'image' ? `📷 ${t('photo')}` : m.kind === 'video' ? `🎬 ${t('video')}` : `📄 ${m.body?.att?.[0]?.name ?? ''}`)}</p>
        </button>
      ))}
    </div>
  );
}

// ------------------------------------------------------------------ important dates
const KINDS: { v: DateRow['kind']; label: StringKey; e: string }[] = [
  { v: 'anniversary', label: 'anniversary', e: '💍' }, { v: 'birthday', label: 'birthday', e: '🎂' }, { v: 'special', label: 'special', e: '✨' }, { v: 'other', label: 'other', e: '📌' },
];

function nextOccurrence(d: string, recurring: boolean) {
  const [y, m, day] = d.split('-').map(Number);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  let n = new Date(y, m - 1, day);
  if (recurring) { n = new Date(today.getFullYear(), m - 1, day); if (n < today) n = new Date(today.getFullYear() + 1, m - 1, day); }
  return { date: n, days: Math.round((n.getTime() - today.getTime()) / 86400000), years: n.getFullYear() - y };
}

function Dates() {
  const { t, locale } = useI18n();
  const toast = useToast();
  const { conversationId, bus } = useApp();
  const { dec, enc, ready } = useCrypto();
  const [rows, setRows] = useState<DateRow[] | null>(null);
  const [edit, setEdit] = useState<Partial<DateRow> & { title?: string; notes?: string } | null>(null);

  const load = useCallback(async () => {
    const { data } = await supabase.from('important_dates').select('*').eq('conversation_id', conversationId);
    setRows((data ?? []) as DateRow[]);
  }, [conversationId]);
  useEffect(() => { void load(); return bus.on('db:memories', () => void load()); }, [load, bus]);

  const save = async () => {
    if (!edit?.occasion_date) return;
    try {
      const payload = { occasion_date: edit.occasion_date, kind: edit.kind ?? 'special', recurring: edit.recurring ?? true, ...enc({ title: edit.title?.trim() || t(edit.kind ?? 'special'), notes: edit.notes?.trim() ?? '' }) };
      const { error } = edit.id ? await supabase.from('important_dates').update(payload).eq('id', edit.id) : await supabase.from('important_dates').insert({ conversation_id: conversationId, ...payload });
      if (error) throw error;
      setEdit(null); void load();
    } catch (e: any) { toast(e.message); }
  };

  const sorted = (rows ?? []).map((r) => ({ r, n: nextOccurrence(r.occasion_date, r.recurring), b: dec<{ title: string; notes: string }>(r) })).sort((a, b) => a.n.days - b.n.days);
  return (
    <>
      <button className="btn-accent mb-4 w-full" disabled={!ready} onClick={() => setEdit({ kind: 'anniversary', recurring: true })}><Icon name="plus" /> {t('newDate')}</button>
      {!rows ? <div className="flex justify-center p-6"><Spinner /></div> : sorted.length === 0 ? <Empty /> : (
        <div className="space-y-2">
          {sorted.map(({ r, n, b }) => (
            <button key={r.id} onClick={() => setEdit({ ...r, title: b?.title, notes: b?.notes })} className="card flex w-full items-center gap-4 p-4 text-start animate-fadeUp">
              <span className="text-3xl">{KINDS.find((k) => k.v === r.kind)?.e}</span>
              <div className="min-w-0 flex-1">
                <div className="truncate font-display text-lg font-semibold" dir="auto">{b?.title ?? '🔒'}</div>
                <div className="text-xs text-ink/55">{new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric' }).format(n.date)}{r.recurring && n.years > 0 ? ` · ${n.years}` : ''}</div>
              </div>
              <div className="text-end">
                {n.days === 0 ? <span className="font-semibold text-accent">{t('isToday')}</span>
                  : n.days > 0 ? <><div className="font-display text-2xl font-semibold text-accent">{n.days}</div><div className="text-[10px] text-ink/50">{t('daysLeft')}</div></> : null}
              </div>
            </button>
          ))}
        </div>
      )}
      <Sheet open={!!edit} onClose={() => setEdit(null)} title={edit?.id ? t('edit') : t('newDate')}>
        {edit && <div className="space-y-3">
          <input className="input" placeholder={t('occasion')} value={edit.title ?? ''} onChange={(e) => setEdit({ ...edit, title: e.target.value })} dir="auto" />
          <input className="input" type="date" value={edit.occasion_date ?? ''} onChange={(e) => setEdit({ ...edit, occasion_date: e.target.value })} />
          <Segmented value={edit.kind ?? 'special'} onChange={(v) => setEdit({ ...edit, kind: v })} options={KINDS.map((k) => ({ v: k.v, label: `${k.e} ${t(k.label)}` }))} />
          <Toggle checked={edit.recurring ?? true} onChange={(v) => setEdit({ ...edit, recurring: v })} label={t('recurring')} />
          <textarea className="input min-h-[80px]" placeholder={t('notes')} value={edit.notes ?? ''} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} dir="auto" />
          <div className="flex gap-2">
            {edit.id && <button className="btn bg-red-500/80 text-white" onClick={async () => { if (confirm(t('confirmDelete'))) { await supabase.from('important_dates').delete().eq('id', edit.id!); setEdit(null); void load(); } }}><Icon name="trash" /></button>}
            <button className="btn-accent flex-1" onClick={save}>{t('save')}</button>
          </div>
        </div>}
      </Sheet>
    </>
  );
}

function Empty() {
  const { t } = useI18n();
  return <div className="flex flex-col items-center gap-2 py-16 text-ink/40"><Icon name="gallery" size={40} /><span>{t('empty')}</span></div>;
}
