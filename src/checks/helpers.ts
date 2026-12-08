import type { CheckContext, CheckResult, PageData, UrlNote } from '../types';

export const livePages = (ctx: CheckContext): PageData[] =>
  ctx.pages.filter((p) => p.isHtml && p.status >= 200 && p.status < 300);

export const plural = (n: number, one: string, many = one + 's'): string => `${n} ${n === 1 ? one : many}`;

export const urlList = (urls: string[], note?: string, max = 50): UrlNote[] =>
  urls.slice(0, max).map((url) => ({ url, note }));

export const pass = (summary: string): CheckResult => ({ status: 'pass', summary });
export const na = (summary: string, urls: UrlNote[] = []): CheckResult => ({ status: 'na', summary, urls });
export const fail = (summary: string, fix: string, urls: UrlNote[] = []): CheckResult => ({ status: 'fail', summary, fix, urls });
export const warn = (summary: string, fix: string, urls: UrlNote[] = []): CheckResult => ({ status: 'warn', summary, fix, urls });

/** Fails when any page has a problem, warns when a minority do not. */
export function perPage(
  ctx: CheckContext,
  test: (p: PageData) => string | null,
  labels: { ok: string; bad: (n: number, total: number) => string; fix: string }
): CheckResult {
  const pages = livePages(ctx);
  if (!pages.length) return na('No pages were crawled.');
  const bad: UrlNote[] = [];
  for (const p of pages) {
    const note = test(p);
    if (note) bad.push({ url: p.url, note });
  }
  if (!bad.length) return pass(labels.ok);
  const ratio = bad.length / pages.length;
  const result = ratio > 0.2 ? fail : warn;
  return result(labels.bad(bad.length, pages.length), labels.fix, bad.slice(0, 100));
}

export function duplicates(pages: PageData[], pick: (p: PageData) => string | null): Map<string, string[]> {
  const seen = new Map<string, string[]>();
  for (const p of pages) {
    const v = pick(p)?.trim().toLowerCase();
    if (!v) continue;
    seen.set(v, [...(seen.get(v) ?? []), p.url]);
  }
  return new Map([...seen].filter(([, urls]) => urls.length > 1));
}
