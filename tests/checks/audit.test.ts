import { describe, expect, it } from 'vitest';
import { accessibility } from '../../src/checks/audit/accessibility';
import { contactDetails } from '../../src/checks/audit/contact-details';
import { contentChecks } from '../../src/checks/audit/content-item';
import { cookieBanner } from '../../src/checks/audit/cookie-banner';
import { documentCandidates } from '../../src/checks/audit/matcher';
import { auditItems } from '../../src/checks/registry';
import { ctxOf, fixture, page } from '../helpers';

const checks = contentChecks(auditItems);
const get = (id: string) => checks.find((c) => c.id === id)!;

const home = page('<html><body><h1>Home</h1><a href="/policies">Policies</a><a href="/safeguarding">Safeguarding</a></body></html>');
const policies = page(fixture('policies.html'), 'https://school.example/policies');
const safeguarding = page(fixture('safeguarding.html'), 'https://school.example/safeguarding');
const site = (over = {}) => ctxOf([home, policies, safeguarding], over);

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
    const docs = { 'https://school.example/policies/behaviour-policy-2023-24.pdf': { url: 'https://school.example/policies/behaviour-policy-2023-24.pdf', status: 404, contentType: '', lastModified: null, pdfDate: null } };
    expect((await get('audit.behaviour').run(site({ documents: docs }))).status).toBe('fail');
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
    const c = ctxOf([home, page('<html><head><title>Complaints procedure</title></head><body><h1>Complaints</h1><p>Reviewed 14 October 2025. Next review 14 October 2027.</p></body></html>', 'https://school.example/complaints')]);
    expect((await get('audit.complaints.current').run(c)).status).toBe('pass');
  });
  it('uses the PDF date when the page has none', async () => {
    const url = 'https://school.example/policies/safeguarding-and-child-protection-policy.pdf';
    const p = page('<html><head><title>Policies</title></head><body><h1>Policies</h1><a href="/policies/safeguarding-and-child-protection-policy.pdf">Safeguarding policy</a></body></html>', 'https://school.example/p');
    const fresh = { [url]: { url, status: 200, contentType: 'application/pdf', lastModified: null, pdfDate: '2026-09-10' } };
    expect((await get('audit.safeguarding.current').run(ctxOf([p], { documents: fresh }))).status).toBe('pass');
    const old = { [url]: { url, status: 200, contentType: 'application/pdf', lastModified: null, pdfDate: '2024-01-10' } };
    expect((await get('audit.safeguarding.current').run(ctxOf([p], { documents: old }))).status).toBe('fail');
  });
  it('warns when no date can be read', async () => {
    const p = page('<html><head><title>Charging and remissions</title></head><body><h1>Charging</h1><p>We do not charge.</p></body></html>', 'https://school.example/charging');
    expect((await get('audit.charging.current').run(ctxOf([p]))).status).toBe('warn');
  });
  it('is not applicable without a review period', async () => {
    expect((await get('audit.ethos.current').run(site())).status).toBe('na');
  });
  it('lists the documents worth fetching', () => {
    expect(documentCandidates(site(), auditItems)).toContain('https://school.example/policies/behaviour-policy-2023-24.pdf');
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
