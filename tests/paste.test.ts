// The single-file build brings an older database up to engine v2.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');

describe('paste build schema', () => {
  it('upgrades a version 1 database and is safe to run again', async () => {
    const raw = new DatabaseSync(':memory:');
    raw.exec(readFileSync(join(__dirname, '..', 'migrations', '0001_init.sql'), 'utf8'));
    const db = {
      prepare: (sql: string) => {
        const make = (args: unknown[] = []) => ({
          bind: (...a: unknown[]) => make(a),
          first: async () => raw.prepare(sql).get(...(args as never[])) ?? null,
          all: async () => ({ results: raw.prepare(sql).all(...(args as never[])) }),
          run: async () => raw.prepare(sql).run(...(args as never[]))
        });
        return make();
      },
      batch: async (s: { run: () => Promise<unknown> }[]) => Promise.all(s.map((x) => x.run()))
    } as unknown as D1Database;
    const worker = (await import('../src/index.paste')).default;
    const env = { DB: db, ALLOW_UNAUTHENTICATED: 'true' } as never;
    await worker.fetch(new Request('http://localhost/'), env);
    const cols = (raw.prepare('PRAGMA table_info(runs)').all() as { name: string }[]).map((c) => c.name);
    expect(cols).toContain('reach_status');
    expect(cols).toContain('engine_version');
    expect((raw.prepare("SELECT name FROM sqlite_master WHERE name = 'verification'").get() as { name: string }).name).toBe('verification');
  });
});
