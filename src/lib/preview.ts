import type { StringKey } from '../i18n/strings';
import type { Msg } from './chat';

export function previewOf(m: Msg | null, t: (k: StringKey) => string): string {
  if (!m) return '';
  if (m.deleted_at) return t('messageDeleted');
  if (m.decryptError) return '🔒';
  if (m.media_mode === 'view_once') return `◉ ${t('viewOnce')}`;
  switch (m.kind) {
    case 'image': return `📷 ${m.body?.t || t('photo')}`;
    case 'video': return `🎬 ${m.body?.t || t('video')}`;
    case 'audio': return `🎤 ${t('voiceMessage')}`;
    case 'file': return `📄 ${m.body?.att?.[0]?.name || t('file')}`;
    default: return m.body?.t ?? '';
  }
}
