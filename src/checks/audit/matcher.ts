import { hostKey, isDocument, isPlaceholderPage } from '../../crawler/url';
import type { AuditItem, CheckContext, LinkInfo, PageData, Phase, Sector } from '../../types';
import { livePages } from '../helpers';

export interface Evidence {
  found: boolean;
  url: string;
  kind: 'page' | 'document' | 'external' | 'none';
  broken: number | null;
  page: PageData | null;
  docUrls: string[];
  linkText: string;
  /** The site refused the request, so the link could not be confirmed. */
  blocked?: boolean;
}

const none: Evidence = { found: false, url: '', kind: 'none', broken: null, page: null, docUrls: [], linkText: '' };

export function compile(keywords: string[]): RegExp {
  return new RegExp('\\b(?:' + keywords.join('|') + ')\\b', 'i');
}

const pathText = (u: string): string => {
  try {
    return decodeURIComponent(new URL(u).pathname).replace(/[-_/.+]+/g, ' ');
  } catch {
    return u;
  }
};

export function appliesTo(item: AuditItem, phase: Phase, sector: Sector = 'all'): boolean {
  const phaseOk = !item.phases || phase === 'all' || item.phases.includes(phase);
  const sectorOk = !item.sectors || sector === 'all' || item.sectors.includes(sector);
  return phaseOk && sectorOk;
}

const cache = new WeakMap<object, Map<string, Evidence>>();

export function findEvidence(ctx: Pick<CheckContext, 'pages' | 'school'> & Partial<Pick<CheckContext, 'documents'>>, item: AuditItem): Evidence {
  let perCtx = cache.get(ctx);
  if (!perCtx) cache.set(ctx, (perCtx = new Map()));
  const known = perCtx.get(item.id);
  if (known) return known;
  const found = search(ctx as Pick<CheckContext, 'pages' | 'school' | 'documents'>, item);
  perCtx.set(item.id, found);
  return found;
}

/** Newest year mentioned in an address, from an upload folder such as /2026/09/ or a name such as 2026-27. */
function yearOf(u: string): number {
  const years = [...u.matchAll(/(?:^|[^0-9])(20\d\d)(?![0-9])/g)].map((m) => Number(m[1]));
  return years.length ? Math.max(...years) : 0;
}

const docBroken = (ctx: Pick<CheckContext, 'documents'>, u: string): boolean => {
  const d = ctx.documents?.[u];
  return !!d && !d.blocked && (d.status === 0 || d.status >= 400);
};

function search(ctx: Pick<CheckContext, 'pages' | 'school' | 'documents'>, item: AuditItem): Evidence {
  const re = compile(item.keywords);
  // Real content only: no template or test pages, and nothing the school has hidden from search engines.
  const live = livePages(ctx as CheckContext).filter((p) => !isPlaceholderPage(p.url, p.title) && !/noindex/.test(p.robotsMeta ?? ''));

  const pageHits = live
    .map((p) => ({ p, score: (re.test(p.title ?? '') ? 2 : 0) + (re.test(p.h1[0] ?? '') ? 2 : 0) + (re.test(pathText(p.url)) ? 1 : 0) + (p.subheadings.some((h) => re.test(h)) ? 1 : 0) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.p.url.length - b.p.url.length);
  const best = pageHits[0]?.p ?? null;

  // Every matching link on the site, with the pages that link to it.
  const linked = new Map<string, { link: LinkInfo; from: Set<string> }>();
  for (const p of live) {
    for (const l of p.links) {
      const hostOk = item.linkHosts?.some((h) => hostKey(l.href).endsWith(h)) ?? false;
      const textOk = re.test(l.text) || re.test(pathText(l.href));
      // External links count when they go to a listed host or their wording matches, for example a trust-hosted policy page.
      if ((l.internal && textOk) || hostOk || (!l.internal && textOk)) {
        const hit = linked.get(l.href) ?? { link: l, from: new Set<string>() };
        hit.from.add(p.url);
        linked.set(l.href, hit);
      }
    }
  }

  // Rank documents: on the item's own page first, then working, newest and most linked.
  const docs = [...linked.values()]
    .filter((h) => isDocument(h.link.href))
    .map((h) => ({
      href: h.link.href,
      score: (best?.links.some((l) => l.href === h.link.href) ? 100 : 0) + (docBroken(ctx, h.link.href) ? -200 : 0) + (h.link.internal ? 5 : 0) + yearOf(h.link.href) / 100 + h.from.size
    }))
    .sort((a, b) => b.score - a.score);
  const docUrls = docs.slice(0, 3).map((d) => d.href);

  if (best) return { found: true, url: best.url, kind: 'page', broken: null, page: best, docUrls, linkText: best.title ?? '' };

  const links = [...linked.values()].map((h) => h.link);
  const target = (docUrls[0] ? links.find((l) => l.href === docUrls[0]) : undefined) ?? links.find((l) => l.internal) ?? links[0];
  if (!target) return textHit(live, item);
  const crawled = ctx.pages.find((p) => p.url === target.href || p.finalUrl === target.href);
  if (crawled?.blocked) return { found: true, url: target.href, kind: 'page', broken: null, page: null, docUrls, linkText: target.text, blocked: true };
  if (crawled && (crawled.status === 0 || crawled.status >= 400)) {
    return { found: true, url: target.href, kind: 'page', broken: crawled.status, page: null, docUrls, linkText: target.text };
  }
  const kind = isDocument(target.href) ? 'document' : target.internal ? 'page' : 'external';
  return { found: true, url: target.href, kind, broken: null, page: crawled && crawled.isHtml ? crawled : null, docUrls, linkText: target.text };
}

/** Details that live inside a page rather than on a page of their own, such as the SENCO's name or the length of the school week. */
function textHit(live: PageData[], item: AuditItem): Evidence {
  if (!item.textKeywords?.length) return none;
  const re = compile(item.textKeywords);
  const hit = live.filter((p) => re.test(p.mainText ?? p.text)).sort((a, b) => a.url.length - b.url.length)[0];
  return hit ? { found: true, url: hit.url, kind: 'page', broken: null, page: hit, docUrls: [], linkText: hit.title ?? '' } : none;
}

export function documentCandidates(ctx: Pick<CheckContext, 'pages' | 'school'>, items: AuditItem[]): string[] {
  const out = new Set<string>();
  for (const item of items) {
    if (!appliesTo(item, ctx.school.phase, ctx.school.sector) || item.maxAgeMonths === null) continue;
    for (const d of findEvidence(ctx, item).docUrls) out.add(d);
  }
  return [...out];
}
