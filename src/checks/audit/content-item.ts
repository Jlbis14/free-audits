import type { AuditItem, Check, CheckContext, CheckResult, UrlNote } from '../../types';
import { fail, na, warn } from '../helpers';
import { assessFreshness } from './freshness';
import { basisFor } from './dfe';
import { appliesTo, findEvidence, inSeparateTrust, type Evidence } from './matcher';

/** Version 5: deeper policy pages, "listed but not linked", and "see the trust website" read as a pointer. Version 4: follow-up pages on the school site, pages on the trust website, script-built pages and the hand-check fixes. Version 3: documents one click further (trust policy lists, wrapper pages) are followed; exam versions ruled out. Version 2: every candidate is opened and its text must match (brief P0.4); three outcomes; no default dates (P0.5). */
export const STATUTORY_VERSION = 21;

const where = (e: Evidence): string => (e.foundOn === 'trust' ? ' on the trust website' : e.foundOn === 'la' ? ' on the local authority website' : e.foundOn === 'gov' ? ' on GOV.UK' : '');

function evidenceOf(e: Evidence): Record<string, unknown> {
  return {
    outcome: e.outcome,
    url: e.url || undefined,
    title: e.title || undefined,
    phrase: e.phrase || undefined,
    kind: e.kind,
    broken: e.broken.length ? e.broken : undefined,
    rejected: e.rejected.length ? e.rejected : undefined,
    undetermined: e.undetermined.length ? e.undetermined : undefined
  };
}

// Schools whose pupils never reach the year an item is about, known from the school's name (19 Dec 2026 training):
// a nursery school has no phonics screening, RE, KS2 results or PE premium; an infant or first school has no Year 6.
const NURSERY_SCHOOL = /\bnursery school\b/i;
const NO_YEAR_6 = /\b(infants?|first) (school|academy)\b|\bnursery school\b/i;
const NURSERY_NA = new Set(['phonics', 're-withdrawal', 'music-plan', 'swimming', 'performance', 'sports-premium', 'rse', 'ks4-courses', 'careers', 'provider-access']);
const YEAR_6_NA = new Set(['swimming', 'performance']);
// A 16 to 19 academy or free school is not an "academy school": no RSE, RE withdrawal, SEN information report, music
// plan, school-day hours, phonics, key stage 4 or primary PE duties (19 Dec 2026 training, wave 2).
const SIXTEEN_19 = /\b16 ?(to|-) ?19\b/i;
const SIXTEEN_19_NA = new Set(['rse', 're-withdrawal', 'send', 'senco', 'music-plan', 'opening-hours', 'phonics', 'ks4-courses', 'swimming', 'sports-premium']);
export function notForThisSchool(item: AuditItem, school: { name?: string; type?: string } | string | undefined): boolean {
  const n = typeof school === 'string' ? school : school?.name ?? '';
  const type = typeof school === 'string' ? '' : school?.type ?? '';
  const nursery = NURSERY_SCHOOL.test(n) || /nursery school/i.test(type);
  return (nursery && NURSERY_NA.has(item.id)) || ((nursery || NO_YEAR_6.test(n)) && YEAR_6_NA.has(item.id)) || (SIXTEEN_19.test(type) && SIXTEEN_19_NA.has(item.id));
}

function published(item: AuditItem, ctx: CheckContext): CheckResult {
  if (!appliesTo(item, ctx.school.phase, ctx.school.sector)) return na('Does not apply to this kind of school.');
  if (notForThisSchool(item, ctx.school)) return na('Does not apply to this kind of school.');
  const e = findEvidence(ctx, item);
  const evidence = evidenceOf(e);
  const meta = { outcome: e.outcome, evidence, ...(e.confidence ? { confidence: e.confidence } : {}), ...(e.foundOn ? { found_on: e.foundOn } : {}) };
  const brokenNotes: UrlNote[] = e.broken.map((b) => ({ url: b.url, note: `Broken link (status ${b.status || 'no reply'})` }));

  if (e.outcome === 'found') {
    const extra = e.broken.length ? ` ${e.broken.length === 1 ? 'One other link to it is' : `${e.broken.length} other links to it are`} broken.` : '';
    return { status: 'pass', summary: `Found${where(e)}: "${e.title || e.linkText || e.url}".${extra}`, urls: [{ url: e.url, note: e.phrase ? `Matched "${e.phrase.slice(0, 80)}"` : undefined }, ...brokenNotes], ...meta };
  }
  if (e.outcome === 'partial') {
    return { status: 'warn', summary: `${item.title}: only partly published. ${e.partialNote ?? ''}`.trim(), fix: item.fix, urls: [{ url: e.url, note: e.phrase.slice(0, 120) }], ...meta };
  }
  if (e.outcome === 'not_determined') {
    // Never reported as missing: the site or the file stopped us from looking.
    const why = e.undetermined[0]?.why ?? 'The site blocked many pages';
    return { status: 'na', summary: `${item.title} could not be checked. ${why}.`, urls: e.undetermined.slice(0, 5).map((u) => ({ url: u.url, note: u.why })), ...meta };
  }
  if (e.outcome === 'listed') {
    // Named in a list on the site, but with no link: a reader knows it exists but cannot open it.
    return { ...warn(`${item.title} is named on the website ("${e.phrase.slice(0, 80)}") but not linked, so it cannot be opened.`, `Link the document where it is named. ${item.fix}`, [{ url: e.url, note: `Named here with no link: "${e.phrase.slice(0, 80)}"` }]), ...meta };
  }
  // Not found.
  const lead = e.broken.length ? `${item.title} was not found: the only link to it is broken.` : `${item.title} was not found.`;
  const fixText = e.broken.length ? `Repair the link or republish the document. ${item.fix}` : item.fix;
  // In a multi-academy trust the trust publishes this on its own website: missing there is the trust's gap, not the school's.
  if (item.trustDuty && inSeparateTrust(ctx.school)) {
    const read = ctx.pages.some((p) => p.slot === 'trust' && !p.blocked && p.isHtml && p.status >= 200 && p.status < 300);
    const seen = read ? 'It was not found on the trust website pages we read.' : 'We could not find or read the trust website.';
    return { status: 'na', summary: `${item.title}: the trust publishes this on its own website, not the school. ${seen}`, fix: `Check the trust website. ${item.fix}`, urls: brokenNotes, ...meta, evidence: { ...evidence, duty: 'trust' } };
  }
  // A "should" in DfE guidance, or a duty that only some schools have, is worth doing but is not a legal gap.
  if (item.dfe?.condition) return { ...warn(`${lead} ${item.dfe.condition}.`, fixText, brokenNotes), ...meta };
  if (basisFor(item, ctx.school.sector) === 'should') return { ...warn(`${lead} DfE guidance says schools should publish it.`, fixText, brokenNotes), ...meta };
  return { ...fail(lead, fixText, brokenNotes), ...meta };
}

const bulkDays = new WeakMap<object, Set<string>>();

/** Days on which three or more documents were all "modified": a bulk upload or server change, not a review. */
function bulkModifiedDays(ctx: CheckContext): Set<string> {
  const known = bulkDays.get(ctx);
  if (known) return known;
  const counts = new Map<string, number>();
  for (const d of Object.values(ctx.documents)) {
    const t = d.lastModified ? new Date(d.lastModified) : null;
    if (t && !Number.isNaN(t.getTime())) counts.set(t.toISOString().slice(0, 10), (counts.get(t.toISOString().slice(0, 10)) ?? 0) + 1);
  }
  const days = new Set([...counts].filter(([, n]) => n >= 3).map(([day]) => day));
  bulkDays.set(ctx, days);
  return days;
}

function current(item: AuditItem, ctx: CheckContext): CheckResult {
  if (!appliesTo(item, ctx.school.phase, ctx.school.sector)) return na('Does not apply to this kind of school.');
  if (notForThisSchool(item, ctx.school)) return na('Does not apply to this kind of school.');
  if (item.maxAgeMonths === null) return na('No review period applies.');
  const e = findEvidence(ctx, item);
  if (e.outcome === 'not_found' || e.outcome === 'listed') return na('Not found, so not assessed.');
  if (e.outcome === 'not_determined') return na('Could not be checked, so not assessed.');
  const bulk = bulkModifiedDays(ctx);
  // Only the matched page or document is dated: another candidate's date says nothing about this one.
  const docs = e.doc && e.doc.status >= 200 && e.doc.status < 300 ? [e.doc.lastModified && bulk.has(new Date(e.doc.lastModified).toISOString().slice(0, 10)) ? { ...e.doc, lastModified: null } : e.doc] : [];
  const names = [e.url, e.linkText, e.title];
  const f = assessFreshness({ maxAgeMonths: item.maxAgeMonths, text: e.page?.mainText ?? e.page?.text ?? '', docs, names, now: ctx.now });
  const urls = [{ url: e.url, note: f.reason }];
  const meta = { evidence: { date_source: f.source, date: f.date ? f.date.toISOString().slice(0, 10) : null, url: e.url }, ...(e.foundOn ? { found_on: e.foundOn } : {}) };
  if (f.state === 'stale') return { ...fail(`${item.title} is published but out of date. ${f.reason}`, `Review and republish. ${item.fix}`, urls), ...meta };
  // No date we could read is not the same as out of date: reported, never counted against the school.
  if (f.state === 'unknown') return { status: 'na', summary: `${item.title}: date unknown. We could not read a date, so we cannot say whether it is out of date.`, fix: 'Adding a review date and a next review date to the document helps readers.', urls, ...meta };
  return { status: 'pass', summary: f.reason, urls, ...meta };
}

/** Links to policies and statutory pages that do not open, reported once, separately from whether each item was found. */
export const brokenPolicyLinks = (items: AuditItem[]): Check => ({
  id: 'audit.broken-policy-links',
  module: 'audit',
  category: 'documents',
  title: 'Broken links to policies',
  severity: 'medium',
  version: 1,
  run: (ctx) => {
    const seen = new Map<string, UrlNote>();
    for (const item of items) {
      if (!appliesTo(item, ctx.school.phase, ctx.school.sector)) continue;
      for (const b of findEvidence(ctx, item).broken) if (!seen.has(b.url)) seen.set(b.url, { url: b.url, note: `${item.title}: status ${b.status || 'no reply'}` });
    }
    const list = [...seen.values()].sort((a, b) => (a.url < b.url ? -1 : 1));
    if (!list.length) return { status: 'pass', summary: 'Every link to a policy or statutory page opens.' };
    return warn(`${list.length} link${list.length === 1 ? '' : 's'} to policies or statutory pages do${list.length === 1 ? 'es' : ''} not open.`, 'Update or remove each link listed.', list);
  }
});

export function contentChecks(items: AuditItem[]): Check[] {
  return items.flatMap((item) => [
    { id: `audit.${item.id}`, module: 'audit', category: 'statutory', title: item.title, severity: item.severity, version: STATUTORY_VERSION, run: (ctx) => published(item, ctx) } as Check,
    { id: `audit.${item.id}.current`, module: 'audit', category: 'documents', title: `${item.title}: up to date`, severity: item.severity === 'critical' ? 'high' : item.severity, version: STATUTORY_VERSION, run: (ctx) => current(item, ctx) } as Check
  ]);
}
