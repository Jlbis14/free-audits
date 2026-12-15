import { fetchFollow, type Fetcher } from './fetch';
import type { HttpsInfo, RobotsInfo, SitemapInfo } from '../types';
import { normalise } from './url';
import { parseRobots } from './robots';

const locs = (xml: string): string[] => [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1].replace(/&amp;/g, '&'));

export async function readRobots(origin: string, fetcher: Fetcher = fetch): Promise<RobotsInfo> {
  const r = await fetchFollow(origin + '/robots.txt', fetcher);
  const how = { status: r.status, ...(r.error ? { error: r.error, errorKind: r.errorKind } : {}) };
  if (r.status !== 200 || !/text/.test(r.contentType) || /<html/i.test(r.body.slice(0, 500))) return { found: false, text: '', sitemaps: [], ...how };
  const sitemaps = [...r.body.matchAll(/^\s*sitemap:\s*(\S+)/gim)].map((m) => m[1]);
  return { found: true, text: r.body.slice(0, 5000), sitemaps, rules: parseRobots(r.body), ...how };
}

export async function readSitemap(origin: string, robots: RobotsInfo, fetcher: Fetcher = fetch, limit = 2000): Promise<SitemapInfo> {
  const candidates = [...robots.sitemaps, origin + '/sitemap.xml', origin + '/sitemap_index.xml'];
  for (const start of [...new Set(candidates)]) {
    const first = await fetchFollow(start, fetcher);
    if (first.status !== 200 || !/<(urlset|sitemapindex)/i.test(first.body)) continue;
    const urls: string[] = [];
    const queue = [first.body];
    let followed = 0;
    while (queue.length && urls.length < limit) {
      const xml = queue.shift() as string;
      if (/<sitemapindex/i.test(xml)) {
        for (const child of locs(xml).slice(0, 20)) {
          if (followed++ >= 20) break;
          const c = await fetchFollow(child, fetcher);
          if (c.status === 200) queue.push(c.body);
        }
      } else {
        for (const l of locs(xml)) {
          const n = normalise(l, origin);
          if (n) urls.push(n);
        }
      }
    }
    return { found: true, url: start, urls: [...new Set(urls)].slice(0, limit) };
  }
  return { found: false, url: null, urls: [] };
}

export async function readHttps(host: string, fetcher: Fetcher = fetch): Promise<HttpsInfo> {
  const home = await fetchFollow('https://' + host + '/', fetcher, false);
  const secure = home.status > 0 && home.finalUrl.startsWith('https://');
  const plain = await fetchFollow('http://' + host + '/', fetcher, false);
  const httpRedirects = plain.status === 0 ? null : plain.finalUrl.startsWith('https://');
  return { secure, httpRedirects };
}
