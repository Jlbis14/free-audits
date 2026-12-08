// Public accounts with email sign in links. Used when AUTH_MODE is "accounts".
// No passwords are stored. A sign in link is valid once, for 15 minutes.
// Only hashes of links and session cookies are kept in the database.
import { accountView, checkEmailView, loginView, verifyView } from '../dashboard/account-views';
import type { Env } from '../types';

export interface Viewer {
  id: number;
  email: string | null;
}

/** Everyone shares owner 0 when accounts are switched off. */
export const SHARED: Viewer = { id: 0, email: null };

const COOKIE = 'sa_session';
const SESSION_DAYS = 30;
const LINK_MINUTES = 15;
const PER_EMAIL = 3; // links per email per 15 minutes
const PER_IP = 10; // links per address per hour

export const accountsOn = (env: Env): boolean => env.AUTH_MODE === 'accounts';

const enc = new TextEncoder();

export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function cleanEmail(input: string): string | null {
  const e = input.trim().toLowerCase();
  return e.length <= 254 && /^[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}$/.test(e) ? e : null;
}

const cookieValue = (req: Request): string | null => /(?:^|;\s*)sa_session=([A-Za-z0-9_-]+)/.exec(req.headers.get('cookie') ?? '')?.[1] ?? null;

const sessionCookie = (token: string, maxAge: number): string => `${COOKIE}=${token}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;

const html = (body: string, status = 200, headers: Record<string, string> = {}): Response =>
  new Response(body, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; form-action 'self'; frame-ancestors 'none'",
      ...headers
    }
  });

const redirect = (to: string, headers: Record<string, string> = {}): Response => new Response(null, { status: 303, headers: { location: to, ...headers } });

/** The signed in user, or null. Expired sessions are ignored. */
export async function sessionUser(req: Request, env: Env): Promise<Viewer | null> {
  const token = cookieValue(req);
  if (!token) return null;
  const row = await env.DB.prepare(
    'SELECT u.id, u.email FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?'
  )
    .bind(await sha256(token), Date.now())
    .first<{ id: number; email: string }>();
  return row ? { id: row.id, email: row.email } : null;
}

async function sendLink(env: Env, email: string, link: string): Promise<boolean> {
  if (!env.EMAIL_API_KEY || !env.EMAIL_FROM) return false;
  const res = await fetch(env.EMAIL_API_URL || 'https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.EMAIL_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      from: env.EMAIL_FROM,
      to: [email],
      subject: 'Your School Audit sign in link',
      text: `Sign in to School Audit:\n\n${link}\n\nThe link works once and expires in ${LINK_MINUTES} minutes. If you did not ask for it, you can ignore this email.`
    })
  });
  return res.ok;
}

/** Handles sign in, sign out and account pages. Returns null for any other path. */
export async function accountRoutes(req: Request, env: Env, url: URL): Promise<Response | null> {
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = req.method;
  if (method === 'POST') {
    const origin = req.headers.get('origin');
    if (origin && origin !== url.origin) return new Response('Forbidden', { status: 403 });
  }

  if (path === '/login' && method === 'GET') return html(loginView(env));

  if (path === '/login' && method === 'POST') {
    const f = await req.formData();
    const email = cleanEmail(String(f.get('email') ?? ''));
    if (!email) return html(loginView(env, 'Enter a valid email address'), 400);
    const now = Date.now();
    const ipHash = await sha256(req.headers.get('cf-connecting-ip') ?? 'unknown');
    const recent = await env.DB.prepare(
      'SELECT (SELECT COUNT(*) FROM login_tokens WHERE email = ? AND created_at > ?) AS by_email, (SELECT COUNT(*) FROM login_tokens WHERE ip_hash = ? AND created_at > ?) AS by_ip'
    )
      .bind(email, now - LINK_MINUTES * 60_000, ipHash, now - 3_600_000)
      .first<{ by_email: number; by_ip: number }>();
    if ((recent?.by_email ?? 0) >= PER_EMAIL || (recent?.by_ip ?? 0) >= PER_IP) return html(loginView(env, 'Too many requests. Try again shortly'), 429);
    const token = randomToken();
    await env.DB.prepare('INSERT INTO login_tokens (token_hash, email, ip_hash, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
      .bind(await sha256(token), email, ipHash, now, now + LINK_MINUTES * 60_000)
      .run();
    await env.DB.prepare('DELETE FROM login_tokens WHERE expires_at < ?').bind(now - 86_400_000).run();
    const link = `${url.origin}/login/verify?token=${token}`;
    if (env.DEV_LOGIN_LINKS === 'true') return html(checkEmailView(email, link));
    if (!(await sendLink(env, email, link))) return html(loginView(env, 'Email could not be sent. Try again later'), 502);
    return html(checkEmailView(email, null));
  }

  // The link opens a page with a button, so email scanners that follow links cannot use it up.
  if (path === '/login/verify' && method === 'GET') {
    const token = url.searchParams.get('token') ?? '';
    const row = await env.DB.prepare('SELECT email FROM login_tokens WHERE token_hash = ? AND used = 0 AND expires_at > ?')
      .bind(await sha256(token), Date.now())
      .first<{ email: string }>();
    return row ? html(verifyView(row.email, token)) : html(loginView(env, 'That link has expired or been used. Request a new one'), 400);
  }

  if (path === '/login/verify' && method === 'POST') {
    const f = await req.formData();
    const hash = await sha256(String(f.get('token') ?? ''));
    const now = Date.now();
    const claimed = await env.DB.prepare('UPDATE login_tokens SET used = 1 WHERE token_hash = ? AND used = 0 AND expires_at > ? RETURNING email')
      .bind(hash, now)
      .first<{ email: string }>();
    if (!claimed) return html(loginView(env, 'That link has expired or been used. Request a new one'), 400);
    const user = await env.DB.prepare('INSERT INTO users (email) VALUES (?) ON CONFLICT (email) DO UPDATE SET email = excluded.email RETURNING id')
      .bind(claimed.email)
      .first<{ id: number }>();
    const session = randomToken();
    await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
      .bind(await sha256(session), user?.id ?? 0, now + SESSION_DAYS * 86_400_000)
      .run();
    await env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now).run();
    return redirect('/', { 'set-cookie': sessionCookie(session, SESSION_DAYS * 86_400) });
  }

  if (path === '/logout' && method === 'POST') {
    const token = cookieValue(req);
    if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run();
    return redirect('/login', { 'set-cookie': sessionCookie('', 0) });
  }

  if (path === '/account' && method === 'GET') {
    const user = await sessionUser(req, env);
    return user ? html(accountView(user.email ?? '')) : redirect('/login');
  }

  if (path === '/account/delete' && method === 'POST') {
    const user = await sessionUser(req, env);
    if (!user) return redirect('/login');
    const f = await req.formData();
    if (f.get('confirm') !== 'yes') return html(accountView(user.email ?? '', 'Tick the box to confirm'), 400);
    await deleteAccount(env.DB, user.id);
    return redirect('/login', { 'set-cookie': sessionCookie('', 0) });
  }

  return null;
}

/** Removes the account, its sessions and every school, run and result it owns. */
export async function deleteAccount(db: D1Database, userId: number): Promise<void> {
  const email = await db.prepare('SELECT email FROM users WHERE id = ?').bind(userId).first<{ email: string }>();
  await db.batch([
    db.prepare('DELETE FROM schools WHERE owner_id = ?').bind(userId),
    db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(userId),
    db.prepare('DELETE FROM login_tokens WHERE email = ?').bind(email?.email ?? ''),
    db.prepare('DELETE FROM users WHERE id = ?').bind(userId)
  ]);
}
