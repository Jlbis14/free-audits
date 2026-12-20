import { parse } from 'node-html-parser';
import type { PageData } from '../types';
import { isSameSite, normalise } from './url';

const COOKIE_SIGNALS =
  /cookiebot|onetrust|cookieyes|civiccookie|civic-cookie|cookie-?consent|cookie-?notice|cookie-?banner|cookie_law|cookielaw|gdpr-cookie|complianz|iubenda|termly|osano|quantcast/i;

// Zero-width characters some builders pad menu labels with ("Inspection Reports\u200b\u200b") are not text.
const clean = (s: string | undefined | null): string => (s ?? '').replace(/[\u200b-\u200d\ufeff]/g, '').replace(/\s+/g, ' ').trim();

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

type Node = ReturnType<typeof parse>;

const HIDDEN_CLASS = /(^|\s)(d-none|hidden|is-hidden|hide|invisible|mobile-?(menu|nav|navigation)|off-?canvas|mm-menu|slicknav[\w-]*|responsive-menu|menu-mobile|nav-mobile)(\s|$)/i;

/** Hidden from everyone (not just from sight, like sr-only text), or part of the site's navigation. */
function hiddenOrNav(el: Node): boolean {
  for (let n: Node | null = el; n && n.tagName; n = n.parentNode as Node | null) {
    const tag = n.tagName.toLowerCase();
    if (tag === 'nav' || n.getAttribute('role') === 'navigation') return true;
    if (n.getAttribute('aria-hidden') === 'true' || n.hasAttribute('hidden')) return true;
    if (/(display\s*:\s*none|visibility\s*:\s*hidden)/i.test(n.getAttribute('style') ?? '')) return true;
    if (HIDDEN_CLASS.test(n.getAttribute('class') ?? '')) return true;
  }
  return false;
}

function zoneOf(el: Node): 'header' | 'nav' | 'footer' | 'main' {
  let zone: 'header' | 'nav' | 'footer' | 'main' = 'main';
  for (let n: Node | null = el; n && n.tagName; n = n.parentNode as Node | null) {
    const tag = n.tagName.toLowerCase();
    const role = n.getAttribute('role');
    if (tag === 'footer' || role === 'contentinfo' || /(^|[\s_-])footer([\s_-]|$)/i.test(n.getAttribute('id') ?? '')) return 'footer';
    if (tag === 'header' || role === 'banner' || /(^|[\s_-])(site-)?header([\s_-]|$)/i.test(n.getAttribute('id') ?? '')) return 'header';
    if (zone === 'main' && (tag === 'nav' || role === 'navigation')) zone = 'nav';
  }
  return zone;
}

const BUILDERS: [string, RegExp][] = [
  ['e4education', /e4education|e4e\.co\.uk/i],
  ['Juniper Websites', /juniperwebsites|junipereducation/i],
  ['School Website (FSE)', /schoolwebsite\.co\.uk|fse\.co\.uk/i],
  ['Webanywhere', /webanywhere|schooljotter/i],
  ['Schudio', /schudio/i],
  ['Cleverbox', /cleverbox/i],
  ['Greenhouse School Websites', /greenhouseschoolwebsites/i],
  ['Firefly', /fireflycloud/i],
  ['Squarespace', /squarespace/i],
  ['Wix', /wix\.com|wixstatic/i],
  ['Weebly', /weebly/i],
  ['Google Sites', /sites\.google\.com|gstatic\.com\/atari/i],
  ['Drupal', /drupal/i],
  ['Joomla', /joomla/i],
  ['WordPress', /wp-content|wp-includes|wordpress/i]
];

/** Which website builder or CMS made the page, from the generator tag and the addresses of its assets. */
export function detectBuilder(html: string, generator: string | null): string {
  const g = generator ?? '';
  for (const [name, re] of BUILDERS) if (re.test(g)) return name;
  const head = html.slice(0, 60000);
  for (const [name, re] of BUILDERS) if (re.test(head)) return name;
  return g.split(/[\s;]/)[0] || '';
}

// Links that say nothing about where they go: "All trust policies can be downloaded here" (round 4 hand check).
// "View/download" under a card heading names nothing either (round 11 hand check).
const GENERIC_LINK = /^(please )?(click |tap )?(here|this link|link|more|more info(rmation)?|read more|find out more|view|download|open|see here|read|read it|access|details|full details|info|website|visit( (the )?(site|website))?|pdf|docx?|(view|open) ?(\/|and|&|or) ?download|(view|download|open) (the )?(file|document|pdf)|download (file|document|pdf))?\.?( (here|now))?$/i;

/** The sentence or list item around a link, at most 240 characters. */
/**
 * Link words as a visitor reads them. Some school site builders glue the file type to the name ("Articles of
 * AssociationPDF File") and some files keep their underscores ("music_development_plan_summary") (round 6 hand check).
 */
export function linkWords(t: string): string {
  return t
    .replace(/([a-z0-9)\]])(PDF|DOCX?|XLSX?|PPTX?|Word|Excel|PowerPoint) (File|Document)(?=\b|Download)/g, '$1 $2 $3')
    .replace(/(File|Document)(Download|View)\b/g, '$1 $2')
    .replace(/([a-z])(pdf|docx?|xlsx?)$/, '$1 $2')
    .replace(/_+/g, ' ')
    // "DownloadRSE Policy": a button word glued to the name (19 Dec 2026, wave 4).
    .replace(/^(Download|View|Open|Read)(?=[A-Z])/, '$1 ')
    // "Download: Remote-Education-Policy": a file name used as the label keeps its hyphens (19 Dec 2026, wave 2).
    .replace(/([A-Za-z]{2,})-(?=[A-Za-z]{2,})/g, (m, w: string) => (/^(e|co|re|pre|non|self|anti|sub|in|well|year|day|after|long|short|up)$/i.test(w) ? m : `${w} `))
    // File details glued to a label: "pdf Accessibility Plan .pdf pdf839.3 Kb 12th May 2025" (19 Dec 2026, wave 2).
    .replace(/\b(pdf|docx?|xlsx?)\s*[\d.,]+\s*(kb|mb|bytes)\b.*$/i, '')
    .trim()
    .replace(/^(pdf|docx?|xlsx?)\s+|\s+\.?(pdf|docx?|xlsx?)$/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** The heading just above a link whose own words name nothing ("Read", an image, an empty button) (19 Dec 2026, wave 2). */
function headingBefore(a: { parentNode: unknown }): string {
  type N = { tagName?: string; text?: string; parentNode?: N | null; childNodes?: N[]; nodeType?: number };
  let n = a as unknown as N;
  for (let up = 0; n && up < 4; up++) {
    const parent = n.parentNode;
    if (!parent?.childNodes) break;
    const kids = parent.childNodes.filter((k) => k.nodeType === 1);
    const at = kids.indexOf(n);
    for (let i = at - 1, seen = 0; i >= 0 && seen < 3; i--, seen++) {
      const k = kids[i];
      const tag = (k.tagName ?? '').toLowerCase();
      if (/^h[1-6]$/.test(tag) || ((tag === 'strong' || tag === 'b') && clean(k.text).length >= 4)) return clean(k.text).slice(0, 160);
      // Another link or list item between them: that heading belongs to something else.
      if (tag === 'a' || tag === 'li') break;
    }
    n = parent;
  }
  return '';
}

function sentenceAround(a: { parentNode: unknown; text: string }): string {
  let n = a.parentNode as { tagName?: string; text?: string; structuredText?: string; parentNode?: unknown } | null;
  for (let i = 0; n && i < 4; i++, n = n.parentNode as typeof n) {
    const tag = (n.tagName ?? '').toLowerCase();
    if (/^(p|li|td|tr|dd|div|section|span|strong|em|b)$/.test(tag)) {
      // Block text keeps a heading apart from the link below it ("Financial Statement" / "View/download"). A table cell
      // that holds only the link gives way to its row ("Annual Report 2025" | "Click Here").
      const t = clean(n.structuredText ?? n.text);
      if (t.length > clean(a.text).length + 10 || (/^(p|li|dd)$/.test(tag) && t)) return t.length > 300 ? t.slice(0, 300) : t;
    }
  }
  return '';
}

/** The page's own content, without the furniture, so a date in a sidebar is not read as the page's date. */
function contentText(root: ReturnType<typeof parse>): { text: string; unlinked: string[] } {
  // The first content container that still holds real text once menus and footers are taken out. Some themes wrap
  // the whole page in id="main" with the menus inside, and the HTML parser can lose a <main> with odd spacing, which
  // left the content empty and the page counted as "built by script" (20 Dec 2026, a school's quick check).
  const pick = (): ReturnType<typeof parse> => {
    let best: ReturnType<typeof parse> | null = null;
    let bestLen = -1;
    for (const sel of ['main', '[role="main"]', 'article', '.entry-content', '#content', '.content', 'body', '']) {
      const el = sel ? root.querySelector(sel) : root;
      if (!el) continue;
      const copy = parse(el.toString());
      // A theme class on <html> or <body> ("cookies-off") must not take the whole page with it.
      for (const f of copy.querySelectorAll(FURNITURE)) if (f.tagName !== 'HTML' && f.tagName !== 'BODY') f.remove();
      const len = clean(copy.structuredText).length;
      if (len >= 200) return copy;
      if (len > bestLen) (best = copy), (bestLen = len);
    }
    return best ?? root;
  };
  const main = pick();
  // Short list items, table cells and paragraphs with no link: a policy named in a list but never linked
  // (round 3 hand check, 16 Dec 2026). Kept so the item can be reported as "listed but not linked", not "not found".
  const unlinked: string[] = [];
  const seen = new Set<string>();
  for (const el of main.querySelectorAll('li, td, dt, dd, p')) {
    if (unlinked.length >= 120) break;
    if (el.querySelector('a, li, p, td')) continue;
    let up = el.parentNode;
    let inLink = false;
    while (up && !inLink) {
      if ((up as { tagName?: string }).tagName === 'A') inLink = true;
      up = up.parentNode;
    }
    const t = clean(el.text);
    if (inLink || t.length < 4 || t.length > 100 || seen.has(t.toLowerCase())) continue;
    seen.add(t.toLowerCase());
    unlinked.push(t);
  }
  // structuredText breaks between block elements, so a heading and the paragraph under it stay separate words
  // ("Remote Education Offer" + "Our school..." was read as "OfferOur", round 1 hand check, 16 Dec 2026).
  return { text: clean(main.structuredText), unlinked };
}

export function parsePage(html: string, url: string, status = 200, finalUrl = url): PageData {
  const root = parse(html);
  // Table cells are read apart: "Governor" | "Pecuniary interests" was read as "GovernorPecuniary" (19 Dec 2026, wave 2).
  for (const c of root.querySelectorAll('td, th')) c.insertAdjacentHTML('beforeend', ' ');
  const title = root.querySelector('title');
  const desc = root.querySelector('meta[name="description" i]');
  const canonical = root.querySelector('link[rel="canonical" i]');
  const robots = root.querySelector('meta[name="robots" i]');
  const viewport = root.querySelector('meta[name="viewport" i]');

  const headings: number[] = [];
  const h1All: string[] = [];
  const h1: string[] = [];
  const subheadings: string[] = [];
  for (const h of root.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
    const level = Number(h.tagName.slice(1));
    headings.push(level);
    if (level === 1) {
      const t = clean(h.text);
      h1All.push(t);
      // Menus and mobile copies of the heading are not what a visitor sees as the page heading.
      if (!hiddenOrNav(h) && !h1.some((x) => x.toLowerCase() === t.toLowerCase())) h1.push(t);
    } else if (level <= 3 && subheadings.length < 40) subheadings.push(clean(h.text));
  }
  // A bold paragraph used as a heading ("Business and Other Interests of the Current Trustees") (round 7 hand check).
  for (const b of root.querySelectorAll('p > strong, p > b')) {
    const t = clean(b.text);
    if (subheadings.length >= 40) break;
    if (t.length >= 8 && t.length <= 160 && clean(b.parentNode?.text ?? '') === t) subheadings.push(t);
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
    const text = linkWords(clean(a.text || a.getAttribute('aria-label') || a.getAttribute('title') || '')).slice(0, 100);
    const context = GENERIC_LINK.test(text) ? sentenceAround(a) || headingBefore(a) : '';
    links.push({ href, text, internal: isSameSite(href, finalUrl), zone: zoneOf(a), ...(context ? { context } : {}) });
  }
  const iframes = root
    .querySelectorAll('iframe[src], iframe[data-src]')
    .map((f) => normalise(f.getAttribute('src') || f.getAttribute('data-src') || '', finalUrl))
    .filter((u): u is string => !!u);
  // A document shown inside the page (a Drive folder, a policy list, a PDF in an <object>) is a link to it, labelled by
  // its title or the heading above it (19 Dec 2026, wave 2).
  for (const f of root.querySelectorAll('iframe[src], iframe[data-src], object[data], embed[src]')) {
    const href = normalise(f.getAttribute('src') || f.getAttribute('data-src') || f.getAttribute('data') || '', finalUrl);
    if (!href || !/^https?:/i.test(href) || /youtube|vimeo|google\.com\/maps|facebook|twitter|instagram|recaptcha|googletagmanager|doubleclick/i.test(href) || seen.has(href + '|embed')) continue;
    seen.add(href + '|embed');
    const label = linkWords(clean(f.getAttribute('title') || f.getAttribute('aria-label') || '')).slice(0, 100);
    const context = GENERIC_LINK.test(label) ? headingBefore(f) : '';
    links.push({ href, text: label, internal: isSameSite(href, finalUrl), zone: zoneOf(f), ...(context ? { context } : {}) });
  }
  const generatorTag = root.querySelector('meta[name="generator" i]');
  const generator = generatorTag ? clean(generatorTag.getAttribute('content')) : null;
  const hasScript = /<script/i.test(html);

  const types = schemaTypes(root);
  const tel = root.querySelectorAll('a[href^="tel:" i], a[href^="mailto:" i]').map((a) => clean(a.getAttribute('href')));
  for (const body of root.querySelectorAll('script, style, noscript')) body.remove();
  const text = clean(root.text) + (tel.length ? ' ' + tel.join(' ') : '');
  const { text: mainText, unlinked } = contentText(root);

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
    cookieBanner: COOKIE_SIGNALS.test(html),
    iframes,
    h1All,
    generator,
    builder: detectBuilder(html, generator),
    thin: hasScript && mainText.length < 200,
    ...(unlinked.length ? { unlinked } : {})
  };
}

export function emptyPage(url: string, status: number, finalUrl = url, isHtml = false): PageData {
  return {
    url, finalUrl, status, isHtml, title: null, metaDescription: null, h1: [], subheadings: [], headings: [], canonical: null,
    robotsMeta: null, viewport: null, lang: null, og: {}, twitter: {}, images: [], links: [], schemaTypes: [],
    text: '', mainText: '', cookieBanner: false
  };
}
