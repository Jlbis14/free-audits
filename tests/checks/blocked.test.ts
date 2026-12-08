import { describe, expect, it } from 'vitest';
import { assessFreshness } from '../../src/checks/audit/freshness';
import { contentChecks } from '../../src/checks/audit/content-item';
import { auditItems } from '../../src/checks/registry';
import { brokenLinks } from '../../src/checks/seo/broken-links';
import { emptyPage } from '../../src/crawler/parse';
import type { DocMeta } from '../../src/types';
import { NOW, ctxOf, page } from '../helpers';

const checks = contentChecks(auditItems);
const get = (id: string) => checks.find((c) => c.id === id)!;
const blockedPage = (url: string) => ({ ...emptyPage(url, 403, url, true), blocked: true });

describe('blocked pages', () => {
  const home = page('<html><body><h1>Home</h1><a href="/behaviour">Behaviour policy</a></body></html>');

  it('are not reported as broken links', async () => {
    expect((await brokenLinks.run(ctxOf([home, blockedPage('https://school.example/behaviour')]))).status).toBe('pass');
  });

  it('leave a statutory item unchecked rather than failed', async () => {
    const r = await get('audit.behaviour').run(ctxOf([home, blockedPage('https://school.example/behaviour')]));
    expect(r.status).toBe('na');
    expect(r.urls?.[0]?.note).toBe('Blocked');
  });

  it('stop missing items failing when most of the site was blocked', async () => {
    const ctx = ctxOf([home, ...[1, 2, 3].map((n) => blockedPage(`https://school.example/p${n}`))]);
    expect((await get('audit.pupil-premium').run(ctx)).status).toBe('na');
  });

  it('still fail missing items when only a few pages were blocked', async () => {
    const live = [1, 2, 3, 4, 5, 6].map((n) => page('<html><body><h1>Page</h1></body></html>', `https://school.example/q${n}`));
    const ctx = ctxOf([home, ...live, blockedPage('https://school.example/p1')]);
    expect((await get('audit.pupil-premium').run(ctx)).status).toBe('fail');
  });
});

describe('dates inside documents', () => {
  const doc = (text: string): DocMeta => ({ url: 'https://school.example/a.pdf', status: 200, contentType: 'application/pdf', lastModified: null, pdfDate: '2019-01-01', text });

  it('prefer the review date written in the document over the file date', () => {
    const f = assessFreshness({ maxAgeMonths: 12, text: '', docs: [doc('Last reviewed: 1 September 2026')], names: [], now: NOW });
    expect(f.state).toBe('current');
  });

  it('accept a future next review date found in the document', () => {
    const f = assessFreshness({ maxAgeMonths: 12, text: '', docs: [doc('Next review date: July 2027')], names: [], now: NOW });
    expect(f.state).toBe('current');
  });

  it('fall back to the file date when the document has no date', () => {
    const f = assessFreshness({ maxAgeMonths: 12, text: '', docs: [doc('No dates in here at all, just policy wording.')], names: [], now: NOW });
    expect(f.state).toBe('stale');
  });
});
