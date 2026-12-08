// Turns stored results into one row per statutory item: found, link, date and whether it is current.
import type { ResultRow } from '../db/queries';
import type { AuditItem } from '../types';

export type Found = 'yes' | 'no' | 'broken' | 'blocked';
export type Currency = 'current' | 'stale' | 'unknown' | 'na';

export interface ChecklistRow {
  id: string;
  title: string;
  found: Found;
  url: string | null;
  date: string | null;
  current: Currency;
  note: string;
}

const urlsOf = (r?: ResultRow): { url: string; note?: string }[] => (r ? (JSON.parse(r.urls) as { url: string; note?: string }[]) : []);

/** The date shown for an item: a full date if one was found, otherwise an academic year such as 2023-24. */
export function dateFrom(text: string): string | null {
  return /\b(20\d\d-\d\d-\d\d)\b/.exec(text)?.[1] ?? /\b(20\d\d[-/]\d\d)\b/.exec(text)?.[1] ?? null;
}

export function applies(item: AuditItem, phase: string): boolean {
  return !item.phases?.length || phase === 'all' || item.phases.includes(phase as never);
}

export function buildChecklist(results: ResultRow[], items: AuditItem[], phase: string): ChecklistRow[] {
  const byId = new Map(results.map((r) => [r.check_id, r]));
  return items
    .filter((i) => applies(i, phase))
    .map((item) => {
      const pub = byId.get(`audit.${item.id}`);
      const cur = byId.get(`audit.${item.id}.current`);
      const pubUrls = urlsOf(pub);
      const curUrls = urlsOf(cur);
      let found: Found = 'no';
      if (pub?.status === 'pass' || pub?.status === 'warn') found = 'yes';
      else if (pub?.status === 'na') found = pubUrls[0]?.note === 'Blocked' || /blocked/i.test(pub.summary) ? 'blocked' : 'no';
      else if (pub?.status === 'fail' && pubUrls.length) found = 'broken';
      let current: Currency = 'na';
      if (cur?.status === 'pass') current = 'current';
      else if (cur?.status === 'fail') current = 'stale';
      else if (cur?.status === 'warn') current = 'unknown';
      const noteText = [cur?.summary ?? '', ...curUrls.map((u) => u.note ?? '')].join(' ');
      const note = found === 'yes' ? (cur && cur.status !== 'na' ? cur.summary : '') : (pub?.summary ?? `${item.title} was not found.`);
      return {
        id: item.id,
        title: item.title,
        found,
        url: curUrls[0]?.url ?? pubUrls[0]?.url ?? null,
        date: found === 'yes' ? dateFrom(noteText) : null,
        current: found === 'yes' ? current : 'na',
        note
      };
    });
}
