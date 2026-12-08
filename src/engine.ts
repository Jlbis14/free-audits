import { auditItems, allChecks } from './checks/registry';
import { PAGE_CAP } from './limits';
import { documentCandidates } from './checks/audit/matcher';
import { runChecks } from './checks/runner';
import scoring from '../config/scoring.json';
import { aiEnabled } from './ai/client';
import { aiReview } from './ai/review';
import { getAxe } from './crawler/axe-hook';
import { crawlBatch, discoveredLinks } from './crawler/crawl';
import { parsePage } from './crawler/parse';
import { getRenderer } from './crawler/render-hook';
import { fetchDocMeta } from './crawler/fetch';
import { readHttps, readRobots, readSitemap } from './crawler/sitemap';
import { isAllowed } from './crawler/robots';
import { isCrawlable, isSameSite } from './crawler/url';
import { fetchVitals } from './crawler/vitals';
import { failRun, getSchoolById, loadPages, savePages, saveResults, setPagesCrawled } from './db/queries';
import { score } from './scoring/score';
import type { AxeResult, DocMeta, Env, PageData, HttpsInfo, RobotsInfo, ScoringConfig, SitemapInfo, Vitals } from './types';

const BATCH = 25;
// Without Workflows the browser drives each step, so steps are kept small enough for Cloudflare's free plan.
const TICK = { batch: 8, docs: 2, lockMs: 45_000 };
const tickMode = (env: Env): boolean => !env.AUDIT_WORKFLOW;
const QUEUE_CAP = 3000;
const DOC_BATCH = 5;
// Once a site starts refusing requests the crawl slows to one page at a time.
const SLOW = { batch: 8, concurrency: 1, pauseMs: 1500 };
const RENDER_CAP = 10;

type Phase = 'discover' | 'crawl' | 'documents' | 'vitals' | 'accessibility' | 'evaluate' | 'done';

interface State {
  phase: Phase;
  queue: string[];
  seen: string[];
  crawled: number;
  robots?: RobotsInfo;
  sitemap?: SitemapInfo;
  https?: HttpsInfo;
  documents?: Record<string, DocMeta>;
  docQueue?: string[];
  docTotal?: number;
  slow?: boolean;
  vitals?: Vitals | null;
  axe?: AxeResult[] | null;
}

interface RunState {
  status: string;
  state: string | null;
  school_id: number;
  lock_until: number;
}

const maxPages = (env: Env): number => Math.min(Number(env.MAX_PAGES) || PAGE_CAP, PAGE_CAP);

async function acquire(env: Env, runId: number): Promise<boolean> {
  const now = Date.now();
  const r = await env.DB.prepare("UPDATE runs SET lock_until = ?, status = 'running' WHERE id = ? AND lock_until < ? AND status IN ('queued', 'running')").bind(now + (tickMode(env) ? TICK.lockMs : 90000), runId, now).run();
  return r.meta.changes > 0;
}

const release = (env: Env, runId: number) => env.DB.prepare('UPDATE runs SET lock_until = 0 WHERE id = ?').bind(runId).run();
const save = (env: Env, runId: number, s: State) => env.DB.prepare('UPDATE runs SET state = ? WHERE id = ?').bind(JSON.stringify(s), runId).run();

/** Robots.txt Disallow rules are obeyed unless RESPECT_ROBOTS is "false". */
const polite = (env: Env): boolean => env.RESPECT_ROBOTS !== 'false';

/** Retries pages the site refused in a real browser, when one is available. */
async function rescueBlocked(env: Env, pages: PageData[]): Promise<PageData[]> {
  const render = getRenderer();
  const blocked = pages.filter((p) => p.blocked).slice(0, RENDER_CAP);
  if (!render || !env.BROWSER || !blocked.length) return pages;
  try {
    const rendered = await render(env.BROWSER, blocked.map((p) => p.url));
    const byUrl = new Map(rendered.filter((r) => r.html && r.status < 400).map((r) => [r.url, r]));
    return pages.map((p) => {
      const r = byUrl.get(p.url);
      return r ? { ...parsePage(r.html, p.url, r.status || 200), rendered: true } : p;
    });
  } catch {
    return pages;
  }
}

/** Does one slice of work for a run. Returns true when the run has finished. */
export async function advance(env: Env, runId: number): Promise<boolean> {
  const row = await env.DB.prepare('SELECT status, state, school_id, lock_until FROM runs WHERE id = ?').bind(runId).first<RunState>();
  if (!row) return true;
  if (row.status === 'done' || row.status === 'failed') return true;
  if (!(await acquire(env, runId))) return false;

  try {
    const school = await getSchoolById(env.DB, row.school_id);
    if (!school) throw new Error('School not found');
    const origin = new URL(school.url).origin;
    const s: State = row.state ? (JSON.parse(row.state) as State) : { phase: 'discover', queue: [origin + '/'], seen: [], crawled: 0 };
    const limit = maxPages(env);

    switch (s.phase) {
      case 'discover': {
        s.robots = await readRobots(origin);
        if (!polite(env)) delete s.robots.rules;
        if (!isAllowed(origin + '/', s.robots.rules)) throw new Error('The site\'s robots.txt asks automated tools not to visit, so it was not audited.');
        const sm = await readSitemap(origin, s.robots);
        s.sitemap = { ...sm, urls: sm.urls.slice(0, limit) };
        s.https = await readHttps(new URL(school.url).hostname);
        for (const u of s.sitemap.urls) if (!s.queue.includes(u) && isSameSite(u, origin) && isCrawlable(u) && isAllowed(u, s.robots.rules)) s.queue.push(u);
        s.phase = 'crawl';
        break;
      }
      case 'crawl': {
        const size = s.slow ? SLOW.batch : tickMode(env) ? TICK.batch : BATCH;
        const batch = s.queue.splice(0, Math.min(size, limit - s.crawled));
        if (batch.length) {
          s.seen.push(...batch);
          let pages = s.slow
            ? await crawlBatch(batch, fetch, SLOW.concurrency, SLOW.pauseMs)
            : await crawlBatch(batch);
          const refused = pages.filter((p) => p.blocked);
          if (!s.slow && refused.length) {
            // First sign of blocking: slow down and give the refused pages another go.
            s.slow = true;
            s.queue.unshift(...refused.map((p) => p.url));
            pages = pages.filter((p) => !p.blocked);
          } else {
            pages = await rescueBlocked(env, pages);
          }
          await savePages(env.DB, runId, pages);
          s.crawled += pages.length;
          await setPagesCrawled(env.DB, runId, s.crawled);
          const seen = new Set(s.seen);
          const queued = new Set(s.queue);
          for (const u of discoveredLinks(pages, origin)) {
            if (!seen.has(u) && !queued.has(u) && s.queue.length < QUEUE_CAP && isAllowed(u, s.robots?.rules)) {
              s.queue.push(u);
              queued.add(u);
            }
          }
        }
        if (!s.queue.length || s.crawled >= limit) {
          s.queue = [];
          s.seen = [];
          s.phase = 'documents';
        }
        break;
      }
      case 'documents': {
        // Documents are read a few at a time so no single step runs too long.
        if (!s.docQueue) {
          const pages = await loadPages(env.DB, runId);
          s.documents = {};
          s.docQueue = documentCandidates({ pages, school }, auditItems).filter((u) => isAllowed(u, s.robots?.rules));
          s.docTotal = s.docQueue.length;
        }
        const next = s.docQueue.splice(0, s.slow ? 3 : tickMode(env) ? TICK.docs : DOC_BATCH);
        const metas: DocMeta[] = [];
        if (s.slow) {
          for (const [i, u] of next.entries()) {
            if (i) await new Promise((r) => setTimeout(r, SLOW.pauseMs));
            metas.push(await fetchDocMeta(u));
          }
        } else metas.push(...(await Promise.all(next.map((u) => fetchDocMeta(u)))));
        for (const m of metas) (s.documents as Record<string, DocMeta>)[m.url] = m;
        if (!s.docQueue.length) {
          delete s.docQueue;
          delete s.docTotal;
          s.phase = 'vitals';
        }
        break;
      }
      case 'vitals': {
        try {
          s.vitals = await fetchVitals(origin + '/', env.PSI_API_KEY);
        } catch {
          s.vitals = null;
        }
        s.phase = 'accessibility';
        break;
      }
      case 'accessibility': {
        const run = getAxe();
        s.axe = null;
        if (run && env.BROWSER) {
          try {
            const pages = (await loadPages(env.DB, runId)).filter((p) => p.isHtml && p.status === 200).slice(0, 5);
            s.axe = pages.length ? await run(env.BROWSER, pages.map((p) => p.url)) : null;
          } catch {
            s.axe = null;
          }
        }
        s.phase = 'evaluate';
        break;
      }
      case 'evaluate': {
        const pages = await loadPages(env.DB, runId);
        const ctx = {
          school, now: new Date(), pages, robots: s.robots as RobotsInfo, sitemap: s.sitemap as SitemapInfo, https: s.https as HttpsInfo,
          documents: s.documents ?? {}, vitals: s.vitals ?? null, axe: s.axe ?? null, items: auditItems
        };
        let results = await runChecks(allChecks(), ctx);
        if (aiEnabled(env)) results = await aiReview(env, results, pages, ctx.documents, auditItems, ctx.now);
        const sc = score(results, scoring as ScoringConfig);
        await saveResults(env.DB, runId, results, sc.categories, sc.overall);
        s.phase = 'done';
        break;
      }
    }
    if (s.phase !== 'done') await save(env, runId, s);
    return s.phase === 'done';
  } catch (err) {
    await failRun(env.DB, runId, err instanceof Error ? err.message : String(err));
    return true;
  } finally {
    await release(env, runId);
  }
}
