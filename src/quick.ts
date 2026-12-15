import { auditItems, allChecks } from './checks/registry';
import { analyser, nextDocuments, DOC_CAP } from './checks/audit/matcher';
import { runChecks } from './checks/runner';
import scoring from '../config/scoring.json';
import { PAGE_CAP } from './limits';
import { crawlBatch, discoveredLinks } from './crawler/crawl';
import { fetchDocMeta, type Fetcher } from './crawler/fetch';
import { mayFetch, type HostRules } from './crawler/host-rules';
import { KEY_PAGE_COUNT, pickKeyPages, sortedQueue } from './crawler/key-pages';
import { parsePage } from './crawler/parse';
import { reachMessage, reachOnce } from './crawler/reach';

export { reachMessage };
import { readHttps, readRobots, readSitemap } from './crawler/sitemap';
import { isAllowed } from './crawler/robots';
import { hostKey, isCrawlable, isSameSite, pageKey, pathOf } from './crawler/url';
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
// The key pages (brief P1.2), unless a larger maxPages asks for a deeper crawl after them.
export const QUICK = { pages: KEY_PAGE_COUNT, batch: 8, docs: DOC_CAP, docBatch: 8, sameQuery: 3 };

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
  /** Leaves out key pages that do not apply, such as careers for a primary. */
  phase?: Phase;
}

const cap = (n: number | undefined): number => Math.max(1, Math.min(n || QUICK.pages, PAGE_CAP));
/** Only a larger page limit than the key pages turns on the deeper crawl. */
const deep = (n: number | undefined): boolean => cap(n) > KEY_PAGE_COUNT;

async function robotsFor(origin: string, fetcher: Fetcher, respect: boolean): Promise<RobotsInfo> {
  const robots = await readRobots(origin, fetcher);
  if (!respect) delete robots.rules;
  return robots;
}

export async function quickStart(target: string, opts: QuickOptions = {}): Promise<QuickStart> {
  const fetcher = opts.fetcher ?? fetch;
  // Brief P0.3: reachability first, with a specific reason when the site cannot be audited.
  const reach = await reachOnce(target, { fetcher, respectRobots: opts.respectRobots !== false, now: opts.now });
  if (reach.status !== 'ok') throw Object.assign(new Error(reachMessage(reach.status)), { reach: reach.status });
  const origin = reach.origin;
  const maxPages = cap(opts.maxPages);
  const robots = await robotsFor(origin, fetcher, opts.respectRobots !== false);
  const sitemap = await readSitemap(origin, robots, fetcher, 2000);
  const https = await readHttps(new URL(target).hostname, fetcher);
  // Home page first, then the key pages in a fixed order, then (deep crawl only) the rest of the site in a fixed order.
  const home = parsePage(reach.body ?? '', origin + '/', 200, reach.finalUrl);
  const picks = pickKeyPages(home, sitemap.urls, origin, opts.phase ?? 'all');
  const q = new CrawlQueue(origin);
  q.add([origin + '/', ...picks.filter((p) => p.url && isAllowed(p.url, robots.rules)).map((p) => p.url as string)]);
  if (deep(opts.maxPages)) q.add(sortedQueue(sitemap.urls.filter((u) => isSameSite(u, origin) && isCrawlable(u) && isAllowed(u, robots.rules))));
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
  // With key pages only, nothing new is queued: the set of pages is fixed at the start.
  const found = deep(opts.maxPages) ? discoveredLinks(pages, origin).filter((u) => isAllowed(u, robots.rules)) : [];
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
  const hostRules: HostRules = {};
  const analyse = analyser(auditItems);
  // Every candidate page and document for each statutory item is opened and read (brief P0.4). One at a time.
  // In rounds: the best candidate for each item, then the next one only for items still not found.
  const base = { pages, school };
  for (let opened = 0; opened < QUICK.docs; ) {
    const next = nextDocuments(base, auditItems, documents, QUICK.docs - opened);
    if (!next.length) break;
    for (const u of next) {
      opened++;
      if (!(await mayFetch(u, origin, input.robots?.rules, hostRules, fetcher, opts.respectRobots !== false))) {
        documents[u] = { url: u, status: 0, contentType: '', lastModified: null, pdfDate: null, blocked: true, robots: true, error: `robots.txt for ${hostKey(u)} does not allow it, or could not be read` };
        continue;
      }
      documents[u] = await fetchDocMeta(u, fetcher, {}, analyse);
    }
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
export async function quickAudit(target: string, opts: QuickOptions & { name?: string; sector?: Sector } = {}): Promise<QuickReport> {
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
