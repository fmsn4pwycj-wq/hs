// Called only by the database (pg_net) with the internal secret.
// Sends a content-free Web Push to the *other* member's devices.
import webpush from 'npm:web-push@3.6.7';
import { admin, checkInternal, getSecret } from '../_shared/common.ts';

let vapidReady = false;
async function initVapid() {
  if (vapidReady) return;
  webpush.setVapidDetails(
    await getSecret('hs_vapid_subject', 'VAPID_SUBJECT') || 'mailto:admin@example.com',
    await getSecret('hs_vapid_public', 'VAPID_PUBLIC_KEY'),
    await getSecret('hs_vapid_private', 'VAPID_PRIVATE_KEY'),
  );
  vapidReady = true;
}

type Payload = { type: 'message' | 'call' | 'missed_call'; conversation_id: string; sender_id: string; kind?: string; media?: string; call_id?: string };

Deno.serve(async (req) => {
  if (req.method !== 'POST' || !(await checkInternal(req))) return new Response('forbidden', { status: 403 });
  await initVapid();
  const p = (await req.json()) as Payload;
  const db = admin();

  const { data: members } = await db.from('conversation_members').select('user_id').eq('conversation_id', p.conversation_id);
  const recipients = (members ?? []).map((m) => m.user_id as string).filter((id) => id !== p.sender_id);
  if (!recipients.length) return new Response('ok');

  for (const userId of recipients) {
    const { data: prefRow } = await db.from('user_preferences').select('prefs').eq('user_id', userId).maybeSingle();
    const n = (prefRow?.prefs as any)?.notifications ?? {};
    if (n.muted && p.type === 'message') continue;
    const showKind = n.showKindInPush === true; // off by default: even the message type stays private

    const title = 'Just You & Me';
    let body = 'New message';
    if (p.type === 'call') body = p.media === 'video' ? 'Incoming video call' : 'Incoming call';
    else if (p.type === 'missed_call') body = 'Missed call';
    else if (showKind && p.kind === 'audio') body = 'New voice message';
    else if (showKind && p.kind && p.kind !== 'text') body = 'New attachment';

    const payload = JSON.stringify({ title, body, tag: p.type === 'message' ? 'hs-msg' : `hs-call-${p.call_id}`, type: p.type, callId: p.call_id });
    const { data: subs } = await db.from('push_subscriptions').select('id, endpoint, p256dh, auth').eq('user_id', userId);
    for (const s of subs ?? []) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, {
          TTL: p.type === 'call' ? 45 : 3600,
          urgency: p.type === 'message' ? 'normal' : 'high',
        });
      } catch (e: any) {
        if (e?.statusCode === 404 || e?.statusCode === 410) await db.from('push_subscriptions').delete().eq('id', s.id);
        else console.error('push failed', e?.statusCode, String(e?.body ?? '').slice(0, 200));
      }
    }
  }
  return new Response('ok');
});
