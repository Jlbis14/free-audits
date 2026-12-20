// Regression tests from the national hand check (15 Dec 2026): 30 random statutory flags checked against live sites.
// 9 of 18 checkable "not found" flags were wrong. Each pattern below is one of them, made anonymous.
import { describe, expect, it } from 'vitest';
import { contentChecks } from '../../src/checks/audit/content-item';
import { auditItems } from '../../src/checks/registry';
import { livePages, allLivePages } from '../../src/checks/helpers';
import { deepFollowUps, schoolFollowUps, trustFollowUps, trustToRead } from '../../src/crawler/follow';
import type { CheckContext, DocMeta, PageData } from '../../src/types';
import { ctxOf, page, readDoc } from '../helpers';

const checks = contentChecks(auditItems);
const run = async (id: string, ctx: CheckContext) => checks.find((c) => c.id === id)!.run(ctx);
const S = 'https://school.example';
const T = 'https://trust.example';

const html = (title: string, body: string) => `<html><head><title>${title}</title></head><body><main><h1>${title}</h1>${body}</main></body></html>`;
const home = (links: [string, string][]) => page(html('Home', links.map(([h, t]) => `<a href="${h}">${t}</a>`).join(' ')), `${S}/`);
const withSlot = (p: PageData, slot: string): PageData => ({ ...p, slot });
const site = (pages: PageData[], docs: DocMeta[] = [], school: Partial<CheckContext['school']> = {}): CheckContext => {
  const c = ctxOf(pages, { documents: Object.fromEntries(docs.map((d) => [d.url, d])) });
  return { ...c, school: { ...c.school, ...school } };
};

describe('follow-up pages: items one click below a key page', () => {
  const about = withSlot(page(html('About us', '<a href="/about/document-library">Document library</a> <a href="/about/governors">Meet our governors</a> <a href="/news/2026/sports-day">Sports day</a> <a href="/curriculum/religious-education">Religious Education</a>'), `${S}/about`), 'about');
  const picks = schoolFollowUps([home([['/about', 'About us']]), about], auditItems, { phase: 'primary', sector: 'academy' }, S);

  it('reads a document library, a governors page and the RE page, but not news', () => {
    expect(picks).toContain(`${S}/about/document-library`);
    expect(picks).toContain(`${S}/about/governors`);
    expect(picks).toContain(`${S}/curriculum/religious-education`);
    expect(picks.some((u) => u.includes('/news/'))).toBe(false);
  });

  it('puts a document library before links that name one item (round 10 hand check)', () => {
    expect(picks.indexOf(`${S}/about/document-library`)).toBeLessThan(picks.indexOf(`${S}/curriculum/religious-education`));
  });

  it('keeps follow-up pages out of page-level measures', () => {
    const f = withSlot(page(html('Governors', ''), `${S}/about/governors`), 'follow');
    const ctx = site([home([]), f]);
    expect(livePages(ctx).map((p) => p.url)).not.toContain(f.url);
    expect(allLivePages(ctx).map((p) => p.url)).toContain(f.url);
  });
});

describe('the nine wrong "not found" flags', () => {
  it('accessibility plan linked as "Accessibility plan (PDF)" from a document library', async () => {
    const lib = withSlot(page(html('Document library', `<a href="${S}/uploads/plan-26-27.pdf">Accessibility plan (PDF)</a>`), `${S}/about/document-library`), 'follow');
    const doc = readDoc(`${S}/uploads/plan-26-27.pdf`, 'Accessibility plan 2026-27. How we increase access to the curriculum and improve the physical environment for disabled pupils.');
    expect((await run('audit.accessibility-plan', site([home([]), lib], [doc]))).outcome).toBe('found');
  });

  it('declarations of interest listed on the governors page', async () => {
    const gov = withSlot(page(html('Meet our local governors', '<p>Mrs A Smith, Chair. Term of office 2023-2027. Declaration of Interests: None.</p><p>Mr B Jones, co-opted governor. Declaration of Interests: Director, local company.</p>'), `${S}/governors`), 'follow');
    expect((await run('audit.interests', site([home([]), gov], [], { sector: 'maintained' }))).outcome).toBe('found');
  });

  it('executive pay over £100k on the trust website counts, as found on the trust site', async () => {
    const h = page(html('Home', `<a href="${T}/">Part of the Example Learning Trust</a>`), `${S}/`);
    const pay = withSlot(page(html('Executive pay', '<p>Number of employees paid over £100,000: £100,000 to £110,000: 1.</p>'), `${T}/executive-pay`), 'trust');
    const r = await run('audit.high-earners', site([withSlot(h, 'home'), pay], [], { sector: 'academy' }));
    expect(r.outcome).toBe('found');
    expect(r.found_on).toBe('trust');
  });

  it('right to withdraw stated on the RE page', async () => {
    const re = withSlot(page(html('Religious Education', '<p>Please note: parents and carers have the right to withdraw their child from all or part of Religious Education.</p>'), `${S}/religious-education`), 'follow');
    expect((await run('audit.re-withdrawal', site([home([]), re], [], { sector: 'maintained', phase: 'primary' }))).outcome).toBe('found');
  });

  it('right to withdraw from sex education alone is not RE withdrawal', async () => {
    const rse = withSlot(page(html('RSE', '<p>Parents have the right to withdraw their child from sex education.</p>'), `${S}/rse`), 'follow');
    expect((await run('audit.re-withdrawal', site([home([]), rse], [], { sector: 'maintained', phase: 'primary' }))).outcome).not.toBe('found');
  });

  it('whistleblowing policy titled "Confidential reporting"', async () => {
    const pol = withSlot(page(html('Policies', `<a href="${S}/docs/confidential-reporting.pdf">Confidential Reporting Policy</a>`), `${S}/policies`), 'policies');
    const doc = readDoc(`${S}/docs/confidential-reporting.pdf`, 'Confidential reporting (whistleblowing) policy. How staff can raise concerns and make a protected disclosure.');
    expect((await run('audit.whistleblowing', site([home([]), pol], [doc], { sector: 'academy' }))).outcome).toBe('found');
  });

  it('swimming figures inside the PE and sport premium report', async () => {
    const pe = withSlot(page(html('PE and Sport Premium', `<a href="${S}/docs/sport-premium-2025-26.pdf">Sports Premium Report 2025-26</a>`), `${S}/pe-and-sport-premium`), 'sports-premium');
    const doc = readDoc(`${S}/docs/sport-premium-2025-26.pdf`, 'PE and sport premium 2025-26. Swimming: 78% of year 6 can swim competently over 25 metres; 70% can perform safe self-rescue.');
    expect((await run('audit.swimming', site([home([]), pe], [doc], { phase: 'primary' }))).outcome).toBe('found');
  });
});

describe('trust follow-ups', () => {
  it("reads the trust's home page, then its trust-level pages", () => {
    const h = withSlot(page(html('Home', `<a href="${T}/">Example Learning Trust</a>`), `${S}/`), 'home');
    expect(trustFollowUps([h], auditItems, { phase: 'primary', sector: 'academy' }, ['trust.example'])).toEqual([`${T}/`]);
    const th = withSlot(page(html('Example Learning Trust', `<a href="${T}/executive-pay">Executive pay</a> <a href="${T}/news/fun-run">Fun run</a> <a href="${T}/governance">Governance</a>`), `${T}/`), 'trust');
    const next = trustFollowUps([h, th], auditItems, { phase: 'primary', sector: 'academy' }, ['trust.example']);
    expect(next.slice(0, 2)).toContain(`${T}/executive-pay`);
    expect(next).toContain(`${T}/governance`);
    expect(next.some((u) => u.includes('fun-run'))).toBe(false);
  });
});

describe('second round of fixes', () => {
  it('reads a short /news/ address that is a real page, but not a dated story', () => {
    const h = withSlot(page(html('Home', '<a href="/news/send">SEND</a> <a href="/news/2026/10/accessibility-plan-update">Accessibility plan update</a>'), `${S}/`), 'home');
    const picks = schoolFollowUps([h], auditItems, { phase: 'primary', sector: 'academy' }, S);
    expect(picks).toContain(`${S}/news/send`);
    expect(picks.some((u) => u.includes('/2026/'))).toBe(false);
  });

  it('credits executive pay files the school links to by name on another host', async () => {
    const pay = withSlot(page(html('Executive pay', '<p>Our reports are below.</p><a href="https://files.example-lrng.com/attachments/download.asp?file=365&type=pdf">Executive pay report 2024-25</a>'), `${S}/executive-pay`), 'follow');
    const url = 'https://files.example-lrng.com/attachments/download.asp?file=365&type=pdf';
    const r = await run('audit.high-earners', site([home([]), pay], [readDoc(url, 'Employees paid over £100,000: £100,000 to £110,000: 1')], { sector: 'academy' }));
    expect(r.outcome).toBe('found');
    expect(r.found_on).toBe('other');
  });

  it('recognises a trust whose name runs together in the host', async () => {
    const h = withSlot(page(html('Home', '<a href="https://www.greatexampletrust.co.uk/">Our trust</a>'), `${S}/`), 'home');
    const acc = withSlot(page(html('Annual report and accounts', '<p>Trustees report and audited financial statements: balance sheet, income and expenditure.</p>'), 'https://www.greatexampletrust.co.uk/annual-report-and-accounts'), 'trust');
    const r = await run('audit.finance', site([h, acc], [], { sector: 'academy' }));
    expect(r.outcome).toBe('found');
    expect(r.found_on).toBe('trust');
  });
});


describe('third round: no new false "found", honest "could not check"', () => {
  it('a charging policy that mentions swimming lessons is not the year 6 swimming figures', async () => {
    const pe = withSlot(page(html('PE and Sport Premium', `<a href="${S}/docs/charging.pdf">Charging policy</a> <a href="${S}/docs/pe-premium.pdf">PE and sport premium</a>`), `${S}/pe-and-sport-premium`), 'sports-premium');
    const doc = readDoc(`${S}/docs/pe-premium.pdf`, 'PE and sport premium. Voluntary contributions may be asked for the cost of travel to swimming lessons. 100% of the grant was spent.');
    expect((await run('audit.swimming', site([home([]), pe], [doc], { phase: 'primary' }))).outcome).not.toBe('found');
  });

  it('reads only the trust named in GIAS, not a sports charity', () => {
    const h = withSlot(page(html('Home', '<a href="https://www.youthsporttrust.org/">Youth Sport Trust</a> <a href="https://brightpathtrust.co.uk/">Our trust</a>'), `${S}/`), 'home');
    expect(trustToRead(['brightpathtrust.co.uk', 'youthsporttrust.org'], [h], 'The Bright Path Trust')).toEqual(['brightpathtrust.co.uk']);
    expect(trustToRead(['brightpathtrust.co.uk', 'youthsporttrust.org'], [h], '')).toEqual(['brightpathtrust.co.uk']);
  });

  it('a site whose pages build by script and could not be read is "could not check", not "missing"', async () => {
    const shell = (u: string, slot: string) => withSlot(page('<html><head><title>App</title><script src="/app.js"></script></head><body><app-root></app-root></body></html>', u), slot);
    const ctx = site([shell(`${S}/`, 'home'), shell(`${S}/policies`, 'policies'), shell(`${S}/send`, 'send')], [], { sector: 'maintained' });
    expect((await run('audit.accessibility-plan', ctx)).outcome).toBe('not_determined');
  });
});

describe('hosts found by the independent sample test', () => {
  it.each(['media.exampletrust.cloud', 'brookfed.com', 'cdn.prod.website-files.com'])('credits a policy on %s', async (host) => {
    const url = `https://${host}/docs/behaviour-policy.pdf`;
    const pol = withSlot(page(html('Policies', `<a href="${url}">Behaviour Policy</a>`), `${S}/policies`), 'policies');
    const doc = readDoc(url, 'Behaviour policy. Our rewards and sanctions, how we promote good behaviour and respond to poor behaviour, and our approach to exclusions and suspensions.');
    const r = await run('audit.behaviour', site([home([]), pol], [doc]));
    expect(r.outcome).toBe('found');
  });
});

// Round 1 (16 Dec 2026): 50 unseen sites, 16 of 32 checkable "not found" flags wrong. Patterns below, made anonymous.
describe('round 1 hand check patterns', () => {
  it('reads "£100,000" in a page of financial information', async () => {
    const fin = withSlot(page(html('Financial Information', '<p>Number of school employees that have a gross annual salary of £100,000 or more in increments of £10,000 = 0</p>'), `${S}/financial-information`), 'follow');
    const r = await run('audit.high-earners', site([home([['/financial-information', 'Financial Information']]), fin], [], { sector: 'maintained' }));
    expect(r.status).toBe('pass');
  });

  it('keeps a heading and the paragraph under it as separate words', async () => {
    const { parsePage } = await import('../../src/crawler/parse');
    const p = parsePage('<html><body><main><h3>Remote Education Offer</h3><p>Our school provides work online.</p></main></body></html>', `${S}/parents`);
    expect(p.mainText).toContain('Remote Education Offer Our school');
  });

  it('uses pages on a site that marks every page noindex', async () => {
    const noindex = (h: string, u: string): PageData => ({ ...page(h, u), robotsMeta: 'noindex, nofollow' });
    const pol = noindex(html('Policies', '<a href="/uniform">Uniform</a>'), `${S}/policies`);
    const uni = noindex(html('Uniform', '<p>Our uniform is a navy sweatshirt, grey trousers or skirt and black shoes.</p>'), `${S}/uniform`);
    const r = await run('audit.uniform', site([{ ...home([['/policies', 'Policies']]), robotsMeta: 'noindex, nofollow' }, pol, uni]));
    expect(r.status).toBe('pass');
  });

  it('does not spend follow-ups on accessibility toggles or repeated cookie pages', () => {
    const hub = withSlot(page(html('Key information', '<a href="/accessibility.asp?item=page_1&level=high-vis">High visibility</a> <a href="/curriculum/cookie-policy">Cookies</a> <a href="/parents/cookie-policy">Cookies</a> <a href="/key-information/policies">Policies</a>'), `${S}/key-information`), 'statutory');
    const picks = schoolFollowUps([home([['/key-information', 'Key information']]), hub], auditItems, { phase: 'primary', sector: 'academy' }, S);
    expect(picks.some((u) => u.includes('accessibility.asp'))).toBe(false);
    expect(picks.filter((u) => u.endsWith('cookie-policy')).length).toBeLessThanOrEqual(1);
  });
});

describe('round 2 hand check patterns', () => {
  it('says "could not check", not "not found", when only an empty home page was read', async () => {
    const blank = withSlot(page('<html><head><title>School</title></head><body></body></html>', `${S}/`), 'home');
    const r = await run('audit.attendance', site([blank]));
    expect(r.outcome).toBe('not_determined');
  });

  it('takes an "Allergen Policy" as the allergy policy', async () => {
    const pol = withSlot(page(html('Allergen Policy', '<p>This allergen policy sets out how we manage allergies and anaphylaxis in school.</p>'), `${S}/allergen-policy`), 'follow');
    const r = await run('audit.allergy', site([home([['/allergen-policy', 'Allergen Policy']]), pol]));
    expect(r.status).toBe('pass');
  });

  it('reads the school day from a contact page', async () => {
    const c = withSlot(page(html('Contact Details', '<p>Our school day starts at 8:45am and finishes at 3:15pm. The gate will open at 8:35am each day.</p>'), `${S}/contact`), 'contact');
    const r = await run('audit.opening-hours', site([home([['/contact', 'Contact']]), c]));
    expect(r.status).toBe('pass');
  });
});

describe('round 3 hand check patterns', () => {
  it('counts the trust domain above a school subdomain as the trust', async () => {
    const { registrable } = await import('../../src/checks/audit/matcher');
    expect(registrable('riverside.examplelearning.org.uk')).toBe('examplelearning.org.uk');
    expect(registrable('www.school.org')).toBe('school.org');
    const sch = 'https://riverside.examplelearning.org.uk';
    const home2 = page(html('Home', '<a href="https://www.examplelearning.org.uk/cookies-policy">Cookies policy</a>'), `${sch}/`);
    const pol = withSlot(page(html('Cookies policy', '<p>We use cookies. You can manage cookies and analytics cookies in settings.</p>'), 'https://www.examplelearning.org.uk/cookies-policy'), 'trust');
    const r = await run('audit.cookies', site([home2, pol], [], { url: `${sch}/` }));
    expect(r.found_on).toBe('trust');
  });

  it('does not treat other schools in a council sch.uk area as the trust', async () => {
    const { registrable } = await import('../../src/checks/audit/matcher');
    expect(registrable('riverside.kent.sch.uk')).toBe('kent.sch.uk');
    const sch = 'https://riverside.kent.sch.uk';
    const home2 = page(html('Home', '<a href="https://other.kent.sch.uk/cookies">Cookies</a>'), `${sch}/`);
    const r = await run('audit.cookies', site([home2], [], { url: `${sch}/` }));
    expect(r.found_on).toBeUndefined();
  });

  it('ignores zero-width characters in link text', async () => {
    const { parsePage } = await import('../../src/crawler/parse');
    const p = parsePage('<html><body><a href="/inspection">Inspection Reports​​​</a></body></html>', `${S}/`);
    expect(p.links[0].text).toBe('Inspection Reports');
  });
});

describe('round 4 handover: listed, trust pointers and could-not-check', () => {
  it('reports a policy named in a list with no link as listed, not missing', async () => {
    const pol = withSlot(page(html('Policies', '<ul><li>Behaviour Policy</li><li>Charging and Remissions Policy</li><li><a href="/uploads/safeguarding.pdf">Safeguarding policy</a></li></ul>'), `${S}/policies`), 'policies');
    const r = await run('audit.behaviour', site([home([]), pol]));
    expect(r.outcome).toBe('listed');
    expect(r.status).toBe('warn');
    expect(r.summary).toMatch(/not linked/);
  });

  it('does not take a linked name or a news line as a listing', async () => {
    const { parsePage } = await import('../../src/crawler/parse');
    const p = parsePage('<html><body><main><ul><li><a href="/b.pdf">Behaviour policy</a></li><li><strong>Uniform</strong> list</li></ul><p>Our behaviour this week was great and we all had fun on the trip.</p></main></body></html>', `${S}/`);
    expect(p.unlinked).toEqual(['Uniform list', 'Our behaviour this week was great and we all had fun on the trip.']);
    const r = await run('audit.behaviour', site([withSlot(p, 'home')]));
    expect(r.outcome).not.toBe('listed');
  });

  it('reads "see the trust website" for a trust item as could not check, not missing', async () => {
    const fin = withSlot(page(html('Financial information', '<p>Our academy trust publishes its annual accounts and details of executive pay. Please see the Example Learning Trust website for these.</p>'), `${S}/financial-information`), 'follow');
    const r = await run('audit.high-earners', site([home([]), fin], [], { sector: 'academy' }));
    expect(r.outcome).toBe('not_determined');
    expect(JSON.stringify(r.urls)).toMatch(/trust website/);
  });

  it('still finds the item on the trust site when the pointer is followed', async () => {
    const h = page(html('Home', `<a href="${T}/">Part of the Example Learning Trust</a>`), `${S}/`);
    const fin = withSlot(page(html('Financial information', '<p>Please see the trust website for executive pay.</p>'), `${S}/financial-information`), 'follow');
    const pay = withSlot(page(html('Executive pay', '<p>The number of employees with a salary over £100,000 was 2, in the bands £100,000 to £110,000 and £120,000 to £130,000.</p>'), `${T}/executive-pay`), 'trust');
    const r = await run('audit.high-earners', site([h, fin, pay], [], { sector: 'academy' }));
    expect(r.outcome).toBe('found');
    expect(r.found_on).toBe('trust');
  });

  it('counts could-not-check apart from missing in the DfE list', async () => {
    const { dfeChecklist } = await import('../../src/checks/audit/dfe');
    const results = [
      { checkId: 'audit.behaviour', status: 'warn', summary: 'named', outcome: 'listed', urls: [{ url: `${S}/policies` }] },
      { checkId: 'audit.complaints', status: 'na', summary: 'Complaints policy could not be checked.', outcome: 'not_determined', urls: [] },
      { checkId: 'audit.equality', status: 'fail', summary: 'not found', outcome: 'not_found', urls: [] }
    ] as never;
    const list = dfeChecklist(results, auditItems, { phase: 'primary', sector: 'maintained' });
    const by = (id: string) => list.rows.find((r) => r.id === id)!;
    expect(by('behaviour').state).toBe('listed');
    expect(by('complaints').state).toBe('unsure');
    expect(by('equality').state).toBe('missing');
    expect(list.counts.unsure).toBeGreaterThanOrEqual(1);
    expect(list.counts.found + list.counts.missing + list.counts.unsure).toBe(list.rows.length);
  });
});

describe('round 4 handover: a third look below policy category pages', () => {
  const cat = withSlot(page(html('Policies: Safeguarding', '<a href="/policies-key-documents/category/8/whistleblowing">Whistleblowing</a> <a href="/policies-key-documents/category/8/staff-code">Staff code of conduct</a> <a href="/gallery/sports">Sports gallery</a>'), `${S}/policies-key-documents/category/8`), 'follow');
  const news = withSlot(page(html('Year 4 trip', '<a href="/policies-key-documents/category/3/behaviour">Behaviour policy</a>'), `${S}/year-4/trip`), 'follow');

  it('reads item links on a policy category page', () => {
    const picks = deepFollowUps([cat], auditItems, { phase: 'primary', sector: 'academy' }, S, [cat.url]);
    expect(picks).toEqual([`${S}/policies-key-documents/category/8/whistleblowing`]);
  });

  it('does not take a third look from pages that are not policy or document lists', () => {
    expect(deepFollowUps([news], auditItems, { phase: 'primary', sector: 'academy' }, S, [news.url])).toEqual([]);
  });
});

describe('round 4 handover: category pages of a policy library', () => {
  it('crawls policy and document categories, but still skips blog categories', async () => {
    const { isCrawlable } = await import('../../src/crawler/url');
    expect(isCrawlable(`${S}/policies-key-documents/category/8/safeguarding`)).toBe(true);
    expect(isCrawlable(`${S}/category/policies/`)).toBe(true);
    expect(isCrawlable(`${S}/category/news/`)).toBe(false);
    expect(isCrawlable(`${S}/blog/category/sport/`)).toBe(false);
    expect(isCrawlable(`${S}/policies/tag/old/`)).toBe(false);
  });
});

describe('round 4 hand check patterns', () => {
  it('knows a trust by its initials', async () => {
    const { hostNamesGroup, acronym } = await import('../../src/checks/audit/matcher');
    expect(acronym('All Saints Example Academy Trust')).toBe('aseat');
    expect(hostNamesGroup('www.aseatonline.co.uk', 'All Saints Example Academy Trust')).toBe(true);
    expect(hostNamesGroup('www.asda.com', 'All Saints Example Academy Trust')).toBe(false);
  });

  it('reads the trust itself, not a blog or a sister school that shares its name', () => {
    const h = page(html('Home', '<a href="https://riversideecocouncil.wordpress.com/">Eco council blog</a> <a href="https://www.riverside6a.com/">Riverside Sixth Form Academy</a> <a href="https://www.riversidelearningtrust.co.uk/policies">Riverside Learning Trust | Policies</a>'), `${S}/`);
    const hosts = ['riversideecocouncil.wordpress.com', 'www.riverside6a.com', 'www.riversidelearningtrust.co.uk'];
    const pick = trustToRead(hosts, [withSlot(h, 'home')], 'Riverside Learning Trust');
    expect(pick[0]).toBe('www.riversidelearningtrust.co.uk');
    expect(pick).not.toContain('riversideecocouncil.wordpress.com');
  });

  it('takes the sentence around a "here" link as its label', async () => {
    const { parsePage } = await import('../../src/crawler/parse');
    const p = parsePage(`<html><body><main><p>All trust-wide policies can be downloaded <a href="${T}/trust-policies">here</a>, including the Whistleblowing Policy and the Complaints Procedure.</p></main></body></html>`, `${S}/documents`);
    expect(p.links[0].context).toMatch(/Whistleblowing Policy/);
    const list = withSlot(p, 'follow');
    const pol = withSlot(page(html('Trust policies', '<p>Whistleblowing policy. How staff can raise concerns about wrongdoing, and protected disclosure.</p>'), `${T}/trust-policies`), 'trust');
    const r = await run('audit.whistleblowing', site([home([[`${T}/`, 'Example Learning Trust']]), list, pol], [], { sector: 'academy' }));
    expect(r.outcome).toBe('found');
  });

  it('reads "Register of Governors’ Interests" and "Our GCSE offer"', async () => {
    const reg = withSlot(page(html('Register of Governors’ Interests', '<p>Governor: Mr A Smith. Business interests: none. Appointed by the board.</p>'), `${S}/register-of-governors-interests`), 'follow');
    expect((await run('audit.interests', site([home([]), reg], [], { sector: 'maintained' }))).outcome).toBe('found');
    const cur = withSlot(page(html('All-through curriculum', '<p>Our GCSE offer is broad and balanced, with English, maths, science, French and history or geography, and two options.</p>'), `${S}/about/curriculum`), 'curriculum');
    expect((await run('audit.ks4-courses', site([home([]), cur], [], { phase: 'secondary', sector: 'academy' }))).outcome).toBe('found');
  });
});

describe('a trust website that refuses us', () => {
  it('makes trust-level items could not check, not missing, and leaves school items alone', async () => {
    const refused = { ...page('', `${T}/`), status: 0, isHtml: false, blocked: true, slot: 'trust' } as PageData;
    const ctx = site([home([[`${T}/`, 'Example Learning Trust']]), refused], [], { sector: 'academy' });
    expect((await run('audit.finance', ctx)).outcome).toBe('not_determined');
    expect((await run('audit.uniform', ctx)).outcome).toBe('not_found');
  });
});

describe('round 5 hand check patterns', () => {
  it('takes a document name in a list as listed, but not a sentence that mentions one', async () => {
    const pol = withSlot(page(html('Policies', '<ul><li>Example Trust Whistleblowing Policy</li></ul><p>We use cookies as set out in our cookies policy.</p><p>Every year the coordinator writes an annual report to the trustees.</p>'), `${S}/policies`), 'policies');
    const ctx = site([home([]), pol], [], { sector: 'academy' });
    expect((await run('audit.whistleblowing', ctx)).outcome).toBe('listed');
    expect((await run('audit.cookies', ctx)).outcome).toBe('not_found');
    expect((await run('audit.finance', ctx)).outcome).toBe('not_found');
  });

  it('does not take an options evening in a calendar for key stage 4 courses', async () => {
    const cal = withSlot(page(html('Term Dates 2026-2027', '<h3>Y9 Options Evening</h3><p>Thursday 25 February 2027</p>'), `${S}/term-dates`), 'term-dates');
    expect((await run('audit.ks4-courses', site([home([]), cal], [], { phase: 'secondary', sector: 'academy' }))).outcome).not.toBe('found');
  });

  it('needs times of the day, not a phone-in time, for the school day', async () => {
    const att = withSlot(page(html('Attendance', '<h3>If your child is unwell during the school day</h3><p>Call before 9:30am.</p>'), `${S}/attendance`), 'follow');
    expect((await run('audit.opening-hours', site([home([]), att]))).outcome).not.toBe('found');
    const day = withSlot(page(html('The School Day', '<p>Gates open 8.40am. Lessons run 8:50am - 3:15pm, 32.5 hours a week.</p>'), `${S}/school-day`), 'follow');
    expect((await run('audit.opening-hours', site([home([]), day]))).outcome).toBe('found');
  });

  it('reads a "Register of Business and Financial Interests" link and a provider access policy by its long name', () => {
    const gov = withSlot(page(html('Governor info', '<a href="/governorinfo/registerofbusinessinterests">Register of Business and Financial Interests</a> <a href="/docs/provider.pdf">Careers guidance and access for education training provider policy</a>'), `${S}/governorinfo`), 'governance');
    const picks = schoolFollowUps([home([]), gov], auditItems, { phase: 'secondary', sector: 'maintained' }, S);
    expect(picks).toContain(`${S}/governorinfo/registerofbusinessinterests`);
  });

  it('reads a bot check that says "One moment, please" as blocked', async () => {
    const { fetchFollow } = await import('../../src/crawler/fetch');
    const fetcher = (async () => new Response('<html><head><title>One moment, please...</title></head><body>Please wait while your request is being verified...</body></html>', { status: 200, headers: { 'content-type': 'text/html' } })) as unknown as typeof fetch;
    const r = await fetchFollow(`${S}/policies`, fetcher, true, { retryDelays: [] });
    expect(r.blocked).toBe(true);
  });
});

describe('round 6 hand check patterns', () => {
  it('reads link text glued to its file type, and underscores, as words', async () => {
    const { linkWords } = await import('../../src/crawler/parse');
    expect(linkWords('Academy Articles of AssociationPDF File')).toBe('Academy Articles of Association PDF File');
    expect(linkWords('2026-2027- School_music_development_plan_summary')).toBe('2026-2027- School music development plan summary');
    const gov = withSlot(page(html('Governing Body', '<a href="/attachments/download.asp?file=12&type=pdf">Academy Articles of AssociationPDF File</a>'), `${S}/page?pid=22&title=Governing+Body`), 'governance');
    expect((await run('audit.trust-documents', site([home([]), gov], [], { sector: 'academy' }))).outcome).not.toBe('not_found');
  });

  it('knows a trust by its initials with the words in brackets', async () => {
    const { hostNamesGroup } = await import('../../src/checks/audit/matcher');
    expect(hostNamesGroup('www.rlpse.co.uk', 'RIVERSIDE LEARNING PARTNERSHIP (SOUTH EAST)')).toBe(true);
    expect(hostNamesGroup('www.rlp.co.uk', 'RIVERSIDE LEARNING PARTNERSHIP (SOUTH EAST)')).toBe(false);
  });

  it('reads a federation website on a sch.uk address as the group site', async () => {
    const { trustHosts } = await import('../../src/checks/audit/matcher');
    const ctx = site([home([['https://riversidefederation.example.sch.uk/governance/', 'Governance']])], [], { sector: 'maintained' });
    expect(trustHosts(ctx)).toContain('riversidefederation.example.sch.uk');
  });

  it('picks "Policies" over "RE Policies", and "Term/Diary Dates" for term dates', async () => {
    const { pickKeyPages } = await import('../../src/crawler/key-pages');
    const h = page(`<html><body><nav><a href="/catholic-life/re-policies">RE Policies</a> <a href="/school-information">School Information</a> <a href="/school-information/statutory-information-1">Policies</a> <a href="/calendar">Term/Diary Dates</a></nav></body></html>`, `${S}/`);
    const picks = pickKeyPages(h, [], S, 'primary');
    expect(picks.find((p) => p.slot === 'policies')?.url).toBe(`${S}/school-information/statutory-information-1`);
    expect(picks.find((p) => p.slot === 'term-dates')?.url).toBe(`${S}/calendar`);
  });

  it('follows a literacy or Read Write Inc page for phonics, and reads "Key Stage 4 Information"', async () => {
    const cur = withSlot(page(html('Curriculum', '<a href="/page/?title=Literacy&pid=68">Literacy</a> <a href="/page/?title=Read%2C+Write%2C+Inc&pid=79">Read, Write, Inc</a>'), `${S}/curriculum`), 'curriculum');
    const picks = schoolFollowUps([home([]), cur], auditItems, { phase: 'primary', sector: 'academy' }, S);
    expect(picks.some((u) => /Literacy/.test(u))).toBe(true);
    const stat = withSlot(page(html('Statutory Information', '<a href="/_files/ugd/ks4.pdf">Key Stage 4 Information</a>'), `${S}/statutory-information`), 'statutory');
    const r = await run('audit.ks4-courses', site([home([]), stat], [], { phase: 'secondary', sector: 'maintained' }));
    expect(r.outcome).not.toBe('not_found');
  });

  it('takes a sports premium page that talks about the grant', async () => {
    const pg = withSlot(page(html('Pupil and Sport Premiums', '<p>Please find details of how we have used the sport and pupil premium grants to improve outcomes for our pupils.</p><h3>Sports Premium</h3>'), `${S}/statutory-information/premiums`), 'sports-premium');
    expect((await run('audit.sports-premium', site([home([]), pg], [], { phase: 'primary', sector: 'academy' }))).outcome).toBe('found');
  });

  it('treats the "Checking the site connection security" page as a bot check', async () => {
    const { isChallenge } = await import('../../src/crawler/fetch');
    expect(isChallenge('<html><head><title>example.sch.uk</title></head><body>Checking the site connection security</body></html>')).toBe(true);
    expect(isChallenge('<html><head><title>One moment, please...</title></head></html>')).toBe(true);
    expect(isChallenge(html('Policies', '<p>Our policies</p>'))).toBe(false);
  });
});

describe('round 6 recheck', () => {
  it('follows "Assessment & Performance" and a compliance page', () => {
    const key = withSlot(page(html('Key Information', '<a href="/assessment-performance/">Assessment &amp; Performance</a> <a href="/compliance/">Compliance</a>'), `${S}/key-information`), 'statutory');
    const picks = schoolFollowUps([home([]), key], auditItems, { phase: 'primary', sector: 'academy' }, S);
    expect(picks).toContain(`${S}/assessment-performance`);
    expect(picks).toContain(`${S}/compliance`);
  });
});

describe('round 7 hand check patterns', () => {
  it('reads the trust site when the school sits on a subdomain of it', () => {
    const S2 = 'https://riverside.exampletrust.org';
    const h = { ...page(html('Home', '<a href="https://www.exampletrust.org/">View the Trust website</a>'), `${S2}/`), slot: 'home' };
    const more = Array.from({ length: 25 }, (_, i) => ({ ...page(html(`Page ${i}`, '<p>x</p>'), `${S2}/p${i}`), slot: 'follow' }));
    const urls = trustFollowUps([h, ...more], auditItems, { phase: 'primary', sector: 'academy' }, ['exampletrust.org']);
    expect(urls).toContain('https://www.exampletrust.org/');
  });
});

describe('round 7 wording and sites', () => {
  it('reads "Planpdf", a policy on every.education, interests in a table and a music development document', async () => {
    const { linkWords } = await import('../../src/crawler/parse');
    expect(linkWords('Equality and Accessibility Planpdf')).toBe('Equality and Accessibility Plan');
    const pol = withSlot(page(html('Policies', '<a href="https://www.every.education/Open/SingleDocumentEmbedLink?guid=1">Riverside PSHE including RSE Policy</a>'), `${S}/policies`), 'policies');
    const r = await run('audit.rse', site([home([]), pol], [], { sector: 'academy' }));
    expect(r.outcome).not.toBe('not_found');
    const gov = withSlot(page(html('School Trustees', '<p><strong>Business and Other Interests of the Current Trustees</strong></p><table><tr><td>Trustee</td><td>Business or Pecuniary Interests</td></tr><tr><td>A Smith</td><td>None</td></tr></table>'), `${S}/our-school/school-governors`), 'governance');
    expect((await run('audit.interests', site([home([]), gov], [], { sector: 'academy' }))).outcome).toBe('found');
  });

  it('reads a domain redirect error page as no website', async () => {
    const { classifyHome } = await import('../../src/crawler/reach');
    expect(classifyHome({ status: 200, finalUrl: `${S}/`, blocked: false, body: '<html><head><title>Oops, something is wrong</title></head><body>naked domain redirect service <a href="http://www.wwwizer.com/">WWWizer</a></body></html>' }, `${S}/`)).toBe('parked');
  });
});

describe('a policies page that refuses us', () => {
  it('makes items we could not find "could not check"', async () => {
    const refused = { ...page('', `${S}/statutory/school-policies`), status: 403, isHtml: false, blocked: true, slot: 'policies' } as PageData;
    const other = withSlot(page(html('About us', '<p>Welcome</p>'), `${S}/about`), 'about');
    expect((await run('audit.accessibility-plan', site([home([]), refused, other, ...Array.from({ length: 10 }, (_, i) => withSlot(page(html(`P${i}`, '<p>x</p>'), `${S}/p${i}`), 'follow'))], [], { sector: 'academy' }))).outcome).toBe('not_determined');
  });
});

describe('round 7 recheck', () => {
  it('reads interests under a bold paragraph heading and a "Shape of the Day" page', async () => {
    const rows = Array.from({ length: 400 }, (_, i) => `<tr><td>Trustee ${i}</td><td>None declared, appointed by members</td></tr>`).join('');
    const gov = withSlot(page(html('School Trustees', `<p>Our trustees are listed below. They are appointed by the members.</p>${'<p>Trustee biography text. </p>'.repeat(200)}<p><strong>Business and Other Interests of the Current Trustees</strong></p><table>${rows}</table>`), `${S}/our-school/school-governors`), 'governance');
    const ri = await run('audit.interests', site([home([]), gov], [], { sector: 'academy' }));
    expect(ri.outcome, JSON.stringify(ri).slice(0, 400)).toBe('found');
    const day = withSlot(page(html('Shape of the Day', '<table><tr><td>Period 1</td><td>08:50</td><td>09:50</td></tr></table><p>Total number of hours open per week: 32.5</p>'), `${S}/shape-of-the-day`), 'follow');
    expect((await run('audit.opening-hours', site([home([]), day], [], { phase: 'secondary', sector: 'academy' }))).outcome).toBe('found');
  });
});

describe('round 8 hand check patterns', () => {
  it('reads wording from the eighth round', async () => {
    const { linkWords } = await import('../../src/crawler/parse');
    expect(linkWords('Accessibility PlanPDF FileDownload')).toBe('Accessibility Plan PDF File Download');
    const pol = withSlot(page(html('Policies', '<a href="https://spaces.schoolspider.co.uk/uploads/1/behaviour.docx">Behaviour and anti-bullying policy 2026.docx</a> <a href="/uploads/sen.pdf">SEN information Report 2026-2027.pdf</a> <a href="/page/school-benchmarking/1">School Benchmarking</a> <a href="/page/?title=School+Values">School Values</a> <a href="/page/?title=Online+Learning">Online Learning</a>'), `${S}/policies`), 'policies');
    const ctx = site([home([]), pol], [], { sector: 'maintained' });
    for (const id of ['behaviour', 'send', 'benchmarking', 'ethos', 'remote-education']) expect((await run(`audit.${id}`, ctx)).outcome, id).not.toBe('not_found');
  });

  it('takes a trust finance page that lists its audited financial statements', async () => {
    const fin = withSlot(page(html('Finance', '<p>Please click below to access our Regulations document, and Directors report with Audited Accounts.</p><h2>Financial Statements</h2><p>Financial Statement Year Ending August 2026</p>'), `${T}/finance`), 'trust');
    expect((await run('audit.finance', site([home([[`${T}/`, 'Example Learning Trust']]), fin], [], { sector: 'academy', group_name: 'Example Learning Trust' }))).outcome).toBe('found');
  });
});

describe('round 9 hand check patterns', () => {
  it('reads a trust site named only in a link\'s words', async () => {
    const { trustHosts } = await import('../../src/checks/audit/matcher');
    const pol = withSlot(page(html('Policies', '<a href="https://www.rvst.example.org/our-policies">RIVERSIDE VALLEY SCHOOLS TRUST POLICIES</a>'), `${S}/policies`), 'policies');
    expect(trustHosts(site([home([]), pol], [], { sector: 'academy', group_name: 'RIVERSIDE VALLEY SCHOOLS TRUST' }))).toContain('rvst.example.org');
  });

  it('takes an "Accessibility Statement and Plan", a plain "Calendar" menu link, and term dates in its text', async () => {
    const pol = withSlot(page(html('Policies', '<a href="/policies/accessibility_statement_and_plan">TALA Accessibility Statement and Plan (Oct 2026)</a>'), `${S}/policies`), 'policies');
    expect((await run('audit.accessibility-plan', site([home([]), pol], [], { sector: 'academy' }))).outcome).not.toBe('not_found');
    const { pickKeyPages } = await import('../../src/crawler/key-pages');
    const h = page(`<html><body><nav><a href="/calendar/">Calendar</a></nav></body></html>`, `${S}/`);
    expect(pickKeyPages(h, [], S, 'secondary').find((p) => p.slot === 'term-dates')?.url).toBe(`${S}/calendar`);
    const cal = withSlot(page(html('Calendar', '<p>Term dates</p><p>Holiday School Closes School Opens Summer Tuesday 1st September 2026 Autumn mid-term Friday 23rd October 2026 Monday 2nd November 2026</p>'), `${S}/calendar`), 'term-dates');
    expect((await run('audit.term-dates', site([home([]), cal]))).outcome).toBe('found');
  });
});

describe('round 10 hand check patterns', () => {
  it('reads policy list pages before single subject pages', () => {
    const subj = Array.from({ length: 30 }, (_, i) => `<a href="/curriculum/subject-${i}">Religious education ${i}</a>`).join(' ');
    const pol = withSlot(page(html('Policies and documents', `${subj} <a href="/key-information/policies-and-documents/item/22/trust-policies">Trust Policies</a> <a href="/key-information/policies-and-documents/item/21/school-policies-and-documents">School Policies and Documents</a>`), `${S}/key-information/policies-and-documents`), 'policies');
    const picks = schoolFollowUps([home([]), pol], auditItems, { phase: 'secondary', sector: 'academy' }, S, 5);
    expect(picks).toContain(`${S}/key-information/policies-and-documents/item/22/trust-policies`);
    expect(picks).toContain(`${S}/key-information/policies-and-documents/item/21/school-policies-and-documents`);
  });
});

describe('round 11 hand check patterns', () => {
  it('reads the trust\'s "Statutory Information" list before careers and about pages', () => {
    const h = withSlot(page(html('Home', `<a href="${T}/">Riverside Multi Academy Trust</a>`), `${S}/`), 'home');
    const extra = Array.from({ length: 12 }, (_, i) => `<a href="${T}/about-us/page-${i}">About us ${i}</a>`).join(' ');
    const th = withSlot(page(html('Statutory information', `${extra} <a href="${T}/careers">Careers</a> <a href="${T}/statutory-information/statutory-information">Statutory Information</a> <a href="${T}/statutory-information/statutory-documentation">Statutory Documentation</a>`), `${T}/statutory-information`), 'trust');
    const urls = trustFollowUps([h, th], auditItems, { phase: 'primary', sector: 'academy' }, ['trust.example'], 4);
    expect(urls).toContain(`${T}/statutory-information/statutory-information`);
    expect(urls).toContain(`${T}/statutory-information/statutory-documentation`);
  });

  it('reads "View/download" links by the card heading above them', async () => {
    const h = withSlot(page(html('Home', `<a href="${T}/">Riverside Learning Trust</a>`), `${S}/`), 'home');
    const card = (y: number) => `<div class="doc-card"><div class="doc-card-content"><h3>${y} Riverside Learning Trust Financial Statement</h3></div><a href="${T}/uploads/${y}-fs.pdf">View/download</a></div>`;
    const sd = withSlot(page(html('Statutory Documentation', `<div class="grid">${card(2024)}${card(2025)}</div>`), `${T}/statutory-documentation`), 'trust');
    const doc = readDoc(`${T}/uploads/2025-fs.pdf`, 'Riverside Learning Trust annual report and financial statements for the year ended 31 August 2025. Trustees report. Independent auditor report.');
    const r = await run('audit.finance', site([h, sd], [doc], { sector: 'academy', group_name: 'RIVERSIDE LEARNING TRUST' }));
    expect(r.outcome).toBe('found');
  });

  it('reads an "Achievement" page for results', () => {
    const p = withSlot(page(html('Key information', `<a href="/key-information/achievement-1">Achievement</a>`), `${S}/key-information`), 'statutory');
    expect(schoolFollowUps([home([]), p], auditItems, { phase: 'primary', sector: 'academy' }, S)).toContain(`${S}/key-information/achievement-1`);
  });

  it('takes "Exec Pay 2024-2025" on a trust reports page', async () => {
    const h = withSlot(page(html('Home', `<a href="${T}/">Riverside Trust</a>`), `${S}/`), 'home');
    const rep = withSlot(page(html('Reports and accounts', `<a href="${T}/uploads/exec-pay.pdf">Exec Pay 2024-2025</a>`), `${T}/reports-and-accounts`), 'trust');
    const doc = readDoc(`${T}/uploads/exec-pay.pdf`, 'Executive pay 2024-2025. Number of employees with benefits over £100,000: £100,001 - £110,000: 1.');
    expect((await run('audit.high-earners', site([h, rep], [doc], { sector: 'academy' }))).outcome).toBe('found');
  });

  it('takes a "Music Plan" link', async () => {
    const pol = withSlot(page(html('Music', `<a href="${S}/docs/music-plan-riverside.pdf">Music Plan Riverside</a>`), `${S}/music`), 'follow');
    const doc = readDoc(`${S}/docs/music-plan-riverside.pdf`, 'Music development plan summary 2026-27. Our music curriculum, co-curricular music and musical experiences.');
    expect((await run('audit.music-plan', site([home([]), pol], [doc]))).outcome).toBe('found');
  });

  it('does not take a parent app page that mentions allergy information', async () => {
    const app = withSlot(page(html('Parents Communication App', '<h2>Updating Medical &amp; Allergy Information</h2><p>Find out how to check and update your child\'s medical, allergy and health information.</p>'), `${S}/parents/parent-app`), 'follow');
    expect((await run('audit.allergy', site([home([]), app]))).outcome).not.toBe('found');
  });

  it('does not take a school meals page with a food allergies section', async () => {
    const meals = withSlot(page(html('School Meals', '<h2>Food Allergies &amp; Dietary Requirements</h2><p>Please tell the school about any food allergies or intolerances.</p>'), `${S}/parents/school-meals`), 'follow');
    expect((await run('audit.allergy', site([home([]), meals]))).outcome).not.toBe('found');
  });

  it('does not take a trustee vacancies page as governance', async () => {
    const h = withSlot(page(html('Home', `<a href="${T}/">Riverside Trust</a>`), `${S}/`), 'home');
    const v = withSlot(page(html('Current Trustee Vacancies', '<p>Current Trustee Vacancies. Working for the trust. Become a local trust committee member.</p>'), `${T}/current-trustee-vacancies`), 'trust');
    expect((await run('audit.governance', site([h, v], [], { sector: 'academy' }))).outcome).not.toBe('found');
  });

  it('does not take an RSE consultation page as the RSE policy', async () => {
    const c = withSlot(page(html('Riverside Junior School - RSE Consultation', '<p>RSE Consultation (Relationships and Sex Education). Our governing body is updating our PSHE policy. Please share your views in our survey.</p>'), `${S}/curriculum/pshe/rse-consultation`), 'follow');
    expect((await run('audit.rse', site([home([]), c]))).outcome).not.toBe('found');
  });
});

describe('round 12 hand check patterns', () => {
  it('a bot check kept as the home page is "could not check", not missing', async () => {
    const h = withSlot(page('<html><head><title>riverside.example</title></head><body><p>Checking the site connection security. This page requires cookies to be enabled in your browser settings.</p></body></html>', `${S}/`), 'home');
    expect((await run('audit.charging', site([h]))).outcome).toBe('not_determined');
  });

  it('a home page whose links all go to the trust\'s address for the school is "could not check"', async () => {
    const M = 'https://riverside.example-trust.org';
    const nav = ['about-us', 'school-information', 'policies', 'pupil-premium', 'send', 'curriculum', 'contact-us'].map((x) => `<a href="${M}/${x}/">${x}</a>`).join(' ');
    const h = withSlot(page(html('Riverside Primary School', `<p>Welcome to Riverside Primary School, part of the Example Trust.</p>${nav}`), `${S}/`), 'home');
    expect((await run('audit.pupil-premium', site([h], [], { sector: 'academy' }))).outcome).toBe('not_determined');
  });

  it('a home page with its own links is read as usual', async () => {
    const nav = ['about-us', 'school-information', 'policies', 'curriculum', 'contact-us'].map((x) => `<a href="${S}/${x}/">${x}</a>`).join(' ');
    const h = withSlot(page(html('Riverside Primary School', `<p>Welcome to Riverside Primary School.</p>${nav}`), `${S}/`), 'home');
    expect((await run('audit.pupil-premium', site([h], [], { sector: 'academy' }))).outcome).toBe('not_found');
  });
});

describe('round 12 hand check patterns, crawl', () => {
  it('reads a page once when a link carries an email address before the host', () => {
    const p = withSlot(page(html('Policies', `<a href="https://office@school.example/page?pid=65&title=Documents">Documents</a> <a href="${S}/page?pid=65&title=Documents">Documents</a> <a href="${S}/page?pid=114&title=Areas+of+Learning">Areas of Learning</a>`), `${S}/policies`), 'policies');
    const picks = schoolFollowUps([home([]), p], auditItems, { phase: 'secondary', sector: 'academy' }, S);
    expect(picks.filter((u) => u.includes('pid=65'))).toHaveLength(1);
    expect(picks.some((u) => u.includes('@'))).toBe(false);
    expect(picks.some((u) => u.includes('pid=114'))).toBe(true);
  });

  it('takes an "Areas of Learning" page as curriculum information', async () => {
    const a = withSlot(page(html('Areas of Learning', '<p>Our curriculum is taught through four areas of learning. Key stage 3 subjects: English, maths, science, art, music, PE. Year 7 and Year 8 follow a broad curriculum.</p>'), `${S}/page?pid=114&title=Areas+of+Learning`), 'follow');
    expect((await run('audit.curriculum', site([home([]), a], [], { phase: 'secondary', sector: 'academy' }))).outcome).toBe('found');
  });
});

describe('round 12 hand check patterns, trust names', () => {
  it('knows a trust by its initials with the T of trust', async () => {
    const { hostNamesGroup } = await import('../../src/checks/audit/matcher');
    expect(hostNamesGroup('www.rvhtrust.uk', 'RIVER VALLEY HARMONY MULTI ACADEMY TRUST')).toBe(true);
    expect(hostNamesGroup('www.rvht.org.uk', 'RIVER VALLEY HARMONY MULTI ACADEMY TRUST')).toBe(true);
    expect(hostNamesGroup('www.rvhotels.co.uk', 'RIVER VALLEY HARMONY MULTI ACADEMY TRUST')).toBe(false);
    expect(hostNamesGroup('www.abt.org', 'A B TRUST')).toBe(false);
  });
});

describe('round 12 hand check patterns, trust links', () => {
  it('reads a trust site named by its distinctive words and a trust word', () => {
    const h = withSlot(page(html('Home', '<a href="https://www.stexamplesmat.co.uk/vacancies">St Example\'s Trust Job Vacancies</a> <a href="https://www.townbandmusic.org/">Town band music lessons</a>'), `${S}/`), 'home');
    expect(trustToRead(["stexamplesmat.co.uk", "townbandmusic.org"], [h], "ST EXAMPLE'S CE MULTI ACADEMY TRUST")).toEqual(['stexamplesmat.co.uk']);
  });

  it('does not take a link that shares one word with the trust but no trust word', async () => {
    const { linkNamesGroup } = await import('../../src/checks/audit/matcher');
    expect(linkNamesGroup('Harmony music service', 'RIVER HARMONY MULTI ACADEMY TRUST')).toBe(false);
    expect(linkNamesGroup('River Harmony Trust policies', 'RIVER HARMONY MULTI ACADEMY TRUST')).toBe(true);
  });
});

describe('round 12 hand check patterns, wording', () => {
  it('takes "The Academy Day" with arrival and collection times', async () => {
    const d = withSlot(page(html('The Academy Day', '<p>Arrival times: Nursery 8.45am, Reception to Year 4 8.40am. Collection times: Reception to Year 6 3.10pm.</p>'), `${S}/the-academy-day`), 'follow');
    expect((await run('audit.opening-hours', site([home([]), d], [], { sector: 'academy' }))).outcome).not.toBe('not_found');
  });
});

describe('round 12 hand check patterns, more', () => {
  it('reads the school\'s page about its trust', () => {
    const p = withSlot(page(html('About us', `<a href="${S}/our-lady-and-all-saints">Our Example and All Saints</a> <a href="${S}/clubs">Clubs</a>`), `${S}/about`), 'about');
    const picks = schoolFollowUps([home([]), p], auditItems, { phase: 'primary', sector: 'academy', group_name: 'OUR EXAMPLE AND ALL SAINTS CATHOLIC MULTI ACADEMY COMPANY' }, S);
    expect(picks).toContain(`${S}/our-lady-and-all-saints`);
  });

  it('takes trust documents linked by the trust\'s short name', async () => {
    const p = withSlot(page(html('Our Example and All Saints', `<a href="https://www.oeaas.example.org/articles-of-association/">OEAAS Articles of Association</a> <a href="${S}/files/supplemental-fa.pdf">St Example's Supplemental Funding Agreement</a>`), `${S}/our-example-and-all-saints`), 'follow');
    const doc = readDoc(`${S}/files/supplemental-fa.pdf`, 'Supplemental funding agreement between the Secretary of State for Education and the academy trust company.');
    expect((await run('audit.trust-documents', site([home([]), p], [doc], { sector: 'academy', group_name: 'OUR EXAMPLE AND ALL SAINTS CATHOLIC MULTI ACADEMY COMPANY' }))).outcome).toBe('found');
  });

  it('takes an RE policy for the right to withdraw', async () => {
    const re = withSlot(page(html('RE', `<a href="${S}/web/RE%20Policy%20October%202026.pdf">RE Policy</a>`), `${S}/curriculum/re`), 'follow');
    const doc = readDoc(`${S}/web/RE%20Policy%20October%202026.pdf`, 'Religious education policy. 8. Right of withdrawal. Parents have the legal right to withdraw their child from all or part of RE.');
    expect((await run('audit.re-withdrawal', site([home([]), re], [doc], { sector: 'maintained', phase: 'primary' }))).outcome).toBe('found');
  });

  it('takes a misspelt "Pecuinary interests" file', async () => {
    const gov = withSlot(page(html('Meet our governors', `<a href="${S}/attachments/documents.asp?id=1597">Pecuinary interests.pdf PDF File</a>`), `${S}/meet-our-governors`), 'follow');
    const doc = readDoc(`${S}/attachments/documents.asp?id=1597`, 'Register of business and pecuniary interests of governors 2026-27. Name, category, business interests, relationships with staff.');
    expect((await run('audit.interests', site([home([]), gov], [doc], { sector: 'maintained' }))).outcome).toBe('found');
  });
});

describe('round 12 hand check patterns, found in error', () => {
  it('a PSHE page that only mentions relationships is not the RSE policy', async () => {
    const p = withSlot(page(html('PSHE', '<p>Our PSHE curriculum helps pupils manage their own feelings, make and sustain relationships and work well with others.</p>'), `${S}/curriculum/pshe`), 'follow');
    expect((await run('audit.rse', site([home([]), p]))).outcome).not.toBe('found');
  });

  it('a PSHE page with relationships education is still taken', async () => {
    const p = withSlot(page(html('PSHE and RSE', '<p>Relationships education is taught in every year. Our RSE policy sets out how we teach relationships and health education.</p>'), `${S}/curriculum/pshe`), 'follow');
    expect((await run('audit.rse', site([home([]), p]))).outcome).toBe('found');
  });

  it('a consultation about a new trust\'s vision is not the school\'s ethos', async () => {
    const p = withSlot(page(html('Key information', `<a href="${S}/content?pid=62&contentid=14">Academisation Development Consultation About the Vision</a>`), `${S}/key-information`), 'statutory');
    expect((await run('audit.ethos', site([home([]), p]))).outcome).not.toBe('found');
  });
});

describe('false positives Juan reported (19 Dec 2026)', () => {
  it('a news story about an equalities award is not the equality objectives', async () => {
    const n = withSlot(page(html('We have won the Equalities Award!', '<p>We are proud to have won an Equalities Award this year for our work on equality and the protected characteristics. Our objective is to keep improving.</p>'), `${S}/news/2026/equalities-award`), 'follow');
    expect((await run('audit.equality', site([home([]), n]))).outcome).not.toBe('found');
  });

  it('an award page outside the news section is not the objectives either', async () => {
    const n = withSlot(page(html('Equalities Award', '<p>We hold the Equalities Award. It recognises our equality work and our objectives for inclusion.</p>'), `${S}/about/equalities-award`), 'follow');
    expect((await run('audit.equality', site([home([]), n]))).outcome).not.toBe('found');
  });

  it('real equality objectives are still found', async () => {
    const n = withSlot(page(html('Equality information and objectives', '<p>Under the public sector equality duty we publish our equality objectives. Objective 1: close the attendance gap for pupils with SEND.</p>'), `${S}/equality`), 'follow');
    expect((await run('audit.equality', site([home([]), n]))).outcome).toBe('found');
  });

  it("executive pay missing in a multi-academy trust is the trust's gap, not the school's", async () => {
    const c = site([home([])], [], { sector: 'academy', name: 'Riverside Primary School', group_name: 'EXAMPLE VALLEY LEARNING TRUST' });
    const r = await run('audit.high-earners', c);
    expect(r.outcome).toBe('not_found');
    expect(r.status).toBe('na');
    expect(r.summary).toMatch(/trust publishes this/);
  });

  it("in a single-academy trust the school's website is the trust's, so missing pay is the school's gap", async () => {
    const r = await run('audit.high-earners', site([home([])], [], { sector: 'academy', name: 'Riverside Community Primary School', group_name: 'RIVERSIDE COMMUNITY PRIMARY SCHOOL' }));
    expect(r.status).toBe('fail');
  });

  it('a maintained school must publish its own staff paid over £100,000', async () => {
    const r = await run('audit.high-earners', site([home([])], [], { sector: 'maintained', name: 'Riverside Primary School', group_name: '' }));
    expect(r.status).toBe('fail');
  });
});

describe('social media embeds (19 Dec 2026)', () => {
  it('no embedded posts or videos never counts against a school', async () => {
    const { socialChecks } = await import('../../src/checks/social/index');
    for (const c of socialChecks.filter((x) => x.id.endsWith('.embed'))) {
      const r = await c.run(site([home([])]));
      expect(r.status).toBe('na');
    }
  });
});

describe('training loop wave 1 (19 Dec 2026)', () => {
  it('reads a "Click Here" or empty link by the row it sits in', () => {
    const p = page(html('Finance', `<table><tr><td>Annual Report and Accounts 2025</td><td><a href="${T}/files/ar-2025.pdf">Click Here</a></td></tr><tr><td>Executive pay 2025</td><td><a href="${T}/files/pay.pdf"><img src="icon.png"></a></td></tr></table>`), `${T}/finance`);
    expect(p.links.find((l) => l.href.endsWith('ar-2025.pdf'))?.context).toMatch(/Annual Report and Accounts 2025/);
    expect(p.links.find((l) => l.href.endsWith('pay.pdf'))?.context).toMatch(/Executive pay 2025/);
  });

  it("a school-level item on a sister school or trust page is not this school's", async () => {
    const h = withSlot(page(html('Home', `<a href="${T}/">Riverside Learning Trust</a>`), `${S}/`), 'home');
    const pp = withSlot(page(html('Pupil premium', '<p>Pupil premium strategy statement for our academies: how we spend the pupil premium grant.</p>'), `${T}/pupil-premium`), 'trust');
    expect((await run('audit.pupil-premium', site([h, pp], [], { sector: 'academy', group_name: 'RIVERSIDE LEARNING TRUST' }))).outcome).not.toBe('found');
  });

  it('equality needs objectives as a word, not "objectively"', async () => {
    const n = withSlot(page(html('Equality and diversity policy (staff)', '<p>Equality act 2010: staff will be treated objectively and fairly in recruitment.</p>'), `${S}/equality-staff`), 'follow');
    expect((await run('audit.equality', site([home([]), n]))).outcome).not.toBe('found');
  });

  it('takes wider wording: Whistle Blowing, Year End Accounts, Management Committee, RHSE', async () => {
    const pol = withSlot(page(html('Policies', `<a href="${S}/wb.pdf">Whistle Blowing Policy</a> <a href="${S}/rhse.pdf">RHSE Policy</a>`), `${S}/policies`), 'policies');
    const docs = [readDoc(`${S}/wb.pdf`, 'Whistleblowing policy. How staff raise concerns about wrongdoing and protected disclosures.'), readDoc(`${S}/rhse.pdf`, 'Relationships, health and sex education policy. Relationships education and sex education are taught.')];
    const c = site([home([]), pol], docs, { sector: 'academy' });
    expect((await run('audit.whistleblowing', c)).outcome).toBe('found');
    expect((await run('audit.rse', c)).outcome).toBe('found');
  });
});

describe('training loop wave 1: the wrong website', () => {
  it('a crawl that never names the school (its trust\'s site, a provider\'s page) is "could not check"', async () => {
    const pages = [0, 1, 2, 3, 4, 5].map((n) => withSlot(page(html(`Example Learning Trust page ${n}`, '<p>Our trust supports schools across the county.</p>'), `${S}/p${n}`), n ? 'follow' : 'home'));
    const r = await run('audit.pupil-premium', site(pages, [], { name: 'Riverside Primary School', sector: 'academy' }));
    expect(r.outcome).toBe('not_determined');
  });
  it('a crawl that names the school still reports missing items', async () => {
    const pages = [0, 1, 2, 3, 4, 5].map((n) => withSlot(page(html(`Riverside Primary School page ${n}`, `<p>Welcome to Riverside Primary School. We are a happy school with a strong community and high expectations for every child.</p><a href="${S}/about">About us</a>`), `${S}/p${n}`), n ? 'follow' : 'home'));
    const r = await run('audit.pupil-premium', site(pages, [], { name: 'Riverside Primary School', sector: 'academy' }));
    expect(r.outcome).toBe('not_found');
  });
});

describe('training loop wave 1: kinds of school', () => {
  it('no swimming or KS2 results for an infant school, no phonics for a nursery school', async () => {
    expect((await run('audit.swimming', site([home([])], [], { name: 'Riverside Infant School', phase: 'primary', sector: 'maintained' }))).status).toBe('na');
    expect((await run('audit.phonics', site([home([])], [], { name: 'Riverside Nursery School', phase: 'primary', sector: 'maintained' }))).status).toBe('na');
    expect((await run('audit.swimming', site([home([])], [], { name: 'Riverside Primary School', phase: 'primary', sector: 'maintained' }))).status).not.toBe('na');
  });
});

describe('training loop wave 2 (19 Dec 2026)', () => {
  it('no RSE, SEND report or school-day hours at a 16 to 19 academy', async () => {
    for (const id of ['audit.rse', 'audit.send', 'audit.opening-hours']) {
      expect((await run(id, site([home([])], [], { name: 'Riverside Sixth Form College', type: 'Academy 16-19 converter', phase: 'secondary', sector: 'academy' }))).status).toBe('na');
    }
    expect((await run('audit.rse', site([home([])], [], { name: 'Riverside High School', type: 'Academy converter', phase: 'secondary', sector: 'academy' }))).status).not.toBe('na');
  });

  it('reads file names and file details as link words', async () => {
    const { linkWords } = await import('../../src/crawler/parse');
    expect(linkWords('Remote-Education-Policy')).toBe('Remote Education Policy');
    expect(linkWords('pdf Accessibility Plan .pdf pdf839.3 Kb 12th May 2025')).toBe('Accessibility Plan');
    expect(linkWords('E-safety and Co-ordinator')).toBe('E-safety and Co-ordinator');
  });

  it('labels a bare "Read" link by the heading above it', async () => {
    const pol = withSlot(page(html('Policies', `<div><h3>Charging and Remissions Policy</h3><a href="${S}/files/a1.pdf">Read</a></div>`), `${S}/policies`), 'policies');
    const doc = readDoc(`${S}/files/a1.pdf`, 'Charging and remissions policy. Voluntary contributions are welcome. Board and lodging on residential trips is charged.');
    expect((await run('audit.charging', site([home([]), pol], [doc], { sector: 'maintained' }))).outcome).toBe('found');
  });

  it('opens a Drive folder shown inside the policies page', async () => {
    const { parsePage } = await import('../../src/crawler/parse');
    const p = parsePage(html('Policies', '<iframe src="https://drive.google.com/embeddedfolderview?id=abc#list" title=""></iframe>'), `${S}/policies`);
    expect(p.links.some((l) => l.href.includes('embeddedfolderview'))).toBe(true);
  });

  it('a landing page that sends visitors to the real site is "could not check"', async () => {
    const h = withSlot(page(html('Welcome', `<a href="https://riverside-school.example/">enter</a><a href="https://riverside-school.example/news">x</a><a href="https://riverside-school.example/contact">y</a><a href="${S}/privacy">Privacy</a>`), `${S}/`), 'home');
    const r = await run('audit.pupil-premium', site([h], [], { name: 'Riverside Primary School', sector: 'academy' }));
    expect(r.outcome).toBe('not_determined');
  });

  it('the trust\'s own front page is "could not check" for a school in that trust', async () => {
    const pages = [0, 1, 2, 3, 4, 5].map((n) => withSlot(page(html(`Riverside Learning Trust ${n}`, '<p>Our academies include Riverside Primary School and Hilltop Academy.</p>'), `https://www.riversidelearningtrust.example/p${n}`), n ? 'follow' : 'home'));
    const r = await run('audit.pupil-premium', site(pages, [], { name: 'Hilltop Academy', group_name: 'Riverside Learning Trust', url: 'https://www.riversidelearningtrust.example/', sector: 'academy' }));
    expect(r.outcome).toBe('not_determined');
  });

  it('a phonics page "awaiting content" is not phonics published', async () => {
    const ph = withSlot(page(html('Phonics', '<p>Awaiting content.</p>'), `${S}/curriculum/phonics`), 'follow');
    expect((await run('audit.phonics', site([home([]), ph], [], { phase: 'primary', sector: 'maintained' }))).outcome).toBe('not_found');
  });

  it('a home-page testimonial that says "phonics" is not the phonics scheme', async () => {
    const h = withSlot(page(html('Home', '<p>Welcome to our school, where every child is known and cared for. "My daughter loves phonics," said one parent.</p><a href="/about">About us</a>'), `${S}/`), 'home');
    expect((await run('audit.phonics', site([h], [], { phase: 'primary', sector: 'maintained' }))).outcome).toBe('not_found');
  });

  it('reads a "no one earns over £100, 000" statement and a governors\' interests table', async () => {
    const f = withSlot(page(html('Financial information', '<p>No member of staff is paid more than £100, 000 a year.</p>'), `${S}/finance`), 'follow');
    expect((await run('audit.high-earners', site([home([]), f], [], { sector: 'academy' }))).outcome).toBe('found');
    const g = withSlot(page(html('Our governors', '<table><tr><th>Governor</th><th>Pecuniary interests</th></tr><tr><td>Mr A Smith</td><td>None</td></tr></table>'), `${S}/governors`), 'follow');
    expect((await run('audit.interests', site([home([]), g], [], { sector: 'maintained' }))).outcome).toBe('found');
  });
});

describe('training loop wave 3 (19 Dec 2026)', () => {
  it('a privacy notice for directors is not the pupils\' privacy notice', async () => {
    const pol = withSlot(page(html('Policies', `<a href="${S}/files/pn-directors.pdf">Privacy Notice for Directors and Members</a>`), `${S}/policies`), 'policies');
    const doc = readDoc(`${S}/files/pn-directors.pdf`, 'Privacy notice. We are the data controller for personal data about our directors. Your rights and how long we retain it.');
    expect((await run('audit.privacy', site([home([]), pol], [doc], { sector: 'academy' }))).outcome).not.toBe('found');
  });
  it('a "Meet the safeguarding team" page is not the safeguarding policy', async () => {
    const t = withSlot(page(html('Meet the Safeguarding Team', '<p>Our designated safeguarding lead is Mrs A Smith. Contact her with any concern about a child\'s welfare.</p>'), `${S}/safeguarding-team`), 'follow');
    expect((await run('audit.safeguarding', site([home([]), t], [], { sector: 'maintained' }))).outcome).not.toBe('found');
  });
  it('reads "Progress Data" as the results page', async () => {
    const p = withSlot(page(html('Progress Data', '<p>Key stage 2 results 2025: 72% of pupils reached the expected standard in reading, writing and maths.</p>'), `${S}/progress-data`), 'follow');
    expect((await run('audit.performance', site([home([]), p], [], { phase: 'primary', sector: 'maintained' }))).outcome).toBe('found');
  });
});

describe('training loop wave 3: long policy lists', () => {
  it('reads page 2 of the policies list', () => {
    const pol = withSlot(page(html('Policies', `<a href="${S}/policies?page=2">2</a> <a href="${S}/news?page=2">2</a>`), `${S}/policies`), 'policies');
    const picks = schoolFollowUps([home([['/policies', 'Policies']]), pol], auditItems, { phase: 'primary', sector: 'maintained' }, S);
    expect(picks).toContain(`${S}/policies?page=2`);
    expect(picks).not.toContain(`${S}/news?page=2`);
  });
});

describe('training loop wave 4 (19 Dec 2026)', () => {
  it('reads glued and misspelt link words', async () => {
    const { linkWords } = await import('../../src/crawler/parse');
    expect(linkWords('DownloadRSE Policy')).toBe('Download RSE Policy');
    const pol = withSlot(page(html('Policies', `<a href="${S}/files/ap.pdf">Accessibilty Plan</a>`), `${S}/policies`), 'policies');
    const doc = readDoc(`${S}/files/ap.pdf`, 'Accessibility plan. How we improve access to the curriculum and the physical environment for disabled pupils.');
    expect((await run('audit.accessibility-plan', site([home([]), pol], [doc], { sector: 'maintained' }))).outcome).toBe('found');
  });
  it('a website-only privacy policy is not the pupils\' privacy notice', async () => {
    const p = withSlot(page(html('Privacy Policy', '<p>This website collects personal data such as your IP address. You have rights under GDPR. We are the data controller.</p>'), `${S}/privacy-policy`), 'follow');
    expect((await run('audit.privacy', site([home([]), p], [], { sector: 'maintained' }))).outcome).not.toBe('found');
  });
});

describe('next level (19 Dec 2026)', () => {
  it('finds the trust website from the trust email address when nothing links there', async () => {
    const { trustHosts } = await import('../../src/checks/audit/matcher');
    const h = withSlot(page(html('Home', '<p>Welcome to Hilltop Academy. Contact office@riversidelearningtrust.org.uk or call 01234 567890.</p><a href="/about">About</a>'), `${S}/`), 'home');
    expect(trustHosts(site([h], [], { name: 'Hilltop Academy', group_name: 'Riverside Learning Trust', sector: 'academy' }))).toContain('www.riversidelearningtrust.org.uk');
  });
  it('credits a register of interests inside a governor list opened for another item', async () => {
    const gov = withSlot(page(html('Our Governors', `<a href="${S}/files/membership.pdf">Governing Body Membership</a>`), `${S}/governors`), 'follow');
    const { analyser } = await import('../../src/checks/audit/matcher');
    const text = 'Governing body membership 2026. Name, category, term of office, business interests declared: Mr A Smith, parent governor, none. Pecuniary interests: Mrs B Jones, director of a local company.';
    const doc = { ...readDoc(`${S}/files/membership.pdf`, text), ...analyser(auditItems)(text, 'Governing body membership') };
    expect((await run('audit.interests', site([home([]), gov], [doc], { sector: 'maintained' }))).outcome).toBe('found');
  });
});

describe('wave 5 look-alikes (19 Dec 2026)', () => {
  it('withdrawal from sex education is not the right to withdraw from RE', async () => {
    const p = withSlot(page(html('Curriculum', '<p>Parents have the right to withdraw their child from sex education but not from relationships education. We also teach religious education every week, following the agreed syllabus.</p>'), `${S}/curriculum`), 'follow');
    expect((await run('audit.re-withdrawal', site([home([]), p], [], { phase: 'primary', sector: 'maintained' }))).outcome).not.toBe('found');
  });
  it('the National Curriculum swimming aim is not the Year 6 swimming figures', async () => {
    const p = withSlot(page(html('PE and sport', '<p>Pupils should be taught to swim competently, confidently and proficiently over a distance of at least 25 metres and perform safe self-rescue.</p>'), `${S}/pe`), 'follow');
    expect((await run('audit.swimming', site([home([]), p], [], { phase: 'primary', sector: 'maintained' }))).outcome).not.toBe('found');
    const q = withSlot(page(html('Sports premium', '<p>Swimming: 78% of our Year 6 pupils can swim 25 metres and 70% can perform safe self-rescue.</p>'), `${S}/sports-premium`), 'follow');
    expect((await run('audit.swimming', site([home([]), q], [], { phase: 'primary', sector: 'maintained' }))).outcome).toBe('found');
  });
});

describe('A/B hand check: v20 (19 Dec 2026)', () => {
  const docFor = async (url: string, title: string, text: string) => {
    const { analyser } = await import('../../src/checks/audit/matcher');
    return { ...readDoc(url, text), title, ...analyser(auditItems)(text, title) };
  };
  it('reads swimming figures set out in the DfE template table', async () => {
    const pe = withSlot(page(html('PE and Sport Premium', `<a href="${S}/files/pe.pdf">PE and Sport Premium report</a>`), `${S}/pe-and-sport-premium`), 'follow');
    const text = 'PE and sport premium 2025-26. Swimming data. Meeting national curriculum requirements for swimming and water safety. What percentage of your current Year 6 cohort can swim competently, confidently and proficiently over a distance of at least 25 metres? What percentage can use a range of strokes effectively? What percentage can perform safe self-rescue in different water-based situations? Notes 78% 70% 64%';
    const doc = await docFor(`${S}/files/pe.pdf`, 'PE and Sport Premium report', text);
    expect((await run('audit.swimming', site([home([]), pe], [doc], { phase: 'primary', sector: 'maintained' }))).outcome).toBe('found');
  });
  it('a music curriculum overview is not the music development plan', async () => {
    const m = withSlot(page(html('Music', `<a href="${S}/files/music.pdf">Music plan</a>`), `${S}/music`), 'follow');
    const doc = await docFor(`${S}/files/music.pdf`, 'Music curriculum overview', 'Music curriculum overview. Year 7 autumn: rhythm and pulse. Spring: keyboard skills. Summer: band skills. Development of performing and composing.');
    expect((await run('audit.music-plan', site([home([]), m], [doc], { phase: 'secondary', sector: 'maintained' }))).outcome).not.toBe('found');
  });
  it('a phonics page must name the scheme', async () => {
    const p = withSlot(page(html('Phonics', '<p>We teach phonics every day in Reception and Year 1 so that children learn to read quickly.</p>'), `${S}/phonics`), 'follow');
    expect((await run('audit.phonics', site([home([]), p], [], { phase: 'primary', sector: 'maintained' }))).outcome).not.toBe('found');
    const q = withSlot(page(html('Phonics', '<p>We teach phonics every day using Little Wandle Letters and Sounds Revised.</p>'), `${S}/phonics`), 'follow');
    expect((await run('audit.phonics', site([home([]), q], [], { phase: 'primary', sector: 'maintained' }))).outcome).toBe('found');
  });
  it('"48 hours" is not the length of the school week', async () => {
    const p = withSlot(page(html('School day', '<p>Please report absence within 48 hours. Our school day is a happy one.</p>'), `${S}/school-day`), 'follow');
    expect((await run('audit.opening-hours', site([home([]), p], [], { phase: 'primary', sector: 'maintained' }))).outcome).not.toBe('found');
  });
  it('a file we could not open, named for something else, does not make the item "could not check"', async () => {
    const pol = withSlot(page(html('Policies', `<a href="${S}/files/curriculum-map.pdf">Music curriculum map</a>`), `${S}/policies`), 'policies');
    const blocked = { url: `${S}/files/curriculum-map.pdf`, status: 0, contentType: '', lastModified: null, pdfDate: null, blocked: true, robots: true } as DocMeta;
    const r = await run('audit.music-plan', site([home([]), pol], [blocked], { phase: 'secondary', sector: 'maintained' }));
    expect(r.outcome).not.toBe('not_determined');
  });
});

describe('a school quick check (20 Dec 2026)', () => {
  it('reads the content when a theme class on <html> and odd markup hide the main element', async () => {
    const { parsePage } = await import('../../src/crawler/parse');
    const body = '<p>' + 'Our curriculum is broad and balanced and every pupil studies a wide range of subjects. '.repeat(4) + '</p>';
    const p = parsePage(`<!DOCTYPE html><html class="theme cookies-off"><head><title>Curriculum</title><script>var a=1</script></head><body><div id="wrap"><header><nav><a href="/">Home</a></nav></header><div class="post-entry"><h1>Curriculum</h1>${body}</div></div></body></html>`, `${S}/curriculum`);
    expect(p.mainText).toContain('broad and balanced');
    expect(p.thin).toBe(false);
  });
  it('a music learning journey is not the music development plan', async () => {
    const { analyser } = await import('../../src/checks/audit/matcher');
    const text = 'Developing musicians. Music curriculum learning journey. Year 7 to Year 11. Co-curricular music clubs run every week.';
    const doc = { ...readDoc(`${S}/files/journey.pdf`, text), title: 'Developing', ...analyser(auditItems)(text, 'Developing\nMusic curriculum learning journey') };
    const m = withSlot(page(html('Music', `<a href="${S}/files/journey.pdf">Music Curriculum Learning Journey</a>`), `${S}/music`), 'follow');
    expect((await run('audit.music-plan', site([home([]), m], [doc], { phase: 'secondary', sector: 'academy' }))).outcome).not.toBe('found');
  });
  it('a sister academy\'s register of interests on the trust website is not this school\'s', async () => {
    const { otherSchoolsFile } = await import('../../src/checks/audit/matcher');
    const school = { name: 'Riverside Academy Southside', group_name: 'Riverside Schools Trust' } as CheckContext['school'];
    expect(otherSchoolsFile({ school }, 'Riverside Academy Northgate Business and Pecuniary Interests', `${T}/files/RAN-Business-and-Pecuniary-Interests.pdf`)).toBe(true);
    expect(otherSchoolsFile({ school }, 'Riverside Academy Southside Business and Pecuniary Interests', `${T}/files/RAS-Business-and-Pecuniary-Interests.pdf`)).toBe(false);
    expect(otherSchoolsFile({ school }, 'Business and pecuniary interests 2025-26', `${T}/files/RST-Business-Interests.pdf`)).toBe(false);
  });
});

describe('one word per line PDFs (20 Dec 2026)', () => {
  it('still matches phrases', async () => {
    const { analyser } = await import('../../src/checks/audit/matcher');
    const text = 'Pupil premium strategy statement. This statement details our use of pupil premium funding to help disadvantaged pupils and the outcomes last year.'.split(' ').join('\n');
    expect(analyser(auditItems)(text, 'Pupil premium strategy statement').matches?.['pupil-premium']).toBeTruthy();
  });
});
