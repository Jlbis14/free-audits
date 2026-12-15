import type { ResultRow } from '../db/queries';

const cell = (v: unknown): string => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const toCsv = (rows: unknown[][]): string => rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';

export function resultsCsv(school: string, runId: number, results: ResultRow[]): string {
  const head = ['school', 'run', 'check', 'check_version', 'module', 'category', 'title', 'severity', 'status', 'outcome', 'confidence', 'found_on', 'home_value', 'pages_checked', 'pages_present', 'rate_all_pages', 'scored', 'summary', 'fix', 'urls'];
  const body = results.map((r) => [
    school, runId, r.check_id, r.check_version ?? 1, r.module, r.category, r.title, r.severity, r.status, r.outcome ?? '', r.confidence ?? '', r.found_on ?? '',
    r.home_value ?? '', r.pages_checked ?? '', r.pages_present ?? '', r.rate_all_pages ?? '', r.scored ?? 1, r.summary, r.fix, (JSON.parse(r.urls) as { url: string }[]).map((u) => u.url).join(' ')
  ]);
  return toCsv([head, ...body]);
}

export function checklistCsv(school: string, runId: number, rows: { title: string; found: string; current: string; date: string | null; url: string | null; note: string }[]): string {
  const head = ['school', 'run', 'item', 'published', 'up to date', 'dated', 'evidence', 'note'];
  return toCsv([head, ...rows.map((r) => [school, runId, r.title, r.found, r.current === 'na' ? '' : r.current, r.date ?? '', r.url ?? '', r.note])]);
}
