// What the DfE says a school must or should publish online, and a list of what a site has and what it is missing.
import type { AuditItem, Basis, CheckResult, Phase, Sector, UrlNote } from '../../types';
import { appliesTo } from './matcher';

export const DFE_CHECKED = '2026-12-13';

/** Where each duty comes from. 'publish' means the DfE "what schools must publish online" page for the school's type. */
export const DFE_SOURCES: Record<string, { label: string; url: string }> = {
  maintained: { label: 'DfE: What maintained schools must or should publish online', url: 'https://www.gov.uk/guidance/what-maintained-schools-must-publish-online' },
  academy: { label: 'DfE: What academies, free schools and colleges must or should publish online', url: 'https://www.gov.uk/guidance/what-academies-free-schools-and-colleges-should-publish-online' },
  rse: { label: 'DfE: Relationships and sex education statutory guidance', url: 'https://www.gov.uk/government/publications/relationships-education-relationships-and-sex-education-rse-and-health-education' },
  uniform: { label: 'DfE: Cost of school uniforms statutory guidance', url: 'https://www.gov.uk/government/publications/cost-of-school-uniforms' },
  allergy: { label: "DfE: Allergy safety in schools (Children's Wellbeing and Schools Act 2026)", url: 'https://www.gov.uk/government/publications/allergy-safety-in-schools' },
  attendance: { label: 'DfE: Working together to improve school attendance', url: 'https://www.gov.uk/government/publications/working-together-to-improve-school-attendance' },
  kcsie: { label: 'DfE: Keeping children safe in education', url: 'https://www.gov.uk/government/publications/keeping-children-safe-in-education--2' },
  gdpr: { label: 'UK GDPR: the right to be informed (ICO)', url: 'https://ico.org.uk/for-organisations/uk-gdpr-guidance-and-resources/individual-rights/the-right-to-be-informed/' }
};

/** Contact details are checked by their own check, not by an item in audit-items.json. */
export const CONTACT_ITEM: AuditItem = {
  id: 'contact-details',
  title: 'Contact details',
  severity: 'critical',
  keywords: [],
  maxAgeMonths: null,
  dfe: { maintained: 'must', academy: 'should' },
  fix: 'Publish the postal address, telephone number and the name of the person who deals with queries from parents and the public.'
};

/** 'must' beats 'should'. When the type of school is not known, the stricter duty is shown. */
export function basisFor(item: AuditItem, sector: Sector = 'all'): Basis | null {
  if (!item.dfe) return null;
  const { maintained, academy } = item.dfe;
  if (sector === 'maintained') return maintained ?? null;
  if (sector === 'academy') return academy ?? null;
  return maintained === 'must' || academy === 'must' ? 'must' : (maintained ?? academy ?? null);
}

export function sourceFor(item: AuditItem, sector: Sector = 'all'): { label: string; url: string } {
  const key = item.dfe?.source ?? (sector === 'academy' || (sector === 'all' && !item.dfe?.maintained) ? 'academy' : 'maintained');
  return DFE_SOURCES[key] ?? DFE_SOURCES.maintained;
}

/** 'listed': named on a page (a policy list) with no link to open, so not published. 'unsure': we could not tell. */
export type DfeState = 'found' | 'missing' | 'broken' | 'listed' | 'unsure';

export interface DfeRow {
  id: string;
  title: string;
  basis: Basis;
  state: DfeState;
  /** Where it was found, or the broken link. */
  url: string | null;
  summary: string;
  fix: string;
  /** For example "Only if you employ 250 or more people". */
  condition?: string;
  /** For 'unsure': why we could not tell, in plain English. */
  why?: string;
  /** Found, but out of date or with no readable date. */
  current?: 'current' | 'stale' | 'unknown';
  source: { label: string; url: string };
}

export interface DfeChecklist {
  sector: Sector;
  checked: string;
  rows: DfeRow[];
  /**
   * missing: not found, broken links, or named with no link. unsure: could not be checked, never counted as missing
   * (handover, 16 Dec 2026). found + missing + unsure = rows.
   */
  counts: { found: number; missing: number; unsure: number; listed: number; must: { found: number; total: number }; should: { found: number; total: number } };
}

interface ResultLike extends CheckResult {
  checkId: string;
}

/** Why a row is 'unsure', from the first thing that stopped us. Never says "blocked" unless the site or robots.txt did. */
function unsureWhy(pub: ResultLike): string {
  if (pub.outcome === 'partial') {
    const note = /only partly published\.\s*(.+)$/.exec(pub.summary)?.[1];
    return note ? `We found part of it. ${note}` : 'We found it, but it looks incomplete, so check this one by hand.';
  }
  const first = ((pub.evidence as { undetermined?: { why: string }[] } | undefined)?.undetermined ?? [])[0]?.why ?? '';
  if (/trust website/i.test(first)) return "The school's website says this is on the trust's website, but we couldn't find it there, so check this one by hand.";
  if (/robots\.txt/i.test(first)) return "We found a likely link, but that website's robots.txt asks tools like ours not to open it, so check this one by hand.";
  if (/refused/i.test(first)) return 'We found a likely link, but the website refused to let us open it, so check this one by hand.';
  if (/built by script/i.test(first)) return "Most of this website's pages are built by script, which this check couldn't read, so check this one by hand.";
  if (/could not be read/i.test(first)) return "We found a likely document but couldn't read its text (it may be a scanned PDF), so check this one by hand.";
  if (/returned a web page/i.test(first)) return 'We found the link, but it opened a web page instead of the file, so check this one by hand.';
  if (/^Named/i.test(first)) return "We found a link that names it, but couldn't confirm it from the text, so check this one by hand.";
  if (/limit|cap/i.test(first)) return "We found a likely link but didn't get to open it in this check, so check this one by hand.";
  return 'The website blocked most of our requests, so check this one by hand.';
}

/** One row per DfE item that applies to the school, from the results of a run. */
export function dfeChecklist(results: ResultLike[], items: AuditItem[], school: { phase: Phase; sector?: Sector }): DfeChecklist {
  const sector = school.sector ?? 'all';
  const byId = new Map(results.map((r) => [r.checkId, r]));
  const rows: DfeRow[] = [];
  for (const item of [CONTACT_ITEM, ...items]) {
    const basis = basisFor(item, sector);
    if (!basis || !appliesTo(item, school.phase, sector)) continue;
    const pub = byId.get(`audit.${item.id}`);
    const undetermined = pub?.outcome === 'not_determined' || (pub?.status === 'na' && /blocked|could not be checked/i.test(pub.summary));
    if (!pub || (pub.status === 'na' && !undetermined)) continue;
    const cur = byId.get(`audit.${item.id}.current`);
    const urls: UrlNote[] = pub.urls ?? [];
    let state: DfeState = 'missing';
    if (pub.outcome === 'partial') state = 'unsure';
    else if (pub.outcome === 'listed') state = 'listed';
    else if (pub.status === 'pass' || (pub.status === 'warn' && urls.length && pub.outcome !== 'not_found') || (item.id === 'contact-details' && pub.status !== 'fail')) state = 'found';
    else if (pub.status === 'na') state = 'unsure';
    else if (pub.status === 'fail' && urls.length) state = 'broken';
    const why = state === 'unsure' ? unsureWhy(pub) : state === 'listed' ? "It's named on the website, but not linked, so parents can't open it." : undefined;
    const current = state !== 'found' || !cur || cur.status === 'na' ? undefined : cur.status === 'pass' ? 'current' : cur.status === 'fail' ? 'stale' : 'unknown';
    rows.push({
      id: item.id,
      title: item.title,
      basis,
      state,
      url: urls[0]?.url ?? null,
      summary: state === 'found' && cur && cur.status !== 'na' && cur.status !== 'pass' ? cur.summary : pub.summary,
      fix: item.fix,
      ...(item.dfe?.condition ? { condition: item.dfe.condition } : {}),
      ...(why ? { why } : {}),
      ...(current ? { current } : {}),
      source: sourceFor(item, sector)
    });
  }
  const tally = (b: Basis) => ({ found: rows.filter((r) => r.basis === b && r.state === 'found').length, total: rows.filter((r) => r.basis === b).length });
  return {
    sector,
    checked: DFE_CHECKED,
    rows,
    counts: {
      found: rows.filter((r) => r.state === 'found').length,
      missing: rows.filter((r) => r.state === 'missing' || r.state === 'broken' || r.state === 'listed').length,
      unsure: rows.filter((r) => r.state === 'unsure').length,
      listed: rows.filter((r) => r.state === 'listed').length, must: tally('must'), should: tally('should') }
  };
}
