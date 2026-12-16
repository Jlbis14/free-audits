import { isSameSite } from '../crawler/url';
import type { CheckContext, CheckResult, PageData, UrlNote } from '../types';

/** Pages read for the statutory checks only (follow-up pages and the trust's site): not part of page-level measures. */
export const isExtraPage = (p: PageData): boolean => p.slot === 'follow' || p.slot === 'trust';

/** Readable key pages. Page-level measures (titles, sharing images, mobile) are always "of the key pages". */
export const livePages = (ctx: Pick<CheckContext, 'pages'>): PageData[] =>
  ctx.pages.filter((p) => p.isHtml && p.status >= 200 && p.status < 300 && !isExtraPage(p));

/** Every readable page, follow-up and trust pages included: what the statutory checks look through. */
export const allLivePages = (ctx: Pick<CheckContext, 'pages'>): PageData[] =>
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

/** The home page: the page in the 'home' slot, else the site root, else the first readable page. */
export function homePage(pages: PageData[], schoolUrl: string): PageData | undefined {
  const isRoot = (u: string): boolean => {
    try {
      return new URL(u).pathname === '/' || new URL(u).pathname === '';
    } catch {
      return false;
    }
  };
  return (
    pages.find((p) => p.slot === 'home') ??
    pages.find((p) => p.isHtml && isSameSite(p.url, schoolUrl) && isRoot(p.url)) ??
    pages.find((p) => p.isHtml && p.status >= 200 && p.status < 300)
  );
}

export type Presence = 'present' | 'poor' | 'absent';

/**
 * Brief P0.1: a page level tag is reported at two levels, the home page and the share of key pages.
 * pass: on the home page and on at least 90% of pages. warn: on the home page but on fewer pages (or poor on the home page).
 * fail: only when the home page lacks it.
 */
export function twoLevel(
  ctx: CheckContext,
  test: (p: PageData) => Presence | { state: Presence; note?: string },
  labels: { what: string; fix: string; poorFix?: string; homeValue?: (p: PageData) => string | null }
): CheckResult {
  const pages = livePages(ctx);
  if (!pages.length) return na('No pages were read.');
  const home = homePage(pages, ctx.school.url);
  const read = (p: PageData) => {
    const r = test(p);
    return typeof r === 'string' ? { state: r, note: undefined } : r;
  };
  const results = pages.map((p) => ({ p, ...read(p) }));
  const present = results.filter((r) => r.state !== 'absent');
  const homeR = home ? read(home) : { state: 'absent' as Presence, note: 'No home page was read' };
  const rate = present.length / pages.length;
  const metrics = { home_present: !!home && homeR.state !== 'absent', pages_checked: pages.length, pages_present: present.length, rate_all_pages: Math.round(rate * 1000) / 1000 };
  const home_value = home ? (labels.homeValue ? labels.homeValue(home) : String(homeR.state !== 'absent')) : null;
  const bad: UrlNote[] = results.filter((r) => r.state !== 'present').map((r) => ({ url: r.p.url, note: r.note ?? (r.state === 'absent' ? `No ${labels.what}` : `${labels.what}: needs attention`) })).slice(0, 100);
  const pct = Math.round(rate * 100);
  const across = `${present.length} of ${pages.length} key pages (${pct}%)`;
  if (!metrics.home_present) return { ...fail(`The home page has no ${labels.what}. Found on ${across}.`, labels.fix, bad), metrics, home_value };
  if (homeR.state === 'poor') return { ...warn(`The home page has ${labels.what}, but ${homeR.note ?? 'it needs attention'}. Found on ${across}.`, labels.poorFix ?? labels.fix, bad), metrics, home_value };
  if (rate < 0.9) return { ...warn(`The home page has ${labels.what}. Found on ${across}.`, labels.fix, bad), metrics, home_value };
  const poorCount = results.filter((r) => r.state === 'poor').length;
  const extra = poorCount ? ` ${poorCount} need${poorCount === 1 ? 's' : ''} attention.` : '';
  return { status: 'pass', summary: `The home page has ${labels.what}, and so do ${across}.${extra}`, urls: poorCount ? bad : [], metrics, home_value };
}
