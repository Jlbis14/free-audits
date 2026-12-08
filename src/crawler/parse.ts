import { parse } from 'node-html-parser';
import type { PageData } from '../types';
import { isSameSite, normalise } from './url';

const COOKIE_SIGNALS =
  /cookiebot|onetrust|cookieyes|civiccookie|civic-cookie|cookie-?consent|cookie-?notice|cookie-?banner|cookie_law|cookielaw|gdpr-cookie|complianz|iubenda|termly|osano|quantcast/i;

const clean = (s: string | undefined | null): string => (s ?? '').replace(/\s+/g, ' ').trim();

function metaMap(root: ReturnType<typeof parse>, attr: 'property' | 'name', prefix: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of root.querySelectorAll('meta')) {
    const key = (m.getAttribute(attr) ?? '').toLowerCase();
    if (key.startsWith(prefix)) out[key] = clean(m.getAttribute('content'));
  }
  return out;
}

function schemaTypes(root: ReturnType<typeof parse>): string[] {
  const found = new Set<string>();
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== 'object') return;
    const obj = node as Record<string, unknown>;
    const t = obj['@type'];
    if (typeof t === 'string') found.add(t);
    if (Array.isArray(t)) t.forEach((x) => typeof x === 'string' && found.add(x));
    Object.values(obj).forEach(walk);
  };
  for (const s of root.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      walk(JSON.parse(s.rawText));
    } catch {
      found.add('invalid-json-ld');
    }
  }
  return [...found];
}

// Page furniture repeated on every page: menus, sidebars, footers, archive and news widgets.
const FURNITURE =
  'header, footer, nav, aside, form, [role="navigation"], [role="banner"], [role="contentinfo"], [role="complementary"], ' +
  '.widget, .sidebar, #sidebar, .site-header, .site-footer, .menu, .breadcrumb, .breadcrumbs, [class*="archive"], [id*="archive"], ' +
  '[class*="cookie"], [id*="cookie"], [class*="related"], [class*="share"]';

/** The page's own content, without the furniture, so a date in a sidebar is not read as the page's date. */
function contentText(root: ReturnType<typeof parse>): string {
  const main = root.querySelector('main, [role="main"], article, .entry-content, #content, .content') ?? root.querySelector('body') ?? root;
  for (const el of main.querySelectorAll(FURNITURE)) el.remove();
  return clean(main.text);
}

export function parsePage(html: string, url: string, status = 200, finalUrl = url): PageData {
  const root = parse(html);
  const title = root.querySelector('title');
  const desc = root.querySelector('meta[name="description" i]');
  const canonical = root.querySelector('link[rel="canonical" i]');
  const robots = root.querySelector('meta[name="robots" i]');
  const viewport = root.querySelector('meta[name="viewport" i]');

  const headings: number[] = [];
  const h1: string[] = [];
  const subheadings: string[] = [];
  for (const h of root.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
    const level = Number(h.tagName.slice(1));
    headings.push(level);
    if (level === 1) h1.push(clean(h.text));
    else if (level <= 3 && subheadings.length < 40) subheadings.push(clean(h.text));
  }

  const images = root.querySelectorAll('img').map((i) => ({
    src: normalise(i.getAttribute('src') ?? '', finalUrl) ?? clean(i.getAttribute('src')),
    alt: i.hasAttribute('alt') ? clean(i.getAttribute('alt')) : null
  }));

  const seen = new Set<string>();
  const links = [];
  for (const a of root.querySelectorAll('a[href]')) {
    const href = normalise(a.getAttribute('href') ?? '', finalUrl);
    if (!href || seen.has(href + '|' + clean(a.text))) continue;
    seen.add(href + '|' + clean(a.text));
    links.push({ href, text: clean(a.text).slice(0, 100), internal: isSameSite(href, finalUrl) });
  }

  const types = schemaTypes(root);
  const tel = root.querySelectorAll('a[href^="tel:" i], a[href^="mailto:" i]').map((a) => clean(a.getAttribute('href')));
  for (const body of root.querySelectorAll('script, style, noscript')) body.remove();
  const text = clean(root.text) + (tel.length ? ' ' + tel.join(' ') : '');
  const mainText = contentText(root);

  return {
    url,
    finalUrl,
    status,
    isHtml: true,
    title: title ? clean(title.text) : null,
    metaDescription: desc ? clean(desc.getAttribute('content')) : null,
    h1,
    subheadings,
    headings,
    canonical: canonical ? clean(canonical.getAttribute('href')) : null,
    robotsMeta: robots ? clean(robots.getAttribute('content')).toLowerCase() : null,
    viewport: viewport ? clean(viewport.getAttribute('content')) : null,
    lang: root.querySelector('html')?.getAttribute('lang') ?? null,
    og: metaMap(root, 'property', 'og:'),
    twitter: metaMap(root, 'name', 'twitter:'),
    images,
    links,
    schemaTypes: types,
    // The whole page is kept short: the start and end hold the header and footer, where contact details live.
    text: text.length > 8000 ? `${text.slice(0, 4000)}\n${text.slice(-4000)}` : text,
    mainText: mainText.slice(0, 24000),
    cookieBanner: COOKIE_SIGNALS.test(html)
  };
}

export function emptyPage(url: string, status: number, finalUrl = url, isHtml = false): PageData {
  return {
    url, finalUrl, status, isHtml, title: null, metaDescription: null, h1: [], subheadings: [], headings: [], canonical: null,
    robotsMeta: null, viewport: null, lang: null, og: {}, twitter: {}, images: [], links: [], schemaTypes: [],
    text: '', mainText: '', cookieBanner: false
  };
}
