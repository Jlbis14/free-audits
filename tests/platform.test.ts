import { generateKeyPairSync, createSign } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetKeyCache, verifyAccessJwt } from '../src/api/auth';
import { resultsCsv, toCsv } from '../src/dashboard/csv';
import { esc, html } from '../src/dashboard/html';
import { parseVitals } from '../src/crawler/vitals';
import { cleanUrl } from '../src/api/handlers';
import { compareResults, type ResultRow } from '../src/db/queries';

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1' };
const b64u = (o: unknown): string => Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url');

function token(claims: Record<string, unknown>, kid = 'k1'): string {
  const head = b64u({ alg: 'RS256', kid });
  const body = b64u(claims);
  const sig = createSign('RSA-SHA256').update(`${head}.${body}`).sign(privateKey).toString('base64url');
  return `${head}.${body}.${sig}`;
}

const NOW = Date.parse('2026-12-04T09:00:00Z');
const opts = { teamDomain: 'team.example.com', audience: 'aud1', now: NOW, fetcher: (async () => new Response(JSON.stringify({ keys: [jwk] }))) as typeof fetch };
const claims = { iss: 'https://team.example.com', aud: ['aud1'], exp: NOW / 1000 + 600 };

describe('Access token check', () => {
  beforeEach(resetKeyCache);
  it('accepts a valid token', async () => expect(await verifyAccessJwt(token(claims), opts)).toBe(true));
  it('rejects a wrong audience', async () => expect(await verifyAccessJwt(token({ ...claims, aud: ['other'] }), opts)).toBe(false));
  it('rejects a wrong issuer', async () => expect(await verifyAccessJwt(token({ ...claims, iss: 'https://evil.example' }), opts)).toBe(false));
  it('rejects an expired token', async () => expect(await verifyAccessJwt(token({ ...claims, exp: NOW / 1000 - 5 }), opts)).toBe(false));
  it('rejects an unknown key', async () => expect(await verifyAccessJwt(token(claims, 'nope'), opts)).toBe(false));
  it('rejects a tampered payload', async () => {
    const [h, , s] = token(claims).split('.');
    expect(await verifyAccessJwt(`${h}.${b64u({ ...claims, aud: ['aud1', 'x'] })}.${s}`, opts)).toBe(false);
  });
  it('rejects rubbish', async () => expect(await verifyAccessJwt('abc', opts)).toBe(false));
});

describe('html and csv', () => {
  it('escapes values', () => {
    expect(html`<p>${'<script>"x"</script>'}</p>`.value).toBe('<p>&lt;script&gt;&quot;x&quot;&lt;/script&gt;</p>');
    expect(esc("a'b")).toBe('a&#39;b');
  });
  it('quotes csv cells and blocks formulas', () => {
    expect(toCsv([['a,b', '=SUM(A1)', 'say "hi"']])).toBe('"a,b",\'=SUM(A1),"say ""hi"""\r\n');
  });
  it('writes a results csv', () => {
    const row = { id: 1, run_id: 2, check_id: 'seo.h1', module: 'seo', category: 'structure', title: 'H1', severity: 'high', status: 'fail', summary: 's', fix: 'f', urls: '[{"url":"https://a.example/"}]' } as ResultRow;
    const lines = resultsCsv('School', 2, [row]).trim().split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('https://a.example/');
  });
});

describe('misc', () => {
  it('reads PageSpeed results', () => {
    const v = parseVitals({ lighthouseResult: { categories: { performance: { score: 0.82 } }, audits: { 'largest-contentful-paint': { numericValue: 2100 }, 'cumulative-layout-shift': { numericValue: 0.04 }, 'total-blocking-time': { numericValue: 120 } } } }, 'https://a.example/');
    expect(v).toEqual({ url: 'https://a.example/', performance: 82, lcpMs: 2100, cls: 0.04, tbtMs: 120 });
    expect(parseVitals({}, 'x')).toBeNull();
  });
  it('cleans school addresses', () => {
    expect(cleanUrl('https://school.example/path?x=1')).toBe('https://school.example');
    expect(cleanUrl('javascript:alert(1)')).toBeNull();
    expect(cleanUrl('nonsense')).toBeNull();
  });
  it('compares runs', () => {
    const r = (check_id: string, status: string) => ({ check_id, status, title: check_id }) as ResultRow;
    expect(compareResults([r('a', 'fail'), r('b', 'pass')], [r('a', 'pass'), r('b', 'pass'), r('c', 'fail')])).toEqual([{ checkId: 'a', title: 'a', from: 'fail', to: 'pass' }]);
  });
});
