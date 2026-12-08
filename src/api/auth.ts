import type { Env } from '../types';

interface Jwk {
  kid: string;
  kty: string;
  n: string;
  e: string;
  alg?: string;
}

export interface VerifyOptions {
  teamDomain: string;
  audience: string;
  fetcher?: typeof fetch;
  now?: number;
}

const b64 = (s: string): Uint8Array => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const json = <T>(s: string): T => JSON.parse(new TextDecoder().decode(b64(s))) as T;

let keyCache: { at: number; keys: Jwk[] } | null = null;

async function keys(domain: string, fetcher: typeof fetch, now: number): Promise<Jwk[]> {
  if (keyCache && now - keyCache.at < 600000) return keyCache.keys;
  const res = await fetcher(`https://${domain}/cdn-cgi/access/certs`);
  if (!res.ok) throw new Error('Could not load Access keys');
  keyCache = { at: now, keys: ((await res.json()) as { keys: Jwk[] }).keys };
  return keyCache.keys;
}

export const resetKeyCache = (): void => {
  keyCache = null;
};

export async function verifyAccessJwt(token: string, opts: VerifyOptions): Promise<boolean> {
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  try {
    const header = json<{ kid?: string; alg?: string }>(parts[0]);
    const claims = json<{ aud?: string[] | string; iss?: string; exp?: number; nbf?: number }>(parts[1]);
    const now = opts.now ?? Date.now();
    if (header.alg !== 'RS256') return false;
    if (claims.iss !== `https://${opts.teamDomain}`) return false;
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!aud.includes(opts.audience)) return false;
    if (!claims.exp || claims.exp * 1000 < now) return false;
    if (claims.nbf && claims.nbf * 1000 > now) return false;

    const jwk = (await keys(opts.teamDomain, opts.fetcher ?? fetch, now)).find((k) => k.kid === header.kid);
    if (!jwk) return false;
    const key = await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    return crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, b64(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  } catch {
    return false;
  }
}

/** Returns a response to send when the request must be refused, or null to carry on. */
export async function authorise(req: Request, env: Env): Promise<Response | null> {
  // With public accounts, sign in is handled by the app itself (src/api/accounts.ts).
  if (env.AUTH_MODE === 'accounts') return null;
  if (env.ALLOW_UNAUTHENTICATED === 'true') return null;
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) return new Response('Access is not configured', { status: 503 });
  const token = req.headers.get('cf-access-jwt-assertion') ?? '';
  const ok = token && (await verifyAccessJwt(token, { teamDomain: env.ACCESS_TEAM_DOMAIN, audience: env.ACCESS_AUD }));
  return ok ? null : new Response('Forbidden', { status: 403 });
}
