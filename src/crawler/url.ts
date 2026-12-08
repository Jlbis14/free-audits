const SKIP_EXT = /\.(pdf|docx?|xlsx?|pptx?|zip|jpe?g|png|gif|webp|svg|ico|mp[34]|mov|avi|css|js|json|xml|txt|woff2?)$/i;
const TRACKING = /^(utm_|fbclid|gclid|mc_|_ga|replytocom$)/i;
// Search results, archives and feeds repeat other pages and use up the page budget.
const JUNK_PATH = /\/(tag|category|author|feed|comments|wp-json|wp-admin|wp-login\.php|xmlrpc\.php|search)(\/|$)|\/page\/\d+\/?$/i;
const JUNK_QUERY = /^(s|q|search|paged|share|print|format|amp|lang|orderby|order)$/i;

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
  for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k) || u.searchParams.get(k) === '') u.searchParams.delete(k);
  u.hostname = u.hostname.toLowerCase();
  if (u.pathname.length > 1 && u.pathname.endsWith('/')) u.pathname = u.pathname.slice(0, -1);
  return u.href;
}

export function isCrawlable(u: string): boolean {
  try {
    const x = new URL(u);
    if (SKIP_EXT.test(x.pathname) || JUNK_PATH.test(x.pathname)) return false;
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
    return /\.(pdf|docx?)$/i.test(p) || /\/(documents?|downloads?)\/[^/]+\/?$/i.test(p);
  } catch {
    return false;
  }
}
