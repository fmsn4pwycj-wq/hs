// Returns ICE servers for WebRTC. TURN credentials never live in the frontend bundle.
// Option A (recommended): Cloudflare Realtime TURN — short-lived credentials generated per request.
//   Secrets: CF_TURN_KEY_ID, CF_TURN_API_TOKEN
// Option B: any static TURN server (e.g. self-hosted coturn, Metered).
//   Secrets: TURN_URLS (comma separated), TURN_USERNAME, TURN_CREDENTIAL
import { corsHeaders, json, rateLimited, requireUser } from '../_shared/common.ts';

const STUN = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: corsHeaders(req) });
  const user = await requireUser(req);
  if (!user) return json(req, { error: 'unauthorized' }, 401);
  if (rateLimited(`ice:${user.userId}`, 30, 60_000)) return json(req, { error: 'rate_limited' }, 429);

  const iceServers: RTCIceServerLike[] = [...STUN];
  const cfKey = Deno.env.get('CF_TURN_KEY_ID');
  const cfToken = Deno.env.get('CF_TURN_API_TOKEN');
  if (cfKey && cfToken) {
    const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${cfKey}/credentials/generate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl: 3600 }),
    });
    if (r.ok) {
      const body = await r.json();
      const s = body.iceServers;
      if (Array.isArray(s)) iceServers.push(...s);
      else if (s) iceServers.push(s);
    }
  } else if (Deno.env.get('TURN_URLS')) {
    iceServers.push({
      urls: Deno.env.get('TURN_URLS')!.split(',').map((u) => u.trim()),
      username: Deno.env.get('TURN_USERNAME') ?? '',
      credential: Deno.env.get('TURN_CREDENTIAL') ?? '',
    });
  }
  const turnConfigured = iceServers.some((s) => [s.urls].flat().some((u) => String(u).startsWith('turn')));
  return json(req, { iceServers, turnConfigured });
});

type RTCIceServerLike = { urls: string | string[]; username?: string; credential?: string };
