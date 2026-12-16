import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { USER_AGENT, bust, classifyError, configureFetch, directDocUrl, fetchDocMeta, fetchFollow, unbust, userAgent, type Fetcher } from '../../src/crawler/fetch';
import { docxText } from '../../src/crawler/docx-text';
import { zipSync, strToU8 } from './zip';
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
  it('always says who it is, and never retries in disguise (brief P1.3)', async () => {
    const { fetcher, calls } = server(() => html('Forbidden', 403));
    const r = await fetchFollow('https://school.example/', fetcher, true, NO_WAIT);
    expect(r.blocked).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].agent).toBe(USER_AGENT);
    expect(USER_AGENT).toMatch(/^SchoolWebsiteAudit\/2\.0 \(\+https:\/\//);
  });

  it('names the information page set for the deployment', () => {
    configureFetch({ infoUrl: 'https://example.org/audit' });
    expect(userAgent()).toBe('SchoolWebsiteAudit/2.0 (+https://example.org/audit)');
    configureFetch({ infoUrl: 'https://github.com/Jlbis14/free-audits' });
  });

  it('backs off on 429 and 503, three tries in all, then records the block', async () => {
    const { fetcher, calls } = server(() => html('Too many', 429));
    const r = await fetchFollow('https://school.example/', fetcher, true, NO_WAIT);
    expect(r.blocked).toBe(true);
    expect(calls).toHaveLength(3);
    expect(calls.every((c) => c.agent === USER_AGENT)).toBe(true);
  });

  it('honours Retry-After', async () => {
    let n = 0;
    const fetcher: Fetcher = async () => (++n === 1 ? new Response('wait', { status: 503, headers: { 'retry-after': '0' } }) : html('<title>Home</title>'));
    const r = await fetchFollow('https://school.example/', fetcher, true, { retryDelays: [60_000, 60_000] });
    expect(r.status).toBe(200);
    expect(n).toBe(2);
  });

  it('records why a request failed, for status 0 (brief P0.6)', async () => {
    const fetcher: Fetcher = async () => {
      throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND', message: 'getaddrinfo ENOTFOUND school.example' } });
    };
    const r = await fetchFollow('https://school.example/', fetcher, true, NO_WAIT);
    expect(r.status).toBe(0);
    expect(r.errorKind).toBe('dns');
    expect(r.error).toContain('ENOTFOUND');
    expect(classifyError(new DOMException('The operation timed out.', 'TimeoutError')).kind).toBe('timeout');
    expect(classifyError(new Error('unable to verify the first certificate')).kind).toBe('tls');
  });

  it('spots a challenge page served with status 200', async () => {
    const { fetcher } = server(() => html('<html><head><title>Just a moment...</title></head></html>'));
    expect((await fetchFollow('https://school.example/', fetcher, true, NO_WAIT)).blocked).toBe(true);
  });

  it('spots a bot check that answers 202 with a refresh to a captcha (round 3 hand check)', async () => {
    const { fetcher } = server(() => html('<html><head><meta http-equiv="refresh" content="0;/.well-known/sgcaptcha/?r=%2F"></meta></head></html>', 202));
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

describe('other documents', () => {
  it('reads Word files', async () => {
    const xml = '<w:document><w:body><w:p><w:r><w:t>Equality objectives</w:t></w:r></w:p><w:p><w:r><w:t>Our SENCO is Mrs J Brown &amp; team.</w:t></w:r></w:p></w:body></w:document>';
    const bytes = zipSync({ 'word/document.xml': strToU8(xml), '[Content_Types].xml': strToU8('<Types/>') });
    expect(await docxText(bytes)).toBe('Equality objectives\nOur SENCO is Mrs J Brown & team.');
    const { fetcher } = server(() => new Response(bytes, { headers: { 'content-type': 'application/octet-stream' } }));
    const meta = await fetchDocMeta('https://school.example/equality.docx', fetcher, NO_WAIT);
    expect(meta.kind).toBe('docx');
    expect(meta.text).toContain('Equality objectives');
  });

  it('opens Google Drive and Google Docs files through their download address', () => {
    expect(directDocUrl('https://drive.google.com/file/d/abc123/view?usp=sharing')).toBe('https://drive.google.com/uc?export=download&id=abc123');
    expect(directDocUrl('https://docs.google.com/document/d/xyz/edit')).toBe('https://docs.google.com/document/d/xyz/export?format=txt');
    expect(directDocUrl('https://school.example/a.pdf')).toBe('https://school.example/a.pdf');
  });

  it('reads the text of an HTML page linked as a policy', async () => {
    const { fetcher } = server(() => html('<html><head><title>Equality</title></head><body><nav>Menu</nav><main><h1>Equality</h1><p>Our equality objectives for 2026 to 2030.</p></main></body></html>'));
    const meta = await fetchDocMeta('https://trust.example/equality', fetcher, NO_WAIT);
    expect(meta.kind).toBe('html');
    expect(meta.title).toBe('Equality');
    expect(meta.text).toContain('equality objectives');
    expect(meta.text).not.toContain('Menu');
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

describe('documents and the cache-buster', () => {
  it('asks once more without the cache-buster when a document link answers 404', async () => {
    const { fetchDocMeta } = await import('../../src/crawler/fetch');
    const seen: string[] = [];
    const fetcher = (async (u: string) => {
      seen.push(u);
      return u.includes('_cb=') ? new Response('Not found', { status: 404, headers: { 'content-type': 'text/html' } }) : new Response('%PDF-1.4 x', { status: 200, headers: { 'content-type': 'application/pdf' } });
    }) as unknown as typeof fetch;
    const d = await fetchDocMeta('https://trust.example/chargingremissions', fetcher, { retryDelays: [] });
    expect(d.status).toBe(200);
    expect(seen).toHaveLength(2);
    expect(seen[1]).toBe('https://trust.example/chargingremissions');
  });
});

describe('signed file links', () => {
  it('never adds the cache-buster to a signed link', async () => {
    const { bust } = await import('../../src/crawler/fetch');
    const signed = 'https://files.example.s3.amazonaws.com/policy.pdf?X-Amz-Expires=300&X-Amz-Signature=abc';
    expect(bust(signed)).toBe(signed);
    expect(bust('https://school.example/a')).toMatch(/_cb=/);
  });
});
