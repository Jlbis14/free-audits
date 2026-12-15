import type { Check, CheckContext, StoredResult } from '../types';

export async function runChecks(checks: Check[], ctx: CheckContext): Promise<StoredResult[]> {
  const out: StoredResult[] = [];
  for (const c of checks) {
    const base = { checkId: c.id, module: c.module, category: c.category, title: c.title, severity: c.severity, version: c.version ?? 1, scored: c.scored !== false };
    try {
      out.push({ ...base, ...(await c.run(ctx)) });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      out.push({ ...base, status: 'warn', summary: `The check could not run: ${message}`, fix: 'Report this to the maintainers.' });
    }
  }
  return out;
}
