import type { AuditItem, Check, CheckContext, CheckResult } from '../../types';
import { fail, na, pass, warn } from '../helpers';
import { assessFreshness } from './freshness';
import { basisFor } from './dfe';
import { appliesTo, findEvidence } from './matcher';

const mostlyBlocked = (ctx: CheckContext): boolean => {
  const blocked = ctx.pages.filter((p) => p.blocked).length;
  return blocked > 0 && blocked / Math.max(ctx.pages.length, 1) > 0.2;
};

function published(item: AuditItem, ctx: CheckContext): CheckResult {
  if (!appliesTo(item, ctx.school.phase, ctx.school.sector)) return na('Does not apply to this kind of school.');
  const e = findEvidence(ctx, item);
  if (!e.found && mostlyBlocked(ctx)) return na(`${item.title} was not found, but the site blocked many pages, so it may exist.`);
  if (!e.found) {
    // A "should" in DfE guidance, or a duty that only some schools have, is worth doing but is not a legal gap.
    if (item.dfe?.condition) return warn(`${item.title} was not found. ${item.dfe.condition}.`, item.fix);
    if (basisFor(item, ctx.school.sector) === 'should') return warn(`${item.title} was not found. DfE guidance says schools should publish it.`, item.fix);
    return fail(`${item.title} was not found.`, item.fix);
  }
  if (e.blocked) return na(`The site blocked the request, so ${item.title} could not be confirmed.`, [{ url: e.url, note: 'Blocked' }]);
  if (e.broken !== null) return fail(`The link to ${item.title} is broken (status ${e.broken || 'no reply'}).`, `Repair the link or republish the document. ${item.fix}`, [{ url: e.url, note: `Status ${e.broken || 'no reply'}` }]);
  const docBad = e.docUrls.map((u) => ctx.documents[u]).filter((d) => d && !d.blocked && (d.status === 0 || d.status >= 400));
  // Fail only when no linked document opens. A dead extra copy elsewhere is reported by the broken links check.
  if (docBad.length && docBad.length === e.docUrls.length) {
    return fail(`A document for ${item.title} does not open.`, `Re-upload the document and update the link. ${item.fix}`, docBad.map((d) => ({ url: d.url, note: `Status ${d.status || 'no reply'}` })));
  }
  return { status: 'pass', summary: `Found at ${e.url}`, urls: [{ url: e.url }] };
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
  if (item.maxAgeMonths === null) return na('No review period applies.');
  const e = findEvidence(ctx, item);
  if (!e.found || e.broken !== null) return na('Not found, so not assessed.');
  if (e.blocked) return na('Blocked by the site, so not assessed.');
  const bulk = bulkModifiedDays(ctx);
  const docs = e.docUrls
    .map((u) => ctx.documents[u])
    .filter((d) => d && d.status >= 200 && d.status < 300)
    .map((d) => (d.lastModified && bulk.has(new Date(d.lastModified).toISOString().slice(0, 10)) ? { ...d, lastModified: null } : d));
  const names = [e.url, e.linkText, ...e.docUrls];
  const f = assessFreshness({ maxAgeMonths: item.maxAgeMonths, text: e.page?.mainText ?? e.page?.text ?? '', docs, names, now: ctx.now });
  const urls = [{ url: e.docUrls[0] ?? e.url, note: f.reason }];
  if (f.state === 'stale') return fail(`${item.title} is out of date. ${f.reason}`, `Review and republish. ${item.fix}`, urls);
  if (f.state === 'unknown') return warn(`${item.title} has no readable date. ${f.reason}`, 'Add the review date and the next review date to the document or the page.', urls);
  return pass(f.reason);
}

export function contentChecks(items: AuditItem[]): Check[] {
  return items.flatMap((item) => [
    { id: `audit.${item.id}`, module: 'audit', category: 'statutory', title: item.title, severity: item.severity, run: (ctx) => published(item, ctx) } as Check,
    { id: `audit.${item.id}.current`, module: 'audit', category: 'documents', title: `${item.title}: up to date`, severity: item.severity === 'critical' ? 'high' : item.severity, run: (ctx) => current(item, ctx) } as Check
  ]);
}
