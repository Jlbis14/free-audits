// The pages every audit reads, in a fixed order, so the same site on the same day gives the same page set (brief P1.2).
import { isCrawlable, isSameSite, pageKey } from './url';
import type { PageData, Phase } from '../types';

export interface Slot {
  id: string;
  /** Words in the link text or address. */
  match: RegExp;
  /** Words that rule a link out, for example a news story about admissions. */
  not?: RegExp;
  phases?: Phase[];
}

const NEWSY = /\b(news|blog|story|stories|article|post|20\d\d[-/]\d\d[-/]\d\d)\b/i;

export const SLOTS: Slot[] = [
  { id: 'home', match: /^$/ },
  { id: 'statutory', match: /\b(key|statutory|school|important|required|parent)\s*information\b|\bkey info\b|\bstatutory\b/i },
  { id: 'policies', match: /\bpolic(y|ies)\b|\bpolicy documents\b/i, not: /\bprivacy|cookie|\bre polic/i },
  { id: 'admissions', match: /\badmissions?\b/i },
  { id: 'curriculum', match: /\bcurriculum\b/i },
  { id: 'send', match: /\bsend\b|\bsen\b|special educational needs|\binclusion\b|\blocal offer\b|\bsen(d)?co\b/i },
  { id: 'safeguarding', match: /\bsafeguarding\b|\bchild protection\b|\bkeeping (children|pupils|students) safe\b/i },
  { id: 'pupil-premium', match: /\bpupil premium\b/i },
  { id: 'sports-premium', match: /\b(pe|sports?)\s*(and|&)?\s*(sports?\s*)?premium\b/i, phases: ['primary'] },
  { id: 'governance', match: /\bgovern(ance|ors?|ing)\b|\btrustees?\b/i },
  { id: 'ofsted', match: /\bofsted\b|\bperformance\b|\bresults\b|\bexam(ination)?s? data\b/i, not: /\bnews\b/i },
  { id: 'contact', match: /\bcontact( us)?\b|\bfind us\b|\bget in touch\b/i },
  { id: 'term-dates', match: /\bterm dates\b|\bterm ?[/&] ?(diary|holiday) dates\b|\bschool calendar\b|\bholiday dates\b|\bterm and holiday\b|^\s*calendar\s*$/i },
  { id: 'equality', match: /\bequalit(y|ies)\b|\bdiversity\b/i },
  { id: 'accessibility-plan', match: /\baccess(ibility)? plan\b|\baccessibility\b/i, not: /\bstatement\b/i },
  { id: 'complaints', match: /\bcomplaints?\b/i, not: /\bexam/i },
  { id: 'charging', match: /\bcharging\b|\bremissions?\b/i },
  { id: 'careers', match: /\bcareers?\b|\bcareers? (education|guidance)\b/i, not: /\bvacanc|\bjobs?\b|\bwork for us\b|\brecruitment\b/i, phases: ['secondary'] },
  { id: 'privacy', match: /\bprivacy\b|\bgdpr\b|\bdata protection\b/i },
  { id: 'news', match: /^(latest )?news\b|\bnews( and events)?$|\bnewsletters?\b/i },
  { id: 'about', match: /\babout( us)?\b|\bvalues\b|\bethos\b|\bvision\b|\bwelcome\b/i }
];

export const KEY_PAGE_COUNT = SLOTS.length;

const pathWords = (u: string): string => {
  try {
    return decodeURIComponent(new URL(u).pathname).replace(/[-_/.+]+/g, ' ').trim();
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

export interface KeyPick {
  slot: string;
  url: string | null;
  /** How the page was found: the home page menu, a link elsewhere on the home page, or the sitemap. */
  via?: 'nav' | 'home' | 'sitemap';
}

/**
 * Picks one address for each slot from the home page's links (menu first) and the sitemap.
 * Ties go to the shallowest address, then alphabetical order, so the choice never depends on timing.
 */
export function pickKeyPages(home: PageData, sitemapUrls: string[], origin: string, phase: Phase = 'all'): KeyPick[] {
  const internal = home.links.filter((l) => isSameSite(l.href, origin) && isCrawlable(l.href));
  const homeKey = pageKey(home.finalUrl || home.url, origin);
  const taken = new Set<string>([homeKey]);
  const picks: KeyPick[] = [{ slot: 'home', url: homeKey, via: 'home' }];
  for (const slot of SLOTS.slice(1)) {
    if (slot.phases && phase !== 'all' && !slot.phases.includes(phase)) continue;
    const ok = (text: string, url: string): boolean =>
      (slot.match.test(text) || slot.match.test(pathWords(url))) && !(slot.not && (slot.not.test(text) || slot.not.test(pathWords(url)))) && (slot.id === 'news' ? depth(url) <= 2 : !NEWSY.test(pathWords(url)));
    // Among links that name the slot, the plainest name wins: "Policies" before "RE Policies" (round 6 hand check).
    const rank = (list: { url: string; via: KeyPick['via']; byText?: boolean; words?: number }[]) =>
      list
        .map((c) => ({ ...c, url: pageKey(c.url, origin) }))
        .filter((c) => !taken.has(c.url))
        .sort((a, b) => Number(!a.byText) - Number(!b.byText) || depth(a.url) - depth(b.url) || (a.words ?? 0) - (b.words ?? 0) || a.url.length - b.url.length || (a.url < b.url ? -1 : a.url > b.url ? 1 : 0))[0];
    const fromNav = rank(internal.filter((l) => l.zone !== 'main' && ok(l.text, l.href)).map((l) => ({ url: l.href, via: 'nav' as const, byText: slot.match.test(l.text), words: l.text.split(/\s+/).length })));
    const fromHome = fromNav ?? rank(internal.filter((l) => ok(l.text, l.href)).map((l) => ({ url: l.href, via: 'home' as const, byText: slot.match.test(l.text), words: l.text.split(/\s+/).length })));
    const fromMap = fromHome ?? rank(sitemapUrls.filter((u) => isSameSite(u, origin) && isCrawlable(u) && ok('', u)).map((u) => ({ url: u, via: 'sitemap' as const })));
    if (fromMap) {
      taken.add(fromMap.url);
      picks.push({ slot: slot.id, url: fromMap.url, via: fromMap.via });
    } else picks.push({ slot: slot.id, url: null });
  }
  return picks;
}

/** The rest of the site in a fixed order, for a deep crawl after the key pages: shallowest first, then alphabetical. */
export function sortedQueue(urls: string[]): string[] {
  return [...new Set(urls)].sort((a, b) => depth(a) - depth(b) || (a < b ? -1 : a > b ? 1 : 0));
}
