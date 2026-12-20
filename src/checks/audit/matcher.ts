// Finds the evidence for each statutory item (brief P0.4).
// 1. Collect every candidate page and document: crawled pages whose title, heading or address match, links whose words match,
//    documents linked from a matching page, and pages whose own text carries the detail.
// 2. Open them (the documents phase fetches what was not crawled) and confirm item-specific words in the text.
// 3. Keep the best working, content-confirmed candidate. A dead link fails the item only if nothing else works.
import type { Analyse } from '../../crawler/fetch';
import { hostKey, isDocument, isPlaceholderPage } from '../../crawler/url';
import type { AuditItem, CheckContext, Confidence, DocMeta, FoundOn, LinkInfo, Outcome, PageData, Phase, Sector } from '../../types';
import { allLivePages, homePage } from '../helpers';

export { homePage };

export function compile(keywords: string[]): RegExp {
  // Not \b: a keyword that starts with a symbol, such as "£100,000", never has a word boundary before it.
  return new RegExp('(?<!\\w)(?:' + keywords.join('|') + ')(?!\\w)', 'i');
}

export function appliesTo(item: AuditItem, phase: Phase, sector: Sector = 'all'): boolean {
  const phaseOk = !item.phases || phase === 'all' || item.phases.includes(phase);
  const sectorOk = !item.sectors || sector === 'all' || item.sectors.includes(sector);
  return phaseOk && sectorOk;
}

const pathText = (u: string): string => {
  try {
    return decodeURIComponent(new URL(u).pathname).replace(/[-_/.+%]+/g, ' ');
  } catch {
    return u;
  }
};

/** Newest year mentioned in an address, from an upload folder such as /2026/09/ or a name such as 2026-27. */
export function yearOf(u: string): number {
  const years = [...u.matchAll(/(?:^|[^0-9])(20\d\d)(?![0-9])/g)].map((m) => Number(m[1]));
  return years.length ? Math.max(...years) : 0;
}

// ---------- Where a candidate lives ----------

// Places schools keep their own files. A file here, linked from the school's site, is the school's.
const FILE_HOSTS = /(^|\.)(drive\.google\.com|docs\.google\.com|1drv\.ms|onedrive\.live\.com|sharepoint\.com|dropbox\.com|dropboxusercontent\.com|amazonaws\.com|cloudfront\.net|blob\.core\.windows\.net|googleusercontent\.com|schudio\.com|e4education\.co\.uk|juniperwebsites\.co\.uk|primarysite\.media|squarespace-cdn\.com|wixstatic\.com|usrfiles\.com|filesusr\.com|media\.wix\.com|website-files\.com|webflow\.com|wp\.com|digitaloceanspaces\.com|r2\.dev|backblazeb2\.com|storage\.googleapis\.com|schoolspider\.co\.uk|spaces\.schoolspider\.co\.uk|schoolwebsite\.co\.uk|eschools\.co\.uk|fluencycms\.co\.uk|sitebuilder\.co\.uk|school-sites\.co\.uk|reactfiles\.co\.uk|framerusercontent\.com|rackcdn\.com|nationalcollege\.com|schoolbus\.co\.uk|policyportal\.co\.uk|every\.education|yello\.link|iamcompliant\.com)$/i;
// National government services. Council sites are other .gov.uk hosts.
const GOV_HOSTS = /(^|\.)(www\.gov\.uk|service\.gov\.uk|education\.gov\.uk|ofsted\.gov\.uk)$/i;
const SOCIAL = /(^|\.)(facebook|twitter|x|instagram|youtube|linkedin|tiktok|flickr|vimeo)\.com$/i;
const TRUST_HOST = /^(?!.*(trustpilot|nationaltrust|woodlandtrust|wildlifetrust|youthsporttrust|fedex|federal))(?:[a-z0-9-]+\.)?[a-z0-9-]*(trust|federation|fed(?=[a-z0-9-]*\.)|academies|mat(?=\.))[a-z0-9-]*\.((?:[a-z0-9-]+\.)?sch\.uk|org|org\.uk|co\.uk|uk|com|school|cloud|net|education|academy)$/i;
const TRUSTY = /\b(trust|federation|academies|multi[- ]academy|learning partnership|education partnership|diocese|diocesan)\b|\bmat\b/i;

// Trust names often run together in the host (brightpathtrust.co.uk). With the trust's name from GIAS, a host
// that carries a distinctive word of that name is the trust's. Without it, hosts alone are not trusted: charities
// such as a sports trust are linked from many school sites.
const STOP = new Set(['trust', 'academy', 'academies', 'multi', 'learning', 'education', 'educational', 'schools', 'school', 'limited', 'federation', 'partnership', 'church', 'england', 'catholic', 'diocese', 'diocesan', 'the', 'and', 'of', 'saint', 'company']);
export function hostNamesGroup(host: string, group: string): boolean {
  const h = host.replace(/[^a-z0-9]/gi, '').toLowerCase();
  const words = group.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length >= 4 && !STOP.has(w));
  if (words.length && words.every((w) => h.includes(w))) return true;
  const compact = group.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (compact.length >= 8 && h.includes(compact)) return true;
  // Trusts known by their initials: ascatonline.co.uk for All Saints Catholic Academy Trust (round 4 hand check).
  const label = host.toLowerCase().replace(/^www\./, '').split('.')[0];
  // With the words in brackets too: lapsw for Learning Academy Partnership (South West) (round 6 hand check).
  // Or the initials before "multi academy trust" with the T of trust: rvhtrust.uk for River Valley Harmony Multi Academy
  // Trust, known as RVHT (round 12 hand check).
  const core = acronym(group.replace(/\b(multi[- ]?academy (trust|company)|academy trust|trust)\b.*$/i, ' '));
  const known = core.length >= 2 ? [`${core}t`, `${core}trust`, `${core}mat`] : [];
  return [acronym(group), acronym(group.replace(/[()]/g, ' ')), ...known].some((i) => i.length >= 4 && label.startsWith(i));
}

/**
 * Link words that name the trust: its whole name, or its distinctive words with a trust word ("St Example's Trust Job
 * Vacancies" for ST EXAMPLE'S CE MULTI ACADEMY TRUST) (round 12 hand check).
 */
export function linkNamesGroup(label: string, group: string): boolean {
  const l = label.toLowerCase().replace(/[’']/g, '');
  const g = group.trim().toLowerCase().replace(/[’']/g, '');
  if (g.length <= 3) return false;
  if (l.includes(g)) return true;
  const words = g.replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length >= 4 && !STOP.has(w));
  // Two distinctive words are enough on their own ("Our Example and All Saints"); one needs a trust word with it.
  return words.length > 0 && words.every((w) => new RegExp(`\\b${w}`).test(l)) && (words.length >= 2 || TRUSTY.test(l));
}

/**
 * The school belongs to a trust that is not itself: an academy in a multi-academy trust. A single-academy trust carries the
 * school's own name, and there the school's website is the trust's website.
 */
export function inSeparateTrust(school: { name?: string; group_name?: string | null; sector?: string }): boolean {
  if (school.sector !== 'academy') return false;
  const g = (school.group_name ?? '').toLowerCase().replace(/[’']/g, '');
  if (g.trim().length <= 3) return false;
  const name = (school.name ?? '').toLowerCase().replace(/[’']/g, '');
  const words = g.replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length >= 4 && !STOP.has(w) && !/^(primary|secondary|infant|junior|community|high|college|nursery)$/.test(w));
  if (!words.length) return true;
  return !words.every((w) => name.includes(w));
}

// News and blog posts: /news/2026/equality-award, /blog/our-new-policy, ?storyid=12, /post/... (19 Dec 2026).
const NEWS_POST = /\/(news|blog|blogs|stories|story|latest-news|posts?)\/[^/?#]+|[?&](storyid|newsid|nid|articleid)=\d+/i;
// Items that a dated post can rightly carry: term dates letters, results news.
const NEWS_OK = new Set(['term-dates', 'performance', 'opening-hours']);

/** First letters of a trust's name, without "the" and "limited": ascat for All Saints Catholic Academy Trust. */
export function acronym(group: string): string {
  return group
    .toLowerCase()
    .replace(/\(.*?\)/g, ' ')
    .replace(/[^a-z ]/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !/^(the|ltd|limited|and|of)$/.test(w))
    .map((w) => w[0])
    .join('');
}

// Services that schools and trusts use but that are not a trust's own website: blogs, parent apps, job boards.
export const NOT_A_TRUST_SITE = /(^|\.)(mynewterm\.com|jobsgopublic\.com|teaching-vacancies\.service\.gov\.uk|tes\.co\.uk|wordpress\.com|blogspot\.com|wixsite\.com|onlinesafetyhub\.uk|applicaa\.com|parentseveningsystem\.co\.uk|schoolcloud\.co\.uk|eteach\.com|tes\.com|arbor-education\.com|parentpay\.com|issuu\.com|padlet\.com|sharepoint\.com|office\.com|google\.com)$/i;

const FILE_LINK = /\.(pdf|docx?)(\?|$)|download|attachments?|\/files?\/|\/uploads?\//i;
const hostOf = (u: string): string => hostKey(u);
const sameOrSub = (h: string, base: string): boolean => !!h && !!base && (h === base || h.endsWith('.' + base));

/** The part of a host its owner registered: examplelearning.org.uk for riverside.examplelearning.org.uk, school.org for www.school.org. */
const UK_SLD = /^(co|org|ac|net|ltd|plc|me|sch|gov|nhs|police)$/;
export function registrable(host: string): string {
  const parts = host.replace(/^www\./, '').split('.');
  const n = parts.length >= 3 && parts[parts.length - 1] === 'uk' && UK_SLD.test(parts[parts.length - 2]) ? 3 : 2;
  return parts.slice(-n).join('.');
}
/**
 * A school site on a subdomain of its trust's domain (riverside.examplelearning.org.uk): other hosts on that domain are the
 * trust's (round 3 hand check). Not for sch.uk or gov.uk, where the shared part is a council area, not an owner.
 */
const sameOwner = (h: string, school: string): boolean => {
  const r = registrable(school);
  return !!h && !!school && !/\.(sch|gov)\.uk$/.test(r) && registrable(h) === r && h !== school;
};

const trustCache = new WeakMap<object, string[]>();

/**
 * The trust's website: from the school record, from home page links that name a trust or federation, and from
 * any crawled page's link to a host whose own name says trust or federation (exampleschoolstrust.org).
 */
export function trustHosts(ctx: Pick<CheckContext, 'pages' | 'school'>): string[] {
  const known = trustCache.get(ctx);
  if (known) return known;
  const out = new Set<string>();
  if (ctx.school.trust_url) out.add(hostOf(ctx.school.trust_url.startsWith('http') ? ctx.school.trust_url : 'https://' + ctx.school.trust_url));
  const home = homePage(ctx.pages, ctx.school.url);
  const group = (ctx.school.group_name ?? '').trim();
  for (const l of home?.links ?? []) {
    if (l.internal) continue;
    const h = hostOf(l.href);
    if (!h || SOCIAL.test(h) || GOV_HOSTS.test(h) || h.endsWith('.gov.uk') || FILE_HOSTS.test(h) || NOT_A_TRUST_SITE.test(h)) continue;
    if (TRUSTY.test(l.text) || TRUSTY.test(h.replace(/[.-]/g, ' '))  || (group.length > 3 && hostNamesGroup(h, group)) || (group.length > 3 && l.text.toLowerCase().includes(group.toLowerCase()))) out.add(h);
  }
  for (const p of ctx.pages) {
    for (const l of p.links) {
      if (l.internal) continue;
      const h = hostOf(l.href);
      if (!h || SOCIAL.test(h) || GOV_HOSTS.test(h) || h.endsWith('.gov.uk') || FILE_HOSTS.test(h) || NOT_A_TRUST_SITE.test(h)) continue;
      // Any page's link to a trust-looking host, or to a host that carries the GIAS trust name (a footer or a
      // "see the trust website" page, not only the home page).
      // Or a link whose words name the trust ("Westcountry Schools Trust policies" to westst.org.uk) (round 9 hand check).
      if (TRUST_HOST.test(h) || (group.length > 3 && (hostNamesGroup(h, group) || linkNamesGroup(`${l.text} ${l.context ?? ''}`, group)))) out.add(h);
    }
  }
  // The trust's email domain on the school's pages (office@exampletrust.org.uk) names its website when nothing links
  // there (19 Dec 2026, wave 4). Only a domain that carries the trust's name.
  if (group.length > 3) {
    const own = registrable(hostOf(ctx.school.url));
    for (const p of ctx.pages) {
      if (p.slot === 'trust') continue;
      for (const m of `${p.text} ${p.mainText ?? ''}`.matchAll(/[\w.+-]+@([a-z0-9-]+(?:\.[a-z0-9-]+)+)/gi)) {
        const d = m[1].toLowerCase().replace(/\.$/, '');
        if (registrable(d) === own || NOT_A_TRUST_SITE.test(d) || /(gmail|hotmail|outlook|yahoo|btinternet|icloud|nhs|gov)\b/.test(d)) continue;
        if (hostNamesGroup(d, group)) out.add(d.startsWith('www.') ? d : `www.${d}`);
      }
    }
  }
  // A trust address that redirects (an old name to a new one) leaves its pages on the new host: that host is the trust's too.
  for (const p of ctx.pages) {
    if (p.slot !== 'trust' || !p.finalUrl) continue;
    if (out.has(hostOf(p.url)) && hostOf(p.finalUrl) !== hostOf(p.url)) out.add(hostOf(p.finalUrl));
  }
  const list = [...out].filter(Boolean).sort();
  trustCache.set(ctx, list);
  return list;
}

export function foundOn(url: string, ctx: Pick<CheckContext, 'pages' | 'school'>, item?: AuditItem): FoundOn {
  const h = hostOf(url);
  const school = hostOf(ctx.school.url);
  if (sameOrSub(h, school) || FILE_HOSTS.test(h)) return 'school';
  if (trustHosts(ctx).some((t) => sameOrSub(h, t))) return 'trust';
  if (sameOwner(h, school)) return 'trust';
  if (item?.linkHosts?.some((x) => h.endsWith(x)) || GOV_HOSTS.test(h)) return 'gov';
  if (h.endsWith('.gov.uk')) return 'la';
  return 'other';
}

/** School and trust always count. Government and council sites count only where the item says they are a legitimate home. */
export function allowedOn(where: FoundOn, item: AuditItem, url: string): boolean {
  if (where === 'school') return true;
  // A trust page counts only for items a trust publishes for its schools. A school-level item (pupil premium, swimming,
  // remote education) found on the trust's site or a sister school's site is not this school's (19 Dec 2026 training).
  if (where === 'trust') return TRUST_ITEMS.has(item.id);
  if (where === 'gov') return !!item.allowOn?.includes('gov') || !!item.linkHosts?.some((x) => hostOf(url).endsWith(x));
  if (where === 'la') return !!item.allowOn?.includes('la');
  return false;
}

// ---------- Reading text ----------

const compiled = new Map<string, RegExp>();
const re = (p: string): RegExp => {
  let r = compiled.get(p);
  if (!r) compiled.set(p, (r = new RegExp(p, 'i')));
  return r;
};

/** Every content pattern must appear. Returns the phrase matched by the first one, or null. */
export function contentMatch(item: AuditItem, text: string): string | null {
  if (!item.content?.length || !text) return null;
  let phrase: string | null = null;
  for (const p of item.content) {
    const m = re(p).exec(text);
    if (!m) return null;
    phrase ??= m[0];
  }
  return phrase;
}

/** Title, link text, address or opening words that say this is something else, for example an exams complaints policy. */
export function negated(item: AuditItem, ...labels: string[]): boolean {
  if (!item.negative?.length) return false;
  const r = re(item.negative.join('|'));
  return labels.some((l) => !!l && r.test(l));
}

const ROLE =
  /\b(sen(d)?co|sen(d)? co-?ordinator|special educational needs( and disabilit(y|ies))? co-?ordinator|inclusion (lead|leader|manager|co-?ordinator)|head of (send|sen|inclusion|learning support)|director of inclusion|(assistant |deputy )?head(teacher)?,? (for |- |of )?(send|inclusion))\b/gi;
const TITLED_NAME = /\b(Mr|Mrs|Ms|Miss|Mx|Dr)\.?\s+([A-Z]\.?\s+){0,2}[A-Z][A-Za-z'’-]+/;
const TWO_NAMES = /\b[A-Z][a-z'’-]{1,20}\s+[A-Z][a-z'’-]{2,20}\b/g;
const NOT_NAMES = /^(Special Educational|Educational Needs|Inclusion (Lead|Leader|Manager)|Head Teacher|Deputy Head|Assistant Head|Local Offer|Information Report|Key Stage|Learning Support|Contact Details|Email Address|Phone Number|Our School|The School|Senior Leadership|Leadership Team|Designated Safeguarding|Pastoral Support|Telephone|Contact Us|Further Information|Head of|Director of|Equality Act|United Kingdom)$/;
const CONTACT = /[\w.+-]+@[\w-]+\.[\w.-]+|\b0\d{2,4}[\s-]?\d{3,4}[\s-]?\d{3,4}\b/;

/** The SENCO named with a role: 'named'. Role with an email or phone but no name: 'contact'. */
export function sencoIn(text: string): { state: 'named' | 'contact'; snippet: string } | null {
  let contact: { state: 'contact'; snippet: string } | null = null;
  for (const m of text.matchAll(ROLE)) {
    const from = Math.max(0, (m.index ?? 0) - 80);
    const win = text.slice(from, (m.index ?? 0) + m[0].length + 120);
    const names = [...win.matchAll(TWO_NAMES)].map((x) => x[0]).filter((n) => !NOT_NAMES.test(n) && !ROLE.test(n));
    ROLE.lastIndex = 0;
    if (TITLED_NAME.test(win) || names.length) return { state: 'named', snippet: win.replace(/\s+/g, ' ').trim() };
    if (!contact && CONTACT.test(win)) contact = { state: 'contact', snippet: win.replace(/\s+/g, ' ').trim() };
  }
  return contact;
}

/** Applied to each fetched document's whole text, before it is shortened for storage. */
// Only items that really do sit inside documents named for something else. Phonics, opening hours and privacy matched
// look-alikes this way (19 Dec 2026, A/B hand check).
const CROSS_DOC = new Set(['interests', 'high-earners', 're-withdrawal', 'ks4-courses', 'music-plan']);

export function analyser(items: AuditItem[]): Analyse {
  return (raw, title) => {
    // Some PDFs come out one word per line ("pupil\npremium"): join them so phrases still match (20 Dec 2026).
    const lines = raw.split('\n').filter((l) => l.trim());
    const text = lines.length > 20 && raw.split(/\s+/).length / lines.length < 2 ? raw.replace(/\s+/g, ' ') : raw;
    const head = `${title}\n${text.slice(0, 300)}`;
    const matches: Record<string, string> = {};
    const neg: string[] = [];
    const hits: string[] = [];
    for (const item of items) {
      const m = contentMatch(item, text);
      if (m) matches[item.id] = m;
      if (negated(item, head)) neg.push(item.id);
      // Strong wording for another item inside this document: a register of interests inside a governor list, pay
      // over £100,000 inside a finance manual (19 Dec 2026, wave 4).
      if (m && CROSS_DOC.has(item.id) && item.textKeywords?.length && compile(item.textKeywords).test(text)) hits.push(item.id);
    }
    const senco = sencoIn(text);
    return { matches, ...(neg.length ? { negated: neg } : {}), ...(senco ? { senco } : {}), ...(hits.length ? { textHits: hits } : {}) };
  };
}

// ---------- Candidates ----------

export interface Candidate {
  url: string;
  label: string;
  /** 2 per title, heading or link text match, 1 per address match; documents on a matching page get one less than the page. */
  score: number;
  foundOn: FoundOn;
  isDoc: boolean;
  /** Found because its own text carries the detail, for example the length of the school week. */
  byText?: boolean;
}

const candCache = new WeakMap<object, Map<string, { list: Candidate[]; rejected: { url: string; why: string }[] }>>();

const noindex = (p: PageData): boolean => /noindex/i.test(p.robotsMeta ?? '');

/**
 * Pages that can be evidence. A noindex page is usually a hidden draft, so it is left out, unless most pages carry
 * noindex: some builders mark a whole site noindex and parents still read every page (round 1 hand check, 16 Dec 2026).
 */
// File lists that a page shows in a frame: a Google Drive folder, a OneDrive or SharePoint folder, a policy portal.
const EMBEDDED_LIST = /drive\.google\.com\/(embeddedfolderview|drive\/folders)|sharepoint\.com\/.*(folder|:f:)|1drv\.ms\/f\/|onedrive\.live\.com|schudio\.com|every\.education|policyportal\.co\.uk/i;
// A page that is there but has nothing on it yet ("Awaiting content", "Coming soon") is not the item (19 Dec 2026, wave 2).
const EMPTY_PAGE = /\b(awaiting (content|instruction)|coming soon|under construction|content (to follow|coming soon)|page (is )?(being )?updated|more information to follow)\b/i;
const emptyPage = (p: PageData): boolean => (p.mainText ?? '').length < 400 && EMPTY_PAGE.test(p.mainText ?? '') && !p.links.some((l) => isDocument(l.href) && l.zone !== 'nav' && l.zone !== 'header' && l.zone !== 'footer');
const usable = (ctx: Pick<CheckContext, 'pages'>): PageData[] => {
  const live = allLivePages(ctx).filter((p) => !isPlaceholderPage(p.url, p.title) && !emptyPage(p));
  const siteWide = live.filter(noindex).length * 2 > live.length;
  return siteWide ? live : live.filter((p) => !noindex(p));
};

/** Every page and document that might be this item, best first. Pure: depends only on the crawled pages, so it is the same every run. */
export function candidates(ctx: Pick<CheckContext, 'pages' | 'school'> & Partial<Pick<CheckContext, 'documents'>>, item: AuditItem): { list: Candidate[]; rejected: { url: string; why: string }[] } {
  let per = candCache.get(ctx);
  if (!per) candCache.set(ctx, (per = new Map()));
  const known = per.get(item.id);
  if (known) return known;

  const kw = compile(item.keywords);
  const live = usable(ctx);
  const byUrl = new Map<string, Candidate>();
  const rejected: { url: string; why: string }[] = [];
  const add = (c: Candidate): void => {
    // A link to a section of a page (#whistleblowing) is that page: open it once for every item that points at it.
    if (c.url.includes('#')) c = { ...c, url: c.url.replace(/#.*$/, '') };
    const prev = byUrl.get(c.url);
    if (!prev || c.score > prev.score) byUrl.set(c.url, c);
  };

  const pageScore = new Map<string, number>();
  for (const p of live) {
    // A subheading that says it is something else ("Medical & Allergy Information") does not count (round 11).
    const score = (kw.test(p.title ?? '') ? 2 : 0) + (kw.test(p.h1[0] ?? '') ? 2 : 0) + (kw.test(pathText(p.url)) ? 1 : 0) + (p.subheadings.some((h) => kw.test(h) && !negated(item, h)) ? 1 : 0);
    if (!score) continue;
    if (negated(item, p.title ?? '', p.h1[0] ?? '', pathText(p.url))) {
      rejected.push({ url: p.url, why: `Not this item: "${p.title ?? p.url}"` });
      continue;
    }
    // A news story or blog post about the item (an equality award, a new policy) is not the published item itself.
    if (NEWS_POST.test(p.url) && !NEWS_OK.has(item.id)) {
      rejected.push({ url: p.url, why: `A news story, not the published item: "${p.title ?? p.url}"` });
      continue;
    }
    // A page read on the trust's website counts as the trust's (brief P0.4 found_on).
    const pageWhere = foundOn(p.finalUrl || p.url, ctx, item);
    if (!allowedOn(pageWhere, item, p.url)) continue;
    pageScore.set(p.url, score);
    add({ url: p.url, label: p.title ?? p.h1[0] ?? '', score, foundOn: pageWhere, isDoc: false });
  }

  // Pages where this item usually sits inside a document named for something else: the governors page for the register
  // of interests, the finance page for pay over £100,000 (19 Dec 2026, wave 4).
  const hostRe = item.followKeywords?.length ? compile(item.followKeywords) : null;
  for (const p of live) {
    const fromScore = pageScore.get(p.url) ?? 0;
    const hostPage = !!hostRe && (hostRe.test(p.title ?? '') || hostRe.test(p.h1[0] ?? ''));
    for (const l of p.links) {
      const listedHost = item.linkHosts?.some((h) => hostOf(l.href).endsWith(h)) ?? false;
      // "here" in "All trust policies, including whistleblowing, can be downloaded here": the sentence names it.
      const textOk = kw.test(l.text) || (!!l.context && kw.test(l.context));
      const pathOk = kw.test(pathText(l.href));
      // A document linked from a page about this item is a candidate even if its link says only "Download".
      // So is a file list shown inside that page (a Drive folder, a policy portal frame), opened one click further.
      const onItemPage = fromScore >= 2 && (isDocument(l.href) || EMBEDDED_LIST.test(l.href));
      const onHostPage = hostPage && l.zone !== 'nav' && l.zone !== 'header' && l.zone !== 'footer' && (isDocument(l.href) || EMBEDDED_LIST.test(l.href));
      if (!textOk && !pathOk && !listedHost && !onItemPage && !onHostPage) continue;
      if (negated(item, l.text, pathText(l.href))) {
        rejected.push({ url: l.href, why: `Not this item: "${l.text || pathText(l.href)}"` });
        continue;
      }
      const where = foundOn(l.href, ctx, item);
      // A file the school links to by name from its own page, kept on another host (often a trust's file store with an
      // unrecognised name). Its text must still match. Recorded as found_on 'other'.
      const ownFile = where === 'other' && textOk && foundOn(p.finalUrl || p.url, ctx, item) === 'school' && FILE_LINK.test(l.href);
      if (!ownFile && !allowedOn(where, item, l.href)) {
        rejected.push({ url: l.href, why: `Off-site (${where}): ${hostOf(l.href)}` });
        continue;
      }
      const score = Math.max((textOk ? 2 : 0) + (pathOk ? 1 : 0) + (listedHost ? 2 : 0), onItemPage ? fromScore - 1 : 0, onHostPage ? 0.6 : 0);
      add({ url: l.href, label: l.text.length > 12 || !l.context ? l.text : l.context.slice(0, 100), score, foundOn: where, isDoc: isDocument(l.href) || !l.internal });
    }
  }

  // One click further: links on candidate pages that were opened in the documents phase, such as a trust's policy
  // list or a page that wraps a single PDF. A matching link, or the only documents on the page, become candidates.
  for (const [from, d] of Object.entries(ctx.documents ?? {})) {
    const parent = byUrl.get(from);
    if (!parent || d.kind !== 'html' || !d.links?.length) continue;
    const docs = d.links.filter((l) => isDocument(l.href) || /drive\.google\.com|docs\.google\.com|sharepoint\.com|1drv\.ms/.test(l.href));
    for (const l of d.links) {
      const textOk = kw.test(l.text) || (!!l.context && kw.test(l.context));
      const pathOk = kw.test(pathText(l.href));
      const wrapped = docs.length <= 2 && docs.includes(l) && parent.score >= 2;
      if (!textOk && !pathOk && !wrapped) continue;
      if (l.href.replace(/#.*$/, '') === from.replace(/#.*$/, '')) continue;
      if (negated(item, l.text, pathText(l.href))) {
        rejected.push({ url: l.href, why: `Not this item: "${l.text || pathText(l.href)}"` });
        continue;
      }
      const where = foundOn(l.href, ctx, item);
      if (!allowedOn(where, item, l.href)) continue;
      const score = Math.max((textOk ? 2 : 0) + (pathOk ? 1 : 0), wrapped ? parent.score - 1 : 0);
      add({ url: l.href, label: l.text || parent.label, score, foundOn: where, isDoc: isDocument(l.href) || hostOf(l.href) !== hostOf(from) });
    }
  }

  // A document opened for one item that carries another item's own wording (19 Dec 2026, wave 4).
  for (const [u, d] of Object.entries(ctx.documents ?? {})) {
    if (byUrl.has(u) || !d.textHits?.includes(item.id) || d.negated?.includes(item.id)) continue;
    const where = foundOn(d.finalUrl || u, ctx, item);
    if (!allowedOn(where, item, u)) continue;
    add({ url: u, label: d.title ?? '', score: 0.75, foundOn: where, isDoc: d.kind !== 'html' });
  }

  // Details that sit inside a page rather than on a page of their own.
  const textRe = item.textKeywords?.length ? compile(item.textKeywords) : null;
  for (const p of live) {
    if (byUrl.has(p.url)) continue;
    // A home page mentions everything in passing (a testimonial about phonics, "first day of term" in the news): only
    // the school day and the SENCO are read from it (19 Dec 2026, wave 2).
    if (p.slot === 'home' && item.id !== 'opening-hours' && item.id !== 'senco') continue;
    const t = p.mainText ?? p.text;
    const pageWhere = foundOn(p.finalUrl || p.url, ctx, item);
    if (!allowedOn(pageWhere, item, p.url)) continue;
    if ((textRe && textRe.test(t)) || (item.id === 'senco' && sencoIn(t))) add({ url: p.url, label: p.title ?? '', score: 0.5, foundOn: pageWhere, isDoc: false, byText: true });
  }

  const list = [...byUrl.values()].sort(
    (a, b) => b.score - a.score || Number(a.foundOn !== 'school') - Number(b.foundOn !== 'school') || yearOf(b.url) - yearOf(a.url) || (a.url < b.url ? -1 : a.url > b.url ? 1 : 0)
  );
  const out = { list, rejected };
  per.set(item.id, out);
  return out;
}

const listedGov = (c: Candidate, item: AuditItem): boolean => c.foundOn === 'gov' && !!item.linkHosts?.some((h) => hostOf(c.url).endsWith(h));

const PER_ITEM = 4;
/** Most documents opened in one audit. Opened in rounds (see nextDocuments), so most items need only one. */
export const DOC_CAP = 60;

const SEVERITY_ORDER = { critical: 0, high: 1, medium: 2, low: 3 } as const;

/**
 * Addresses to open in the documents phase: candidates that were not crawled as pages.
 * Taken in turns, most important items first, so one item with many documents cannot use up the cap.
 */
export function documentCandidates(ctx: Pick<CheckContext, 'pages' | 'school'>, items: AuditItem[], cap = DOC_CAP): string[] {
  const crawled = new Set(ctx.pages.flatMap((p) => [p.url, p.finalUrl]));
  const ordered = items
    .filter((i) => appliesTo(i, ctx.school.phase, ctx.school.sector))
    .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || (a.id < b.id ? -1 : 1));
  const lists = ordered.map((i) => candidates(ctx, i).list.filter((c) => !crawled.has(c.url) && !c.byText && !listedGov(c, i)).slice(0, PER_ITEM));
  const out: string[] = [];
  const seen = new Set<string>();
  for (let round = 0; round < PER_ITEM && out.length < cap; round++) {
    for (const l of lists) {
      const c = l[round];
      if (!c || seen.has(c.url)) continue;
      seen.add(c.url);
      out.push(c.url);
      if (out.length >= cap) break;
    }
  }
  return out;
}

/**
 * The next documents to open: for each item not yet found, its best candidate that has not been opened,
 * most important items first. An item stops once it is found or has had PER_ITEM documents opened.
 * Once every item is settled, the rest of the candidates are returned, still within the limit.
 * Call again after opening these, until it returns nothing or the cap is reached.
 */
export function nextDocuments(
  ctx: Pick<CheckContext, 'pages' | 'school'>,
  items: AuditItem[],
  opened: Record<string, DocMeta>,
  limit: number
): string[] {
  if (limit <= 0) return [];
  const crawled = new Set(ctx.pages.flatMap((p) => [p.url, p.finalUrl]));
  const view = { pages: ctx.pages, school: ctx.school, documents: opened };
  const out: string[] = [];
  const seen = new Set(Object.keys(opened));
  const ordered = items
    .filter((i) => appliesTo(i, ctx.school.phase, ctx.school.sector))
    .sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || (a.id < b.id ? -1 : 1));
  for (const item of ordered) {
    const list = candidates(view, item).list.filter((c) => !crawled.has(c.url) && !c.byText && !listedGov(c, item)).slice(0, PER_ITEM + 2);
    const next = list.find((c) => !seen.has(c.url));
    if (!next) continue;
    if (verdict(view, item).outcome === 'found') continue;
    seen.add(next.url);
    out.push(next.url);
    if (out.length >= limit) break;
  }
  // Every item is settled: spend what is left of the cap on the other candidates, so broken copies are still noticed.
  if (!out.length) return documentCandidates(ctx, items, DOC_CAP).filter((u) => !seen.has(u)).slice(0, limit);
  return out;
}

const SUBJECTS = /\b(art( and design)?|music|drama|dance|english|maths|mathematics|science|biology|chemistry|physics|history|geography|computing|computer science|french|spanish|german|languages|mfl|physical education|pe|religious (education|studies)|re|rs|pshe|citizenship|design( and)? technology|dt|engineering|food( technology)?|child development|health and social care|business|economics|psychology|sociology|media|photography|textiles)\b/gi;

/** The one subject a curriculum document or page is about, or null when it names none or several. */
export function oneSubject(label: string): string | null {
  const found = new Set((label.match(SUBJECTS) ?? []).map((s) => s.toLowerCase()));
  return found.size === 1 ? [...found][0] : null;
}

// ---------- Verdict ----------

export interface Evidence {
  outcome: Outcome;
  found: boolean;
  confidence: Confidence | null;
  url: string;
  foundOn: FoundOn | null;
  /** Title of the page or document. */
  title: string;
  /** The item-specific words that confirmed it. */
  phrase: string;
  kind: 'page' | 'document' | 'none';
  page: PageData | null;
  doc: DocMeta | null;
  /** Links to this item that do not open. */
  broken: { url: string; status: number }[];
  /** Candidates that were looked at and turned down, with the reason. */
  rejected: { url: string; why: string }[];
  /** Candidates that could not be read: blocked, unreadable or not opened. */
  undetermined: { url: string; why: string }[];
  linkText: string;
  /** Kept for the freshness check and the AI review: the document that was matched. */
  docUrls: string[];
  /** SENCO contact details with no name, and similar. */
  partialNote?: string;
}

const RANK: Record<Confidence, number> = { high: 3, medium: 2, low: 1 };
const PLACE: Record<FoundOn, number> = { school: 0, trust: 1, gov: 2, la: 3, other: 4 };
const READABLE = 150;

const evCache = new WeakMap<object, Map<string, Evidence>>();

/** Most key pages built by script and left unread (no browser, or the browser was refused): nothing can be called missing. */
const mostlyUnread = (ctx: Pick<CheckContext, 'pages'>): boolean => {
  const html = ctx.pages.filter((p) => p.isHtml && p.status >= 200 && p.status < 300 && p.slot !== 'follow' && p.slot !== 'trust');
  // A site whose home page came back empty (no text, no links: a bot
  // check or a page built entirely by script), was not read: missing items there are "could not check" (round 2).
  const home = html.find((p) => p.slot === 'home');
  const emptyHome = !!home && (home.mainText || home.text || '').length < 100 && home.links.length === 0;
  return html.length > 0 && (emptyHome || homeNotRead(home) || html.filter((p) => p.thin).length / html.length > 0.5);
};

// The pages read do not name the school: the address leads to its trust's site, a provider's page or an old domain, and
// the school's own site was never read (19 Dec 2026 training). Nothing can be called missing there.
const NAME_STOP = /^(primary|secondary|infant|infants|junior|juniors|nursery|community|high|college|academy|school|church|england|catholic|saint|first|middle|upper|lower|grammar|free|foundation|voluntary|aided|controlled|federation|trust|centre|center|special|studio|university|technical|technology|international|girls|boys|with|and|the)$/;
// Items each school in a trust publishes for itself, often all together on the trust's website.
const PER_SCHOOL_ON_TRUST = new Set(['interests']);
/** A trust file that is plainly another school's: "Riverside Academy Northgate" or "RAN-Business-Interests.pdf" when this
 * school is Riverside Academy Southside (20 Dec 2026, a school's quick check took a sister academy's register). */
export function otherSchoolsFile(ctx: Pick<CheckContext, 'school'>, title: string, url: string): boolean {
  const name = (ctx.school.name ?? '').toLowerCase().replace(/[’']/g, '');
  const groupWords = new Set((ctx.school.group_name ?? '').toLowerCase().replace(/[^a-z ]/g, ' ').split(/\s+/));
  const own = name.replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length >= 4 && !NAME_STOP.test(w) && !groupWords.has(w));
  const t = title.toLowerCase();
  if (own.length && /\b(academy|school|college)\b/.test(t) && !own.some((w) => t.includes(w))) return true;
  const file = decodeURIComponent(url.split('?')[0].split('/').pop() ?? '');
  const lead = /^([A-Z]{3,5})[-_ ]/.exec(file)?.[1]?.toLowerCase();
  if (lead && own.length) {
    const mine = acronym(ctx.school.name ?? '');
    const trust = acronym(ctx.school.group_name ?? '');
    if (lead !== mine && lead !== trust && !own.some((w) => w.startsWith(lead))) return true;
  }
  return false;
}

export function notTheSchool(ctx: Pick<CheckContext, 'pages' | 'school'>): boolean {
  const words = (ctx.school.name ?? '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length >= 4 && !NAME_STOP.test(w) && !/^st$/.test(w));
  if (!words.length) return false;
  const own = ctx.pages.filter((p) => p.slot !== 'trust' && p.isHtml && p.status >= 200 && p.status < 300);
  // Only a real crawl: a handful of pages is too little to judge, and small test sites never name a school.
  if (own.length < 5) return false;
  const seen = own.map((p) => `${p.title ?? ''} ${p.h1.join(' ')} ${(p.mainText || p.text || '').slice(0, 20000)} ${p.links.map((l) => l.text).join(' ')}`).join(' ').toLowerCase().replace(/[’']/g, '');
  return !words.some((w) => seen.includes(w));
}

// A bot check kept as the home page, or a home page whose links all go to one other site (the school moved to its
// trust's address and only a browser could follow): the site itself was not read (round 12 hand check).
const BOT_CHECK = /just a moment|attention required|checking (the site connection security|your browser)|one moment, please|please enable cookies|requires cookies to be enabled|verify you are (a )?human/i;
function homeNotRead(home: PageData | undefined): boolean {
  if (!home) return false;
  const text = home.mainText || home.text || '';
  if (text.length < 600 && BOT_CHECK.test(`${home.title ?? ''} ${text}`)) return true;
  const web = home.links.filter((l) => /^https?:/i.test(l.href));
  if (web.length < 5 || web.some((l) => l.internal)) return false;
  const hosts = new Map<string, number>();
  for (const l of web) hosts.set(hostOf(l.href), (hosts.get(hostOf(l.href)) ?? 0) + 1);
  return Math.max(...hosts.values()) / web.length > 0.6;
}

// A landing page: the address holds a few pages whose links mostly go to the real site on another domain, often as
// unlabelled pictures, so the school's own site was never read (19 Dec 2026, wave 2).
function landingOnly(ctx: Pick<CheckContext, 'pages'>): boolean {
  const own = ctx.pages.filter((p) => p.slot !== 'trust' && p.isHtml && p.status >= 200 && p.status < 300);
  const home = own.find((p) => p.slot === 'home');
  if (!home || own.length >= 5) return false;
  const web = home.links.filter((l) => /^https?:/i.test(l.href) && !SOCIAL.test(hostOf(l.href)));
  const off = web.filter((l) => !l.internal).length;
  return web.length >= 3 && off > web.length - off;
}

// The address is the trust's own front page, not the school's: the host names the trust and not the school, and the
// address has no path to a school section (19 Dec 2026, wave 2: "Our Academies" pages that link each school's site).
function trustFront(ctx: Pick<CheckContext, 'pages' | 'school'>): boolean {
  const school = ctx.school;
  if (!school.group_name || !inSeparateTrust(school)) return false;
  let u: URL;
  try {
    u = new URL(school.url);
  } catch {
    return false;
  }
  if (u.pathname.replace(/\/+$/, '').length > 1) return false;
  const host = u.hostname.toLowerCase();
  const words = (school.name ?? '').toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((w) => w.length >= 4 && !NAME_STOP.test(w));
  if (!words.length || words.some((w) => host.replace(/[^a-z0-9]/g, '').includes(w))) return false;
  return hostNamesGroup(host, school.group_name);
}

const mostlyBlocked = (ctx: Pick<CheckContext, 'pages'>): boolean => {
  // The trust's own pages are judged on their own (a refused trust site makes only trust items "could not check").
  const own = ctx.pages.filter((p) => p.slot !== 'trust');
  const blocked = own.filter((p) => p.blocked).length;
  return blocked > 0 && blocked / Math.max(own.length, 1) > 0.2;
};

/** The school's policies or statutory information page refused us: most items live there (round 7 hand check). */
const hubBlocked = (ctx: Pick<CheckContext, 'pages'>): boolean => ctx.pages.some((p) => (p.slot === 'policies' || p.slot === 'statutory') && p.blocked);

/** Items a trust usually publishes for its schools. */
export const TRUST_ITEMS = new Set(['cookies', 'rse', 'attendance', 'allergy', 'high-earners', 'pay-gap', 'finance', 'interests', 'whistleblowing', 'governance', 'trust-documents', 'charging', 'complaints', 'equality', 'accessibility-plan', 'privacy', 'behaviour', 'safeguarding', 'send', 'admissions', 'careers', 'provider-access']);

// "Please see the trust website", "published on the Example Learning Trust's website": the school points to its trust
// for this item without a link (round 3 hand check, 16 Dec 2026).
const TRUST_SITE = /\btrust['’]?s?\b[^.\n]{0,25}?\b(web ?sites?|web ?pages?|site)\b/gi;
const POINTER_VERB = /\b(see|visit|view|found|available|published|refer|go to|located|held|hosted|accessed|on|via|at)\b/i;

/** A school page that names this item and sends the reader to the trust's website, or null. */
export function trustPointer(ctx: Pick<CheckContext, 'pages' | 'school'>, item: AuditItem): { url: string; phrase: string } | null {
  if (!TRUST_ITEMS.has(item.id)) return null;
  const kw = compile([...item.keywords, ...(item.textKeywords ?? [])]);
  for (const p of usable(ctx)) {
    if (foundOn(p.finalUrl || p.url, ctx, item) !== 'school') continue;
    const text = p.mainText || p.text;
    const aboutItem = kw.test(p.title ?? '') || kw.test(p.h1[0] ?? '') || kw.test(pathText(p.url));
    for (const m of text.matchAll(TRUST_SITE)) {
      const at = m.index ?? 0;
      const before = text.slice(Math.max(0, at - 80), at);
      if (!POINTER_VERB.test(before)) continue;
      const near = text.slice(Math.max(0, at - 250), at + m[0].length + 150);
      if (aboutItem || kw.test(near)) return { url: p.url, phrase: text.slice(Math.max(0, at - 80), at + m[0].length).replace(/\s+/g, ' ').trim() };
    }
  }
  return null;
}

// A name in a list counts only if it reads as a document's name.
const SENTENCE = /\b(we|our|you|your|can|could|is|are|was|be|will|writes?|found|here|please|click|about|for pupils|with)\b|[.!?]\s*$/i;
const DOC_WORD = /\b(polic(y|ies)|statements?|reports?|plans?|procedures?|strategy|information|arrangements|registers?|accounts|offer|charter|schedule|notice|guidance|agreement)\b/i;

/** A short line with no link on one of the school's own pages that names this item, such as "Behaviour policy" in a list. */
export function listedOnly(ctx: Pick<CheckContext, 'pages' | 'school'>, item: AuditItem): { url: string; line: string } | null {
  const kw = compile(item.keywords);
  for (const p of usable(ctx)) {
    if (!p.unlinked?.length || foundOn(p.finalUrl || p.url, ctx, item) !== 'school') continue;
    for (const line of p.unlinked) {
      // A document's name, not a sentence about it ("We use cookies as set out in our cookies policy").
      if (line.length > 70 || line.split(/\s+/).length > 10 || !DOC_WORD.test(line) || SENTENCE.test(line)) continue;
      if (!kw.test(line) || negated(item, line)) continue;
      return { url: p.url, line };
    }
  }
  return null;
}

export function findEvidence(ctx: Pick<CheckContext, 'pages' | 'school'> & Partial<Pick<CheckContext, 'documents'>>, item: AuditItem): Evidence {
  let per = evCache.get(ctx);
  if (!per) evCache.set(ctx, (per = new Map()));
  const known = per.get(item.id);
  if (known) return known;
  const e = verdict(ctx, item);
  per.set(item.id, e);
  return e;
}

const GENERIC_LABEL = /^(|download|here|click here|view|open|read( more)?|pdf|document|file|link|more|see (it )?here|\W+)$/i;

function verdict(ctx: Pick<CheckContext, 'pages' | 'school'> & Partial<Pick<CheckContext, 'documents'>>, item: AuditItem): Evidence {
  const { list, rejected: preRejected } = candidates(ctx, item);
  const rejected = [...preRejected];
  const broken: Evidence['broken'] = [];
  const undetermined: Evidence['undetermined'] = [];
  type Hit = { c: Candidate; confidence: Confidence; phrase: string; title: string; page: PageData | null; doc: DocMeta | null; partial?: string };
  const hits: Hit[] = [];

  for (const c of list) {
    const page = ctx.pages.find((p) => p.url === c.url || p.finalUrl === c.url) ?? null;
    const doc = ctx.documents?.[c.url] ?? null;
    const status = page?.status ?? doc?.status;
    const blocked = page?.blocked || doc?.blocked;
    // A link to an official service listed for this item (Ofsted, benchmarking, performance tables) is the evidence itself.
    if (listedGov(c, item) && (status === undefined || blocked)) {
      hits.push({ c, confidence: 'high', phrase: c.label, title: c.label, page: null, doc: null });
      continue;
    }
    if (status === undefined) {
      if (c.score >= 2) undetermined.push({ url: c.url, why: 'Not opened (we reached the limit on documents for one check)' });
      continue;
    }
    if (blocked) {
      // A file we could not open whose own name says it is something else cannot make the item "could not check"
      // (19 Dec 2026, A/B hand check): only a link that names the item, or a bare "Download", counts.
      if (c.score < 2 && !GENERIC_LABEL.test(c.label.trim())) {
        rejected.push({ url: c.url, why: `Could not open it, and its name does not suggest ${item.title}: "${c.label.slice(0, 60)}"` });
        continue;
      }
      undetermined.push({ url: c.url, why: doc?.robots ? `robots.txt for ${hostKey(c.url)} does not allow us to open it` : 'The site refused the request' });
      continue;
    }
    if (status === 0 || status >= 400) {
      broken.push({ url: c.url, status });
      continue;
    }
    // A link to a PDF or Word file that answers with a web page: a download plugin, a login or a bot check.
    if (!page && doc?.kind === 'html' && isDocument(c.url) && c.score >= 2) {
      const t = doc.matches?.[item.id];
      if (!t) {
        undetermined.push({ url: c.url, why: 'The link to the file returned a web page instead of the file' });
        continue;
      }
    }
    const isHtmlPage = !!page && page.isHtml;
    const text = isHtmlPage ? page.mainText || page.text : doc?.text ?? '';
    const length = isHtmlPage ? (page.mainText || page.text).length : doc?.textLength ?? 0;
    const title = (isHtmlPage ? page.title : doc?.title) ?? c.label;
    if (c.foundOn === 'trust' && PER_SCHOOL_ON_TRUST.has(item.id) && otherSchoolsFile(ctx, `${(isHtmlPage ? page.title : doc?.title) ?? ''} ${c.label}`, c.url)) {
      rejected.push({ url: c.url, why: `Another school's: "${((isHtmlPage ? page.title : doc?.title) || c.label).slice(0, 60)}"` });
      continue;
    }
    if (doc?.negated?.includes(item.id) || (isHtmlPage && negated(item, page.title ?? '', page.h1[0] ?? ''))) {
      rejected.push({ url: c.url, why: `Not this item: "${title}"` });
      continue;
    }
    const where = c.foundOn;

    if (item.id === 'senco') {
      const s = isHtmlPage ? sencoIn(text) : doc?.senco ?? null;
      if (s?.state === 'named') hits.push({ c, confidence: 'high', phrase: s.snippet.slice(0, 160), title, page: isHtmlPage ? page : null, doc: isHtmlPage ? null : doc });
      else if (s?.state === 'contact') hits.push({ c, confidence: 'medium', phrase: s.snippet.slice(0, 160), title, page: isHtmlPage ? page : null, doc: isHtmlPage ? null : doc, partial: 'Contact details for SEND are given, but no person is named.' });
      else if (isHtmlPage ? page.thin : length < READABLE) undetermined.push({ url: c.url, why: 'Text could not be read' });
      else rejected.push({ url: c.url, why: 'No SENCO named' });
      continue;
    }

    if (!item.content?.length) {
      // Items that are a link to an official service, such as the benchmarking website.
      if (where === 'gov' || c.score >= 2) hits.push({ c, confidence: where === 'gov' ? 'high' : 'medium', phrase: c.label, title, page: isHtmlPage ? page : null, doc: isHtmlPage ? null : doc });
      continue;
    }

    const phrase = isHtmlPage ? contentMatch(item, text) : doc?.matches?.[item.id] ?? null;
    if (phrase) {
      const one = item.wholeSchool ? oneSubject(`${c.label} ${title} ${pathText(c.url)}`) : null;
      hits.push({
        c, confidence: c.score >= 2 || c.byText ? 'high' : 'medium', phrase, title, page: isHtmlPage ? page : null, doc: isHtmlPage ? null : doc,
        ...(one ? { partial: `This covers one subject (${one}) only. Publish the curriculum for every subject.` } : {})
      });
    } else if (where === 'gov' && item.linkHosts?.some((h) => hostOf(c.url).endsWith(h))) {
      hits.push({ c, confidence: 'high', phrase: c.label, title, page: null, doc });
    } else if (isHtmlPage ? page.thin : length < READABLE) {
      // A scanned PDF or a page built by script: the title is all we have.
      if (c.score >= 2) hits.push({ c, confidence: 'low', phrase: '', title, page: isHtmlPage ? page : null, doc: isHtmlPage ? null : doc });
      else undetermined.push({ url: c.url, why: 'Text could not be read' });
    } else if (c.score >= 2 && c.foundOn !== 'gov') {
      // Its link or title names the item, but the text we read does not show it. Not proof it is missing: say so.
      undetermined.push({ url: c.url, why: `Named "${(c.label || title).slice(0, 60)}" but the text we read does not show it` });
    } else {
      rejected.push({ url: c.url, why: `Text does not match ${item.title}` });
    }
  }

  // Low confidence (title only, text unreadable) is not enough to call it found.
  const strong = hits.filter((h) => h.confidence !== 'low');
  const best = strong.sort(
    (a, b) =>
      Number(!!a.partial) - Number(!!b.partial) ||
      RANK[b.confidence] - RANK[a.confidence] ||
      b.c.score - a.c.score ||
      PLACE[a.c.foundOn] - PLACE[b.c.foundOn] ||
      Number(!!a.page) - Number(!!b.page) ||
      yearOf(b.c.url) - yearOf(a.c.url) ||
      (a.c.url < b.c.url ? -1 : 1)
  )[0];
  for (const h of hits.filter((x) => x.confidence === 'low')) undetermined.push({ url: h.c.url, why: 'Title matches but the text could not be read' });

  const base = { broken, rejected: rejected.slice(0, 20), undetermined: undetermined.slice(0, 20) };
  if (best) {
    const isDoc = !best.page;
    return {
      outcome: best.partial ? 'partial' : 'found',
      found: true,
      confidence: best.confidence,
      url: best.c.url,
      foundOn: best.c.foundOn,
      title: best.title,
      phrase: best.phrase,
      kind: isDoc ? 'document' : 'page',
      page: best.page,
      doc: best.doc,
      linkText: best.c.label,
      docUrls: isDoc ? [best.c.url] : [],
      ...(best.partial ? { partialNote: best.partial } : {}),
      ...base
    };
  }
  const none = { found: false, confidence: null, foundOn: null, title: '', kind: 'none' as const, page: null, doc: null, linkText: '', docUrls: [] };
  const siteWhy = undetermined.length
    ? ''
    : mostlyBlocked(ctx) || hubBlocked(ctx)
      ? 'The site refused many of our requests'
      : mostlyUnread(ctx)
        ? 'Most pages are built by script and could not be read'
        : notTheSchool(ctx) || landingOnly(ctx) || trustFront(ctx)
          ? "The address leads to a landing page or another organisation's website, not the school's own site"
          : '';
  if (undetermined.length || siteWhy) {
    return { outcome: 'not_determined', url: '', phrase: '', ...none, ...base, undetermined: undetermined.length ? base.undetermined : [{ url: ctx.school.url, why: siteWhy }] };
  }
  // The trust's website refused every request: a trust-level item may well be there, so we could not check it.
  const trustTried = ctx.pages.filter((p) => p.slot === 'trust');
  if (TRUST_ITEMS.has(item.id) && trustTried.length && trustTried.every((p) => p.blocked)) {
    return { outcome: 'not_determined', url: '', phrase: '', ...none, ...base, undetermined: [{ url: trustTried[0].url, why: 'The trust website refused the request, so it could not be checked' }, ...base.undetermined] };
  }
  // The school says it is on the trust's website, and we did not find it there: we could not check, not missing.
  const pointer = trustPointer(ctx, item);
  if (pointer) {
    const read = ctx.pages.some((p) => p.slot === 'trust' && !p.blocked && p.isHtml && p.status >= 200 && p.status < 300);
    const why = read ? 'The school says it is on the trust website, and we did not find it in the trust pages we read' : 'The school says it is on the trust website, which we could not find or read';
    return { outcome: 'not_determined', url: '', phrase: pointer.phrase, ...none, ...base, undetermined: [{ url: pointer.url, why }, ...base.undetermined] };
  }
  // Named in a list with no link: reported apart from "not found", since a reader can see it exists but cannot open it.
  const listed = listedOnly(ctx, item);
  if (listed) return { outcome: 'listed', url: listed.url, phrase: listed.line, ...none, ...base };
  return { outcome: 'not_found', url: '', phrase: '', ...none, ...base };
}

/** Kept for callers that look at links on their own. */
export const linkMatches = (item: AuditItem, l: LinkInfo): boolean => compile(item.keywords).test(l.text) || compile(item.keywords).test(pathText(l.href));
