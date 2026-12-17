import { Icon, type IconName } from '../Icon';
import { Sheet, useToast } from '../ui';
import { useI18n } from '../../i18n';
import { useApp } from '../../lib/app';
import { useChat, type Msg } from '../../lib/chat';
import type { StringKey } from '../../i18n/strings';

const QUICK = ['❤️', '😂', '😮', '😢', '🙏', '👍', '🥰', '🔥'];

export function MessageActions({ m, onClose, onReply, onEdit, reactOnly }: { m: Msg | null; onClose: () => void; onReply: (m: Msg) => void; onEdit: (m: Msg) => void; reactOnly?: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const { me } = useApp();
  const chat = useChat();
  if (!m) return null;
  const mine = m.sender_id === me.id;
  const sent = m.status === 'sent' && !m.id.startsWith('local-');
  const myReaction = chat.reactions[m.id]?.[me.id];
  const run = (f: () => Promise<void> | void) => async () => { onClose(); try { await f(); } catch (e: any) { toast(e?.message ?? 'Error'); } };

  const items: { icon: IconName; label: StringKey; on: () => void; danger?: boolean; show: boolean }[] = [
    { icon: 'reply', label: 'reply', on: run(() => onReply(m)), show: sent && !m.deleted_at },
    { icon: 'copy', label: 'copy', on: run(async () => { await navigator.clipboard.writeText(m.body?.t ?? ''); toast(t('copied')); }), show: !!m.body?.t },
    { icon: 'edit', label: 'edit', on: run(() => onEdit(m)), show: mine && sent && m.kind === 'text' && !m.deleted_at },
    { icon: 'pin', label: m.pinned_at ? 'unpin' : 'pin', on: run(() => chat.togglePin(m.id)), show: sent && !m.deleted_at },
    { icon: 'star', label: chat.myState[m.id]?.favorite ? 'unfavorite' : 'favorite', on: run(() => chat.toggleFavorite(m.id)), show: sent && !m.deleted_at },
    { icon: 'trash', label: 'deleteForMe', on: run(() => (sent ? chat.deleteForMe(m.id) : chat.discard(m.client_id))), show: true, danger: true },
    { icon: 'trash', label: 'deleteForEveryone', on: run(() => { if (confirm(t('deleteForEveryone') + '?')) return chat.deleteForEveryone(m.id); }), show: mine && sent && !m.deleted_at, danger: true },
  ];

  return (
    <Sheet open onClose={onClose}>
      {sent && !m.deleted_at && (
        <div className="mb-3 flex justify-between rounded-full bg-bg/60 px-2 py-1.5">
          {QUICK.map((e) => (
            <button key={e} className={`rounded-full p-1.5 text-2xl transition active:scale-125 ${myReaction === e ? 'bg-accent/30' : ''}`}
              onClick={run(() => chat.react(m.id, myReaction === e ? null : e))}>{e}</button>
          ))}
        </div>
      )}
      {!reactOnly && <div className="overflow-hidden rounded-2xl bg-bg/40">
        {items.filter((i) => i.show).map((i) => (
          <button key={i.label} onClick={i.on} className={`flex w-full items-center gap-3 px-4 py-3 text-start active:bg-ink/5 ${i.danger ? 'text-red-400' : ''}`}>
            <Icon name={i.icon} size={20} /> {t(i.label)}
          </button>
        ))}
      </div>}
    </Sheet>
  );
}
