// Optional second opinion on documents with no readable date.
// Runs only when AI_KEY is set. Results the rules could not settle are sent with the page text.
import type { AuditItem, DocMeta, Env, PageData, StoredResult } from '../types';
import { askJson } from './client';

const LIMIT = 8;
const TEXT_LIMIT = 6000;

interface Verdict {
  state: 'current' | 'stale' | 'unknown';
  date: string | null;
  reason: string;
}

const SYSTEM = `You check whether a school document published on a website is up to date.
Reply with JSON only: {"state":"current"|"stale"|"unknown","date":"YYYY-MM-DD" or null,"reason":"one short sentence"}.
A document is current if its latest review date is within the allowed age, or a next review date is still in the future.
Where several documents are given, judge the newest one. If the text gives no usable date, reply "unknown". Never guess.`;

function pageFor(url: string, pages: PageData[]): PageData | undefined {
  return pages.find((p) => p.url === url || p.finalUrl === url) ?? pages.find((p) => p.links.some((l) => l.href === url));
}

export async function aiReview(env: Env, results: StoredResult[], pages: PageData[], documents: Record<string, DocMeta>, items: AuditItem[], now: Date): Promise<StoredResult[]> {
  const targets = results.filter((r) => r.checkId.endsWith('.current') && r.status === 'warn').slice(0, LIMIT);
  await Promise.all(
    targets.map(async (r) => {
      const item = items.find((i) => `audit.${i.id}.current` === r.checkId);
      const url = r.urls?.[0]?.url;
      const page = url ? pageFor(url, pages) : undefined;
      const docs = Object.values(documents).filter((d) => d.text && (d.url === url || page?.links.some((l) => l.href === d.url))).slice(0, 3);
      const pageText = page?.mainText || page?.text || '';
      if (!item || (!pageText && !docs.length)) return;
      const user = `Today: ${now.toISOString().slice(0, 10)}
Document: ${item.title}
Allowed age: ${item.maxAgeMonths} months
Address: ${url}
Page text:
${pageText.slice(0, TEXT_LIMIT)}${docs.map((d) => `\n\n[DOCUMENT ${d.url}]\n${d.text}`).join('')}`;
      try {
        const v = await askJson<Verdict>(env, SYSTEM, user);
        if (!v || v.state === 'unknown') return;
        const note = v.date ? `${v.reason} (${v.date})` : v.reason;
        if (v.state === 'current') {
          r.status = 'pass';
          r.summary = `${note} Checked by AI.`;
          r.fix = '';
        } else if (v.state === 'stale') {
          r.status = 'fail';
          r.summary = `${item.title} is out of date. ${note} Checked by AI.`;
          r.fix = `Review and republish. ${item.fix}`;
        }
      } catch {
        // Keep the rule based result.
      }
    })
  );
  return results;
}
