import { viewable, viewResponse } from './viewer';
import { checklistCsv, resultsCsv, toCsv } from '../dashboard/csv';
import { buildChecklist } from '../dashboard/checklist';
import { auditItems } from '../checks/registry';
import { checkView, homeView, notFound, schoolView } from '../dashboard/views';
import {
  addSchool, compareResults, createRun, failRun, getResult, getResults, getRun, getSchool, getScores, pageAccess,
  listRuns, listSchools, removeSchool,
  recentPages
} from '../db/queries';
import { advance, runInfo } from '../engine';
import { accountRoutes, accountsOn, sessionUser, SHARED, type Viewer } from './accounts';
import type { Env, Phase } from '../types';

const PHASES: Phase[] = ['primary', 'secondary', 'all'];

const jsonRes = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

const page = (body: string, status = 200): Response => {
  // One small script runs on app pages, for the document viewer. A fresh nonce lets only that script run.
  const nonce = crypto.randomUUID().replace(/-/g, '');
  return new Response(body.replaceAll('<!--nonce-->', nonce), {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
      'content-security-policy': `default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; script-src 'nonce-${nonce}'; frame-src 'self'; form-action 'self'; frame-ancestors 'none'`
    }
  });
};

const csvRes = (body: string, name: string): Response =>
  new Response(body, { headers: { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="${name}"` } });

const redirect = (to: string): Response => new Response(null, { status: 303, headers: { location: to } });

/** Hosts a public tool must never be pointed at: this machine, private networks and bare IP addresses. */
export function privateHost(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (!h.includes('.') || h.includes(':')) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return true;
  return /(^|\.)(localhost|local|internal|intranet|lan|home|corp)$/.test(h);
}

export function cleanUrl(input: string, allowPrivate = false): string | null {
  try {
    const u = new URL(input.trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (u.username || u.password) return null;
    if (!allowPrivate && privateHost(u.hostname)) return null;
    return u.origin;
  } catch {
    return null;
  }
}

export async function startRun(env: Env, schoolId: number, owner: number): Promise<number | null> {
  const school = await getSchool(env.DB, schoolId, owner);
  if (!school || !school.active) return null;
  // One run at a time per school.
  const active = await env.DB.prepare("SELECT id FROM runs WHERE school_id = ? AND status IN ('queued', 'running') LIMIT 1").bind(schoolId).first<{ id: number }>();
  if (active) return active.id;
  const runId = await createRun(env.DB, schoolId, runInfo(env));
  if (env.AUDIT_WORKFLOW) {
    try {
      await env.AUDIT_WORKFLOW.create({ id: `run-${runId}`, params: { runId, schoolId } });
    } catch (err) {
      await failRun(env.DB, runId, err instanceof Error ? err.message : 'Could not start');
    }
  }
  return runId;
}

async function startMany(env: Env, group: string, owner: number): Promise<number[]> {
  const schools = (await listSchools(env.DB, owner)).filter((s) => !group || s.group_name === group);
  const ids: number[] = [];
  for (const s of schools) {
    if (s.active_run) continue;
    const id = await startRun(env, s.id, owner);
    if (id) ids.push(id);
  }
  return ids;
}

const num = (s: string | undefined): number => Number(s ?? '');

const DEFAULT_SOURCE = 'https://github.com/Jlbis14/free-audits';

/** Entry point: theme switch, accounts, then the app. Fills in the page placeholders on the way out. */
export async function handle(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const light = /(?:^|;\s*)theme=light\b/.test(req.headers.get('cookie') ?? '');
  if (url.pathname === '/theme' && req.method === 'GET') {
    const ref = req.headers.get('referer');
    let back = '/';
    try {
      if (ref && new URL(ref).origin === url.origin) back = new URL(ref).pathname + new URL(ref).search;
    } catch {
      // Go home.
    }
    return new Response(null, {
      status: 303,
      headers: { location: back, 'set-cookie': `theme=${light ? 'dark' : 'light'}; Path=/; Max-Age=31536000; SameSite=Lax; Secure; HttpOnly` }
    });
  }

  let viewer: Viewer = SHARED;
  let res: Response | null = null;
  if (accountsOn(env)) {
    res = await accountRoutes(req, env, url);
    if (!res) {
      const user = await sessionUser(req, env);
      if (user) viewer = user;
      else res = url.pathname.startsWith('/api/') ? jsonRes({ error: 'Sign in required' }, 401) : redirect('/login');
    }
  }
  res ??= await route(req, env, viewer);

  if (!(res.headers.get('content-type') ?? '').includes('text/html')) return res;
  let body = await res.text();
  if (light) body = body.replace('<html lang="en-GB">', '<html lang="en-GB" data-theme="light">');
  body = body
    .replace('<!--source-->', (env.SOURCE_URL || DEFAULT_SOURCE).replace(/"/g, ''))
    .replace('<!--account-->', viewer.email ? '<a class="btn ghost" href="/account">Account</a>' : '');
  return new Response(body, { status: res.status, headers: res.headers });
}

async function route(req: Request, env: Env, viewer: Viewer): Promise<Response> {
  const owner = viewer.id;
  const allowPrivate = env.ALLOW_PRIVATE_HOSTS === 'true';
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const parts = path.split('/').filter(Boolean);
  const method = req.method;

  if (method === 'POST') {
    const origin = req.headers.get('origin');
    if (origin && origin !== url.origin) return new Response('Forbidden', { status: 403 });
  }

  if (parts[0] === 'api') return api(req, env, url, parts.slice(1), owner, allowPrivate);

  if (method === 'GET' && path === '/') return page(homeView(await listSchools(env.DB, owner), url.searchParams.get('group') ?? '', !env.AUDIT_WORKFLOW));

  if (method === 'GET' && path === '/export/schools.csv') {
    const rows = (await listSchools(env.DB, owner)).map((s) => [s.name, s.url, s.group_name, s.phase, s.overall_score ?? '', s.finished_at ?? '']);
    return csvRes(toCsv([['school', 'url', 'group', 'phase', 'score', 'last_run'], ...rows]), 'schools.csv');
  }

  if (method === 'POST' && path === '/schools') {
    const f = await req.formData();
    const target = cleanUrl(String(f.get('url') ?? ''), allowPrivate);
    const name = String(f.get('name') ?? '').trim().slice(0, 120);
    const phase = String(f.get('phase') ?? 'secondary') as Phase;
    if (!target || !name || !PHASES.includes(phase)) return page(notFound(), 400);
    try {
      await addSchool(env.DB, owner, name, target, String(f.get('group') ?? '').trim().slice(0, 60), phase);
    } catch {
      return page(notFound(), 409);
    }
    return redirect('/');
  }

  if (method === 'POST' && path === '/runs/all') {
    const f = await req.formData();
    await startMany(env, String(f.get('group') ?? ''), owner);
    return redirect('/' + (f.get('group') ? `?group=${encodeURIComponent(String(f.get('group')))}` : ''));
  }

  if (parts[0] === 'schools' && parts[1]) {
    const school = await getSchool(env.DB, num(parts[1]), owner);
    if (!school || !school.active) return page(notFound(), 404);
    if (method === 'POST' && parts[2] === 'run') {
      await startRun(env, school.id, owner);
      return redirect(`/schools/${school.id}`);
    }
    if (method === 'GET' && !parts[2]) {
      const runs = await listRuns(env.DB, school.id);
      const wanted = num(url.searchParams.get('run') ?? '');
      const run = runs.find((r) => r.id === wanted) ?? runs[0] ?? null;
      const done = run && run.status === 'done';
      return page(
        schoolView({
          school, run, runs,
          scores: done ? await getScores(env.DB, run.id) : {},
          results: done ? await getResults(env.DB, run.id) : [],
          access: done ? await pageAccess(env.DB, run.id) : { blocked: 0, rendered: 0 },
          tick: !env.AUDIT_WORKFLOW,
          recent: run && !done && run.status !== 'failed' ? await recentPages(env.DB, run.id) : [],
          module: ['seo', 'audit'].includes(url.searchParams.get('module') ?? '') ? (url.searchParams.get('module') as string) : '',
          view: url.searchParams.get('view') === 'checklist' ? 'checklist' : '',
          status: ['fail', 'warn', 'pass', 'na'].includes(url.searchParams.get('status') ?? '') ? (url.searchParams.get('status') as string) : ''
        })
      );
    }
  }

  if (parts[0] === 'runs' && parts[1] && parts[2] === 'tick' && method === 'GET') {
    const run = await getRun(env.DB, num(parts[1]));
    if (!run || !(await getSchool(env.DB, run.school_id, owner))) return page(notFound(), 404);
    if (!env.AUDIT_WORKFLOW) await advance(env, run.id);
    const back = url.searchParams.get('back') ?? '';
    return redirect(/^\/(?!\/)/.test(back) ? back : `/schools/${run.school_id}`);
  }

  if (parts[0] === 'runs' && parts[1] && method === 'GET') {
    const run = await getRun(env.DB, num(parts[1]));
    if (!run) return page(notFound(), 404);
    const school = await getSchool(env.DB, run.school_id, owner);
    if (!school) return page(notFound(), 404);
    if (parts[2] === 'checks' && parts[3]) {
      const r = await getResult(env.DB, run.id, decodeURIComponent(parts[3]));
      return r ? page(checkView(school, run, r)) : page(notFound(), 404);
    }
    if (parts[2] === 'checklist.csv') {
      const rows = buildChecklist(await getResults(env.DB, run.id), auditItems, school.phase);
      return csvRes(checklistCsv(school.name, run.id, rows), `checklist-${run.id}.csv`);
    }
    if (parts[2] === 'view') {
      const target = url.searchParams.get('u') ?? '';
      if (!(await viewable(env, run.id, school, target, privateHost))) return new Response('Not available', { status: 404 });
      return viewResponse(target);
    }
    if (parts[2] === 'export.csv') return csvRes(resultsCsv(school.name, run.id, await getResults(env.DB, run.id)), `audit-${run.id}.csv`);
  }

  return page(notFound(), 404);
}

async function api(req: Request, env: Env, url: URL, parts: string[], owner: number, allowPrivate: boolean): Promise<Response> {
  const method = req.method;
  const [a, b, c] = parts;

  if (a === 'schools' && !b) {
    if (method === 'GET') return jsonRes(await listSchools(env.DB, owner));
    if (method === 'POST') {
      const body = (await req.json().catch(() => null)) as { name?: string; url?: string; group?: string; phase?: Phase } | null;
      const target = cleanUrl(body?.url ?? '', allowPrivate);
      if (!body?.name || !target) return jsonRes({ error: 'name and url are required' }, 400);
      const phase = body.phase && PHASES.includes(body.phase) ? body.phase : 'secondary';
      try {
        return jsonRes({ id: await addSchool(env.DB, owner, body.name.trim().slice(0, 120), target, (body.group ?? '').trim().slice(0, 60), phase) }, 201);
      } catch {
        return jsonRes({ error: 'That address is already registered' }, 409);
      }
    }
  }

  if (a === 'schools' && b) {
    const id = num(b);
    if (!(await getSchool(env.DB, id, owner))) return jsonRes({ error: 'Not found' }, 404);
    if (method === 'DELETE' && !c) {
      await removeSchool(env.DB, id, owner);
      return jsonRes({ ok: true });
    }
    if (method === 'GET' && c === 'runs') return jsonRes(await listRuns(env.DB, id));
  }

  if (a === 'runs' && !b && method === 'POST') {
    const body = (await req.json().catch(() => ({}))) as { schoolId?: number; group?: string; all?: boolean };
    if (body.schoolId) {
      const runId = await startRun(env, body.schoolId, owner);
      return runId ? jsonRes({ runIds: [runId] }, 202) : jsonRes({ error: 'Unknown school' }, 404);
    }
    if (body.group || body.all) return jsonRes({ runIds: await startMany(env, body.group ?? '', owner) }, 202);
    return jsonRes({ error: 'Provide schoolId, group or all' }, 400);
  }

  if (a === 'runs' && b && method === 'GET') {
    const run = await getRun(env.DB, num(b));
    if (!run || !(await getSchool(env.DB, run.school_id, owner))) return jsonRes({ error: 'Not found' }, 404);
    if (c === 'results') {
      const status = url.searchParams.get('status');
      const category = url.searchParams.get('category');
      const rows = (await getResults(env.DB, run.id)).filter((r) => (!status || r.status === status) && (!category || r.category === category));
      return jsonRes(rows.map((r) => ({ ...r, urls: JSON.parse(r.urls) })));
    }
    if (c === 'export.csv') {
      const school = await getSchool(env.DB, run.school_id, owner);
      return csvRes(resultsCsv(school?.name ?? '', run.id, await getResults(env.DB, run.id)), `audit-${run.id}.csv`);
    }
    if (c === 'compare') {
      const other = await getRun(env.DB, num(url.searchParams.get('with') ?? ''));
      if (!other || other.school_id !== run.school_id) return jsonRes({ error: 'Choose another run for the same school' }, 400);
      return jsonRes(compareResults(await getResults(env.DB, other.id), await getResults(env.DB, run.id)));
    }
    if (!c) {
      const { state: _state, lock_until: _lock, ...safe } = run as typeof run & { state?: string; lock_until?: number };
      return jsonRes({ ...safe, scores: await getScores(env.DB, run.id) });
    }
  }

  return jsonRes({ error: 'Not found' }, 404);
}
