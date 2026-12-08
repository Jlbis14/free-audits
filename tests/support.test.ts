import { describe, expect, it } from 'vitest';
import scoring from '../config/scoring.json';
import { academicYearStarts, currentAcademicStart, documentedDates, extractDates, nextReviewDates, pdfInfoDate } from '../src/crawler/dates';
import { parsePage } from '../src/crawler/parse';
import { isCrawlable, isSameSite, normalise } from '../src/crawler/url';
import { allChecks } from '../src/checks/registry';
import { runChecks } from '../src/checks/runner';
import { band, score } from '../src/scoring/score';
import type { ScoringConfig, StoredResult } from '../src/types';
import { ctxOf, NOW, fixture, page } from './helpers';

describe('dates', () => {
  it('reads common formats', () => {
    const ds = extractDates('Reviewed 3rd September 2024, then 12/10/2025 and 2026-01-05 and March 2025.').map((d) => d.toISOString().slice(0, 10));
    expect(ds).toEqual(expect.arrayContaining(['2024-09-03', '2025-10-12', '2026-01-05', '2025-03-01']));
  });
  it('separates review dates from next review dates', () => {
    const t = 'Last reviewed: 14 October 2025. Next review: 14 October 2026.';
    expect(documentedDates(t)[0].toISOString().slice(0, 10)).toBe('2025-10-14');
    expect(nextReviewDates(t)[0].toISOString().slice(0, 10)).toBe('2026-10-14');
  });
  it('reads academic years', () => {
    expect(academicYearStarts('Policy 2023-24 and 2024/2025 and 2022 to 2023')).toEqual([2023, 2024, 2022]);
  });
  it('knows the academic year', () => {
    expect(currentAcademicStart(new Date('2026-12-04'))).toBe(2026);
    expect(currentAcademicStart(new Date('2026-03-04'))).toBe(2025);
  });
  it('reads a PDF date', () => {
    const bytes = new TextEncoder().encode('%PDF-1.4 /ModDate (D:20240912101500Z)');
    expect(pdfInfoDate(bytes)).toBe('2024-09-12');
  });
});

describe('urls and parsing', () => {
  it('normalises', () => {
    expect(normalise('/a/b/?utm_source=x#top', 'https://School.example/')).toBe('https://school.example/a/b');
    expect(normalise('mailto:a@b.c', 'https://school.example')).toBeNull();
  });
  it('knows same sites and crawlable files', () => {
    expect(isSameSite('https://www.school.example/a', 'https://school.example')).toBe(true);
    expect(isCrawlable('https://school.example/a.pdf')).toBe(false);
  });
  it('parses a page', () => {
    const p = parsePage(fixture('good.html'), 'https://school.example/');
    expect(p.title).toContain('Test School');
    expect(p.h1).toEqual(['Welcome']);
    expect(p.schemaTypes).toContain('School');
  });
});

describe('scoring', () => {
  const cfg = scoring as ScoringConfig;
  const r = (category: string, severity: StoredResult['severity'], status: StoredResult['status']): StoredResult => ({ checkId: 'x', module: 'seo', category, title: 't', severity, status, summary: '' });
  it('weights by severity and ignores not applicable results', () => {
    const s = score([r('metadata', 'critical', 'pass'), r('metadata', 'low', 'fail'), r('metadata', 'high', 'na')], cfg);
    expect(s.categories.metadata).toBeCloseTo(83.3, 1);
  });
  it('averages categories by weight', () => {
    const s = score([r('metadata', 'high', 'pass'), r('social', 'high', 'fail')], cfg);
    expect(s.overall).toBeCloseTo(80, 0);
  });
  it('gives half marks for a warning', () => {
    expect(score([r('links', 'high', 'warn')], cfg).overall).toBe(50);
  });
  it('has no score without results', () => {
    expect(score([], cfg).overall).toBeNull();
    expect(band(85)).toBe('good');
    expect(band(65)).toBe('fair');
    expect(band(20)).toBe('poor');
  });
});

describe('registry and runner', () => {
  it('has unique ids and known categories', () => {
    const ids = allChecks().map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const c of allChecks()) expect(Object.keys(scoring.categories)).toContain(c.category);
  });
  it('isolates a failing check', async () => {
    const boom = { id: 'x.boom', module: 'seo' as const, category: 'metadata', title: 'Boom', severity: 'low' as const, run: () => { throw new Error('nope'); } };
    const out = await runChecks([boom], ctxOf([page(fixture('good.html'))]));
    expect(out[0].status).toBe('warn');
    expect(out[0].summary).toContain('nope');
  });
  it('runs every check against a page', async () => {
    const out = await runChecks(allChecks(), ctxOf([page(fixture('good.html'))], { now: NOW }));
    expect(out.length).toBe(allChecks().length);
  });
});
