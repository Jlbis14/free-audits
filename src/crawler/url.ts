const SKIP_EXT = /\.(pdf|docx?|xlsx?|pptx?|zip|jpe?g|png|gif|webp|svg|ico|mp[34]|mov|avi|css|js|json|xml|txt|woff2?)$/i;
const TRACKING = /^(utm_|fbclid|gclid|mc_|_ga|replytocom$)/i;
// Search results, archives and feeds repeat other pages and use up the page budget.
const JUNK_PATH = /\/(tag|category|author|feed|comments|wp-json|wp-admin|wp-login\.php|xmlrpc\.php|search)(\/|$)|\/page\/\d+\/?$/i;
const JUNK_QUERY = /^(s|q|search|paged|share|print|format|amp|lang|orderby|order|date|day|week|month|year|view|ical|outlook|tribe-bar-date|eventdisplay)$/i;
// Calendars that make a new address for every day or month, forever.
const DOC_CATEGORY = /\/[^/]*(polic|document|statutory|key-?info|governance|downloads)[^/]*\/(.*\/)?category\/|\/category\/[^/]*(polic|document|statutory|key-?info|governance)/i;
const CALENDAR_PATH = /\/(calendar|events?|diary|whats-on)\/(.*\/)?(\d{4}[-/]\d{1,2}([-/]\d{1,2})?|list|month|week|day|ical)\/?$/i;

export function hostKey(u: string): string {
  try {
    return new URL(u).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function isSameSite(a: string, b: string): boolean {
  const x = hostKey(a);
  return x !== '' && x === hostKey(b);
}

export function normalise(href: string, base: string): string | null {
  let u: URL;
  try {
    u = new URL(href, base);
  } catch {
    return null;
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  u.hash = '';
  // "https://office@www.example.sch.uk/page": an email address pasted into a link. The page is the same one (round 12).
  u.username = '';
  u.password = '';
  for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k) || u.searchParams.get(k) === '') u.searchParams.delete(k);
  u.hostname = u.hostname.toLowerCase();
  if (u.pathname.length > 1 && u.pathname.endsWith('/')) u.pathname = u.pathname.slice(0, -1);
  return u.href;
}

/**
 * One address per page: the audited site's own host and protocol (so www and non-www,
 * http and https count once) and query settings in a fixed order.
 */
export function pageKey(u: string, origin: string): string {
  const n = normalise(u, origin);
  if (!n) return u;
  const x = new URL(n);
  if (isSameSite(n, origin)) {
    const o = new URL(origin);
    x.protocol = o.protocol;
    x.host = o.host;
  }
  x.searchParams.sort();
  return x.href;
}

/** The address without its query, used to stop one page with endless ?settings filling the crawl. */
export const pathOf = (u: string): string => u.split('?')[0];

export function isCrawlable(u: string): boolean {
  try {
    const x = new URL(u);
    if (SKIP_EXT.test(x.pathname) || CALENDAR_PATH.test(x.pathname)) return false;
    // Blog category archives are junk, but a policy or document library sorted into categories
    // (/policies-key-documents/category/8/...) is where the policies are (handover, 16 Dec 2026).
    if (JUNK_PATH.test(x.pathname) && !(DOC_CATEGORY.test(x.pathname) && !/\/(tag|author|feed|comments|wp-json|wp-admin|wp-login\.php|xmlrpc\.php|search)(\/|$)/i.test(x.pathname))) return false;
    return ![...x.searchParams.keys()].some((k) => JUNK_QUERY.test(k));
  } catch {
    return false;
  }
}

/** Pages that are templates, tests or drafts rather than real content. Never used as evidence. */
export function isPlaceholderPage(url: string, title: string | null): boolean {
  let path = '';
  try {
    path = new URL(url).pathname.toLowerCase();
  } catch {
    return false;
  }
  if (/(^|\/)(template|sample|test|dummy|draft|lorem)[-_]?(page|post)?s?(\/|$)|lorem-ipsum|placeholder/.test(path)) return true;
  const first = (title ?? '').split(/\s[–|-]\s/)[0].trim();
  return /^(template|sample|test|dummy|draft|placeholder)( page| post)?$/i.test(first);
}

/** Files, and document-manager addresses such as /document/admissions-policy used by school website plugins. */
export function isDocument(u: string): boolean {
  try {
    const p = new URL(u).pathname;
    return /\.(pdf|docx?|xlsx)$/i.test(p) || /\/(documents?|downloads?)\/[^/]+\/?$/i.test(p);
  } catch {
    return false;
  }
}
