import { describe, expect, it } from 'vitest';
import { accessibility } from '../../src/checks/audit/accessibility';
import { contactDetails } from '../../src/checks/audit/contact-details';
import { contentChecks } from '../../src/checks/audit/content-item';
import { cookieBanner } from '../../src/checks/audit/cookie-banner';
import { documentCandidates, nextDocuments } from '../../src/checks/audit/matcher';
import { auditItems } from '../../src/checks/registry';
import { ctxOf, fixture, page, readDoc } from '../helpers';

const checks = contentChecks(auditItems);
const get = (id: string) => checks.find((c) => c.id === id)!;

const home = page('<html><body><h1>Home</h1><a href="/policies">Policies</a><a href="/safeguarding">Safeguarding</a></body></html>');
const policies = page(fixture('policies.html'), 'https://school.example/policies');
const safeguarding = page(fixture('safeguarding.html'), 'https://school.example/safeguarding');
const BEH = 'https://school.example/policies/behaviour-policy-2023-24.pdf';
const SAFE = 'https://school.example/policies/safeguarding-and-child-protection-policy.pdf';
const opened = {
  [BEH]: readDoc(BEH, 'Behaviour policy. Our expectations, rewards and sanctions, and how we use detentions and suspensions.'),
  [SAFE]: readDoc(SAFE, 'Safeguarding and child protection policy. The designated safeguarding lead (DSL) follows Keeping children safe in education.')
};
const site = (over = {}) => ctxOf([home, policies, safeguarding], { documents: opened, ...over });

describe('published checks', () => {
  it('finds a policy by link text and document', async () => {
    const r = await get('audit.behaviour').run(site());
    expect(r.status).toBe('pass');
    expect(r.urls?.[0]?.url).toContain('behaviour-policy-2023-24.pdf');
  });
  it('finds a page by its title', async () => {
    expect((await get('audit.safeguarding').run(site())).urls?.[0]?.url).toBe('https://school.example/safeguarding');
  });
  it('accepts an external Ofsted link', async () => {
    expect((await get('audit.ofsted').run(site())).status).toBe('pass');
  });
  it('fails when an item is missing', async () => {
    const r = await get('audit.pupil-premium').run(site());
    expect(r.status).toBe('fail');
    expect(r.fix).toContain('pupil premium');
  });
  it('skips items that do not apply to the phase', async () => {
    expect((await get('audit.sports-premium').run(site())).status).toBe('na');
    const primary = site({ school: { name: 'P', url: 'https://school.example', group_name: '', phase: 'primary' } });
    expect((await get('audit.sports-premium').run(primary)).status).toBe('fail');
  });
  it('does not mistake admissions for mission', async () => {
    const p = page('<html><head><title>Admissions</title></head><body><h1>Admissions</h1></body></html>', 'https://school.example/admissions');
    const r = await get('audit.ethos').run(ctxOf([p]));
    // Ethos is a "should" in DfE guidance, so a missing page is worth improving rather than a legal gap.
    expect(r.status).toBe('warn');
    expect(r.summary).toMatch(/not found/);
  });
  it('fails when a document does not open', async () => {
    const docs = { [BEH]: { url: BEH, status: 404, contentType: '', lastModified: null, pdfDate: null } };
    const r = await get('audit.behaviour').run(site({ documents: docs }));
    expect(r.status).toBe('fail');
    expect(r.outcome).toBe('not_found');
    expect(r.summary).toMatch(/only link to it is broken/);
  });
});

describe('matching and years', () => {
  it('finds an item named in a section heading', async () => {
    const p = page('<html><head><title>About us</title></head><body><h1>About us</h1><h2>Our ethos and values</h2></body></html>', 'https://school.example/about');
    expect((await get('audit.ethos').run(ctxOf([p]))).status).toBe('pass');
  });
  it('accepts a page that lists last year and this year', async () => {
    const p = page('<html><head><title>Admissions</title></head><body><h1>Admissions</h1><p>Arrangements 2026-27 and 2025-26 are below.</p><a href="/a-2025-26.pdf">Admissions 2025-26</a></body></html>', 'https://school.example/admissions');
    expect((await get('audit.admissions.current').run(ctxOf([p]))).status).toBe('pass');
  });
});

describe('currency checks', () => {
  it('flags last year in a file name', async () => {
    const r = await get('audit.behaviour.current').run(site());
    expect(r.status).toBe('fail');
    expect(r.summary).toContain('2023-24');
  });
  it('flags a stated date older than twelve months', async () => {
    const r = await get('audit.safeguarding.current').run(site());
    expect(r.status).toBe('fail');
    expect(r.summary).toContain('2024-09-03');
  });
  it('accepts a future review date', async () => {
    const c = ctxOf([home, page('<html><head><title>Complaints procedure</title></head><body><h1>Complaints</h1><p>Our complaints procedure has an informal stage and a formal stage. Reviewed 14 October 2025. Next review 14 October 2027.</p></body></html>', 'https://school.example/complaints')]);
    expect((await get('audit.complaints.current').run(c)).status).toBe('pass');
  });
  it('uses the PDF date when the page has none', async () => {
    const url = 'https://school.example/policies/safeguarding-and-child-protection-policy.pdf';
    const p = page('<html><head><title>Policies</title></head><body><h1>Policies</h1><a href="/policies/safeguarding-and-child-protection-policy.pdf">Safeguarding policy</a></body></html>', 'https://school.example/p');
    const body = 'Safeguarding policy. Our designated safeguarding lead deals with every concern.';
    const fresh = { [url]: readDoc(url, body, { pdfDate: '2026-09-10' }) };
    const r = await get('audit.safeguarding.current').run(ctxOf([p], { documents: fresh }));
    expect(r.status).toBe('pass');
    expect(r.evidence?.date_source).toBe('pdf_meta');
    const old = { [url]: readDoc(url, body, { pdfDate: '2024-01-10' }) };
    expect((await get('audit.safeguarding.current').run(ctxOf([p], { documents: old }))).status).toBe('fail');
  });
  it('reports "date unknown" without counting it against the school when no date can be read', async () => {
    const p = page('<html><head><title>Charging and remissions</title></head><body><h1>Charging</h1><p>We do not charge for activities in school time. Remissions are set out below.</p></body></html>', 'https://school.example/charging');
    const r = await get('audit.charging.current').run(ctxOf([p]));
    expect(r.status).toBe('na');
    expect(r.summary).toMatch(/date unknown/);
    expect(r.evidence?.date_source).toBe('none');
  });
  it('is not applicable without a review period', async () => {
    expect((await get('audit.ethos.current').run(site())).status).toBe('na');
  });
  it('lists the documents worth fetching, but not links to official services', () => {
    const list = documentCandidates(site(), auditItems);
    expect(list).toContain(BEH);
    expect(list.some((u) => u.includes('ofsted.gov.uk'))).toBe(false);
  });
  it('follows a policy list on the trust website one click further', async () => {
    const T = 'https://riversideschoolstrust.org';
    const pol = page(`<html><head><title>Policies</title></head><body><main><h1>Policies</h1>
      <a href="${T}/governance/trust-policies/#whistleblowing">Whistleblowing Policy (RST)</a>
      <a href="${T}/governance/trust-policies/#charging">Contributions and Charging Policy (RST)</a>
      <a href="/document/whistleblowing-policy-exams-2026-27/">Whistleblowing Policy (Exams) 2026-27</a></main></body></html>`, 'https://school.example/policies');
    const ctx = ctxOf([home, pol]);
    const first = nextDocuments(ctx, auditItems, {}, 60);
    // One trust page for both items, opened once; the exams copy is ruled out.
    const trustPage = first.filter((u) => u.startsWith(T));
    expect(trustPage).toHaveLength(1);
    expect(trustPage[0]).toMatch(/trust-policies\/?$/);
    expect(first.some((u) => u.includes('exams'))).toBe(false);
    const list = readDoc(trustPage[0], 'Trust policies. Our trust policies apply to every academy in the trust. '.repeat(3), {
      kind: 'html', contentType: 'text/html', title: 'Trust policies',
      links: [{ href: `${T}/files/whistleblowing-policy.pdf`, text: 'Whistleblowing Policy' }, { href: `${T}/files/charging.pdf`, text: 'Contributions and Charging Policy' }]
    });
    const second = nextDocuments(ctx, auditItems, { [list.url]: list }, 60);
    expect(second).toEqual(expect.arrayContaining([`${T}/files/whistleblowing-policy.pdf`, `${T}/files/charging.pdf`]));
    const wb = readDoc(`${T}/files/whistleblowing-policy.pdf`, 'Whistleblowing policy. Staff can raise a concern about wrongdoing in confidence and are protected from detriment under the Public Interest Disclosure Act.');
    const r = await get('audit.whistleblowing').run(ctxOf([home, pol], { documents: { [list.url]: list, [wb.url]: wb } }));
    expect(r.status).toBe('pass');
    expect(r.found_on).toBe('trust');
  });
  it('never calls a document missing when its link names it, even if the text does not confirm it', async () => {
    const url = 'https://school.example/uploads/Allergy-Policy-2026-27.pdf';
    const pol = page(`<html><head><title>Policies</title></head><body><main><h1>Policies</h1><a href="${url}">Allergy Safety Policy</a></main></body></html>`, 'https://school.example/policies');
    const odd = readDoc(url, 'Part A is the fixed trust policy and must not be amended by individual academies. Part B is the academy schedule. '.repeat(2));
    const r = await get('audit.allergy').run(ctxOf([home, pol], { documents: { [url]: odd } }));
    expect(r.outcome).toBe('not_determined');
    const web = readDoc(url, 'Please wait while we check your browser before you can download this file. '.repeat(3), { kind: 'html', contentType: 'text/html' });
    const w = await get('audit.allergy').run(ctxOf([home, pol], { documents: { [url]: web } }));
    expect(w.outcome).toBe('not_determined');
    expect(w.summary).toMatch(/web page instead of the file/);
  });
  it('does not count one subject as the whole curriculum', async () => {
    const art = 'https://school.example/uploads/Curriculum-Overview-Table-ART-2026-27.pdf';
    const subj = page(`<html><head><title>Art</title></head><body><main><h1>Art</h1><a href="${art}">Curriculum overview</a></main></body></html>`, 'https://school.example/curriculum/art');
    const docs = { [art]: readDoc(art, 'Art curriculum overview. Year 7 to Year 11. Key stage 3 sequence of learning in art and design, with intent and implementation for each unit.') };
    const one = await get('audit.curriculum').run(ctxOf([home, subj], { documents: docs }));
    expect(one.outcome).toBe('partial');
    expect(one.summary).toMatch(/one subject \(art\)/);
    const main = page('<html><head><title>Curriculum</title></head><body><main><h1>Curriculum</h1><p>Our curriculum is sequenced from Key Stage 3 to Key Stage 4. Every subject sets out its intent and implementation, and parents can find each subject below.</p><a href="/curriculum/art">Art</a></main></body></html>', 'https://school.example/curriculum');
    const both = await get('audit.curriculum').run(ctxOf([home, main, subj], { documents: docs }));
    expect(both).toMatchObject({ status: 'pass', outcome: 'found' });
    expect(both.urls?.[0]?.url).toBe('https://school.example/curriculum');
  });
  it('opens one document per item first, and no more for an item once it is found', () => {
    const links = ['behaviour-policy', 'behaviour-policy-2019', 'whistleblowing-policy', 'whistleblowing-procedure', 'charging-policy', 'uniform-policy']
      .map((n) => `<a href="/docs/${n}.pdf">${n.replace(/-/g, ' ')}</a>`).join('');
    const pol = page(`<html><head><title>Policies</title></head><body><main><h1>Policies</h1>${links}</main></body></html>`, 'https://school.example/policies');
    const ctx = ctxOf([home, pol]);
    const first = nextDocuments(ctx, auditItems, {}, 60);
    expect(first.filter((u) => u.includes('behaviour')).length).toBe(1);
    expect(first).toEqual(expect.arrayContaining(['https://school.example/docs/whistleblowing-policy.pdf', 'https://school.example/docs/uniform-policy.pdf']));
    // Behaviour is found in the first document, so the second round opens the next whistleblowing candidate, not the 2019 copy.
    const opened = Object.fromEntries(first.map((u) => [u, readDoc(u, u.includes('behaviour') ? 'Behaviour policy. Our behaviour policy sets out rewards and sanctions, exclusions and how we prevent bullying.' : 'Unrelated text about something else entirely, long enough to read. '.repeat(4))]));
    const second = nextDocuments(ctx, auditItems, opened, 60);
    expect(second).toContain('https://school.example/docs/whistleblowing-procedure.pdf');
    expect(second.some((u) => u.includes('behaviour'))).toBe(false);
    expect(nextDocuments(ctx, auditItems, {}, 2)).toHaveLength(2);
  });
});

describe('contact, cookies and accessibility', () => {
  it('contact details', async () => {
    expect((await contactDetails.run(site())).status).toBe('pass');
    expect((await contactDetails.run(ctxOf([home]))).status).toBe('fail');
  });
  it('cookie banner', async () => {
    expect((await cookieBanner.run(site())).status).toBe('fail');
    const withBanner = page('<html><body><div id="CookieBanner" class="cookie-consent"></div></body></html>');
    expect((await cookieBanner.run(ctxOf([withBanner]))).status).toBe('pass');
  });
  it('accessibility', async () => {
    expect((await accessibility.run(site())).status).toBe('na');
    const v = (impact: string) => site({ axe: [{ url: 'https://school.example/', violations: [{ id: 'x', impact, help: 'Problem', nodes: 3 }] }] });
    expect((await accessibility.run(v('serious'))).status).toBe('fail');
    expect((await accessibility.run(v('minor'))).status).toBe('warn');
    expect((await accessibility.run(site({ axe: [{ url: 'https://school.example/', violations: [] }] }))).status).toBe('pass');
  });
});
