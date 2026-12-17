import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { Avatar, FloatingHearts, Logo, Spinner } from '../components/ui';
import { MessageBubble } from '../components/chat/MessageBubble';
import { Composer } from '../components/chat/Composer';
import { ThemePicker } from '../components/chat/ThemePicker';
import { MessageActions } from '../components/chat/MessageActions';
import { formatDay, formatDuration, formatShort, formatTime, useI18n } from '../i18n';
import { useApp } from '../lib/app';
import { useChat, type CallRow, type Msg } from '../lib/chat';
import { useCall } from '../lib/call';
import { getPersonalUrl } from '../lib/media';
import { OWN_BUBBLE_TEXT, themeVars } from '../lib/themes';

type Item = { type: 'msg'; m: Msg; at: string } | { type: 'call'; c: CallRow; at: string };

export function ChatScreen() {
  const { t, locale } = useI18n();
  const nav = useNavigate();
  const [params] = useSearchParams();
  const app = useApp();
  const { me, partner, prefs, partnerOnline, partnerLastSeen, disappearSeconds, partnerKey, keyChanged, realtimeStatus } = app;
  const chat = useChat();
  const call = useCall();
  const scroller = useRef<HTMLDivElement>(null);
  const [replyTo, setReplyTo] = useState<Msg | null>(null);
  const [editing, setEditing] = useState<Msg | null>(null);
  const [actions, setActions] = useState<{ m: Msg; reactOnly?: boolean } | null>(null);
  const [themeOpen, setThemeOpen] = useState(false);
  const [search, setSearch] = useState<string | null>(params.get('q'));
  const [searching, setSearching] = useState(false);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [wallUrl, setWallUrl] = useState<string | null>(null);
  const [hearts, setHearts] = useState(0);
  const firstUnreadSeq = useRef<number | null>(null);
  const name = prefs.convName || partner?.displayName || '♥';

  useEffect(() => { chat.setActive(true); return () => chat.setActive(false); }, [chat.setActive]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (firstUnreadSeq.current === null && !chat.loading) firstUnreadSeq.current = chat.unread ? chat.myRead + 1 : -1; }, [chat.loading]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { let on = true; setWallUrl(null); if (prefs.wallpaperPath) getPersonalUrl(prefs.wallpaperPath).then((u) => on && setWallUrl(u)).catch(() => {}); return () => { on = false; }; }, [prefs.wallpaperPath]);

  // Merge messages with call log entries chronologically
  const items: Item[] = useMemo(() => {
    const list: Item[] = chat.messages.map((m) => ({ type: 'msg', m, at: m.created_at }));
    for (const c of chat.calls) list.push({ type: 'call', c, at: c.created_at });
    const oldest = chat.messages.find((m) => m.seq)?.created_at;
    return list.filter((i) => i.type === 'msg' || !chat.hasMore || !oldest || i.at >= oldest)
      .sort((a, b) => {
        if (a.type === 'msg' && b.type === 'msg') {
          const x = a.m, y = b.m;
          if (x.seq != null && y.seq != null) return x.seq - y.seq;
          if (x.seq == null && y.seq == null) return x.created_at.localeCompare(y.created_at);
          return x.seq == null ? 1 : -1;
        }
        return a.at.localeCompare(b.at);
      });
  }, [chat.messages, chat.calls, chat.hasMore]);

  // Keep scroll position stable when older messages are prepended; stick to bottom on new ones.
  const prevHeight = useRef(0);
  const prevFirst = useRef<string | undefined>();
  const prevLast = useRef<string | undefined>();
  useLayoutEffect(() => {
    const el = scroller.current; if (!el) return;
    const first = items[0]?.at, last = items.length ? (items[items.length - 1].type === 'msg' ? (items[items.length - 1] as any).m.id : items[items.length - 1].at) : undefined;
    if (prevFirst.current && first !== prevFirst.current && last === prevLast.current) {
      el.scrollTop += el.scrollHeight - prevHeight.current;
    } else if (last !== prevLast.current) {
      const lastItem = items[items.length - 1];
      const mineNew = lastItem?.type === 'msg' && lastItem.m.sender_id === me.id;
      if (atBottom || mineNew || !prevLast.current) el.scrollTop = el.scrollHeight;
      if (lastItem?.type === 'msg' && lastItem.m.sender_id !== me.id && prevLast.current) setHearts(Date.now());
    }
    prevHeight.current = el.scrollHeight; prevFirst.current = first; prevLast.current = last;
  }, [items]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (atBottom && document.visibilityState === 'visible') chat.markRead(); }, [atBottom, chat.messages.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const v = () => document.visibilityState === 'visible' && atBottom && chat.markRead(); document.addEventListener('visibilitychange', v); return () => document.removeEventListener('visibilitychange', v); }, [atBottom, chat]);

  const onScroll = () => {
    const el = scroller.current!;
    setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
    if (el.scrollTop < 200 && chat.hasMore && !chat.loadingOlder) void chat.loadOlder();
  };

  const scrollToMsg = useCallback(async (id: string) => {
    setSearch(null);
    let el = document.getElementById(`msg-${id}`);
    for (let i = 0; !el && i < 30 && chat.hasMore; i++) { await chat.loadOlder(); await new Promise((r) => setTimeout(r, 50)); el = document.getElementById(`msg-${id}`); }
    el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    setHighlight(id); setTimeout(() => setHighlight(null), 1800);
  }, [chat]);

  // Search (client-side: the server only has ciphertext)
  useEffect(() => {
    if (search === null) return;
    setSearching(true); chat.loadAll().finally(() => setSearching(false));
  }, [search !== null]); // eslint-disable-line react-hooks/exhaustive-deps
  const results = useMemo(() => {
    const q = search?.trim().toLowerCase(); if (!q) return [];
    return chat.messages.filter((m) => !m.deleted_at && (m.body?.t?.toLowerCase().includes(q) || m.body?.att?.some((a) => a.name?.toLowerCase().includes(q)))).reverse().slice(0, 200);
  }, [search, chat.messages]);

  // Long-press on empty chat background (~1s) opens the theme selector
  const bgTimer = useRef<number>();
  const bgStart = useRef<{ x: number; y: number } | null>(null);
  const bgDown = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('[data-msg],button,a,input,textarea')) return;
    bgStart.current = { x: e.clientX, y: e.clientY };
    bgTimer.current = window.setTimeout(() => { if ('vibrate' in navigator) navigator.vibrate?.(20); setThemeOpen(true); }, 1000);
  };
  const bgMove = (e: React.PointerEvent) => { if (bgStart.current && Math.hypot(e.clientX - bgStart.current.x, e.clientY - bgStart.current.y) > 12) clearTimeout(bgTimer.current); };
  const bgUp = () => { clearTimeout(bgTimer.current); bgStart.current = null; };

  const status = chat.partnerActivity === 'typing' ? t('typing') : chat.partnerActivity === 'recording' ? t('recording')
    : prefs.showOnline && partnerOnline ? t('online')
    : partnerLastSeen ? `${t('lastSeen')} ${formatShort(partnerLastSeen, locale, t)}${new Date(partnerLastSeen).toDateString() === new Date().toDateString() ? '' : ' ' + formatTime(partnerLastSeen, locale)}` : '';

  const pinned = useMemo(() => [...chat.messages].filter((m) => m.pinned_at && !m.deleted_at).sort((a, b) => (b.pinned_at ?? '').localeCompare(a.pinned_at ?? ''))[0], [chat.messages]);
  const chatVars = themeVars(prefs.chatTheme) as React.CSSProperties;
  const ownText = OWN_BUBBLE_TEXT[prefs.chatTheme];
  const canCall = !!partnerKey && call.state.phase === 'idle';

  let lastDay = '';
  return (
    <div className="app-h flex flex-col bg-bg text-ink px-safe" style={chatVars}>
      {/* Header */}
      <header className="glass z-10 flex items-center gap-2 border-b border-ink/5 px-2 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <button className="icon-btn" onClick={() => nav('/')} aria-label={t('back')}><Icon name="back" className="flip-rtl" /></button>
        {search === null ? (
          <>
            <Avatar path={prefs.convAvatarPath} name={name} size={40} online={prefs.showOnline && partnerOnline} />
            <div className="min-w-0 flex-1">
              <div className="truncate font-display text-lg font-semibold leading-tight">{name}</div>
              <div className={`truncate text-xs ${chat.partnerActivity ? 'text-accent' : 'text-ink/55'}`}>{realtimeStatus !== 'live' ? t('connecting') : status}</div>
            </div>
            <button className="icon-btn" disabled={!canCall} onClick={() => call.start('voice')} aria-label={t('voiceCall')}><Icon name="phone" /></button>
            <button className="icon-btn" disabled={!canCall} onClick={() => call.start('video')} aria-label={t('videoCall')}><Icon name="video" /></button>
            <button className="icon-btn" onClick={() => setSearch('')} aria-label={t('search')}><Icon name="search" /></button>
          </>
        ) : (
          <>
            <input autoFocus className="input py-2" placeholder={t('searchMessages')} value={search} onChange={(e) => setSearch(e.target.value)} dir="auto" />
            <button className="icon-btn" onClick={() => setSearch(null)}><Icon name="x" /></button>
          </>
        )}
      </header>

      {pinned && search === null && (
        <button onClick={() => scrollToMsg(pinned.id)} className="glass z-10 flex items-center gap-2 border-b border-ink/5 px-4 py-2 text-start text-sm">
          <Icon name="pin" size={16} className="text-accent" />
          <span className="truncate text-ink/80" dir="auto">{pinned.body?.t || t('pinned')}</span>
        </button>
      )}
      {keyChanged && <div className="bg-red-500/15 px-4 py-2 text-center text-xs text-red-300">{t('keyChanged')}</div>}
      {!partnerKey && <div className="bg-accent/10 px-4 py-2 text-center text-xs">{t('waitingPartnerKeys')}</div>}
      {disappearSeconds && search === null && <div className="flex items-center justify-center gap-1 py-1 text-[11px] text-ink/50"><Icon name="timer" size={12} />{t('disappearing')} · {fmtDisappear(disappearSeconds)}</div>}

      {/* Search results */}
      {search !== null ? (
        <div className="scroll-y flex-1">
          {searching && <div className="flex justify-center p-4"><Spinner /></div>}
          {search.trim() && !searching && results.length === 0 && <p className="p-6 text-center text-ink/50">{t('noResults')}</p>}
          {results.map((m) => (
            <button key={m.id} onClick={() => scrollToMsg(m.id)} className="flex w-full flex-col gap-0.5 border-b border-ink/5 px-4 py-3 text-start">
              <span className="text-xs text-accent">{m.sender_id === me.id ? t('you') : name} · {formatShort(m.created_at, locale, t)}</span>
              <span className="line-clamp-2 text-sm" dir="auto">{m.body?.t || m.body?.att?.[0]?.name}</span>
            </button>
          ))}
        </div>
      ) : (
        <div className="relative min-h-0 flex-1">
          {/* Wallpaper & watermark */}
          {wallUrl && <div className="pointer-events-none absolute inset-0 bg-cover bg-center" style={{ backgroundImage: `url(${wallUrl})`, opacity: prefs.wallpaperOpacity }} />}
          {prefs.showWatermark && <div className="pointer-events-none absolute inset-0 flex items-center justify-center opacity-[0.05]"><Logo size={110} /></div>}
          <FloatingHearts trigger={hearts} />

          <div ref={scroller} onScroll={onScroll} onPointerDown={bgDown} onPointerMove={bgMove} onPointerUp={bgUp} onPointerCancel={bgUp}
            className="scroll-y relative h-full py-3" style={{ overflowAnchor: 'none' }}>
            {chat.loadingOlder && <div className="flex justify-center py-2"><Spinner /></div>}
            {!chat.hasMore && !chat.loading && <div className="mx-auto my-4 w-fit rounded-full bg-surface/80 px-4 py-1.5 text-center text-[11px] text-ink/60">🔒 {t('encryption')}</div>}
            {chat.loading && <div className="flex justify-center py-8"><Spinner /></div>}
            {items.map((it) => {
              const day = new Date(it.at).toDateString();
              const sep = day !== lastDay ? (lastDay = day, <div className="sticky top-1 z-[1] my-2 flex justify-center"><span className="rounded-full bg-surface/90 px-3 py-1 text-[11px] text-ink/70 shadow-soft">{formatDay(it.at, locale, t)}</span></div>) : null;
              if (it.type === 'call') {
                const c = it.c; const missed = (c.status === 'missed' || c.status === 'declined') && c.callee_id === me.id;
                const dur = c.answered_at && c.ended_at ? (new Date(c.ended_at).getTime() - new Date(c.answered_at).getTime()) / 1000 : 0;
                return (
                  <Fragment key={`c-${c.id}`}>{sep}
                    <div className="my-1 flex justify-center">
                      <span className={`flex items-center gap-2 rounded-full px-3 py-1.5 text-xs shadow-soft ${missed ? 'bg-red-500/15 text-red-300' : 'bg-surface text-ink/75'}`}>
                        <Icon name={missed ? 'missed' : c.media === 'video' ? 'video' : 'phone'} size={14} />
                        {missed ? t('missedCall') : c.status === 'declined' ? t('callDeclined') : `${c.caller_id === me.id ? t('outgoing') : t('incoming')} ${c.media === 'video' ? t('videoCall') : t('voiceCall')}`}
                        {dur > 0 && ` · ${formatDuration(dur)}`} · {formatTime(c.created_at, locale)}
                      </span>
                    </div>
                  </Fragment>
                );
              }
              const m = it.m; const mine = m.sender_id === me.id;
              const showUnread = firstUnreadSeq.current && firstUnreadSeq.current > 0 && m.seq === firstUnreadSeq.current && !mine;
              return (
                <Fragment key={m.id}>{sep}
                  {showUnread && <div className="my-2 text-center text-[11px] font-medium text-accent">— {t('newMessages')} —</div>}
                  <MessageBubble m={m} mine={mine} atts={chat.atts[m.id]} reactions={chat.reactions[m.id]}
                    replyTo={m.reply_to_id ? chat.byId[m.reply_to_id] ?? null : undefined} partnerName={name}
                    read={!!m.seq && m.seq <= chat.partnerRead} delivered={!!m.seq && m.seq <= chat.partnerDelivered}
                    favorite={!!chat.myState[m.id]?.favorite} highlight={highlight === m.id} ownText={ownText}
                    onLongPress={(x) => setActions({ m: x })} onReact={(x) => setActions({ m: x, reactOnly: true })}
                    onRetry={(x) => chat.retry(x.client_id)} onReplyClick={scrollToMsg} />
                </Fragment>
              );
            })}
            {chat.partnerActivity && (
              <div className="flex px-3 py-1"><div className="flex items-center gap-1 rounded-[20px] rounded-es-md bg-surface px-4 py-3">
                {[0, 1, 2].map((i) => <span key={i} className="h-2 w-2 animate-bounce rounded-full bg-accent" style={{ animationDelay: `${i * 0.15}s` }} />)}
              </div></div>
            )}
          </div>

          {!atBottom && (
            <button onClick={() => { scroller.current!.scrollTo({ top: scroller.current!.scrollHeight, behavior: 'smooth' }); }}
              className="absolute bottom-3 end-3 flex h-10 w-10 items-center justify-center rounded-full bg-surface shadow-soft">
              <Icon name="chevron" className="rotate-90" />
              {chat.unread > 0 && <span className="absolute -top-1 end-0 min-w-[18px] rounded-full bg-accent px-1 text-[10px] leading-[18px] text-bg">{chat.unread}</span>}
            </button>
          )}
        </div>
      )}

      {search === null && (
        <Composer replyTo={replyTo} editing={editing} partnerName={name} onDone={() => { setReplyTo(null); setEditing(null); }} />
      )}

      {actions && <MessageActions m={actions.m} reactOnly={actions.reactOnly} onClose={() => setActions(null)} onReply={(m) => { setEditing(null); setReplyTo(m); }} onEdit={(m) => { setReplyTo(null); setEditing(m); }} />}
      <ThemePicker open={themeOpen} onClose={() => setThemeOpen(false)} />
    </div>
  );
}

export function fmtDisappear(s: number) {
  if (s >= 86400) return `${Math.round(s / 86400)}d`;
  if (s >= 3600) return `${Math.round(s / 3600)}h`;
  return `${Math.round(s / 60)}m`;
}
