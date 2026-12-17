// Drains public.storage_deletion_queue: permanently removes storage objects whose
// database rows were deleted (expired, deleted-for-everyone, viewed view-once, removed memories).
import { admin, checkInternal } from '../_shared/common.ts';

Deno.serve(async (req) => {
  if (req.method !== 'POST' || !(await checkInternal(req))) return new Response('forbidden', { status: 403 });
  const db = admin();
  let removed = 0;
  for (let round = 0; round < 10; round++) {
    const { data: batch, error } = await db.from('storage_deletion_queue').select('id, bucket, storage_path').order('id').limit(100);
    if (error || !batch?.length) break;
    const byBucket = new Map<string, string[]>();
    for (const r of batch) byBucket.set(r.bucket, [...(byBucket.get(r.bucket) ?? []), r.storage_path]);
    let ok = true;
    for (const [bucket, paths] of byBucket) {
      const { error: e } = await db.storage.from(bucket).remove(paths);
      if (e) { ok = false; console.error('remove failed', e.message); }
    }
    if (!ok) break;
    await db.from('storage_deletion_queue').delete().in('id', batch.map((r) => r.id));
    removed += batch.length;
  }
  return new Response(JSON.stringify({ removed }), { headers: { 'Content-Type': 'application/json' } });
});
