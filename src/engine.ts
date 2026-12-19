import { auditItems, allChecks } from './checks/registry';
import { PAGE_CAP } from './limits';
import { analyser, nextDocuments, trustHosts, DOC_CAP } from './checks/audit/matcher';
import { DEEP_CAP, FOLLOW_CAP, TRUST_CAP, deepFollowUps, schoolFollowUps, trustFollowUps, trustToRead } from './crawler/follow';
import { homePage } from './checks/helpers';
import { runChecks } from './checks/runner';
import scoring from '../config/scoring.json';
import { aiEnabled } from './ai/client';
import { aiReview } from './ai/review';
import { getAxe } from './crawler/axe-hook';
import { crawlBatch, discoveredLinks } from './crawler/crawl';
import { configureFetch, fetchDocMeta, isChallenge, userAgent } from './crawler/fetch';
import { KEY_PAGE_COUNT, pickKeyPages, sortedQueue, type KeyPick } from './crawler/key-pages';
import { emptyPage, parsePage } from './crawler/parse';
import { REACH_ATTEMPTS, REACH_RETRY_MS, TRANSIENT, reachOnce, type ReachAttempt } from './crawler/reach';
import { getRenderer } from './crawler/render-hook';
import { readHttps, readRobots, readSitemap } from './crawler/sitemap';
import { mayFetch, type HostRules } from './crawler/host-rules';
import { isAllowed } from './crawler/robots';
import { hostKey, isCrawlable, isDocument, isSameSite, pageKey } from './crawler/url';
import { fetchVitals } from './crawler/vitals';
import {
  countPages, failRun, finishUnreachable, getSchoolById, isOptedOut, loadPages, savePages, saveResults, setKeyPages, setPagesCrawled, setReach, setRunStats
} from './db/queries';
import { score } from './scoring/score';
import { engineVersion } from './version';
import type { AxeResult, CheckContext, DocMeta, Env, HttpsInfo, PageData, ReachStatus, RobotsInfo, School, ScoringConfig, SitemapInfo, Vitals } from './types';

// Pages are read one at a time (and the fetch layer keeps one request a second per host), so a step reads a handful.
const BATCH = 10;
// Without Workflows the browser drives each step, so steps are kept small enough for Cloudflare's free plan.
const TICK = { batch: 4, docs: 2, lockMs: 45_000 };
const tickMode = (env: Env): boolean => !env.AUDIT_WORKFLOW;
const QUEUE_CAP = 3000;
const DOC_BATCH = 5;
const RENDER_CAP = 10;

type Phase = 'reach' | 'discover' | 'crawl' | 'follow' | 'documents' | 'vitals' | 'accessibility' | 'evaluate' | 'done';

interface State {
  phase: Phase;
  origin?: string;
  queue: string[];
  crawled: number;
  /** Key page slot for each address. */
  slots?: Record<string, string>;
  keyPages?: KeyPick[];
  /** Read the home page in a browser: a plain request did not work. */
  renderAll?: boolean;
  reach?: { tries: number; attempts: ReachAttempt[]; waitUntil?: number };
  robots?: RobotsInfo;
  sitemap?: SitemapInfo;
  https?: HttpsInfo;
  documents?: Record<string, DocMeta>;
  docQueue?: string[];
  docTotal?: number;
  /** robots.txt rules of other hosts holding documents (trust sites, file hosts); null when they had none. */
  hostRules?: HostRules;
  vitals?: Vitals | null;
  axe?: AxeResult[] | null;
  /** Follow-up pages: round 1 the school's own, round 2 the trust's site (brief P0.4, hand check 15 Dec). */
  followRound?: number;
  followQueue?: string[];
  /** Kept for runs started before version 2. */
  seen?: string[];
  slow?: boolean;
}

interface RunState {
  status: string;
  state: string | null;
  school_id: number;
  lock_until: number;
}

export interface Step {
  done: boolean;
  /** Wait this long before the next step, for example between reachability attempts. */
  waitMs: number;
}

const maxPages = (env: Env): number => Math.min(Number(env.MAX_PAGES) || PAGE_CAP, PAGE_CAP);
/** Key pages only, unless a deep crawl is asked for (brief P1.2). */
const pageLimit = (env: Env): number => (env.DEEP_CRAWL === 'true' ? Math.max(maxPages(env), KEY_PAGE_COUNT) : KEY_PAGE_COUNT);

async function acquire(env: Env, runId: number): Promise<boolean> {
  const now = Date.now();
  const r = await env.DB.prepare("UPDATE runs SET lock_until = ?, status = 'running' WHERE id = ? AND lock_until < ? AND status IN ('queued', 'running')").bind(now + (tickMode(env) ? TICK.lockMs : 90000), runId, now).run();
  return r.meta.changes > 0;
}

const release = (env: Env, runId: number) => env.DB.prepare('UPDATE runs SET lock_until = 0 WHERE id = ?').bind(runId).run();
const save = (env: Env, runId: number, s: State) => env.DB.prepare('UPDATE runs SET state = ? WHERE id = ?').bind(JSON.stringify(s), runId).run();

/** Robots.txt Disallow rules are obeyed unless RESPECT_ROBOTS is "false". */
const polite = (env: Env): boolean => env.RESPECT_ROBOTS !== 'false';

/** Loads pages in a real browser, when the full build has one. */
async function render(env: Env, urls: string[]): Promise<Map<string, { html: string; status: number }>> {
  const r = getRenderer();
  if (!r || !env.BROWSER || !urls.length) return new Map();
  try {
    let out = await r(env.BROWSER, urls.slice(0, RENDER_CAP));
    // Some hosts show a short "One moment, please" check that sets a cookie and reloads: ask once more a little later.
    const checked = out.filter((x) => isChallenge(x.html)).map((x) => x.url);
    if (checked.length) {
      await new Promise((res) => setTimeout(res, 6000));
      const again = new Map((await r(env.BROWSER, checked)).map((x) => [x.url, x]));
      out = out.map((x) => again.get(x.url) ?? x);
    }
    // A bot check page that the browser was shown is not the page: it stays blocked (round 6 hand check).
    return new Map(out.filter((x) => x.html && (x.status === 0 || x.status < 400) && !isChallenge(x.html)).map((x) => [x.url, { html: x.html, status: x.status || 200 }]));
  } catch {
    return new Map();
  }
}

const LIST_PAGE = /polic(y|ies)|statutory|key[- ]info|governor|governance|documents|financ|safeguarding|\bsend\b|accessibility|equality/i;

/** Pages a plain request could not read properly: refused, 503, or built by script. Loaded again in a browser. */
async function rescue(env: Env, pages: PageData[]): Promise<PageData[]> {
  // A policy or statutory page whose plain HTML lists almost no documents: the list is often filled in by script (a policy
  // manager, a Drive widget, tiles that load on click), so it is read again in a browser (19 Dec 2026, wave 4).
  const listPage = (p: PageData): boolean =>
    p.isHtml && p.status >= 200 && p.status < 300 && !p.rendered && LIST_PAGE.test(`${p.title ?? ''} ${p.h1[0] ?? ''} ${p.url}`) &&
    p.links.filter((l) => isDocument(l.href) || /drive\.google|sharepoint|docs\.google/i.test(l.href)).length < 2;
  const want = [
    ...pages.filter((p) => p.blocked || p.status === 503 || p.status === 0 || p.thin),
    ...pages.filter((p) => !(p.blocked || p.status === 503 || p.status === 0 || p.thin) && listPage(p)).slice(0, 8)
  ].map((p) => p.url);
  const got = await render(env, want);
  if (!got.size) return pages;
  return pages.map((p) => {
    const r = got.get(p.url);
    if (!r) return p;
    const fresh = { ...parsePage(r.html, p.url, r.status, p.finalUrl || p.url), rendered: true };
    return fresh.mainText && fresh.mainText.length >= (p.mainText ?? '').length ? fresh : p;
  });
}

const sha256 = async (s: string): Promise<string> =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');

function ctxSchool(school: School): CheckContext['school'] {
  const sector = school.sector === 'maintained' || school.sector === 'academy' ? school.sector : 'all';
  return { name: school.name, url: school.url, group_name: school.group_name, phase: school.phase, sector, trust_url: school.trust_url ?? '', ...(school.type ? { type: school.type } : {}) };
}

/** Does one slice of work for a run. */
export async function step(env: Env, runId: number): Promise<Step> {
  configureFetch({ infoUrl: env.AUDIT_INFO_URL || env.SOURCE_URL || undefined });
  const row = await env.DB.prepare('SELECT status, state, school_id, lock_until FROM runs WHERE id = ?').bind(runId).first<RunState>();
  if (!row) return { done: true, waitMs: 0 };
  if (row.status === 'done' || row.status === 'failed') return { done: true, waitMs: 0 };
  const parsed: State | null = row.state ? (JSON.parse(row.state) as State) : null;
  // Waiting between reachability attempts: nothing to do yet.
  if (parsed?.reach?.waitUntil && parsed.reach.waitUntil > Date.now()) return { done: false, waitMs: parsed.reach.waitUntil - Date.now() };
  if (!(await acquire(env, runId))) return { done: false, waitMs: 0 };

  try {
    const school = await getSchoolById(env.DB, row.school_id);
    if (!school) throw new Error('School not found');
    const s: State = parsed ?? { phase: 'reach', queue: [], crawled: 0 };
    if (s.phase === ('discover' as Phase) && !s.origin) s.phase = 'reach';
    let waitMs = 0;
    const limit = pageLimit(env);

    switch (s.phase) {
      case 'reach': {
        // Brief P0.3: one reach status per site before any check runs.
        if (!school.url.trim()) {
          await finishUnreachable(env.DB, runId, 'no_website', { attempts: [] });
          return { done: true, waitMs: 0 };
        }
        if (await isOptedOut(env.DB, hostKey(school.url))) {
          await finishUnreachable(env.DB, runId, 'opted_out', { attempts: [] });
          return { done: true, waitMs: 0 };
        }
        const renderer = getRenderer();
        const r = await reachOnce(school.url, {
          respectRobots: polite(env),
          render: renderer && env.BROWSER ? async (u) => (await render(env, [u])).get(u) ?? null : undefined
        });
        const reach = s.reach ?? { tries: 0, attempts: [] };
        reach.tries += 1;
        reach.attempts.push(...r.attempts);
        delete reach.waitUntil;
        s.reach = reach;
        const evidence = { attempts: reach.attempts, finalUrl: r.finalUrl };
        if (r.status !== 'ok') {
          if (TRANSIENT.has(r.status) && reach.tries < REACH_ATTEMPTS) {
            reach.waitUntil = Date.now() + REACH_RETRY_MS;
            waitMs = REACH_RETRY_MS;
            await setReach(env.DB, runId, '', evidence);
            break;
          }
          await finishUnreachable(env.DB, runId, r.status as ReachStatus, evidence);
          return { done: true, waitMs: 0 };
        }
        await setReach(env.DB, runId, 'ok', evidence);
        s.origin = r.origin;
        s.renderAll = !!r.rendered;
        // The home page is already in hand: keep it as the first page, in the 'home' slot.
        const homeUrl = pageKey(r.finalUrl || r.origin + '/', r.origin);
        const home = { ...parsePage(r.body ?? '', homeUrl, 200, r.finalUrl || homeUrl), slot: 'home', ...(r.rendered ? { rendered: true } : {}) };
        await savePages(env.DB, runId, [home]);
        s.crawled = await countPages(env.DB, runId);
        s.phase = 'discover';
        break;
      }
      case 'discover': {
        const origin = s.origin as string;
        s.robots = await readRobots(origin);
        if (!polite(env)) delete s.robots.rules;
        const sm = await readSitemap(origin, s.robots);
        s.sitemap = { ...sm, urls: sm.urls.slice(0, 2000) };
        s.https = await readHttps(new URL(origin).hostname);
        const home = (await loadPages(env.DB, runId)).find((p) => p.slot === 'home');
        const picks = home ? pickKeyPages(home, s.sitemap.urls, origin, school.phase) : [];
        s.keyPages = picks;
        s.slots = Object.fromEntries(picks.filter((p) => p.url).map((p) => [p.url as string, p.slot]));
        await setKeyPages(env.DB, runId, picks);
        s.queue = picks.filter((p) => p.url && p.slot !== 'home' && isAllowed(p.url, s.robots?.rules)).map((p) => p.url as string);
        if (env.DEEP_CRAWL === 'true') {
          const rest = sortedQueue([...(home ? discoveredLinks([home], origin) : []), ...s.sitemap.urls.filter((u) => isSameSite(u, origin) && isCrawlable(u))].map((u) => pageKey(u, origin)));
          const have = new Set([...s.queue, ...(home ? [home.url] : [])]);
          s.queue.push(...rest.filter((u) => !have.has(u) && isAllowed(u, s.robots?.rules)).slice(0, QUEUE_CAP));
        }
        s.phase = 'crawl';
        break;
      }
      case 'crawl': {
        const stored = await countPages(env.DB, runId);
        const size = tickMode(env) ? TICK.batch : BATCH;
        // A hard cap: never more page rows than the limit.
        const batch = s.queue.splice(0, Math.max(0, Math.min(size, limit - stored)));
        if (batch.length) {
          let pages = await crawlBatch(batch);
          pages = await rescue(env, pages);
          pages = pages.map((p) => ({ ...p, ...(s.slots?.[p.url] ? { slot: s.slots[p.url] } : {}) }));
          await savePages(env.DB, runId, pages);
          s.crawled = await countPages(env.DB, runId);
          await setPagesCrawled(env.DB, runId, s.crawled);
        }
        if (!s.queue.length || s.crawled >= limit) {
          s.queue = [];
          s.phase = env.FOLLOW_UPS === 'false' ? 'documents' : 'follow';
        }
        break;
      }
      case 'follow': {
        // Pages one click below the key pages that name a statutory item, then the trust's own pages.
        // Read for the statutory checks only: they never change the page-level measures.
        const origin = s.origin as string;
        if (!s.followQueue?.length) {
          const round = (s.followRound ?? 0) + 1;
          if (round > 4) {
            delete s.followQueue;
            s.phase = 'documents';
            break;
          }
          s.followRound = round;
          const pages = await loadPages(env.DB, runId);
          const sch = ctxSchool(school);
          const own = pages.filter((p) => p.slot !== 'trust');
          const ownFollow = own.filter((p) => p.slot === 'follow');
          const fresh = (u: string) => !pages.some((p) => p.url === u || p.finalUrl === u) && isAllowed(u, s.robots?.rules);
          // Round 1: links on the key pages. Round 2: links on the follow-up pages (a document library's sub-pages), and the trust's home page.
          // Round 3: links that name an item on policy and document list pages (a policy two clicks below a category page), and the trust's pages.
          // Round 4: the trust's pages again, from what round 3 read there.
          const want =
            round <= 2
              ? schoolFollowUps(round === 1 ? own : ownFollow, auditItems, sch, origin, FOLLOW_CAP - ownFollow.length).filter(fresh)
              : round === 3
                ? deepFollowUps(ownFollow, auditItems, sch, origin, pages.map((p) => p.finalUrl || p.url), DEEP_CAP).filter(fresh)
                : [];
          const trust = round >= 2 ? trustFollowUps(pages, auditItems, sch, trustToRead(trustHosts({ pages, school: sch }), pages, sch.group_name ?? '')) : [];
          s.followQueue = [...want.map((u) => `S ${u}`), ...trust.slice(0, TRUST_CAP).map((u) => `T ${u}`)];
          if (!s.followQueue.length && round >= 4) {
            s.phase = 'documents';
            break;
          }
          if (!s.followQueue.length) break;
        }
        const next = s.followQueue.splice(0, tickMode(env) ? TICK.batch : BATCH);
        const ours = next.filter((x) => x.startsWith('S ')).map((x) => x.slice(2));
        const theirs: string[] = [];
        const refused: PageData[] = [];
        s.hostRules ??= {};
        for (const x of next.filter((y) => y.startsWith('T '))) {
          const u = x.slice(2);
          if (await mayFetch(u, origin, s.robots?.rules, s.hostRules, fetch, polite(env))) theirs.push(u);
          // Kept as a refused trust page, so trust-level items there read "could not check", not "not found".
          else refused.push({ ...emptyPage(u, 0), blocked: true, fetchError: 'The trust website refused the request, or its robots.txt could not be read', slot: 'trust' });
        }
        let pages = await crawlBatch([...ours, ...theirs]);
        pages = await rescue(env, pages);
        // Only readable web pages are kept. A follow-up link that turns out to be a PDF or Word file is left for the
        // documents phase, which reads its text; stored as a page it would hide the document behind an empty page.
        const blockedTrust = pages.filter((p) => theirs.includes(p.url) && p.blocked).map((p) => ({ ...p, slot: 'trust' }));
        pages = pages.filter((p) => p.isHtml && p.status >= 200 && p.status < 400).map((p) => ({ ...p, slot: theirs.includes(p.url) ? 'trust' : 'follow' }));
        pages.push(...blockedTrust, ...refused);
        await savePages(env.DB, runId, pages);
        break;
      }
      case 'documents': {
        // Every candidate page and document for each statutory item is opened and read (brief P0.4).
        // In rounds: the best candidate for each item, then the next one only for items still not found.
        s.documents ??= {};
        if (!s.docQueue?.length) {
          const opened = Object.keys(s.documents).length;
          const pages = await loadPages(env.DB, runId);
          s.docQueue = nextDocuments({ pages, school: ctxSchool(school) }, auditItems, s.documents as Record<string, DocMeta>, DOC_CAP - opened);
          s.docTotal = opened + s.docQueue.length;
          if (!s.docQueue.length) {
            delete s.docQueue;
            delete s.docTotal;
            s.phase = 'vitals';
            break;
          }
        }
        const next = s.docQueue.splice(0, tickMode(env) ? TICK.docs : DOC_BATCH);
        const analyse = analyser(auditItems);
        for (const u of next) {
          s.hostRules ??= {};
          if (!(await mayFetch(u, s.origin ?? '', s.robots?.rules, s.hostRules, fetch, polite(env)))) {
            (s.documents as Record<string, DocMeta>)[u] = { url: u, status: 0, contentType: '', lastModified: null, pdfDate: null, blocked: true, robots: true, error: 'robots.txt does not allow it, or could not be read' };
            continue;
          }
          let m = await fetchDocMeta(u, fetch, {}, analyse);
          // A file link that answered with a web page or a refusal is often a short bot check: ask once more after a pause
          // (19 Dec 2026, A/B hand check).
          if (isDocument(u) && (m.kind === 'html' || m.blocked) && !m.robots) {
            await new Promise((res) => setTimeout(res, 4000));
            const again = await fetchDocMeta(u, fetch, {}, analyse);
            if (again.kind !== 'html' && !again.blocked && again.status >= 200 && again.status < 300) m = again;
          }
          // A page built by script, or a refused or failing page: try a browser.
          if ((m.kind === 'html' && (m.textLength ?? 0) < 150) || m.blocked || m.status === 503) {
            const r = (await render(env, [u])).get(u);
            if (r) {
              const p = parsePage(r.html, u, r.status);
              const text = p.mainText || p.text;
              if (text.length > (m.textLength ?? 0)) m = { ...m, status: r.status, blocked: false, kind: 'html', rendered: true, textLength: text.length, text: text.slice(0, 6000), title: p.title ?? '', ...analyse(text, p.title ?? '') };
            }
          }
          (s.documents as Record<string, DocMeta>)[u] = m;
        }
        // When this round is done, the next step works out the next round (or moves on).
        break;
      }
      case 'vitals': {
        try {
          s.vitals = env.PSI_API_KEY ? await fetchVitals((s.origin as string) + '/', env.PSI_API_KEY) : null;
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
            // Home page only (brief P1.4).
            const home = homePage(await loadPages(env.DB, runId), school.url);
            s.axe = home ? await run(env.BROWSER, [home.url]) : null;
          } catch {
            s.axe = null;
          }
        }
        s.phase = 'evaluate';
        break;
      }
      case 'evaluate': {
        const all = await loadPages(env.DB, runId);
        const ctx: CheckContext = {
          school: ctxSchool(school), now: new Date(), pages: all, robots: s.robots as RobotsInfo, sitemap: s.sitemap as SitemapInfo, https: s.https as HttpsInfo,
          documents: s.documents ?? {}, vitals: s.vitals ?? null, axe: s.axe ?? null, items: auditItems
        };
        let results = await runChecks(allChecks(), ctx);
        if (aiEnabled(env)) results = await aiReview(env, results, all, ctx.documents, auditItems, ctx.now);
        const sc = score(results, scoring as ScoringConfig);
        // Run statistics are of the key pages, as before follow-up pages were read.
        const rows = (await env.DB.prepare("SELECT url, status_code FROM pages WHERE run_id = ? AND slot NOT IN ('follow', 'trust') ORDER BY url").bind(runId).all<{ url: string; status_code: number }>()).results;
        const ok = rows.filter((r) => r.status_code >= 200 && r.status_code < 400).length;
        const home = all.find((p) => p.slot === 'home');
        await setRunStats(env.DB, runId, { attempted: rows.length, ok, failed: rows.length - ok, hash: await sha256(rows.map((r) => r.url).join('\n')), builder: home?.builder ?? '' });
        await saveResults(env.DB, runId, results, sc.categories, sc.overall);
        s.phase = 'done';
        break;
      }
      default:
        throw new Error(`This run was started by an older version of the engine (phase "${s.phase}"). Start a new run.`);
    }
    if (s.phase !== 'done') await save(env, runId, s);
    return { done: s.phase === 'done', waitMs };
  } catch (err) {
    await failRun(env.DB, runId, err instanceof Error ? err.message : String(err));
    return { done: true, waitMs: 0 };
  } finally {
    await release(env, runId);
  }
}

/** Does one slice of work for a run. Returns true when the run has finished. */
export async function advance(env: Env, runId: number): Promise<boolean> {
  return (await step(env, runId)).done;
}

/** What a new run records about how it was made. */
export const runInfo = (env: Env, batchId: string | null = null) => {
  configureFetch({ infoUrl: env.AUDIT_INFO_URL || env.SOURCE_URL || undefined });
  return { engineVersion: engineVersion(env), userAgent: userAgent(), batchId };
};
