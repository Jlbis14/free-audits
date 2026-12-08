import { describe, expect, it } from 'vitest';
import { handle } from '../src/api/handlers';
import type { Env } from '../src/types';

const env = {} as Env;

describe('theme switch', () => {
  it('flips the cookie and returns to the page it came from', async () => {
    const res = await handle(new Request('https://audit.example/theme', { headers: { referer: 'https://audit.example/schools/3?run=2' } }), env);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe('/schools/3?run=2');
    expect(res.headers.get('set-cookie')).toContain('theme=light');
    const back = await handle(new Request('https://audit.example/theme', { headers: { cookie: 'theme=light' } }), env);
    expect(back.headers.get('set-cookie')).toContain('theme=dark');
  });

  it('never redirects to another site', async () => {
    const res = await handle(new Request('https://audit.example/theme', { headers: { referer: 'https://evil.example/x' } }), env);
    expect(res.headers.get('location')).toBe('/');
  });
});

describe('run progress', async () => {
  const { runProgress } = await import('../src/dashboard/views');
  it('counts documents as they are read', () => {
    const p = runProgress('documents', 120, 12, 18);
    expect(p.label).toBe('Reading documents, 6 of 18');
    expect(p.pct).toBeGreaterThan(70);
    expect(p.pct).toBeLessThan(90);
  });
  it('moves forward through the stages', () => {
    const steps = [runProgress(null, 0, null, null), runProgress('crawl', 150, null, null), runProgress('documents', 300, 0, 10), runProgress('evaluate', 300, null, null)];
    for (let i = 1; i < steps.length; i++) expect(steps[i].pct).toBeGreaterThan(steps[i - 1].pct);
  });
});
