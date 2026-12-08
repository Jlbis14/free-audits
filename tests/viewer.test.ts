import { afterEach, describe, expect, it, vi } from 'vitest';
import { privateHost } from '../src/api/handlers';
import { viewable, viewResponse } from '../src/api/viewer';
import { checkView } from '../src/dashboard/views';
import type { Env, School } from '../src/types';
import { testDb } from './d1';

const school = { id: 1, name: 'S', url: 'https://www.school.example', group_name: '', phase: 'secondary' } as School;

describe('document viewer', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('only shows the school site or evidence from the audit', async () => {
    const db = testDb();
    await db.prepare("INSERT INTO schools (id, name, url) VALUES (1, 'S', 'https://www.school.example')").run();
    await db.prepare('INSERT INTO runs (id, school_id) VALUES (1, 1)').run();
    await db.prepare("INSERT INTO results (run_id, check_id, module, category, title, severity, status, summary, urls) VALUES (1, 'audit.finance', 'audit', 'statutory', 'F', 'medium', 'pass', '', ?)").bind(JSON.stringify([{ url: 'https://trust.example/finance' }])).run();
    const env = { DB: db } as Env;
    expect(await viewable(env, 1, school, 'https://school.example/policies/a.pdf', privateHost)).toBe(true);
    expect(await viewable(env, 1, school, 'https://trust.example/finance', privateHost)).toBe(true);
    expect(await viewable(env, 1, school, 'https://elsewhere.example/', privateHost)).toBe(false);
    expect(await viewable(env, 1, school, 'http://127.0.0.1/', privateHost)).toBe(false);
    expect(await viewable(env, 1, school, 'javascript:alert(1)', privateHost)).toBe(false);
  });

  it('shows a PDF inline', async () => {
    vi.stubGlobal('fetch', async () => new Response(new TextEncoder().encode('%PDF-1.7 test'), { headers: { 'content-type': 'application/octet-stream' } }));
    const r = await viewResponse('https://school.example/a.pdf');
    expect(r.headers.get('content-type')).toBe('application/pdf');
    expect(r.headers.get('content-disposition')).toContain('inline');
  });

  it('shows a page sandboxed, without its scripts', async () => {
    vi.stubGlobal('fetch', async () => new Response('<html><head><title>T</title><script>steal()</script></head><body><img src="/a.jpg">Hi</body></html>', { headers: { 'content-type': 'text/html' } }));
    const r = await viewResponse('https://school.example/page');
    const body = await r.text();
    expect(r.headers.get('content-security-policy')).toContain('sandbox');
    expect(body).not.toContain('steal()');
    expect(body).toContain('<base href="https://school.example/page"');
  });

  it('explains a dead link instead of showing an error page', async () => {
    vi.stubGlobal('fetch', async () => new Response('gone', { status: 404 }));
    expect(await (await viewResponse('https://school.example/old.pdf')).text()).toContain('no longer exists');
  });

  it('links evidence to the viewer', () => {
    const run = { id: 7, school_id: 1, status: 'done' } as never;
    const html = checkView(school, run, { run_id: 7, check_id: 'audit.behaviour', module: 'audit', category: 'statutory', title: 'Behaviour policy', severity: 'critical', status: 'pass', summary: '', fix: '', urls: JSON.stringify([{ url: 'https://school.example/b.pdf' }]) } as never);
    expect(html).toContain('data-view="/runs/7/view?u=https%3A%2F%2Fschool.example%2Fb.pdf"');
    expect(html).toContain('nonce="<!--nonce-->"');
  });
});
