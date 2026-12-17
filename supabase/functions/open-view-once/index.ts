// Releases a view-once attachment exactly once to the recipient.
// claim_view_once() is an atomic UPDATE ... WHERE viewed_at IS NULL, so concurrent or
// repeated requests can never both succeed. The encrypted object is deleted right after.
import { admin, corsHeaders, json, rateLimited, requireUser } from '../_shared/common.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders(req) });
  if (req.method !== 'POST') return json(req, { error: 'method' }, 405);
  const user = await requireUser(req);
  if (!user) return json(req, { error: 'unauthorized' }, 401);
  if (rateLimited(`vo:${user.userId}`, 20, 60_000)) return json(req, { error: 'rate_limited' }, 429);

  const { attachmentId } = await req.json().catch(() => ({}));
  if (typeof attachmentId !== 'string' || !/^[0-9a-f-]{36}$/i.test(attachmentId)) return json(req, { error: 'bad_request' }, 400);

  const db = admin();
  const { data: path, error } = await db.rpc('claim_view_once', { p_attachment_id: attachmentId, p_user_id: user.userId });
  if (error) return json(req, { error: 'server' }, 500);
  if (!path) return json(req, { error: 'already_viewed_or_unavailable' }, 410);

  const { data: blob, error: dErr } = await db.storage.from('vault').download(path as string);
  // Remove the object immediately regardless of download success.
  await db.storage.from('vault').remove([path as string]);
  if (dErr || !blob) return json(req, { error: 'gone' }, 410);

  return new Response(blob, {
    headers: { ...corsHeaders(req), 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' },
  });
});
