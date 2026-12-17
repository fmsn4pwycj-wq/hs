import { NavLink } from 'react-router-dom';
import { Icon, type IconName } from './Icon';
import { useI18n } from '../i18n';
import { useChat } from '../lib/chat';

export function BottomNav() {
  const { t } = useI18n();
  const { unread } = useChat();
  const items: { to: string; icon: IconName; label: string; badge?: number }[] = [
    { to: '/', icon: 'home', label: t('home') },
    { to: '/chat', icon: 'chat', label: t('chat'), badge: unread },
    { to: '/memories', icon: 'gallery', label: t('memories') },
    { to: '/settings', icon: 'settings', label: t('settings') },
  ];
  return (
    <nav className="glass flex border-t border-ink/5 pb-safe px-safe">
      {items.map((i) => (
        <NavLink key={i.to} to={i.to} end={i.to === '/'} className={({ isActive }) => `relative flex flex-1 flex-col items-center gap-0.5 py-2.5 text-[11px] transition ${isActive ? 'text-accent' : 'text-ink/55'}`}>
          <Icon name={i.icon} />
          <span>{i.label}</span>
          {!!i.badge && <span className="absolute top-1.5 ms-6 min-w-[18px] rounded-full bg-heart px-1 text-center text-[10px] font-semibold leading-[18px] text-white">{i.badge > 99 ? '99+' : i.badge}</span>}
        </NavLink>
      ))}
    </nav>
  );
}
