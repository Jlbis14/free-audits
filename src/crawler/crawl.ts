import { fetchFollow, type Fetcher } from './fetch';
import { emptyPage, parsePage } from './parse';
import { isCrawlable, isSameSite, normalise, pageKey } from './url';
import type { PageData } from '../types';

export async function crawlOne(url: string, fetcher: Fetcher = fetch): Promise<PageData> {
  const r = await fetchFollow(url, fetcher);
  if (r.status === 0) return { ...emptyPage(url, 0, r.finalUrl), fetchError: `${r.errorKind ?? 'network'}: ${r.error ?? 'no response'}` };
  if (r.blocked) return { ...emptyPage(url, r.status, r.finalUrl, true), blocked: true };
  if (!/html/.test(r.contentType) || r.status >= 400) return emptyPage(url, r.status, r.finalUrl, /html/.test(r.contentType));
  return parsePage(r.body, url, r.status, r.finalUrl);
}

/**
 * Reads pages one at a time by default (the fetch layer also keeps one request a second per host).
 * Results come back in the order the addresses were given, never in the order the answers arrived.
 */
export async function crawlBatch(urls: string[], fetcher: Fetcher = fetch, concurrency = 1, pauseMs = 0): Promise<PageData[]> {
  const out: PageData[] = new Array(urls.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < urls.length) {
      const i = next++;
      if (pauseMs && i) await new Promise((r) => setTimeout(r, pauseMs));
      out[i] = await crawlOne(urls[i], fetcher);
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
  return [...found].sort();
}
