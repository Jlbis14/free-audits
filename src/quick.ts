import { auditItems, allChecks } from './checks/registry';
import { documentCandidates } from './checks/audit/matcher';
import { runChecks } from './checks/runner';
import scoring from '../config/scoring.json';
import { PAGE_CAP } from './limits';
import { crawlBatch, discoveredLinks } from './crawler/crawl';
import { fetchDocMeta, fetchFollow, type Fetcher } from './crawler/fetch';
import { readHttps, readRobots, readSitemap } from './crawler/sitemap';
import { isAllowed } from './crawler/robots';
import { isCrawlable, isSameSite, pageKey, pathOf } from './crawler/url';
import { dfeChecklist, type DfeChecklist } from './checks/audit/dfe';
import { fetchVitals } from './crawler/vitals';
import { score } from './scoring/score';
import type { CheckContext, DocMeta, HttpsInfo, PageData, Phase, RobotsInfo, ScoringConfig, Sector, SitemapInfo, StoredResult } from './types';

/**
 * A website audit that keeps nothing on the server.
 *
 * The visitor's browser holds the progress and calls three steps in turn:
 * start (robots.txt, sitemap, HTTPS), crawl (a few pages per request, as
 * often as needed) and finish (documents, checks and scores). Each request
 * stays small enough for Cloudflare's limits, so a whole site can be read.
 */
export const QUICK = { pages: 300, batch: 8, docs: 40, docBatch: 8, sameQuery: 3 };

/**
 * Decides what to read next, so each page is read once and the crawl ends when the site runs out of pages.
 * www and non-www, http and https, redirects and ?settings all count as the same page, and one address can
 * only appear with up to three different ?settings, so calendars and filters cannot fill the crawl.
 */
export class CrawlQueue {
  private seen = new Set<string>();
  private perPath = new Map<string, number>();
  readonly queue: string[] = [];
  constructor(private origin: string) {}
  add(urls: string[]): void {
    for (const u of urls) {
      const k = pageKey(u, this.origin);
      if (this.seen.has(k)) continue;
      const p = pathOf(k);
      const n = this.perPath.get(p) ?? 0;
      if (k !== p && n >= QUICK.sameQuery) continue;
      this.perPath.set(p, n + 1);
      this.seen.add(k);
      this.queue.push(k);
    }
  }
  /** Marks a page as read, including the address it redirected to. */
  read(page: Pick<PageData, 'url' | 'finalUrl'>): void {
    this.seen.add(pageKey(page.url, this.origin));
    if (page.finalUrl) this.seen.add(pageKey(page.finalUrl, this.origin));
  }
  next(n: number): string[] {
    return this.queue.splice(0, n);
  }
}

/** Pages that really are different pages of the site: one per address after redirects, and readable. */
export function uniquePages(pages: PageData[], origin: string): PageData[] {
  const seen = new Set<string>();
  return pages.filter((p) => {
    const k = pageKey(p.finalUrl || p.url, origin);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export interface QuickStart {
  origin: string;
  robots: RobotsInfo;
  sitemap: SitemapInfo;
  https: HttpsInfo;
  queue: string[];
  maxPages: number;
  batch: number;
}

export interface QuickCrawl {
  pages: PageData[];
  found: string[];
}

export interface QuickFinishInput {
  origin: string;
  name?: string;
  phase?: Phase;
  sector?: Sector;
  robots: RobotsInfo;
  sitemap: SitemapInfo;
  https: HttpsInfo;
  pages: PageData[];
}

export interface QuickReport {
  url: string;
  /** Readable web pages, each counted once. */
  pagesChecked: number;
  /** What DfE asks the school to publish: what was found and what is missing. */
  dfe: DfeChecklist;
  overall: number | null;
  categories: Record<string, { label: string; module: string; score: number }>;
  results: StoredResult[];
  finishedAt: string;
}

export interface QuickOptions {
  fetcher?: Fetcher;
  respectRobots?: boolean;
  maxPages?: number;
  psiKey?: string;
  now?: Date;
}

const cap = (n: number | undefined): number => Math.max(1, Math.min(n || QUICK.pages, PAGE_CAP));

async function robotsFor(origin: string, fetcher: Fetcher, respect: boolean): Promise<RobotsInfo> {
  const robots = await readRobots(origin, fetcher);
  if (!respect) delete robots.rules;
  return robots;
}

export async function quickStart(target: string, opts: QuickOptions = {}): Promise<QuickStart> {
  const fetcher = opts.fetcher ?? fetch;
  let origin = new URL(target).origin;
  // Use the address the site settles on (often www and https), so pages are not read once per spelling.
  const home = await fetchFollow(origin + '/', fetcher, false).catch(() => null);
  if (home && home.status >= 200 && home.status < 400 && isSameSite(home.finalUrl, origin)) origin = new URL(home.finalUrl).origin;
  const maxPages = cap(opts.maxPages);
  const robots = await robotsFor(origin, fetcher, opts.respectRobots !== false);
  if (!isAllowed(origin + '/', robots.rules)) {
    throw new Error("The site's robots.txt asks automated tools not to visit, so it was not audited.");
  }
  const sitemap = await readSitemap(origin, robots, fetcher, maxPages);
  const https = await readHttps(new URL(target).hostname, fetcher);
  const q = new CrawlQueue(origin);
  q.add([origin + '/', ...sitemap.urls.filter((u) => isSameSite(u, origin) && isCrawlable(u) && isAllowed(u, robots.rules))]);
  const queue = q.queue.slice(0, maxPages);
  return { origin, robots, sitemap: { ...sitemap, urls: sitemap.urls.slice(0, maxPages) }, https, queue, maxPages, batch: QUICK.batch };
}

/** Reads a handful of pages. Every address must belong to the site, and robots.txt is read again so it cannot be skipped. */
export async function quickCrawl(origin: string, urls: string[], opts: QuickOptions = {}): Promise<QuickCrawl> {
  const fetcher = opts.fetcher ?? fetch;
  const robots = await robotsFor(origin, fetcher, opts.respectRobots !== false);
  const batch = [...new Set(urls)]
    .filter((u) => typeof u === 'string' && isSameSite(u, origin) && isCrawlable(u) && isAllowed(u, robots.rules))
    .slice(0, QUICK.batch);
  const pages = batch.length ? await crawlBatch(batch, fetcher) : [];
  const found = discoveredLinks(pages, origin).filter((u) => isAllowed(u, robots.rules));
  return { pages, found };
}

export async function quickFinish(input: QuickFinishInput, opts: QuickOptions = {}): Promise<QuickReport> {
  const fetcher = opts.fetcher ?? fetch;
  const origin = new URL(input.origin).origin;
  const now = opts.now ?? new Date();
  const pages = uniquePages((input.pages ?? []).filter((p) => p && typeof p.url === 'string' && isSameSite(p.url, origin)), origin).slice(0, PAGE_CAP);
  if (!pages.some((p) => p.isHtml && p.status > 0 && p.status < 400)) {
    throw new Error('The home page could not be read. Check the address and try again.');
  }
  const sector: Sector = input.sector === 'maintained' || input.sector === 'academy' ? input.sector : 'all';
  const school = { name: input.name?.trim() || new URL(origin).hostname, url: origin, group_name: '', phase: input.phase ?? 'all', sector };
  const documents: Record<string, DocMeta> = {};
  const docs = documentCandidates({ pages, school }, auditItems)
    .filter((u) => isAllowed(u, input.robots?.rules))
    .slice(0, QUICK.docs);
  for (let i = 0; i < docs.length; i += QUICK.docBatch) {
    for (const m of await Promise.all(docs.slice(i, i + QUICK.docBatch).map((u) => fetchDocMeta(u, fetcher)))) documents[m.url] = m;
  }
  let vitals = null;
  if (opts.psiKey) {
    try {
      vitals = await fetchVitals(origin + '/', opts.psiKey, fetcher);
    } catch {
      vitals = null;
    }
  }
  const ctx: CheckContext = {
    school,
    now,
    pages,
    robots: input.robots ?? { found: false, text: '', sitemaps: [] },
    sitemap: input.sitemap ?? { found: false, url: null, urls: [] },
    https: input.https ?? { secure: origin.startsWith('https:'), httpRedirects: null },
    documents,
    vitals,
    axe: null,
    items: auditItems
  };
  const results = await runChecks(allChecks(), ctx);
  const config = scoring as ScoringConfig;
  const sc = score(results, config);
  const categories: QuickReport['categories'] = {};
  for (const [id, value] of Object.entries(sc.categories)) {
    const c = config.categories[id];
    categories[id] = { label: c?.label ?? id, module: c?.module ?? '', score: value };
  }
  const read = pages.filter((p) => p.isHtml && p.status >= 200 && p.status < 300).length;
  return { url: origin, pagesChecked: read, dfe: dfeChecklist(results, auditItems, school), overall: sc.overall, categories, results, finishedAt: now.toISOString() };
}

/** All three steps in one go, as the browser would run them. Used by tests and scripts. */
export async function quickAudit(target: string, opts: QuickOptions & { name?: string; phase?: Phase; sector?: Sector } = {}): Promise<QuickReport> {
  const s = await quickStart(target, opts);
  const q = new CrawlQueue(s.origin);
  q.add(s.queue);
  const pages: PageData[] = [];
  while (q.queue.length && pages.length < s.maxPages) {
    const batch = q.next(Math.min(s.batch, s.maxPages - pages.length));
    const r = await quickCrawl(s.origin, batch, opts);
    pages.push(...r.pages);
    r.pages.forEach((p) => q.read(p));
    q.add(r.found);
  }
  return quickFinish({ origin: s.origin, name: opts.name, phase: opts.phase, sector: opts.sector, robots: s.robots, sitemap: s.sitemap, https: s.https, pages }, opts);
}
