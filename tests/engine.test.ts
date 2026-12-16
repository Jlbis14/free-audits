// Brief P0.6 acceptance: a run is stored in full, the page cap is hard, and the same site twice gives the same answers.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { step } from '../src/engine';
import type { Env } from '../src/types';
import { testDb } from './d1';

const html = (body: string, status = 200): Response => new Response(body, { status, headers: { 'content-type': 'text/html' } });
const nav = `<header><nav>
  <a href="/key-information">Key information</a><a href="/key-information/policies">Policies</a><a href="/admissions">Admissions</a>
  <a href="/curriculum">Curriculum</a><a href="/send">SEND</a><a href="/contact">Contact us</a></nav></header>`;
const footer = `<footer>Test School, 1 High Street, Riverbridge RB1 2CD. Telephone 01234 567890. office@school.example
  <a href="https://www.youtube.com/@testschool">YouTube</a></footer>`;
const pg = (title: string, body: string, head = '') => `<html><head><title>${title}</title>${head}</head><body>${nav}<main><h1>${title}</h1>${body}</main>${footer}</body></html>`;

const SITE: Record<string, () => Response> = {
  '/robots.txt': () => new Response('User-agent: *\nAllow: /', { headers: { 'content-type': 'text/plain' } }),
  '/': () => html(pg('Test School home', '<p>Welcome.</p><a href="/news/2024/05/09/book-awards">Book awards 2024</a><iframe src="https://www.youtube.com/embed/x"></iframe>', '<meta property="og:image" content="https://school.example/og.jpg">')),
  '/key-information': () => html(pg('Key information', '<p>Statutory information for parents.</p>')),
  '/key-information/policies': () => html(pg('Policies', '<ul><li><a href="/docs/equality-objectives.html">Equality objectives</a></li><li><a href="/docs/old-behaviour.pdf">Behaviour policy (old)</a></li><li><a href="/docs/behaviour.html">Behaviour policy</a></li></ul>')),
  '/admissions': () => html(pg('Admissions', '<p>Our admission arrangements and oversubscription criteria for 2027-28. Apply through the local authority.</p>')),
  '/curriculum': () => html(pg('Curriculum', '<p>Our curriculum intent and the subjects taught in each key stage.</p>')),
  '/contact': () => html(pg('Contact us', '<p>Call the office.</p>')),
  '/send': () => html(pg('SEND', '<p>Our SENCO is Mrs Jane Brown. Special educational needs provision and support.</p>')),
  '/docs/equality-objectives.html': () => html(pg('Equality objectives', '<p>We meet the public sector equality duty. Our equality objectives for 2026 to 2030. Next review: September 2027.</p>')),
  '/docs/behaviour.html': () => html(pg('Behaviour policy', '<p>Behaviour policy: rewards and sanctions. Approved 10 September 2026.</p>')),
  '/docs/old-behaviour.pdf': () => html('Not found', 404),
  '/news/2024/05/09/book-awards': () => html(pg('Book awards', '<p>News.</p>'))
};

function fakeFetch(over: Record<string, () => Response | Error> = {}) {
  return vi.fn(async (input: string | Request) => {
    const u = new URL(typeof input === 'string' ? input : input.url);
    if (u.hostname !== 'school.example') return html('elsewhere');
    const route = over[u.pathname] ?? SITE[u.pathname];
    if (!route) return html('Not found', 404);
    const r = route();
    if (r instanceof Error) throw r;
    return r;
  });
}

async function runSite(env: Env, schoolId: number): Promise<number> {
  const runId = Number((await env.DB.prepare("INSERT INTO runs (school_id, status, engine_version) VALUES (?, 'queued', 'test')").bind(schoolId).run()).meta.last_row_id);
  for (let n = 0; n < 200; n++) {
    const r = await step(env, runId);
    if (r.done) return runId;
    if (r.waitMs > 0) {
      // Skip the wait between reachability attempts.
      const row = await env.DB.prepare('SELECT state FROM runs WHERE id = ?').bind(runId).first<{ state: string }>();
      const s = JSON.parse(row!.state);
      s.reach.waitUntil = 0;
      await env.DB.prepare('UPDATE runs SET state = ? WHERE id = ?').bind(JSON.stringify(s), runId).run();
    }
  }
  throw new Error('run did not finish');
}

async function setup() {
  const db = testDb();
  await db.prepare("INSERT INTO schools (id, name, url, phase, urn) VALUES (1, 'Test School', 'https://school.example', 'secondary', 123456)").run();
  const env = { DB: db, RESPECT_ROBOTS: 'true' } as unknown as Env;
  return { db, env };
}

const statuses = async (db: D1Database, runId: number) =>
  Object.fromEntries((await db.prepare('SELECT check_id, status FROM results WHERE run_id = ? ORDER BY check_id').bind(runId).all<{ check_id: string; status: string }>()).results.map((r) => [r.check_id, r.status]));

afterEach(() => vi.unstubAllGlobals());

describe('engine', () => {
  it('stores a complete, traceable run: key pages from home first, versions, outcomes and counts', async () => {
    const { db, env } = await setup();
    vi.stubGlobal('fetch', fakeFetch());
    const runId = await runSite(env, 1);
    const run = await db.prepare('SELECT * FROM runs WHERE id = ?').bind(runId).first<Record<string, unknown>>();
    expect(run).toMatchObject({ status: 'done', reach_status: 'ok', engine_version: 'test' });
    const pages = (await db.prepare('SELECT url, slot FROM pages WHERE run_id = ? ORDER BY id').bind(runId).all<{ url: string; slot: string }>()).results;
    // Home page first, never a news story; pages_crawled equals the rows stored.
    expect(pages[0]).toEqual({ url: 'https://school.example/', slot: 'home' });
    expect(pages.some((p) => p.url.includes('/news/2024'))).toBe(false);
    // Run statistics count the key pages; follow-up pages for the statutory checks are stored but kept apart.
    const keyRows = pages.filter((p) => p.slot !== 'follow' && p.slot !== 'trust');
    expect(run?.pages_crawled).toBe(keyRows.length);
    expect(run?.pages_attempted).toBe(keyRows.length);
    expect(String(run?.page_list_hash)).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.parse(String(run?.key_pages)).find((k: { slot: string }) => k.slot === 'policies').url).toBe('https://school.example/key-information/policies');

    const r = (id: string) => db.prepare('SELECT * FROM results WHERE run_id = ? AND check_id = ?').bind(runId, id).first<Record<string, unknown>>();
    expect(await r('audit.equality')).toMatchObject({ status: 'pass', outcome: 'found', confidence: 'high', found_on: 'school', check_version: 12 });
    // One dead old copy does not fail behaviour; it is listed on its own.
    expect(await r('audit.behaviour')).toMatchObject({ status: 'pass', outcome: 'found' });
    expect(String((await r('audit.broken-policy-links'))?.urls)).toContain('old-behaviour.pdf');
    expect(await r('seo.og-image')).toMatchObject({ home_value: 'https://school.example/og.jpg', scored: 1, check_version: 2 });
    expect(await r('social.youtube.channel')).toMatchObject({ status: 'pass', scored: 0 });
    expect(await r('audit.accessibility')).toMatchObject({ status: 'na', scored: 0 });
  });

  it('gives the same statuses on every check when the same site is run twice', async () => {
    const { db, env } = await setup();
    vi.stubGlobal('fetch', fakeFetch());
    const a = await runSite(env, 1);
    const b = await runSite(env, 1);
    expect(await statuses(db, b)).toEqual(await statuses(db, a));
    const hash = async (id: number) => (await db.prepare('SELECT page_list_hash AS h FROM runs WHERE id = ?').bind(id).first<{ h: string }>())?.h;
    expect(await hash(b)).toBe(await hash(a));
  });

  it('stores why a page could not be fetched, and counts it', async () => {
    const { db, env } = await setup();
    vi.stubGlobal('fetch', fakeFetch({ '/curriculum': () => Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET', message: 'socket hang up' } }) }));
    const runId = await runSite(env, 1);
    const row = await db.prepare("SELECT status_code, fetch_error FROM pages WHERE run_id = ? AND url LIKE '%/curriculum'").bind(runId).first<{ status_code: number; fetch_error: string }>();
    expect(row?.status_code).toBe(0);
    expect(row?.fetch_error).toMatch(/socket hang up/);
    const run = await db.prepare('SELECT pages_failed FROM runs WHERE id = ?').bind(runId).first<{ pages_failed: number }>();
    expect(run?.pages_failed).toBe(1);
  });

  it('classifies an unreachable site after three attempts and runs no checks', async () => {
    const { db, env } = await setup();
    const f = fakeFetch({ '/robots.txt': () => new DOMException('timed out', 'TimeoutError'), '/': () => new DOMException('timed out', 'TimeoutError') });
    vi.stubGlobal('fetch', f);
    const runId = await runSite(env, 1);
    const run = await db.prepare('SELECT status, reach_status, reach_evidence, overall_score FROM runs WHERE id = ?').bind(runId).first<Record<string, string | null>>();
    expect(run).toMatchObject({ status: 'done', reach_status: 'timeout', overall_score: null });
    expect(JSON.parse(String(run?.reach_evidence)).attempts).toHaveLength(3);
    expect((await db.prepare('SELECT COUNT(*) AS n FROM results WHERE run_id = ?').bind(runId).first<{ n: number }>())?.n).toBe(0);
  });

  it('honours the opt-out list', async () => {
    const { db, env } = await setup();
    await db.prepare("INSERT INTO opt_out (host) VALUES ('school.example')").run();
    const f = fakeFetch();
    vi.stubGlobal('fetch', f);
    const runId = await runSite(env, 1);
    expect((await db.prepare('SELECT reach_status FROM runs WHERE id = ?').bind(runId).first<{ reach_status: string }>())?.reach_status).toBe('opted_out');
    expect(f).not.toHaveBeenCalled();
  });

  it('never stores a page twice, even when a step is repeated', async () => {
    const { db } = await setup();
    const { savePages } = await import('../src/db/queries');
    const { parsePage } = await import('../src/crawler/parse');
    await db.prepare("INSERT INTO runs (id, school_id) VALUES (9, 1)").run();
    const p = parsePage('<title>x</title>', 'https://school.example/a');
    await savePages(db, 9, [p]);
    await savePages(db, 9, [p]);
    expect((await db.prepare('SELECT COUNT(*) AS n FROM pages WHERE run_id = 9').first<{ n: number }>())?.n).toBe(1);
  });
});
