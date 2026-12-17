// Shared helpers for H♥S Edge Functions (Deno runtime).
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2.45.4';

// Optional: restrict CORS to your site. Without it the origin is reflected, which is safe here
// because every user endpoint requires a Bearer token (no cookies are used).
const ALLOWED_ORIGIN = Deno.env.get('ALLOWED_ORIGIN') ?? '';

export function corsHeaders(req: Request): HeadersInit {
  const origin = req.headers.get('origin') ?? '';
  const allow = ALLOWED_ORIGIN ? (origin === ALLOWED_ORIGIN ? origin : ALLOWED_ORIGIN) : origin || '*';
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin',
  };
}

export function json(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders(req), 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export function admin(): SupabaseClient {
  return createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

/** Verifies the caller's JWT and that they are one of the two authorized, non-revoked users. */
export async function requireUser(req: Request): Promise<{ userId: string; client: SupabaseClient } | null> {
  const auth = req.headers.get('Authorization') ?? '';
  if (!auth.startsWith('Bearer ')) return null;
  const client = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data, error } = await client.auth.getUser(auth.slice(7));
  if (error || !data.user) return null;
  const { data: ok } = await client.rpc('is_authorized');
  if (ok !== true) return null;
  return { userId: data.user.id, client };
}

/** Reads a secret from Supabase Vault (service role only), falling back to env vars. */
const secretCache = new Map<string, string>();
export async function getSecret(name: string, envName?: string): Promise<string> {
  const env = envName ? Deno.env.get(envName) : undefined;
  if (env) return env;
  if (secretCache.has(name)) return secretCache.get(name)!;
  const { data } = await admin().rpc('hs_secret', { p_name: name });
  const v = (data as string) ?? '';
  if (v) secretCache.set(name, v);
  return v;
}

/** Constant-time comparison for the internal (database -> function) secret. */
export async function checkInternal(req: Request): Promise<boolean> {
  const expected = await getSecret('hs_internal_secret', 'INTERNAL_SECRET');
  const got = req.headers.get('x-hs-internal') ?? '';
  if (!expected || expected.length !== got.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ got.charCodeAt(i);
  return diff === 0;
}

// Tiny per-instance rate limiter (best effort; the database enforces the hard limits).
const hits = new Map<string, number[]>();
export function rateLimited(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const arr = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  arr.push(now);
  hits.set(key, arr);
  return arr.length > max;
}
