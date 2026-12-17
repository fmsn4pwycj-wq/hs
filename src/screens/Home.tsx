import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon } from '../components/Icon';
import { Avatar, Logo } from '../components/ui';
import { formatShort, useI18n } from '../i18n';
import { useApp } from '../lib/app';
import { useChat } from '../lib/chat';
import { previewOf } from '../lib/preview';
import { isIOS, isStandalone } from '../lib/push';

export function Home() {
  const { t, locale } = useI18n();
  const nav = useNavigate();
  const { partner, prefs, partnerOnline, realtimeStatus } = useApp();
  const { lastMessage, unread, partnerActivity } = useChat();
  const [q, setQ] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [showInstall, setShowInstall] = useState(false);
  const name = prefs.convName || partner?.displayName || '♥';

  useEffect(() => { setShowInstall(!isStandalone() && !localStorage.getItem('hs.installDismissed')); }, []);

  return (
    <div className="flex h-full flex-col pt-safe px-safe">
      <header className="flex items-center justify-between px-5 pb-2 pt-4">
        <div>
          <Logo size={34} />
          <p className="mt-1 font-display text-sm italic text-ink/55">{t('slogan')}</p>
        </div>
        <div className="flex gap-1">
          <button className="icon-btn" aria-label={t('search')} onClick={() => setSearchOpen((s) => !s)}><Icon name="search" /></button>
          <button className="icon-btn" aria-label={t('settings')} onClick={() => nav('/settings')}><Icon name="settings" /></button>
        </div>
      </header>

      {searchOpen && (
        <form className="px-5 pb-2 animate-fadeUp" onSubmit={(e) => { e.preventDefault(); if (q.trim()) nav(`/chat?q=${encodeURIComponent(q.trim())}`); }}>
          <input autoFocus className="input" placeholder={t('searchMessages')} value={q} onChange={(e) => setQ(e.target.value)} />
        </form>
      )}

      {realtimeStatus === 'down' && <div className="mx-5 mb-2 flex items-center gap-2 rounded-2xl bg-surface px-4 py-2 text-sm text-ink/70"><Icon name="wifiOff" size={18} />{t('offline')}</div>}

      <div className="scroll-y flex-1 px-4 pt-2">
        <button onClick={() => nav('/chat')} className="card flex w-full items-center gap-4 p-4 text-start transition active:scale-[.99] animate-fadeUp">
          <Avatar path={prefs.convAvatarPath} name={name} size={58} online={prefs.showOnline && partnerOnline} />
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline justify-between gap-2">
              <span className="truncate font-display text-xl font-semibold">{name}</span>
              {lastMessage && <span className={`shrink-0 text-xs ${unread ? 'text-accent' : 'text-ink/50'}`}>{formatShort(lastMessage.created_at, locale, t)}</span>}
            </div>
            <div className="mt-0.5 flex items-center justify-between gap-2">
              <span className="truncate text-sm text-ink/60">
                {partnerActivity ? <span className="text-accent">{t(partnerActivity === 'recording' ? 'recording' : 'typing')}</span>
                  : prefs.hidePreview ? '••••••' : previewOf(lastMessage, t)}
              </span>
              {unread > 0 && <span className="min-w-[22px] rounded-full bg-accent px-1.5 text-center text-xs font-semibold leading-[22px] text-bg">{unread > 99 ? '99+' : unread}</span>}
            </div>
          </div>
        </button>

        {showInstall && (
          <div className="card mt-4 p-4 text-sm">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="font-medium text-accent">{t('installApp')}</p>
                <p className="mt-1 text-ink/65">{isIOS() ? t('iosPushHint') : t('installHint')}</p>
              </div>
              <button className="icon-btn h-8 w-8" onClick={() => { localStorage.setItem('hs.installDismissed', '1'); setShowInstall(false); }}><Icon name="x" size={18} /></button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
