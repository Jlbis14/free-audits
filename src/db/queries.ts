import type { PageData, Phase, School, StoredResult } from '../types';

export interface SchoolRow extends School {
  run_id: number | null;
  overall_score: number | null;
  finished_at: string | null;
  previous_score: number | null;
  active_run: number | null;
  active_phase: string | null;
  active_pages: number | null;
  active_docs_left: number | null;
  active_docs_total: number | null;
  active_queue: number | null;
}

export interface RunRow {
  id: number;
  school_id: number;
  status: string;
  started_at: string;
  finished_at: string | null;
  pages_crawled: number;
  overall_score: number | null;
  error: string | null;
  state?: string | null;
  engine_version?: string;
  batch_id?: string | null;
  reach_status?: string;
  reach_evidence?: string;
  pages_attempted?: number;
  pages_ok?: number;
  pages_failed?: number;
  user_agent?: string;
  page_list_hash?: string;
  key_pages?: string;
  builder?: string;
}

export interface ResultRow {
  id: number;
  run_id: number;
  check_id: string;
  module: string;
  category: string;
  title: string;
  severity: string;
  status: string;
  summary: string;
  fix: string;
  urls: string;
  check_version?: number;
  outcome?: string;
  confidence?: string;
  found_on?: string;
  evidence?: string;
  home_value?: string | null;
  pages_checked?: number | null;
  pages_present?: number | null;
  rate_all_pages?: number | null;
  scored?: number;
}

export const listSchools = async (db: D1Database, owner: number): Promise<SchoolRow[]> =>
  (
    await db
      .prepare(
        `SELECT s.*,
          r.id AS run_id, r.overall_score, r.finished_at,
          (SELECT overall_score FROM runs WHERE school_id = s.id AND status = 'done' AND id < r.id ORDER BY id DESC LIMIT 1) AS previous_score,
          a.id AS active_run, a.pages_crawled AS active_pages,
          json_extract(a.state, '$.phase') AS active_phase,
          json_array_length(a.state, '$.docQueue') AS active_docs_left,
          json_extract(a.state, '$.docTotal') AS active_docs_total,
          json_array_length(a.state, '$.queue') AS active_queue
        FROM schools s
        LEFT JOIN runs r ON r.id = (SELECT MAX(id) FROM runs WHERE school_id = s.id AND status = 'done')
        LEFT JOIN runs a ON a.id = (SELECT MAX(id) FROM runs WHERE school_id = s.id AND status IN ('queued', 'running'))
        WHERE s.active = 1 AND s.owner_id = ?
        ORDER BY s.group_name, s.name`
      )
      .bind(owner)
      .all<SchoolRow>()
  ).results;

/** A school, only if it belongs to the given owner. */
export const getSchool = (db: D1Database, id: number, owner: number) =>
  db.prepare('SELECT * FROM schools WHERE id = ? AND owner_id = ?').bind(id, owner).first<School>();

/** A school by id alone. For the engine, which runs outside any request. */
export const getSchoolById = (db: D1Database, id: number) => db.prepare('SELECT * FROM schools WHERE id = ?').bind(id).first<School>();

/** Adds a school, or brings back one the owner removed earlier. */
export async function addSchool(db: D1Database, owner: number, name: string, url: string, group: string, phase: Phase): Promise<number> {
  const r = await db
    .prepare(
      `INSERT INTO schools (owner_id, name, url, group_name, phase) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (owner_id, url) DO UPDATE SET name = excluded.name, group_name = excluded.group_name, phase = excluded.phase, active = 1
       RETURNING id`
    )
    .bind(owner, name, url, group, phase)
    .first<{ id: number }>();
  return r?.id ?? 0;
}

export const removeSchool = (db: D1Database, id: number, owner: number) =>
  db.prepare('UPDATE schools SET active = 0 WHERE id = ? AND owner_id = ?').bind(id, owner).run();

export interface RunInfo {
  engineVersion?: string;
  userAgent?: string;
  batchId?: string | null;
}

export async function createRun(db: D1Database, schoolId: number, info: RunInfo = {}): Promise<number> {
  const r = await db
    .prepare("INSERT INTO runs (school_id, status, engine_version, user_agent, batch_id) VALUES (?, 'queued', ?, ?, ?)")
    .bind(schoolId, info.engineVersion ?? '', info.userAgent ?? '', info.batchId ?? null)
    .run();
  return r.meta.last_row_id;
}

/** Sites that asked not to be audited, matched on host without www. */
export async function isOptedOut(db: D1Database, host: string): Promise<boolean> {
  const r = await db.prepare('SELECT 1 AS x FROM opt_out WHERE host = ?').bind(host.toLowerCase().replace(/^www\./, '')).first<{ x: number }>();
  return !!r;
}

export const setReach = (db: D1Database, id: number, status: string, evidence: unknown) =>
  db.prepare('UPDATE runs SET reach_status = ?, reach_evidence = ? WHERE id = ?').bind(status, JSON.stringify(evidence).slice(0, 20000), id).run();

/** A site that could not be audited: the run is finished, with its reach status and no score. */
export const finishUnreachable = (db: D1Database, id: number, status: string, evidence: unknown) =>
  db
    .prepare("UPDATE runs SET status = 'done', reach_status = ?, reach_evidence = ?, overall_score = NULL, finished_at = datetime('now') WHERE id = ?")
    .bind(status, JSON.stringify(evidence).slice(0, 20000), id)
    .run();

export const setKeyPages = (db: D1Database, id: number, keyPages: unknown) => db.prepare('UPDATE runs SET key_pages = ? WHERE id = ?').bind(JSON.stringify(keyPages), id).run();

export const countPages = async (db: D1Database, runId: number): Promise<number> =>
  (await db.prepare('SELECT COUNT(*) AS n FROM pages WHERE run_id = ?').bind(runId).first<{ n: number }>())?.n ?? 0;

/** Page counts, list hash and builder, written when the run is evaluated. */
export async function setRunStats(db: D1Database, id: number, stats: { attempted: number; ok: number; failed: number; hash: string; builder: string }): Promise<void> {
  await db
    .prepare('UPDATE runs SET pages_attempted = ?, pages_ok = ?, pages_failed = ?, pages_crawled = ?, page_list_hash = ?, builder = ? WHERE id = ?')
    .bind(stats.attempted, stats.ok, stats.failed, stats.attempted, stats.hash, stats.builder, id)
    .run();
}

export const getRun = (db: D1Database, id: number) => db.prepare('SELECT * FROM runs WHERE id = ?').bind(id).first<RunRow>();

export const listRuns = async (db: D1Database, schoolId: number, limit = 20): Promise<RunRow[]> =>
  (await db.prepare('SELECT * FROM runs WHERE school_id = ? ORDER BY id DESC LIMIT ?').bind(schoolId, limit).all<RunRow>()).results;

export const setRunStatus = (db: D1Database, id: number, status: string) => db.prepare('UPDATE runs SET status = ? WHERE id = ?').bind(status, id).run();

export const setPagesCrawled = (db: D1Database, id: number, n: number) => db.prepare('UPDATE runs SET pages_crawled = ? WHERE id = ?').bind(n, id).run();

export const failRun = (db: D1Database, id: number, error: string) =>
  db.prepare("UPDATE runs SET status = 'failed', error = ?, finished_at = datetime('now') WHERE id = ?").bind(error.slice(0, 500), id).run();

/**
 * Saves pages once each. A workflow step that is retried after saving cannot store a page twice,
 * so the number of page rows always equals pages_crawled.
 */
export async function savePages(db: D1Database, runId: number, pages: PageData[]): Promise<void> {
  const stmt = db.prepare(
    'INSERT INTO pages (run_id, url, status_code, data, fetch_error, slot) SELECT ?, ?, ?, ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM pages WHERE run_id = ? AND url = ?)'
  );
  for (let i = 0; i < pages.length; i += 20) {
    await db.batch(pages.slice(i, i + 20).map((p) => stmt.bind(runId, p.url, p.status, JSON.stringify(p), p.fetchError ?? '', p.slot ?? '', runId, p.url)));
  }
}

export async function loadPages(db: D1Database, runId: number): Promise<PageData[]> {
  // Read in slices so a large crawl never arrives as one huge result.
  const rows: { data: string }[] = [];
  let after = 0;
  for (;;) {
    const part = (await db.prepare('SELECT id, data FROM pages WHERE run_id = ? AND id > ? ORDER BY id LIMIT 200').bind(runId, after).all<{ id: number; data: string }>()).results;
    if (!part.length) break;
    rows.push(...part);
    after = part[part.length - 1].id;
    if (part.length < 200) break;
  }
  const seen = new Set<string>();
  const out: PageData[] = [];
  for (const r of rows) {
    const p = JSON.parse(r.data) as PageData;
    if (p.status > 0 && p.status < 400 && p.isHtml) {
      if (seen.has(p.finalUrl)) continue;
      seen.add(p.finalUrl);
    }
    out.push(p);
  }
  return out;
}

export async function saveResults(db: D1Database, runId: number, results: StoredResult[], categories: Record<string, number>, overall: number | null): Promise<void> {
  // Results are written once: a retried step clears any partial set first.
  await db.prepare('DELETE FROM results WHERE run_id = ?').bind(runId).run();
  await db.prepare('DELETE FROM scores WHERE run_id = ?').bind(runId).run();
  const ins = db.prepare(
    `INSERT INTO results (run_id, check_id, module, category, title, severity, status, summary, fix, urls,
      check_version, outcome, confidence, found_on, evidence, home_value, pages_checked, pages_present, rate_all_pages, scored)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const statements = results.map((r) =>
    ins.bind(
      runId, r.checkId, r.module, r.category, r.title, r.severity, r.status, r.summary, r.fix ?? '', JSON.stringify(r.urls ?? []),
      r.version ?? 1, r.outcome ?? '', r.confidence ?? '', r.found_on ?? '', r.evidence ? JSON.stringify(r.evidence).slice(0, 8000) : '',
      r.home_value ?? (r.metrics ? String(r.metrics.home_present) : null), r.metrics?.pages_checked ?? null, r.metrics?.pages_present ?? null, r.metrics?.rate_all_pages ?? null,
      r.scored === false ? 0 : 1
    )
  );
  for (let i = 0; i < statements.length; i += 40) await db.batch(statements.slice(i, i + 40));
  const sc = db.prepare('INSERT INTO scores (run_id, category, score) VALUES (?, ?, ?)');
  const scoreRows = Object.entries(categories).map(([c, s]) => sc.bind(runId, c, s));
  if (scoreRows.length) await db.batch(scoreRows);
  await db.prepare("UPDATE runs SET status = 'done', overall_score = ?, finished_at = datetime('now') WHERE id = ?").bind(overall, runId).run();
}

export const getResults = async (db: D1Database, runId: number): Promise<ResultRow[]> =>
  (await db.prepare("SELECT * FROM results WHERE run_id = ? ORDER BY CASE status WHEN 'fail' THEN 0 WHEN 'warn' THEN 1 WHEN 'pass' THEN 2 ELSE 3 END, CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END, check_id").bind(runId).all<ResultRow>()).results;

export const getResult = (db: D1Database, runId: number, checkId: string) =>
  db.prepare('SELECT * FROM results WHERE run_id = ? AND check_id = ?').bind(runId, checkId).first<ResultRow>();

export const getScores = async (db: D1Database, runId: number): Promise<Record<string, number>> =>
  Object.fromEntries((await db.prepare('SELECT category, score FROM scores WHERE run_id = ?').bind(runId).all<{ category: string; score: number }>()).results.map((r) => [r.category, r.score]));

export function compareResults(before: ResultRow[], after: ResultRow[]): { checkId: string; title: string; from: string; to: string }[] {
  const prev = new Map(before.map((r) => [r.check_id, r.status]));
  return after.filter((r) => prev.has(r.check_id) && prev.get(r.check_id) !== r.status).map((r) => ({ checkId: r.check_id, title: r.title, from: prev.get(r.check_id) as string, to: r.status }));
}

/** Pages the site refused, and pages fetched through a real browser instead. */
export async function pageAccess(db: D1Database, runId: number): Promise<{ blocked: number; rendered: number }> {
  const r = await db
    .prepare("SELECT SUM(CASE WHEN json_extract(data, '$.blocked') = 1 THEN 1 ELSE 0 END) AS blocked, SUM(CASE WHEN json_extract(data, '$.rendered') = 1 THEN 1 ELSE 0 END) AS rendered FROM pages WHERE run_id = ?")
    .bind(runId)
    .first<{ blocked: number | null; rendered: number | null }>();
  return { blocked: r?.blocked ?? 0, rendered: r?.rendered ?? 0 };
}

/** The last few addresses read in a run, newest first, for the progress list. */
export async function recentPages(db: D1Database, runId: number, n = 8): Promise<{ url: string; status: number }[]> {
  return (await db.prepare('SELECT url, status_code AS status FROM pages WHERE run_id = ? ORDER BY id DESC LIMIT ?').bind(runId, n).all<{ url: string; status: number }>()).results;
}
