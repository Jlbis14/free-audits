import { describe, expect, it } from 'vitest';
import { assessFreshness } from '../../src/checks/audit/freshness';
import { contentChecks } from '../../src/checks/audit/content-item';
import { auditItems } from '../../src/checks/registry';
import { weekdayDates } from '../../src/crawler/dates';
import { isCrawlable, isDocument, isPlaceholderPage, normalise } from '../../src/crawler/url';
import type { DocMeta } from '../../src/types';
import { NOW, ctxOf, page, readDoc } from '../helpers';

const checks = contentChecks(auditItems);
const get = (id: string) => checks.find((c) => c.id === id)!;
const doc = (url: string, over: Partial<DocMeta> = {}): DocMeta => ({ url, status: 200, contentType: 'application/pdf', lastModified: null, pdfDate: null, ...over });

describe('real site lessons', () => {
  it('skips search results, archives and placeholder pages', () => {
    expect(isCrawlable('https://school.example/?s=policy')).toBe(false);
    expect(isCrawlable('https://school.example/category/news/')).toBe(false);
    expect(isCrawlable('https://school.example/news/page/3/')).toBe(false);
    expect(isCrawlable('https://school.example/key-information/policies/')).toBe(true);
    expect(isPlaceholderPage('https://school.example/template-page/', 'Template Page')).toBe(true);
    expect(isPlaceholderPage('https://school.example/about/', 'Test School')).toBe(false);
    expect(normalise('https://school.example/a?_ga=1&x=', 'https://school.example/')).toBe('https://school.example/a');
  });

  it('treats document plugin links as documents', () => {
    expect(isDocument('https://school.example/document/complaints-policy-2026/')).toBe(true);
  });

  it('ignores a dead copy on a template page when the real policy is live', async () => {
    const home = page('<html><body><a href="/key-information/policies/">Policies</a><a href="/template-page/">Template</a></body></html>');
    const policies = page('<html><body><h1>Policies</h1><a href="/wp-content/uploads/2026/09/Behaviour-Policy.pdf">Behaviour Policy</a></body></html>', 'https://school.example/key-information/policies/');
    const template = page('<html><body><h1>Template Page</h1><a href="/wp-content/uploads/2025/01/Behaviour-Policy-old.pdf">Behaviour Policy</a></body></html>', 'https://school.example/template-page/');
    const documents = {
      'https://school.example/wp-content/uploads/2026/09/Behaviour-Policy.pdf': readDoc('https://school.example/wp-content/uploads/2026/09/Behaviour-Policy.pdf', 'Behaviour policy. Rewards and sanctions. Approval Date: November 2026 Review Date: July 2027'),
      'https://school.example/wp-content/uploads/2025/01/Behaviour-Policy-old.pdf': doc('https://school.example/wp-content/uploads/2025/01/Behaviour-Policy-old.pdf', { status: 404 })
    };
    const ctx = ctxOf([home, policies, template], { documents });
    expect((await get('audit.behaviour').run(ctx)).status).toBe('pass');
    expect((await get('audit.behaviour.current').run(ctx)).status).toBe('pass');
  });

  it('does not trust a modified date shared by a bulk upload', async () => {
    const links = ['a', 'b', 'c'].map((n) => `<a href="/wp-content/uploads/2026/09/${n}.pdf">${n === 'a' ? 'Behaviour Policy' : n}</a>`).join('');
    const home = page(`<html><body><h1>Policies</h1>${links}</body></html>`);
    const documents = Object.fromEntries(['a', 'b', 'c'].map((n) => {
      const url = `https://school.example/wp-content/uploads/2026/09/${n}.pdf`;
      return [url, doc(url, { lastModified: 'Fri, 27 Nov 2026 10:00:00 GMT' })];
    }));
    const r = await get('audit.behaviour.current').run(ctxOf([home], { documents }));
    expect(JSON.stringify(r)).not.toContain('2026-11-27');
  });

  it('matches SEND & Inclusion', async () => {
    const home = page('<html><body><a href="/send-inclusion/">SEND &amp; Inclusion</a></body></html>');
    const send = page('<html><body><h1>SEND &amp; Inclusion</h1><p>Our SEND information report.</p></body></html>', 'https://school.example/send-inclusion/');
    expect((await get('audit.send').run(ctxOf([home, send]))).status).toBe('pass');
  });

  it('counts a trust-hosted financial statements link, once its text is confirmed, and says it is on the trust site', async () => {
    const url = 'https://trust.example/governance/statutory-and-financial-information';
    const home = page(`<html><body><a href="${url}">Financial Statements</a></body></html>`);
    const documents = { [url]: readDoc(url, 'Annual report and financial statements for the year. Trustees report and balance sheet.', { kind: 'html' }) };
    const r = await get('audit.finance').run(ctxOf([home], { documents }));
    expect(r.status).toBe('pass');
    expect(r.found_on).toBe('trust');
    expect(r.summary).toContain('on the trust website');
    // Not opened yet: not determined, never "missing".
    expect((await get('audit.finance').run(ctxOf([home]))).outcome).toBe('not_determined');
  });

  it('reads term dates written without a year', () => {
    const dates = weekdayDates('Monday 7 June to Thursday 22 July', NOW);
    expect(dates.map((d) => d.toISOString().slice(0, 10))).toEqual(['2027-06-07', '2027-07-22']);
    const f = assessFreshness({ maxAgeMonths: 12, text: 'Summer term: Monday 7 June to Thursday 22 July', docs: [], names: [], now: NOW });
    expect(f.state).toBe('current');
  });

  it('accepts a results page that names this year', () => {
    expect(assessFreshness({ maxAgeMonths: 12, text: 'GCSE results summer 2026', docs: [], names: [], now: NOW }).state).toBe('current');
  });

  it('accepts a file named for this academic year', () => {
    expect(assessFreshness({ maxAgeMonths: 12, text: '', docs: [], names: ['SEND-Information-Report-2026-27.pdf'], now: NOW }).state).toBe('current');
  });
});
