// Entry for the single file build that can be pasted into the Cloudflare dashboard.
// It needs only a D1 binding called DB. Tables are created on first use, and older databases are brought up to date.
// Runs are advanced by the dashboard pages.
import schema from '../migrations/0001_init.sql';
import v2 from '../migrations/0002_national.sql';
import { authorise } from './api/auth';
import { handle } from './api/handlers';
import type { Env } from './types';

let ready = false;

async function ensureSchema(db: D1Database): Promise<void> {
  if (ready) return;
  const found = await db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'users'").first();
  if (!found) {
    // Creates anything missing. Safe on an empty database and on one made by an earlier version.
    const statements = schema
      .split(';')
      .map((s) => s.replace(/--.*$/gm, '').trim())
      .filter(Boolean)
      .map((s) => s.replace(/^CREATE TABLE /, 'CREATE TABLE IF NOT EXISTS ').replace(/^CREATE INDEX /, 'CREATE INDEX IF NOT EXISTS '));
    const cols = await db.prepare('PRAGMA table_info(schools)').all<{ name: string }>();
    if (cols.results.length && !cols.results.some((c) => c.name === 'owner_id')) {
      await db.prepare('ALTER TABLE schools ADD COLUMN owner_id INTEGER NOT NULL DEFAULT 0').run();
    }
    await db.batch(statements.map((s) => db.prepare(s)));
  }
  await ensureV2(db);
  ready = true;
}

const statementsOf = (sql: string): string[] =>
  sql
    .replace(/--.*$/gm, '')
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean);

/** Engine v2 columns and tables (URN, versions, reach status, evidence). Each step is skipped if it is already there. */
async function ensureV2(db: D1Database): Promise<void> {
  const runCols = await db.prepare('PRAGMA table_info(runs)').all<{ name: string }>();
  if (runCols.results.some((c) => c.name === 'reach_status')) return;
  const columns = new Map<string, Set<string>>();
  const has = async (table: string, col: string): Promise<boolean> => {
    if (!columns.has(table)) columns.set(table, new Set((await db.prepare(`PRAGMA table_info(${table})`).all<{ name: string }>()).results.map((c) => c.name)));
    return columns.get(table)?.has(col) ?? false;
  };
  for (const st of statementsOf(v2)) {
    const alter = /^ALTER TABLE (\w+) ADD COLUMN (\w+)/i.exec(st);
    if (alter && (await has(alter[1], alter[2]))) continue;
    await db.prepare(st.replace(/^CREATE TABLE /, 'CREATE TABLE IF NOT EXISTS ').replace(/^CREATE (UNIQUE )?INDEX /, 'CREATE $1INDEX IF NOT EXISTS ')).run();
  }
}

const text = (body: string, status: number): Response =>
  new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } });

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const denied = await authorise(req, env);
    if (denied) return denied;
    if (!env.DB) return text('Add a D1 database binding called DB', 500);
    try {
      await ensureSchema(env.DB);
      return await handle(req, env);
    } catch (err) {
      console.error(err);
      return text(`Something went wrong: ${err instanceof Error ? err.message : String(err)}`, 500);
    }
  }
};
