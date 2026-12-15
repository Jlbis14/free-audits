// Brief P0.3: every site gets one specific reach status, with the evidence stored.
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../src/crawler/fetch';
import { reachOnce } from '../../src/crawler/reach';

const html = (body: string, status = 200, headers: Record<string, string> = {}): Response => new Response(body, { status, headers: { 'content-type': 'text/html', ...headers } });
const text = (body: string, status = 200): Response => new Response(body, { status, headers: { 'content-type': 'text/plain' } });
const fail = (code: string, message: string) => Object.assign(new TypeError('fetch failed'), { cause: { code, message } });

function server(routes: (u: URL) => Response | Error): { fetcher: Fetcher; calls: string[] } {
  const calls: string[] = [];
  const fetcher: Fetcher = async (input) => {
    const u = new URL(input);
    calls.push(u.pathname);
    const r = routes(u);
    if (r instanceof Error) throw r;
    return r;
  };
  return { fetcher, calls };
}

const ok = (u: URL) => (u.pathname === '/robots.txt' ? text('User-agent: *\nAllow: /') : html('<html><head><title>Home</title></head><body><h1>Welcome</h1></body></html>'));

describe('reach status', () => {
  it('ok, with robots rules and the home page body', async () => {
    const r = await reachOnce('https://school.example', { fetcher: server(ok).fetcher });
    expect(r.status).toBe('ok');
    expect(r.body).toContain('Welcome');
  });

  it('reads robots.txt before the home page, and never fetches a disallowed site', async () => {
    const { fetcher, calls } = server((u) => (u.pathname === '/robots.txt' ? text('User-agent: SchoolWebsiteAudit\nDisallow: /') : html('x')));
    const r = await reachOnce('https://school.example', { fetcher });
    expect(r.status).toBe('robots_disallow');
    expect(calls).toEqual(['/robots.txt']);
  });

  it('robots_unreachable when robots.txt times out but the home page loads, with both in the evidence (Chyngton, Bodiam)', async () => {
    const { fetcher } = server((u) => (u.pathname === '/robots.txt' ? new DOMException('The operation was aborted due to timeout', 'TimeoutError') : ok(u)));
    const r = await reachOnce('https://school.example', { fetcher });
    expect(r.status).toBe('robots_unreachable');
    expect(r.attempts[0]).toMatchObject({ status: 200, robotsStatus: 0, outcome: 'robots_unreachable' });
    expect(r.attempts[0].robotsError).toMatch(/timeout/i);
  });

  it('robots.txt answering 5xx is treated as a temporary full disallow (RFC 9309)', async () => {
    const r = await reachOnce('https://school.example', { fetcher: server((u) => (u.pathname === '/robots.txt' ? text('down', 503) : ok(u))).fetcher });
    expect(r.status).toBe('robots_unreachable');
  });

  it('robots.txt answering 404 means no rules', async () => {
    const r = await reachOnce('https://school.example', { fetcher: server((u) => (u.pathname === '/robots.txt' ? html('nf', 404) : ok(u))).fetcher });
    expect(r.status).toBe('ok');
  });

  it.each([
    ['dns_fail', () => fail('ENOTFOUND', 'getaddrinfo ENOTFOUND school.example')],
    ['tls_error', () => fail('CERT_HAS_EXPIRED', 'certificate has expired')],
    ['timeout', () => new DOMException('The operation timed out.', 'TimeoutError')],
    ['connect_error', () => fail('ECONNREFUSED', 'connect ECONNREFUSED')]
  ])('%s from the error, with the error text kept', async (status, err) => {
    const r = await reachOnce('https://school.example', { fetcher: server(() => err()).fetcher });
    expect(r.status).toBe(status);
    expect(r.attempts[0].error).toBeTruthy();
  });

  it.each([
    ['blocked', html('Forbidden', 403)],
    ['blocked', html('<html><head><title>Just a moment...</title></head></html>')],
    ['http_4xx', html('Not found', 404)],
    ['http_5xx', html('Error', 500)],
    ['tls_error', html('SSL handshake failed', 525)],
    ['parked', html('<html><head><title>school.example</title></head><body>This domain is for sale! Buy this domain.</body></html>')]
  ])('%s from the answer', async (status, res) => {
    const r = await reachOnce('https://school.example', { fetcher: server((u) => (u.pathname === '/robots.txt' ? text('') : res.clone())).fetcher });
    expect(r.status).toBe(status);
  });

  it('redirect_offsite, with the final address stored', async () => {
    const { fetcher } = server((u) => (u.hostname === 'school.example' ? (u.pathname === '/robots.txt' ? text('') : new Response(null, { status: 301, headers: { location: 'https://trust.example/our-schools/school' } })) : html('<title>Trust</title>')));
    const r = await reachOnce('https://school.example', { fetcher });
    expect(r.status).toBe('redirect_offsite');
    expect(r.finalUrl).toBe('https://trust.example/our-schools/school');
  });

  it('follows www and https on the same site, and audits the address it settles on', async () => {
    const { fetcher } = server((u) =>
      u.hostname === 'school.example' && u.pathname === '/' ? new Response(null, { status: 301, headers: { location: 'https://www.school.example/' } }) : ok(u)
    );
    const r = await reachOnce('https://school.example', { fetcher });
    expect(r.status).toBe('ok');
    expect(r.origin).toBe('https://www.school.example');
  });

  it('tries a real browser before calling a site down (503 to a plain fetch, fine in a browser)', async () => {
    const { fetcher } = server((u) => (u.pathname === '/robots.txt' ? text('') : html('busy', 503)));
    const r = await reachOnce('https://school.example', { fetcher, render: async () => ({ html: '<html><head><title>Home</title></head><body>Welcome</body></html>', status: 200 }) });
    expect(r.status).toBe('ok');
    expect(r.rendered).toBe(true);
    expect(r.attempts.map((a) => a.via)).toEqual(['fetch', 'browser']);
  });

  it('no_website when GIAS has no address', async () => {
    expect((await reachOnce('')).status).toBe('no_website');
  });
});
