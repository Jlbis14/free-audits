import { describe, expect, it } from 'vitest';
import { handle, cleanUrl, privateHost } from '../src/api/handlers';
import { isAllowed, parseRobots } from '../src/crawler/robots';
import type { Env } from '../src/types';
import { testDb } from './d1';

const ORIGIN = 'https://audit.example';

function envWith(extra: Partial<Env> = {}): Env {
  return { DB: testDb(), AUTH_MODE: 'accounts', DEV_LOGIN_LINKS: 'true', ...extra } as Env;
}

const form = (path: string, data: Record<string, string>, cookie = ''): Request =>
  new Request(ORIGIN + path, { method: 'POST', body: new URLSearchParams(data), headers: { origin: ORIGIN, cookie, 'content-type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': '203.0.113.9' } });

const get = (path: string, cookie = ''): Request => new Request(ORIGIN + path, { headers: { cookie } });

/** Signs in through the real flow and returns the session cookie. */
async function signIn(env: Env, email: string): Promise<string> {
  const sent = await (await handle(form('/login', { email }), env)).text();
  const link = /href="([^"]*\/login\/verify\?token=[^"]+)"/.exec(sent)?.[1] ?? '';
  const token = new URL(link.replace(/&amp;/g, '&')).searchParams.get('token') ?? '';
  const done = await handle(form('/login/verify', { token }), env);
  expect(done.status).toBe(303);
  return /sa_session=[^;]+/.exec(done.headers.get('set-cookie') ?? '')?.[0] ?? '';
}

describe('email sign in', () => {
  it('sends signed out visitors to the sign in page, and refuses the API', async () => {
    const env = envWith();
    const home = await handle(get('/'), env);
    expect(home.status).toBe(303);
    expect(home.headers.get('location')).toBe('/login');
    expect((await handle(get('/api/schools'), env)).status).toBe(401);
    expect(await (await handle(get('/login'), env)).text()).toContain('Email me a sign in link');
  });

  it('signs in with a one-time link and shows the account link', async () => {
    const env = envWith();
    const cookie = await signIn(env, 'Head@School.example');
    expect(cookie).toMatch(/^sa_session=/);
    const home = await (await handle(get('/', cookie), env)).text();
    expect(home).toContain('href="/account"');
    expect(home).toContain('School Audit by Juan Bishop');
  });

  it('shows a confirm button rather than signing in when the link is opened', async () => {
    const env = envWith();
    const sent = await (await handle(form('/login', { email: 'a@school.example' }), env)).text();
    const link = (/href="([^"]*\/login\/verify\?token=[^"]+)"/.exec(sent)?.[1] ?? '').replace(/&amp;/g, '&');
    const opened = await handle(get(new URL(link).pathname + new URL(link).search), env);
    expect(opened.headers.get('set-cookie')).toBeNull();
    expect(await opened.text()).toContain('Continue');
  });

  it('refuses a link that has already been used', async () => {
    const env = envWith();
    const sent = await (await handle(form('/login', { email: 'b@school.example' }), env)).text();
    const token = /token=([A-Za-z0-9_-]+)/.exec(sent)?.[1] ?? '';
    expect((await handle(form('/login/verify', { token }), env)).status).toBe(303);
    expect((await handle(form('/login/verify', { token }), env)).status).toBe(400);
  });

  it('limits how many links one email can request', async () => {
    const env = envWith();
    for (let i = 0; i < 3; i++) expect((await handle(form('/login', { email: 'c@school.example' }), env)).status).toBe(200);
    expect((await handle(form('/login', { email: 'c@school.example' }), env)).status).toBe(429);
  });

  it('rejects an invalid email and posts from other sites', async () => {
    const env = envWith();
    expect((await handle(form('/login', { email: 'not an email' }), env)).status).toBe(400);
    const evil = new Request(ORIGIN + '/login', { method: 'POST', body: new URLSearchParams({ email: 'x@y.example' }), headers: { origin: 'https://evil.example' } });
    expect((await handle(evil, env)).status).toBe(403);
  });

  it('says email is not set up when there is no key and no test mode', async () => {
    const env = envWith({ DEV_LOGIN_LINKS: undefined });
    expect((await handle(form('/login', { email: 'd@school.example' }), env)).status).toBe(502);
  });

  it('signs out', async () => {
    const env = envWith();
    const cookie = await signIn(env, 'e@school.example');
    await handle(form('/logout', {}, cookie), env);
    expect((await handle(get('/', cookie), env)).headers.get('location')).toBe('/login');
  });
});

describe('each account sees only its own schools', () => {
  it('keeps schools, runs and API results private to their owner', async () => {
    const env = envWith({ ALLOW_PRIVATE_HOSTS: 'false' });
    const a = await signIn(env, 'a@one.example');
    const b = await signIn(env, 'b@two.example');
    await handle(form('/schools', { name: 'Kestrel Park', url: 'https://kestrel.example', group: '', phase: 'secondary' }, a), env);
    const listA = (await (await handle(get('/api/schools', a), env)).json()) as { id: number }[];
    const listB = (await (await handle(get('/api/schools', b), env)).json()) as unknown[];
    expect(listA).toHaveLength(1);
    expect(listB).toHaveLength(0);
    const id = listA[0].id;
    expect((await handle(get(`/schools/${id}`, b), env)).status).toBe(404);
    expect((await handle(get(`/api/schools/${id}/runs`, b), env)).status).toBe(404);
    expect((await handle(form(`/schools/${id}/run`, {}, b), env)).status).toBe(404);
  });

  it('lets two accounts audit the same school separately', async () => {
    const env = envWith();
    const a = await signIn(env, 'a@one.example');
    const b = await signIn(env, 'b@two.example');
    for (const c of [a, b]) await handle(form('/schools', { name: 'Same School', url: 'https://same.example', group: '', phase: 'primary' }, c), env);
    expect(((await (await handle(get('/api/schools', a), env)).json()) as unknown[]).length).toBe(1);
    expect(((await (await handle(get('/api/schools', b), env)).json()) as unknown[]).length).toBe(1);
  });

  it('runs one audit at a time per school', async () => {
    const env = envWith();
    const a = await signIn(env, 'a@one.example');
    await handle(form('/schools', { name: 'One', url: 'https://one.example', group: '', phase: 'secondary' }, a), env);
    const [{ id }] = (await (await handle(get('/api/schools', a), env)).json()) as { id: number }[];
    const first = (await (await handle(new Request(ORIGIN + '/api/runs', { method: 'POST', body: JSON.stringify({ schoolId: id }), headers: { cookie: a, origin: ORIGIN } }), env)).json()) as { runIds: number[] };
    const again = (await (await handle(new Request(ORIGIN + '/api/runs', { method: 'POST', body: JSON.stringify({ schoolId: id }), headers: { cookie: a, origin: ORIGIN } }), env)).json()) as { runIds: number[] };
    expect(again.runIds).toEqual(first.runIds);
  });

  it('deletes the account with everything it owns', async () => {
    const env = envWith();
    const a = await signIn(env, 'gone@one.example');
    await handle(form('/schools', { name: 'Gone', url: 'https://gone.example', group: '', phase: 'secondary' }, a), env);
    expect((await handle(form('/account/delete', {}, a), env)).status).toBe(400);
    expect((await handle(form('/account/delete', { confirm: 'yes' }, a), env)).status).toBe(303);
    const left = await env.DB.prepare('SELECT (SELECT COUNT(*) FROM users) AS u, (SELECT COUNT(*) FROM schools) AS s').first<{ u: number; s: number }>();
    expect(left).toEqual({ u: 0, s: 0 });
  });
});

describe('without accounts', () => {
  it('keeps the shared workspace behind Access as before', async () => {
    const env = { DB: testDb(), ALLOW_UNAUTHENTICATED: 'true' } as Env;
    expect((await handle(get('/'), env)).status).toBe(200);
    expect(await (await handle(get('/'), env)).text()).not.toContain('href="/account"');
  });
});

describe('safety guards', () => {
  it('refuses private and local addresses as schools', () => {
    for (const h of ['localhost', '127.0.0.1', '10.0.0.5', 'printer.local', 'intranet', 'host.internal', '[::1]']) expect(privateHost(h.replace(/^\[|\]$/g, '')) || privateHost(h)).toBe(true);
    expect(privateHost('www.school.sch.uk')).toBe(false);
    expect(cleanUrl('http://localhost:8790')).toBeNull();
    expect(cleanUrl('http://localhost:8790', true)).toBe('http://localhost:8790');
    expect(cleanUrl('https://user:pass@school.example')).toBeNull();
  });

  it('reads robots.txt like a polite crawler', () => {
    const rules = parseRobots(`User-agent: *\nDisallow: /private/\nDisallow: /*.pdf$\nAllow: /private/open\n\nUser-agent: Googlebot\nDisallow: /`);
    expect(isAllowed('https://s.example/', rules)).toBe(true);
    expect(isAllowed('https://s.example/private/staff', rules)).toBe(false);
    expect(isAllowed('https://s.example/private/open-day', rules)).toBe(true);
    expect(isAllowed('https://s.example/docs/policy.pdf', rules)).toBe(false);
    expect(isAllowed('https://s.example/docs/policy.pdf?v=2', rules)).toBe(true);
  });

  it('follows a group addressed to this tool over the general one', () => {
    const rules = parseRobots(`User-agent: SchoolAuditBot\nDisallow: /search\n\nUser-agent: *\nDisallow: /`);
    expect(isAllowed('https://s.example/about', rules)).toBe(true);
    expect(isAllowed('https://s.example/search?q=x', rules)).toBe(false);
  });

  it('allows everything when there are no rules', () => {
    expect(isAllowed('https://s.example/anything', parseRobots('User-agent: *\nDisallow:'))).toBe(true);
  });
});
