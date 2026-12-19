// Follow-up pages: the second look that finds statutory items kept below the key pages (hand check, 15 Dec 2026).
// Half of the wrong "not found" flags in the national hand check sat one click below a key page: a document library,
// a governors page with declarations of interest, an RE page with the right to withdraw, a trust's executive pay page.
// These pages are read for the statutory checks only. They carry slot 'follow' or 'trust', so page-level measures
// (sharing images, titles, mobile and so on) stay "of the key pages", comparable with earlier runs.
import { acronym, compile, appliesTo, hostNamesGroup, linkNamesGroup, NOT_A_TRUST_SITE, TRUST_ITEMS } from '../checks/audit/matcher';
import { hostKey, isCrawlable, isDocument, isSameSite, pageKey } from './url';
import type { AuditItem, PageData, Phase, Sector } from '../types';

/** Most follow-up pages on the school's own site. */
export const FOLLOW_CAP = 45;
/**
 * Extra pages for a third look, only below policy and document category pages (policies/category/8/...), where a
 * policy can sit two clicks below the key pages (handover, 16 Dec 2026).
 */
export const DEEP_CAP = 20;
// A follow-up page that is a list of policies or documents, or one category of such a list.
const DOC_HUB = /\b(polic(y|ies)|documents?|document library|downloads?|statutory|key (info|information)|categor(y|ies)|governance|financ(e|ial)|accounts|safeguarding|send|sen|information|compliance)\b/i;

/** Pages for the third look: links on follow-up pages that are policy or document lists, ranked as before. */
export function deepFollowUps(follow: PageData[], items: AuditItem[], school: { phase: Phase; sector?: Sector }, origin: string, have: string[], cap = DEEP_CAP): string[] {
  const hubs = follow.filter((p) => DOC_HUB.test(`${p.title ?? ''} ${p.h1[0] ?? ''} ${words(p.finalUrl || p.url)}`));
  if (!hubs.length) return [];
  const apply = items.filter((i) => appliesTo(i, school.phase, school.sector ?? 'all'));
  const seen = new Set(have.map((u) => pageKey(u, origin)));
  const links = hubs.filter((p) => p.isHtml && p.status >= 200 && p.status < 300 && isSameSite(p.url, origin)).flatMap((p) => p.links);
  // Only links that name an item: a hub word alone is not worth a third look.
  return rank(links, apply, (u) => isSameSite(u, origin), seen, origin).filter((p) => p.score >= 3).slice(0, cap).map((p) => p.url);
}

/** Most pages read on the trust's website, home page included. */
export const TRUST_CAP = 20;

// Pages that hold lists of documents or statutory details, whatever they are called.
const HUB = /\b(grants?|funding|document(s| library)?|downloads?|files|key (info|information)|statutory|policies|policy|governors?|governance|trustees?|board|finance|financial|accounts|send|sen|inclusion|curriculum|subjects?|religious education|r\.?e\.?|pe|sport|premium|about( us)?|our school|our trust|information|parents?|safeguarding|equality|accessibility|vacancies|careers?|compliance)\b/i;
const SITEMAP = /\bsite ?map\b/i;
const DATED = /\b20\d\d[-/ ]\d\d([-/ ]\d\d)?\b/;
// Accessibility toggles (accessibility.asp?level=high-vis) and image attachment pages (/img_8767) repeat other pages.
const JUNK = /accessibility\.asp|[?&](level|contrast|textsize|_cb|analyticscookies|cookies)=|\/(img|image|thumbnail|thumbnail_img|dsc|photo)[-_]?\d+\/?$/i;
const NEWSY = /\b(news|blog|story|stories|article|post|gallery|photos?|class(es)?|year \d|calendar|events?|20\d\d[-/]\d\d[-/]\d\d)\b/i;

const words = (u: string): string => {
  try {
    return decodeURIComponent(new URL(u).pathname).replace(/[-_/.+%]+/g, ' ').trim();
  } catch {
    return '';
  }
};
const depth = (u: string): number => {
  try {
    return new URL(u).pathname.split('/').filter(Boolean).length;
  } catch {
    return 99;
  }
};

// Site-wide pages that some builders repeat under every section.
const BOILER = /^(cookies?(-policy)?|privacy(-policy|-notice)?|(help-)?accessibility(-statement)?|terms|site-?map|contact(-us)?)$/;
const lastPart = (u: string): string => {
  try {
    const x = new URL(u);
    return x.search ? '' : (x.pathname.split('/').filter(Boolean).pop() ?? '').toLowerCase();
  } catch {
    return '';
  }
};

const POLICY_LIST = /\b(policies|(key |statutory |school |trust )?documents|document library|(statutory )?documentation|statutory information)\b/i;

const PAGED = /[?&](page|pg|p|start|offset)=\d+/i;

interface Pick {
  url: string;
  score: number;
}

/** Ranks links: 3 for each statutory item whose words they carry, 1 for a hub word. Stable: score, depth, address. */
function rank(links: { href: string; text: string; context?: string }[], items: AuditItem[], keep: (u: string) => boolean, have: Set<string>, origin: string, group = ''): Pick[] {
  const seen = new Set([...have].map(lastPart).filter((x) => BOILER.test(x)));
  const res = items.map((i) => compile([...i.keywords, ...(i.followKeywords ?? [])]));
  const best = new Map<string, number>();
  for (const l of links) {
    if (!keep(l.href) || isDocument(l.href) || !isCrawlable(l.href)) continue;
    const u = pageKey(l.href, origin);
    if (have.has(u) || JUNK.test(u)) continue;
    // The same page under another section (/curriculum/cookie-policy and /parents/cookie-policy): read it once.
    const last = lastPart(u);
    if (BOILER.test(last)) {
      if (seen.has(last)) continue;
      seen.add(last);
    }
    const label = `${l.text} ${l.context ?? ''} ${words(u)}`;
    // News and calendar addresses are skipped, except short ones some builders use for real pages (/news/send).
    if (DATED.test(words(u)) || (NEWSY.test(words(u)) && depth(u) > 2)) continue;
    const itemHits = res.filter((r) => r.test(label)).length;
    // An HTML site map lists every page: read it first, so the next round can pick from all of them.
    // A list of policies or documents names many items at once: read it early too (round 10 hand check).
    // A page about the school's trust lists the trust's documents and links its website (round 12 hand check).
    const aboutTrust = !!group && linkNamesGroup(l.text, group);
    // Page 2, 3… of a long policy list ("1-10 of 30"): the rest of the list (19 Dec 2026, wave 3).
    const paged = PAGED.test(u) && /\b(polic(y|ies)|documents?|statutory|downloads?)\b/i.test(words(u));
    const score = itemHits * 3 + (HUB.test(label) ? 1 : 0) + (SITEMAP.test(label) ? 6 : 0) + (POLICY_LIST.test(l.text) ? 9 : 0) + (aboutTrust ? 3 : 0) + (paged ? 9 : 0);
    if (!score) continue;
    best.set(u, Math.max(best.get(u) ?? 0, score));
  }
  return [...best]
    .map(([url, score]) => ({ url, score }))
    .sort((a, b) => b.score - a.score || depth(a.url) - depth(b.url) || (a.url < b.url ? -1 : a.url > b.url ? 1 : 0));
}

/**
 * The school's own follow-up pages: links on any page already read that name a statutory item or a hub.
 * A link that names an item always comes before a plain hub link.
 */
export function schoolFollowUps(pages: PageData[], items: AuditItem[], school: { phase: Phase; sector?: Sector; group_name?: string | null }, origin: string, cap = FOLLOW_CAP): string[] {
  const apply = items.filter((i) => appliesTo(i, school.phase, school.sector ?? 'all'));
  const have = new Set(pages.flatMap((p) => [p.url, p.finalUrl].filter(Boolean) as string[]).map((u) => pageKey(u, origin)));
  const links = pages.filter((p) => p.isHtml && p.status >= 200 && p.status < 300 && isSameSite(p.url, origin)).flatMap((p) => p.links);
  return rank(links, apply, (u) => isSameSite(u, origin), have, origin, school.group_name ?? '').slice(0, cap).map((p) => p.url);
}

export { TRUST_ITEMS };

/** Pages on the trust's website: its home page first, then links there that name a trust-level item or a hub. */
export function trustFollowUps(pages: PageData[], items: AuditItem[], school: { phase: Phase; sector?: Sector }, trustHosts: string[], cap = TRUST_CAP): string[] {
  if (!trustHosts.length) return [];
  // A trust address that redirects to a new name: the new host is the trust's too.
  const moved = pages.filter((p) => p.slot === 'trust' && p.finalUrl && trustHosts.includes(hostKey(p.url))).map((p) => hostKey(p.finalUrl as string));
  trustHosts = [...new Set([...trustHosts, ...moved])];
  // A school on a subdomain of its trust (riverside.example-trust.org) is not the trust's site (round 7 hand check).
  const schoolHost = hostKey(pages.find((p) => p.slot === 'home')?.finalUrl || pages.find((p) => p.slot === 'home')?.url || '');
  const onTrust = (u: string) => trustHosts.some((t) => {
    const h = hostKey(u);
    if (schoolHost && (h === schoolHost || h.endsWith('.' + schoolHost))) return false;
    return h === t || h.endsWith('.' + t);
  });
  const have = new Set(pages.flatMap((p) => [p.url, p.finalUrl].filter(Boolean) as string[]));
  const trustPages = pages.filter((p) => onTrust(p.finalUrl || p.url) && p.isHtml && p.status >= 200 && p.status < 300);
  const out: string[] = [];
  const links = [...trustPages.flatMap((p) => p.links), ...pages.flatMap((p) => p.links).filter((l) => onTrust(l.href))];
  // The trust's address as the school links it (www.example.org, not example.org): a bare host can redirect, and the
  // pages read must keep the address the links use (round 4 hand check).
  const originOf = (t: string): string => {
    const seen = [...trustPages.map((p) => p.finalUrl || p.url), ...links.map((l) => l.href)].find((u) => hostKey(u) === t);
    try {
      return seen ? new URL(seen).origin : `https://${t}`;
    } catch {
      return `https://${t}`;
    }
  };
  for (const t of trustHosts) {
    const home = `${originOf(t)}/`;
    if (!trustPages.some((p) => hostKey(p.finalUrl || p.url) === t) && !have.has(home)) out.push(home);
  }
  const apply = items.filter((i) => TRUST_ITEMS.has(i.id) && appliesTo(i, school.phase, school.sector ?? 'all'));
  const origin = trustPages[0] ? new URL(trustPages[0].finalUrl || trustPages[0].url).origin : originOf(trustHosts[0]);
  for (const p of rank(links, apply, onTrust, have, origin)) out.push(p.url);
  return [...new Set(out)].filter((u) => !have.has(u)).slice(0, Math.max(0, cap - trustPages.length));
}

/**
 * Which of the trust hosts to read pages on. Crediting a document to the trust is generous (its text must still match),
 * but reading a site costs requests, so only the trust itself: the host that carries the GIAS trust name, or a link
 * that names the trust. Without a trust name, only trust-looking links on the home page, at most two.
 */
export function trustToRead(hosts: string[], pages: PageData[], group: string): string[] {
  const g = group.trim().toLowerCase();
  const school = hostKey(pages.find((p) => p.slot === 'home')?.finalUrl || pages[0]?.url || '');
  const named = new Set<string>();
  const count = new Map<string, number>();
  for (const p of pages) {
    for (const l of p.links) {
      const h = hostKey(l.href);
      count.set(h, (count.get(h) ?? 0) + 1);
      const label = `${l.text} ${l.context ?? ''}`.toLowerCase();
      if (linkNamesGroup(label, group)) named.add(h);
    }
  }
  const usable = hosts.filter((h) => !NOT_A_TRUST_SITE.test(h) && h !== school && !(school && h.endsWith('.' + school)));
  // Several hosts can carry the trust's name: its sister schools (examplesixthform.com), a blog, the trust itself.
  // The trust's own site is the one a link names, then the one whose address says trust, then the most linked.
  const rank = (h: string): number =>
    (named.has(h) ? 8 : 0) + (TRUST_WORD.test(h.replace(/[.-]/g, ' ')) || (g.length > 3 && acronym(group).length >= 3 && h.replace(/^www\./, '').split('.')[0].endsWith(acronym(group).slice(1))) ? 4 : 0) + (g.length > 3 && hostNamesGroup(h, group) ? 2 : 0);
  const order = (list: string[]) => [...list].sort((a, b) => rank(b) - rank(a) || (count.get(b) ?? 0) - (count.get(a) ?? 0) || (a < b ? -1 : 1));
  // The trust's own site first. A second host only when it too looks like a trust, not a sister school that shares a word
  // of the trust's name (19 Dec 2026 training: sister schools' pages were read as the trust's).
  if (g.length > 3) {
    const ranked = order(usable.filter((h) => hostNamesGroup(h, group) || named.has(h)));
    return ranked.filter((h, i) => i === 0 || rank(h) >= 4).slice(0, 2);
  }
  const home = pages.find((p) => p.slot === 'home');
  const onHome = new Set((home?.links ?? []).map((l) => hostKey(l.href)));
  return order(usable.filter((h) => onHome.has(h) && !/sport|youth|charit|foundation|music|arts?\b/i.test(h))).slice(0, 2);
}

const TRUST_WORD = /trust|federation|academies|\bmat\b|partnership/i;
