import { fetchFollow, type Fetcher } from './fetch';
import { emptyPage, parsePage } from './parse';
import { isCrawlable, isSameSite, normalise, pageKey } from './url';
import type { PageData } from '../types';

export async function crawlOne(url: string, fetcher: Fetcher = fetch): Promise<PageData> {
  const r = await fetchFollow(url, fetcher);
  if (r.status === 0) return emptyPage(url, 0);
  if (r.blocked) return { ...emptyPage(url, r.status, r.finalUrl, true), blocked: true };
  if (!/html/.test(r.contentType) || r.status >= 400) return emptyPage(url, r.status, r.finalUrl, /html/.test(r.contentType));
  return parsePage(r.body, url, r.status, r.finalUrl);
}

export async function crawlBatch(urls: string[], fetcher: Fetcher = fetch, concurrency = 5, pauseMs = 0): Promise<PageData[]> {
  const out: PageData[] = [];
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < urls.length) {
      const url = urls[next++];
      if (pauseMs && out.length) await new Promise((r) => setTimeout(r, pauseMs));
      out.push(await crawlOne(url, fetcher));
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, urls.length) }, worker));
  return out;
}

export function discoveredLinks(pages: PageData[], origin: string): string[] {
  const found = new Set<string>();
  for (const p of pages) {
    for (const l of p.links) {
      const n = normalise(l.href, p.finalUrl);
      if (n && isSameSite(n, origin) && isCrawlable(n)) found.add(pageKey(n, origin));
    }
  }
  return [...found];
}
