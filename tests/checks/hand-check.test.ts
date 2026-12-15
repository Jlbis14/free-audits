// Regression tests from the 15 Dec 2026 hand check and the 8 Dec D1 runs (brief P0.4, P0.5 and "Statutory hand check").
// One test per pattern, so none of them comes back.
import { describe, expect, it } from 'vitest';
import { brokenPolicyLinks, contentChecks } from '../../src/checks/audit/content-item';
import { assessFreshness } from '../../src/checks/audit/freshness';
import { auditItems } from '../../src/checks/registry';
import type { CheckContext, DocMeta, PageData } from '../../src/types';
import { NOW, ctxOf, page, readDoc } from '../helpers';

const checks = contentChecks(auditItems);
const run = async (id: string, ctx: CheckContext) => checks.find((c) => c.id === id)!.run(ctx);
const S = 'https://school.example';

const policiesPage = (links: [string, string][]): PageData =>
  page(`<html><head><title>Policies</title></head><body><h1>Policies</h1><ul>${links.map(([href, text]) => `<li><a href="${href}">${text}</a></li>`).join('')}</ul></body></html>`, `${S}/policies`);

const site = (pages: PageData[], docs: DocMeta[] = [], over: Partial<CheckContext> = {}): CheckContext =>
  ctxOf([page('<html><body><h1>Home</h1><a href="/policies">Policies</a></body></html>'), ...pages], { documents: Object.fromEntries(docs.map((d) => [d.url, d])), ...over });

const EQUALITY_TEXT = 'This policy sets out how we meet the public sector equality duty under the Equality Act 2010. Our equality objectives are listed below.';

describe('1. title synonyms', () => {
  it.each([
    'Equalities Information and Objectives Policy',
    'Equalities Analysis and Objectives',
    'Equality, Diversity and Inclusion Policy 2026-2029',
    'Single Equalities Policy and Accessibility Plan'
  ])('finds equality objectives titled "%s"', async (title) => {
    const url = `${S}/docs/${encodeURIComponent(title)}.pdf`;
    const ctx = site([policiesPage([[url, title]])], [readDoc(url, `${title}. ${EQUALITY_TEXT}`)]);
    const r = await run('audit.equality', ctx);
    expect(r.status).toBe('pass');
    expect(r.outcome).toBe('found');
    expect(r.confidence).toBe('high');
  });

  it('finds an accessibility plan titled "School Access Plan"', async () => {
    const url = `${S}/docs/school-access-plan.pdf`;
    const ctx = site([policiesPage([[url, 'School Access Plan']])], [readDoc(url, 'School access plan. How we improve the physical environment and access to the curriculum for disabled pupils.')]);
    expect((await run('audit.accessibility-plan', ctx)).status).toBe('pass');
  });

  it('lets one document satisfy two items', async () => {
    const url = `${S}/docs/single-equalities-policy-and-accessibility-plan.pdf`;
    const text = `Single Equalities Policy and Accessibility Plan. ${EQUALITY_TEXT} Our accessibility plan improves access to the curriculum and the physical environment for disabled pupils.`;
    const ctx = site([policiesPage([[url, 'Single Equalities Policy and Accessibility Plan']])], [readDoc(url, text)]);
    expect((await run('audit.equality', ctx)).status).toBe('pass');
    expect((await run('audit.accessibility-plan', ctx)).status).toBe('pass');
  });
});

describe('2. SENCO role synonyms', () => {
  it.each(['Inclusion Lead', 'Inclusion Leader', 'SENDCo', 'SEN Coordinator', 'Head of SEND', 'Director of Inclusion'])('accepts "%s" with a name', async (role) => {
    const p = page(`<html><head><title>SEND</title></head><body><main><h1>SEND</h1><p>Our ${role} is Mrs Jane Brown (jbrown@school.example).</p></main></body></html>`, `${S}/send`);
    const r = await run('audit.senco', site([p]));
    expect(r.status).toBe('pass');
    expect(r.outcome).toBe('found');
  });

  it('records a SEND email and phone with no name as partial, not missing (pattern 8)', async () => {
    const p = page(`<html><head><title>SEND</title></head><body><main><h1>SEND</h1><p>Contact the SENCO on send@school.example or 01234 567890.</p></main></body></html>`, `${S}/send`);
    const r = await run('audit.senco', site([p]));
    expect(r.status).toBe('warn');
    expect(r.outcome).toBe('partial');
  });
});

describe('3. content inside linked documents', () => {
  it('finds the SENCO named only in the SEN information report PDF', async () => {
    const pdf = `${S}/uploads/sen-information-report-2026.pdf`;
    const sendPage = page(`<html><head><title>SEND</title></head><body><main><h1>Special educational needs</h1><p>Read our report.</p><a href="${pdf}">Download</a></main></body></html>`, `${S}/send`);
    const ctx = site([sendPage], [readDoc(pdf, 'SEN Information Report 2026. Our SENCO is Mr David Okafor, who leads provision for pupils with SEND.')]);
    const r = await run('audit.senco', ctx);
    expect(r.status).toBe('pass');
    expect(r.urls?.[0]?.url).toBe(pdf);
  });

  it('reads a policy held on Google Drive and counts it as the school\'s', async () => {
    const drive = 'https://drive.google.com/file/d/abc/view';
    const ctx = site([policiesPage([[drive, 'Equality objectives']])], [readDoc(drive, EQUALITY_TEXT)]);
    const r = await run('audit.equality', ctx);
    expect(r.status).toBe('pass');
    expect(r.found_on).toBe('school');
  });
});

describe('4 and 5. pages that need a browser', () => {
  it('does not call a script-built policy list "missing": it is not determined until read', async () => {
    const url = `${S}/docs/equality.pdf`;
    const ctx = site([policiesPage([[url, 'Equality objectives']])], [{ url, status: 503, contentType: 'text/html', lastModified: null, pdfDate: null, blocked: true }]);
    const r = await run('audit.equality', ctx);
    expect(r.status).toBe('na');
    expect(r.outcome).toBe('not_determined');
  });

  it('treats a scanned PDF with the right title as not determined, never as found on title alone', async () => {
    const url = `${S}/docs/equality-objectives.pdf`;
    const ctx = site([policiesPage([[url, 'Equality objectives']])], [{ url, status: 200, contentType: 'application/pdf', lastModified: null, pdfDate: null, kind: 'pdf', textLength: 0 }]);
    expect((await run('audit.equality', ctx)).outcome).toBe('not_determined');
  });
});

describe('6. trust and federation policies', () => {
  it('reports found_on = trust for a trust-hosted policy linked from the school', async () => {
    const trustUrl = 'https://bigtrust.org.uk/policies/equality-objectives';
    const home = page(`<html><body><h1>Home</h1><footer><a href="https://bigtrust.org.uk/">Part of Big Learning Trust</a></footer><a href="/policies">Policies</a></body></html>`);
    const ctx = ctxOf([home, policiesPage([[trustUrl, 'Equality objectives (trust)']])], { documents: { [trustUrl]: readDoc(trustUrl, EQUALITY_TEXT, { kind: 'html' }) } });
    const r = await run('audit.equality', ctx);
    expect(r.status).toBe('pass');
    expect(r.found_on).toBe('trust');
  });

  it('uses the trust website on the school record too', async () => {
    const trustUrl = 'https://anothertrust.example/equality';
    const ctx = site([policiesPage([[trustUrl, 'Equality information']])], [readDoc(trustUrl, EQUALITY_TEXT, { kind: 'html' })], {
      school: { name: 'S', url: S, group_name: '', phase: 'primary', trust_url: 'anothertrust.example' }
    });
    expect((await run('audit.equality', ctx)).found_on).toBe('trust');
  });
});

describe('7. out of date is not missing', () => {
  it('reports equality objectives dated 2022-24 as found but out of date', async () => {
    const url = `${S}/docs/equality-objectives-2022-24.pdf`;
    const ctx = site([policiesPage([[url, 'Equality objectives 2022-24']])], [readDoc(url, `${EQUALITY_TEXT} Approved 12 May 2020.`)]);
    expect((await run('audit.equality', ctx)).status).toBe('pass');
    const cur = await run('audit.equality.current', ctx);
    expect(cur.status).toBe('fail');
    expect(cur.summary).toMatch(/published but out of date/);
  });
});

describe('9. wrong documents that used to pass (D1 runs 1 to 4)', () => {
  it('does not accept an anti-bullying page as the behaviour policy', async () => {
    const p = page('<html><head><title>Anti-bullying</title></head><body><main><h1>Anti-bullying policy</h1><p>We do not tolerate bullying. Sanctions apply.</p></main></body></html>', `${S}/anti-bullying`);
    const r = await run('audit.behaviour', site([p]));
    expect(r.outcome).toBe('not_found');
  });

  it('does not accept an exams complaints policy as the complaints procedure', async () => {
    const url = `${S}/docs/exams-complaints-policy.pdf`;
    const ctx = site([policiesPage([[url, 'Exams complaints policy']])], [readDoc(url, 'Exams complaints policy. JCQ. Stage 1 informal complaint about examinations. Updated 2018.')]);
    const r = await run('audit.complaints', ctx);
    expect(r.outcome).toBe('not_found');
    expect(JSON.stringify(r.evidence)).toMatch(/Not this item/);
  });

  it('rejects an exams complaints document by its own opening words, even under a vague link', async () => {
    const url = `${S}/docs/complaints.pdf`;
    const ctx = site([policiesPage([[url, 'Complaints']])], [readDoc(url, 'Examinations complaints procedure. Stage 1: speak to the exams officer.', { title: 'Examinations complaints procedure' })]);
    expect((await run('audit.complaints', ctx)).outcome).toBe('not_found');
  });

  it('does not accept a county council email bulletin as the school\'s financial information', async () => {
    const home = page('<html><body><a href="https://content.govdelivery.com/accounts/UKESCC/3a9f1c">Annual report and accounts update</a></body></html>');
    const r = await run('audit.finance', ctxOf([home]));
    expect(r.outcome).toBe('not_found');
    expect(JSON.stringify(r.evidence)).toMatch(/Off-site \(other\)/);
  });
});

describe('evidence item 2: one dead link does not fail a statutory check', () => {
  it('passes on the working document and reports the dead one separately', async () => {
    const dead = `${S}/uploads/2019/equality-objectives-old.pdf`;
    const live = `${S}/uploads/2026/equality-objectives.pdf`;
    const ctx = site(
      [policiesPage([[dead, 'Equality objectives'], [live, 'Equality objectives 2026']])],
      [{ url: dead, status: 404, contentType: 'text/html', lastModified: null, pdfDate: null }, readDoc(live, EQUALITY_TEXT)]
    );
    const r = await run('audit.equality', ctx);
    expect(r.status).toBe('pass');
    expect(r.urls?.[0]?.url).toBe(live);
    const b = await brokenPolicyLinks(auditItems).run(ctx);
    expect(b.status).toBe('warn');
    expect(b.urls?.map((u) => u.url)).toContain(dead);
  });
});

describe('P0.5: dates are never made up', () => {
  it('reads "Updated 2018" as the year 2018, not 1 January 2018', () => {
    const f = assessFreshness({ maxAgeMonths: 24, text: '', docs: [{ url: 'x', status: 200, contentType: 'application/pdf', lastModified: null, pdfDate: null, text: 'Complaints procedure. Updated 2018.' }], names: [], now: NOW });
    expect(f.reason).not.toContain('2018-01-01');
    expect(f.reason).toContain('2018 (year only)');
    expect(f.source).toBe('stated');
  });

  it('says where the date came from, and "none" when there is none', () => {
    expect(assessFreshness({ maxAgeMonths: 12, text: 'Next review: September 2027', docs: [], names: [], now: NOW }).source).toBe('next_review');
    expect(assessFreshness({ maxAgeMonths: 12, text: '', docs: [{ url: 'x', status: 200, contentType: '', lastModified: 'Tue, 01 Sep 2026 10:00:00 GMT', pdfDate: null }], names: [], now: NOW }).source).toBe('last_modified');
    const none = assessFreshness({ maxAgeMonths: 12, text: 'No dates here.', docs: [], names: [], now: NOW });
    expect(none.state).toBe('unknown');
    expect(none.source).toBe('none');
    expect(none.date).toBeNull();
  });
});
