import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../src/crawler/fetch';
import { QUICK, quickAudit, quickCrawl, quickStart } from '../src/quick';
import { NOW, fixture } from './helpers';

const html = (body: string, status = 200): Response => new Response(body, { status, headers: { 'content-type': 'text/html' } });

function site(pages: Record<string, string>, robots = 'User-agent: *\nAllow: /'): { fetcher: Fetcher; calls: string[] } {
  const calls: string[] = [];
  const fetcher: Fetcher = async (input) => {
    const u = new URL(input);
    calls.push(u.origin + u.pathname);
    if (u.pathname === '/robots.txt') return new Response(robots, { headers: { 'content-type': 'text/plain' } });
    const body = pages[u.pathname];
    return body === undefined ? html('Not found', 404) : html(body);
  };
  return { fetcher, calls };
}

describe('quick audit', () => {
  it('audits a site in one go and returns scores and results', async () => {
    const { fetcher } = site({ '/': fixture('good.html'), '/policies': fixture('policies.html') });
    const r = await quickAudit('https://school.example', { fetcher, now: NOW, phase: 'secondary', name: 'Test School' });
    expect(r.url).toBe('https://school.example');
    expect(r.pagesChecked).toBeGreaterThan(0);
    expect(r.overall).not.toBeNull();
    expect(r.results.length).toBeGreaterThan(10);
    expect(Object.values(r.categories).every((c) => c.label && c.score >= 0 && c.score <= 100)).toBe(true);
  });

  it('never reads more pages than the limit', async () => {
    const links = Array.from({ length: 80 }, (_, i) => `<a href="/p${i}">Page ${i}</a>`).join('');
    const pages: Record<string, string> = { '/': `<html><head><title>Home</title></head><body><h1>Home</h1>${links}</body></html>` };
    for (let i = 0; i < 80; i++) pages[`/p${i}`] = `<html><head><title>P${i}</title></head><body><h1>P${i}</h1></body></html>`;
    const { fetcher, calls } = site(pages);
    const r = await quickAudit('https://school.example', { fetcher, now: NOW, maxPages: 30 });
    expect(r.pagesChecked).toBe(30);
    expect(calls.filter((c) => /\/p\d+$/.test(c)).length).toBeLessThanOrEqual(30);
  });

  it('respects a robots.txt that turns automated tools away', async () => {
    const { fetcher } = site({ '/': fixture('good.html') }, 'User-agent: *\nDisallow: /');
    await expect(quickAudit('https://school.example', { fetcher, now: NOW })).rejects.toThrow(/robots\.txt/);
  });

  it('says so when the home page cannot be read', async () => {
    const { fetcher } = site({});
    await expect(quickAudit('https://school.example', { fetcher, now: NOW })).rejects.toThrow(/could not be read/);
  });
});

describe('quick audit steps', () => {
  it('keeps crawl requests on the audited site and within one batch', async () => {
    const pages: Record<string, string> = {};
    for (let i = 0; i < 20; i++) pages[`/p${i}`] = `<html><head><title>P${i}</title></head><body><h1>P${i}</h1></body></html>`;
    const { fetcher, calls } = site(pages);
    const urls = [...Array.from({ length: 20 }, (_, i) => `https://school.example/p${i}`), 'https://evil.example/x'];
    const r = await quickCrawl('https://school.example', urls, { fetcher });
    expect(r.pages.length).toBe(QUICK.batch);
    expect(calls.some((c) => c.includes('evil.example'))).toBe(false);
  });

  it('reads robots.txt on every crawl step so it cannot be skipped', async () => {
    const { fetcher } = site({ '/private': '<html><body>x</body></html>' }, 'User-agent: *\nDisallow: /private');
    const r = await quickCrawl('https://school.example', ['https://school.example/private'], { fetcher });
    expect(r.pages).toEqual([]);
  });

  it('starts from the sitemap and caps the queue', async () => {
    const urls = Array.from({ length: 50 }, (_, i) => `<url><loc>https://school.example/s${i}</loc></url>`).join('');
    const fetcher: Fetcher = async (input) => {
      const u = new URL(input);
      if (u.pathname === '/robots.txt') return new Response('User-agent: *\nAllow: /\nSitemap: https://school.example/sitemap.xml');
      if (u.pathname === '/sitemap.xml') return new Response(`<urlset>${urls}</urlset>`, { headers: { 'content-type': 'application/xml' } });
      return html('<html><body>ok</body></html>');
    };
    const s = await quickStart('https://school.example', { fetcher, maxPages: 10 });
    expect(s.queue[0]).toBe('https://school.example/');
    expect(s.queue.length).toBe(10);
  });
});

describe('a large site', () => {
  it('reads 300 pages by default', async () => {
    const pages: Record<string, string> = {};
    for (let i = 0; i < 400; i++) pages[i ? `/p${i}` : '/'] = `<html><head><title>P${i}</title></head><body><h1>P${i}</h1><a href="/p${i + 1}">n</a><a href="/p${i + 2}">m</a></body></html>`;
    const { fetcher } = site(pages);
    const r = await quickAudit('https://school.example', { fetcher, now: NOW });
    expect(QUICK.pages).toBe(300);
    expect(r.pagesChecked).toBe(300);
  });
});
