import { describe, expect, it } from 'vitest';
import { buildChecklist, dateFrom } from '../src/dashboard/checklist';
import { checklistCsv } from '../src/dashboard/csv';
import { auditItems } from '../src/checks/registry';
import type { ResultRow } from '../src/db/queries';

const row = (check_id: string, status: string, summary: string, urls: { url: string; note?: string }[] = []): ResultRow =>
  ({ run_id: 1, check_id, module: 'audit', category: 'statutory', title: '', severity: 'high', status, summary, fix: '', urls: JSON.stringify(urls) }) as ResultRow;

const results = [
  row('audit.behaviour', 'pass', 'Found', [{ url: 'https://s.example/docs/behaviour-2023-24.pdf' }]),
  row('audit.behaviour.current', 'fail', 'Behaviour policy is out of date. The file or link name refers to 2023-24, not 2026-27.', [{ url: 'https://s.example/docs/behaviour-2023-24.pdf' }]),
  row('audit.safeguarding', 'pass', 'Found', [{ url: 'https://s.example/safeguarding' }]),
  row('audit.safeguarding.current', 'pass', 'Dated 2026-09-02.'),
  row('audit.complaints', 'fail', 'The link to Complaints procedure is broken (404).', [{ url: 'https://s.example/complaints.pdf' }]),
  row('audit.privacy', 'na', 'The site blocked the request, so Privacy notice could not be confirmed.', [{ url: 'https://s.example/privacy', note: 'Blocked' }])
];

describe('statutory checklist', () => {
  const rows = buildChecklist(results, auditItems, 'secondary');
  const get = (id: string) => rows.find((r) => r.id === id)!;

  it('has one row per item for the school phase', () => {
    expect(rows.some((r) => r.id === 'careers')).toBe(true);
    expect(rows.some((r) => r.id === 'sports-premium')).toBe(false);
    expect(buildChecklist(results, auditItems, 'primary').some((r) => r.id === 'sports-premium')).toBe(true);
  });

  it('shows found, current and the date for each item', () => {
    expect(get('safeguarding')).toMatchObject({ found: 'yes', current: 'current', date: '2026-09-02' });
    expect(get('behaviour')).toMatchObject({ found: 'yes', current: 'stale', date: '2023-24' });
    expect(get('complaints')).toMatchObject({ found: 'broken', current: 'na' });
    expect(get('privacy').found).toBe('blocked');
    expect(get('admissions')).toMatchObject({ found: 'no', current: 'na' });
  });

  it('reads full dates before academic years', () => {
    expect(dateFrom('Reviewed 2026-03-01 for 2025-26')).toBe('2026-03-01');
    expect(dateFrom('Refers to 2023-24')).toBe('2023-24');
    expect(dateFrom('No date')).toBeNull();
  });

  it('exports as CSV', () => {
    const csv = checklistCsv('Test', 1, rows);
    expect(csv.split('\r\n')[0]).toBe('school,run,item,published,up to date,dated,evidence,note');
    expect(csv).toContain('Behaviour policy,yes,stale,2023-24');
  });
});
