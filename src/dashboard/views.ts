import { reachMessage } from '../crawler/reach';
import scoring from '../../config/scoring.json';
import type { ResultRow, RunRow, SchoolRow } from '../db/queries';
import { band } from '../scoring/score';
import type { School } from '../types';
import { auditItems, onlyModule } from '../checks/registry';
import { buildChecklist, type ChecklistRow } from './checklist';
import { css } from './style';
import { html, raw, type Raw } from './html';
import { headline, plainFor, STATUS_WORD } from './plain';
import { PAGE_CAP } from '../limits';

const labels = scoring.categories as Record<string, { label: string; module: string; weight: number }>;

/** Required credit (LICENSE, section 7(b)). The source link is filled in per request. */
export const FOOTER = '<footer>Free Audits by Juan Bishop / <a href="<!--source-->">Source</a></footer>';

/** Page shell without the app header, for signed out pages. */
export function bare(title: string, body: Raw): string {
  return html`<!doctype html>
<html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title><style>${raw(css)}</style></head>
<body><header><a class="brand" href="/">Free Audits</a><a class="btn ghost theme" href="/theme"><span class="to-light">Light</span><span class="to-dark">Dark</span></a></header>
<main>${body}</main>${raw(FOOTER)}</body></html>`.value;
}

export function layout(title: string, body: Raw, refresh: string | null = null): string {
  return html`<!doctype html>
<html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">${refresh ? html`<meta http-equiv="refresh" content="${refresh}">` : raw('')}
<title>${title}</title><style>${raw(css)}</style></head>
<body><header><a class="brand" href="/">Free Audits</a><a class="btn ghost theme" href="/theme"><span class="to-light">Light</span><span class="to-dark">Dark</span></a><a class="btn ghost" href="/export/schools.csv">Export</a><!--account--></header>
<main>${body}</main>${raw(FOOTER)}${raw(VIEWER)}</body></html>`.value;
}

/** Address of the in-app viewer for a page or document found in a run. */
export const viewUrl = (runId: number, u: string): string => `/runs/${runId}/view?u=${encodeURIComponent(u)}`;

const VIEWER = `<aside class="viewer" hidden><div class="vbar"><span class="vname"></span><a class="btn ghost vopen" target="_blank" rel="noopener">New tab</a><button class="btn ghost vclose" type="button">Close</button></div><iframe title="Document" name="viewer"></iframe></aside>
<script nonce="<!--nonce-->">(() => {
  const v = document.querySelector('.viewer'); if (!v) return;
  const f = v.querySelector('iframe'), n = v.querySelector('.vname'), o = v.querySelector('.vopen');
  const close = () => { v.hidden = true; f.src = 'about:blank'; document.body.classList.remove('viewing'); };
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[data-view]');
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
    e.preventDefault();
    let name = a.href; try { const u = new URL(a.href); name = decodeURIComponent(u.pathname.split('/').filter(Boolean).pop() || u.hostname); } catch {}
    n.textContent = name; o.href = a.href; f.src = a.dataset.view; v.hidden = false; document.body.classList.add('viewing');
  });
  v.querySelector('.vclose').addEventListener('click', close);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !v.hidden) close(); });
})();</script>`;

const ring = (score: number | null, size = ''): Raw =>
  html`<div class="ring ${band(score)} ${size}" style="--v:${score ?? 0}">${score === null ? '-' : Math.round(score)}</div>`;

const liveRing = (p: Progress): Raw => html`<div class="ring live" style="--v:${p.pct}">${p.pct}%</div>`;

const delta = (now: number | null, before: number | null): Raw => {
  if (now === null || before === null) return raw('');
  const d = Math.round(now - before);
  return d === 0 ? raw('') : html`<span class="delta ${d > 0 ? 'up' : 'down'}">${d > 0 ? '+' : ''}${d}</span>`;
};

const PHASES: Record<string, [string, number]> = {
  reach: ['Checking the site can be reached', 1],
  discover: ['Reading the sitemap', 3], crawl: ['Crawling pages', 6], documents: ['Reading documents', 70],
  vitals: ['Measuring speed', 90], accessibility: ['Checking accessibility', 93], evaluate: ['Scoring', 97]
};

export interface Progress {
  label: string;
  pct: number;
}

/** Turns a run's stage and counts into a label and a rough percentage. */
export function runProgress(phase: string | null, pages: number, docsLeft: number | null, docsTotal: number | null, queued: number | null = null): Progress {
  const [label, base] = PHASES[phase ?? 'discover'] ?? PHASES.discover;
  if (phase === 'crawl') {
    // The total grows as links are found, so the estimate is pages read plus pages waiting.
    const total = Math.max(1, Math.min(PAGE_CAP, pages + (queued ?? 0)));
    return { label: queued ? `${label}, ${pages} of about ${total}` : label, pct: base + Math.min(64, Math.round((pages / total) * 64)) };
  }
  if (phase === 'documents' && docsTotal) {
    const done = docsTotal - (docsLeft ?? docsTotal);
    return { label: `${label}, ${done} of ${docsTotal}`, pct: base + Math.round((done / docsTotal) * 20) };
  }
  return { label, pct: base };
}

export function homeView(schools: SchoolRow[], group: string, tick = false): string {
  const groups = [...new Set(schools.map((s) => s.group_name).filter(Boolean))];
  const shown = group ? schools.filter((s) => s.group_name === group) : schools;
  const tabs = groups.length
    ? html`<div class="pills"><a class="${group ? '' : 'on'}" href="/">All</a>${groups.map((g) => html`<a class="${g === group ? 'on' : ''}" href="/?group=${encodeURIComponent(g)}">${g}</a>`)}</div>`
    : raw('');
  const cards = shown.map(
    (s) => html`<a class="school" href="/schools/${s.id}">
      ${s.active_run ? liveRing(runProgress(s.active_phase, s.active_pages ?? 0, s.active_docs_left, s.active_docs_total, s.active_queue)) : ring(s.overall_score)}
      <div><div class="name">${s.name}${delta(s.overall_score, s.previous_score)}</div>
      <div class="meta">${s.active_run ? runProgress(s.active_phase, s.active_pages ?? 0, s.active_docs_left, s.active_docs_total, s.active_queue).label : s.finished_at ? s.finished_at.slice(0, 10) : 'Not run'}${s.group_name ? ` / ${s.group_name}` : ''}</div></div>
    </a>`
  );
  const body = html`<div class="row spread"><h1>Schools</h1>
      <form method="post" action="/runs/all"><input type="hidden" name="group" value="${group}"><button type="submit">Run ${group || 'all'}</button></form></div>
    <div style="margin:18px 0">${tabs}</div>
    ${cards.length ? html`<div class="schools">${cards}</div>` : raw('<div class="empty">No schools yet</div>')}
    <details class="add"${cards.length ? raw('') : raw(' open')}><summary>+ Add school</summary>
      <form method="post" action="/schools">
        <input name="name" placeholder="Name" required><input name="url" type="url" placeholder="https://" required>
        <input name="group" placeholder="Group" list="groups"><select name="phase"><option>secondary</option><option>primary</option><option>all</option></select>
        <button type="submit">Add</button><datalist id="groups">${groups.map((g) => html`<option value="${g}">`)}</datalist>
      </form></details>`;
  const active = shown.find((s) => s.active_run);
  const back = '/' + (group ? `?group=${encodeURIComponent(group)}` : '');
  return layout('Schools', body, active ? (tick ? `1;url=/runs/${active.active_run}/tick?back=${encodeURIComponent(back)}` : '6') : null);
}

export interface SchoolPage {
  school: School;
  run: RunRow | null;
  runs: RunRow[];
  scores: Record<string, number>;
  results: ResultRow[];
  module: string;
  status: string;
  tick: boolean;
  access?: { blocked: number; rendered: number };
  view?: string;
  recent?: { url: string; status: number }[];
}

const path = (u: string): string => {
  try {
    const x = new URL(u);
    return decodeURIComponent(x.pathname + x.search) || '/';
  } catch {
    return u;
  }
};

function progress(run: RunRow, tick: boolean, recent: { url: string; status: number }[]): Raw {
  if (run.status === 'failed') return html`<div class="panel failed"><div class="phase">Run failed</div><div class="muted">${run.error ?? ''}</div></div>`;
  let st: { phase?: string; queue?: string[]; docQueue?: string[]; docTotal?: number; documents?: Record<string, unknown> } = {};
  try {
    st = JSON.parse(run.state ?? '{}');
  } catch {
    // Show the first stage.
  }
  if (st.phase === 'reach' && (st as { reach?: { tries?: number } }).reach?.tries) {
    const tries = (st as { reach: { tries: number } }).reach.tries;
    return html`<div class="panel progress"><div class="phase">The site did not answer (attempt ${tries} of 3)</div><div class="note">Trying again in a few minutes, so a short outage is not recorded as a dead site.</div></div>`;
  }
  const { label, pct } = runProgress(st.phase ?? null, run.pages_crawled, st.docQueue?.length ?? null, st.docTotal ?? null, st.queue?.length ?? null);
  const docs = st.phase === 'documents' ? Object.keys(st.documents ?? {}).slice(-8).reverse() : [];
  const lines = docs.length ? docs.map((u) => ({ url: u, status: 200 })) : st.phase === 'crawl' ? recent : [];
  return html`<div class="panel progress"><div class="row spread"><span class="phase">${label}</span><span class="muted">${run.pages_crawled} ${run.pages_crawled === 1 ? 'page' : 'pages'}</span></div>
    <div class="track"><div class="fill" style="width:${pct}%"></div></div>
    <div class="note">${tick ? 'Keep this page open. Large sites can take 30 minutes or more.' : 'You can close this page. Large sites can take 30 minutes or more.'}</div>
    ${lines.length ? html`<ul class="feed">${lines.map((l) => html`<li class="${l.status >= 400 ? 'bad' : ''}">${path(l.url)}</li>`)}</ul>` : raw('')}</div>`;
}

const FOUND: Record<ChecklistRow['found'], [string, string]> = { yes: ['Found', 'pass'], no: ['Missing', 'fail'], broken: ['Broken link', 'fail'], blocked: ['Blocked', 'na'] };
const CURRENT: Record<ChecklistRow['current'], [string, string]> = { current: ['Current', 'pass'], stale: ['Out of date', 'fail'], unknown: ['No date', 'warn'], na: ['', 'na'] };

function checklistTable(rows: ChecklistRow[], runId: number): Raw {
  const shortUrl = (u: string): string => {
    try {
      const x = new URL(u);
      const tail = decodeURIComponent(x.pathname.split('/').filter(Boolean).pop() ?? '');
      return !tail || /^\d+$/.test(tail) ? x.hostname.replace(/^www\./, '') : tail;
    } catch {
      return u;
    }
  };
  const counts = { found: rows.filter((r) => r.found === 'yes').length, current: rows.filter((r) => r.current === 'current').length };
  return html`<div class="row spread" style="margin-bottom:12px"><div class="muted">${counts.found} of ${rows.length} found / ${counts.current} current</div><a class="btn ghost" href="/runs/${runId}/checklist.csv">CSV</a></div>
  <div class="table-wrap"><table class="checklist"><thead><tr><th>Item</th><th>Published</th><th>Up to date</th><th>Dated</th><th>Evidence</th></tr></thead><tbody>
  ${rows.map((r) => html`<tr>
    <td><a href="/runs/${runId}/checks/${encodeURIComponent(`audit.${r.id}`)}">${r.title}</a><div class="note">${r.note}</div></td>
    <td><span class="chip ${FOUND[r.found][1]}">${FOUND[r.found][0]}</span></td>
    <td>${r.current === 'na' ? raw('<span class="muted">-</span>') : html`<span class="chip ${CURRENT[r.current][1]}">${CURRENT[r.current][0]}</span>`}</td>
    <td class="nowrap">${r.date ?? ''}</td>
    <td>${r.url ? html`<a class="ev" href="${r.url}" data-view="${viewUrl(runId, r.url)}">${shortUrl(r.url)}</a>` : raw('')}</td>
  </tr>`)}
  </tbody></table></div>`;
}

export function schoolView(p: SchoolPage): string {
  const { school, run, runs, scores, results } = p;
  const base = `/schools/${school.id}`;
  const order: Record<string, number> = { fail: 0, warn: 1, pass: 2, na: 3 };
  const shown = results
    .filter((r) => (!p.module || r.module === p.module) && (p.status ? r.status === p.status : r.status !== 'na'))
    .sort((a, b) => order[a.status] - order[b.status]);
  const counts = { fail: 0, warn: 0, pass: 0, na: 0 };
  results.forEach((r) => r.status in counts && counts[r.status as 'fail']++);

  // Website Audit categories first, then SEO, in the order set in config/scoring.json.
  const rank = (id: string): number => (labels[id]?.module === 'audit' ? 0 : 100) + Object.keys(labels).indexOf(id);
  const cats = Object.entries(scores).sort(([a], [b]) => rank(a) - rank(b)).map(
    ([id, s]) => html`<div class="cat"><div class="top"><span>${labels[id]?.label ?? id}</span><b>${Math.round(s)}</b></div>
      <div class="track"><div class="fill ${band(s)}" style="width:${s}%"></div></div></div>`
  );

  const q = (extra: string): string => (run ? `${base}?run=${run.id}${extra}` : base);
  const link = (key: 'module' | 'status', value: string, label: string, n?: number): Raw => {
    const m = key === 'module' ? value : p.module;
    const st = key === 'status' ? value : p.status;
    const extra = (m ? `&module=${m}` : '') + (st ? `&status=${st}` : '');
    const on = (key === 'module' ? p.module : p.status) === value;
    return html`<a class="${on ? 'on' : ''}" href="${q(extra)}">${label}${n === undefined ? '' : html`<span class="n">${n}</span>`}</a>`;
  };

  const items = shown.map(
    (r) => html`<a class="item" href="/runs/${r.run_id}/checks/${encodeURIComponent(r.check_id)}">
      <span class="dot ${r.status}"></span>
      <div><div class="title">${headline(r.check_id, r.status, r.title)}</div><div class="summary">${r.status === 'pass' || r.status === 'na' ? plainFor(r.check_id)?.what ?? r.summary : plainFor(r.check_id)?.todo ?? r.summary}</div></div>
      <span class="tag">${labels[r.category]?.label ?? r.category}</span></a>`
  );

  const history = runs.filter((r) => r.status === 'done').map(
    (r) => html`<a class="${run && r.id === run.id ? 'on' : ''}" href="${base}?run=${r.id}">${ring(r.overall_score)}${r.finished_at?.slice(0, 10)}</a>`
  );

  const unreachable = !!run && run.status === 'done' && !!run.reach_status && run.reach_status !== 'ok';
  const done = !!run && run.status === 'done' && !unreachable;
  const version = run?.engine_version ? ` / engine ${run.engine_version.slice(0, 7)}` : '';
  const body = html`<div class="crumb"><a href="/">Schools</a></div>
    <div class="row spread"><div><h1>${school.name}</h1><div class="sub"><a href="${school.url}">${school.url.replace(/^https?:\/\//, '')}</a>${done ? ` / ${run.pages_crawled} pages` : ''}${p.access?.blocked ? ` / ${p.access.blocked} blocked` : ''}${done && run.finished_at ? ` / ${run.finished_at.slice(0, 10)}` : ''}${done ? version : ''}</div></div>
      <div class="row">${done ? html`<a class="btn ghost" href="/runs/${run.id}/export.csv">CSV</a>` : raw('')}${run && (run.status === 'queued' || run.status === 'running') ? raw('') : html`<form method="post" action="${base}/run"><button type="submit">Run audit</button></form>`}</div></div>
    <div style="margin-top:24px">${!run ? raw('<div class="empty">Not run yet</div>') : unreachable ? reachPanel(run) : done ? raw('') : progress(run, p.tick, p.recent ?? [])}</div>
    ${done
      ? html`<div class="panel hero">${ring(run.overall_score, 'big')}<div class="cats">${cats}</div></div>
      <div class="row spread" style="margin:34px 0 12px"><div class="pills">
        <a class="${p.view === 'checklist' ? '' : 'on'}" href="${q('')}">Results</a>
        <a class="${p.view === 'checklist' ? 'on' : ''}" href="${q('&view=checklist')}">Statutory checklist</a></div></div>
      ${p.view === 'checklist' ? checklistTable(buildChecklist(results, auditItems, school.phase), run.id) : html`
      <div class="row spread" style="margin-bottom:12px"><div class="pills">${link('status', '', 'All')}${link('status', 'fail', STATUS_WORD.fail, counts.fail)}${link('status', 'warn', STATUS_WORD.warn, counts.warn)}${link('status', 'pass', STATUS_WORD.pass, counts.pass)}${link('status', 'na', STATUS_WORD.na, counts.na)}</div>
      ${onlyModule ? raw('') : html`<div class="pills">${link('module', '', 'Both')}${link('module', 'seo', 'SEO')}${link('module', 'audit', 'Audit')}</div>`}</div>
      <div class="list">${items.length ? items : raw('<div class="empty">Nothing here</div>')}</div>`}
      ${history.length > 1 ? html`<h2>History</h2><div class="history">${history}</div>` : raw('')}`
      : raw('')}`;
  const active = !!run && (run.status === 'queued' || run.status === 'running');
  return layout(school.name, body, active && run ? (p.tick ? `1;url=/runs/${run.id}/tick?back=${encodeURIComponent(base)}` : '6') : null);
}

/** A site that could not be audited: the reason, and the evidence for it. No score. */
function reachPanel(run: RunRow): Raw {
  let attempts: { at: string; via: string; status: number; finalUrl: string; error?: string; robotsStatus?: number; robotsError?: string; outcome: string }[] = [];
  try {
    attempts = JSON.parse(run.reach_evidence || '{}').attempts ?? [];
  } catch {
    attempts = [];
  }
  return html`<div class="panel failed"><div class="phase">Not audited: ${run.reach_status ?? ''}</div><div class="muted">${reachMessage(run.reach_status ?? '')}</div>
    ${attempts.length ? html`<ul class="feed">${attempts.map((a) => html`<li>${a.at.slice(0, 16).replace('T', ' ')} / ${a.via} / status ${a.status || 'none'}${a.robotsStatus !== undefined ? ` / robots.txt ${a.robotsStatus || 'none'}` : ''}${a.error ? ` / ${a.error}` : ''}${a.robotsError ? ` / robots.txt: ${a.robotsError}` : ''}${a.finalUrl ? ` / ${a.finalUrl}` : ''}</li>`)}</ul>` : raw('')}</div>`;
}

export function checkView(school: School, run: RunRow, r: ResultRow): string {
  const urls = JSON.parse(r.urls) as { url: string; note?: string }[];
  const p = plainFor(r.check_id);
  const plain = p
    ? html`<div class="panel plain" style="margin-top:22px">
      <div><b>What this is</b>${p.what}</div>
      <div><b>Why it matters</b>${p.why}</div>
      ${r.status === 'pass' || r.status === 'na' ? raw('') : html`<div class="fix"><b>What to do</b>${p.todo}</div>`}</div>`
    : raw('');
  const technical = html`<div>${r.summary}</div>${r.fix ? html`<div class="fix"><b>Fix</b>${r.fix}</div>` : raw('')}`;
  const body = html`<div class="crumb"><a href="/">Schools</a> / <a href="/schools/${school.id}?run=${run.id}">${school.name}</a></div>
    <span class="status ${r.status}">${STATUS_WORD[r.status] ?? r.status}</span>
    <h1 style="margin-top:12px">${headline(r.check_id, r.status, r.title)}</h1>
    ${p ? plain : html`<div class="panel" style="margin-top:22px">${technical}</div>`}
    ${urls.length ? html`<h2>Where</h2><div class="addr">${urls.map((u) => html`<div><a href="${u.url}" data-view="${viewUrl(run.id, u.url)}">${u.url}</a>${u.note ? html`<div class="muted" style="font-size:13px">${u.note}</div>` : raw('')}</div>`)}</div>` : raw('')}
    ${p ? html`<details class="tech"><summary>Technical detail</summary><div class="panel">${technical}<div class="muted" style="margin-top:10px">${r.title} / ${labels[r.category]?.label ?? r.category} / ${r.severity} / check version ${r.check_version ?? 1}${r.outcome ? ` / ${r.outcome}` : ''}${r.confidence ? ` / ${r.confidence} confidence` : ''}${r.found_on ? ` / found on ${r.found_on}` : ''}${r.rate_all_pages !== null && r.rate_all_pages !== undefined ? ` / home page ${r.home_value === 'false' || r.home_value === null ? 'no' : 'yes'}, ${r.pages_present} of ${r.pages_checked} key pages` : ''}${r.scored === 0 ? ' / not scored' : ''}</div></div></details>` : raw('')}`;
  return layout(r.title, body);
}

export const notFound = (): string => layout('Not found', html`<h1>Not found</h1><p class="sub"><a href="/">Schools</a></p>`);
