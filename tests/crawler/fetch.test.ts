import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BROWSER_AGENTS, USER_AGENT, bust, fetchDocMeta, fetchFollow, unbust, type Fetcher } from '../../src/crawler/fetch';
import { pdfText } from '../../src/crawler/pdf-text';

const NO_WAIT = { retryDelays: [0, 0] };
const pdfBytes = (name: string): Uint8Array => new Uint8Array(readFileSync(join(__dirname, '..', 'fixtures', name)));

interface Call {
  url: string;
  agent: string;
  init: RequestInit & { cf?: { cacheTtl?: number } };
}

function server(respond: (url: URL, agent: string, n: number) => Response): { fetcher: Fetcher; calls: Call[] } {
  const calls: Call[] = [];
  const fetcher: Fetcher = async (input, init = {}) => {
    const agent = (init.headers as Record<string, string>)['User-Agent'];
    calls.push({ url: input, agent, init: init as Call['init'] });
    return respond(new URL(input), agent, calls.length);
  };
  return { fetcher, calls };
}

const html = (body: string, status = 200): Response => new Response(body, { status, headers: { 'content-type': 'text/html' } });

describe('cache busting', () => {
  it('adds a fresh parameter to every request and removes it again', () => {
    const a = bust('https://school.example/policies?x=1');
    const b = bust('https://school.example/policies?x=1');
    expect(a).not.toBe(b);
    expect(unbust(a)).toBe('https://school.example/policies?x=1');
  });

  it('asks Cloudflare not to cache and keeps stored addresses clean', async () => {
    const { fetcher, calls } = server((u) =>
      u.pathname === '/old' ? new Response(null, { status: 301, headers: { location: `/new?_cb=abc` } }) : html('<title>New</title>')
    );
    const r = await fetchFollow('https://school.example/old', fetcher, true, NO_WAIT);
    expect(r.finalUrl).toBe('https://school.example/new');
    expect(calls[0].url).toContain('_cb=');
    expect(calls[0].init.cf?.cacheTtl).toBe(0);
    expect((calls[0].init.headers as Record<string, string>)['Cache-Control']).toBe('no-cache');
  });
});

describe('being blocked', () => {
  it('retries with browser identities when the bot is refused', async () => {
    const { fetcher, calls } = server((_, agent) => (agent === USER_AGENT ? html('Forbidden', 403) : html('<title>Home</title>')));
    const r = await fetchFollow('https://school.example/', fetcher, true, NO_WAIT);
    expect(r.status).toBe(200);
    expect(r.blocked).toBe(false);
    expect(calls.map((c) => c.agent)).toEqual([USER_AGENT, BROWSER_AGENTS[0]]);
  });

  it('marks the page blocked when every identity is refused', async () => {
    const { fetcher, calls } = server(() => html('Too many', 429));
    const r = await fetchFollow('https://school.example/', fetcher, true, NO_WAIT);
    expect(r.blocked).toBe(true);
    expect(calls).toHaveLength(3);
  });

  it('spots a challenge page served with status 200', async () => {
    const { fetcher } = server(() => html('<html><head><title>Just a moment...</title></head></html>'));
    expect((await fetchFollow('https://school.example/', fetcher, true, NO_WAIT)).blocked).toBe(true);
  });

  it('does not retry an ordinary missing page', async () => {
    const { fetcher, calls } = server(() => html('Not found', 404));
    const r = await fetchFollow('https://school.example/gone', fetcher, true, NO_WAIT);
    expect(r.status).toBe(404);
    expect(r.blocked).toBe(false);
    expect(calls).toHaveLength(1);
  });
});

describe('PDF text', () => {
  it('reads text from compressed and plain PDFs', async () => {
    for (const name of ['policy.pdf', 'policy-plain.pdf']) {
      const text = await pdfText(pdfBytes(name));
      expect(text).toContain('Last reviewed: 1 September 2026');
    }
  });

  it('returns nothing for a file that is not a PDF', async () => {
    expect(await pdfText(new TextEncoder().encode('hello'))).toBe('');
  });

  it('reads text and date from a PDF even when the server labels it a download', async () => {
    const bytes = pdfBytes('policy.pdf');
    const { fetcher } = server(() => new Response(bytes, { headers: { 'content-type': 'application/octet-stream' } }));
    const meta = await fetchDocMeta('https://school.example/behaviour.pdf', fetcher, NO_WAIT);
    expect(meta.contentType).toBe('application/pdf');
    expect(meta.pdfDate).toBe('2019-01-01');
    expect(meta.text).toContain('Next review date: September 2027');
  });

  it('marks a refused document as blocked, not broken', async () => {
    const { fetcher } = server(() => new Response('no', { status: 403 }));
    const meta = await fetchDocMeta('https://school.example/a.pdf', fetcher, NO_WAIT);
    expect(meta.blocked).toBe(true);
  });
});

describe('slow crawling', () => {
  it('fetches one page at a time with a pause when asked', async () => {
    const { crawlBatch } = await import('../../src/crawler/crawl');
    let active = 0;
    let peak = 0;
    const fetcher: Fetcher = async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return html('<title>x</title>');
    };
    const started = Date.now();
    const pages = await crawlBatch(['https://s.example/a', 'https://s.example/b', 'https://s.example/c'], fetcher, 1, 30);
    expect(pages).toHaveLength(3);
    expect(peak).toBe(1);
    expect(Date.now() - started).toBeGreaterThanOrEqual(60);
  });
});
