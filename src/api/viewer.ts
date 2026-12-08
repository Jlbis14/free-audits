import type { Env, School } from '../types';

const CHROME = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const MAX_BYTES = 15_000_000;

const host = (u: string): string => {
  try {
    return new URL(u).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
};

/**
 * Only addresses on the school's own site, or ones this audit listed as evidence, can be shown.
 * This stops the viewer being used to fetch anything else on the internet.
 */
export async function viewable(env: Env, runId: number, school: School, target: string, privateHost: (h: string) => boolean): Promise<boolean> {
  let u: URL;
  try {
    u = new URL(target);
  } catch {
    return false;
  }
  if (!/^https?:$/.test(u.protocol) || privateHost(u.hostname)) return false;
  const own = host(school.url);
  const h = host(target);
  if (h === own || h.endsWith(`.${own}`)) return true;
  const hit = await env.DB.prepare('SELECT 1 AS ok FROM results WHERE run_id = ? AND instr(urls, ?) > 0 LIMIT 1').bind(runId, JSON.stringify(target).slice(1, -1)).first();
  return !!hit;
}

const message = (text: string, original: string): Response =>
  new Response(
    `<!doctype html><meta charset="utf-8"><style>body{font:15px/1.5 system-ui,sans-serif;color:#555;display:grid;place-items:center;height:90vh;margin:0;text-align:center}a{color:#5b2a86}</style><div><p>${text}</p><p><a href="${original.replace(/"/g, '&quot;')}" target="_blank" rel="noopener">Open on the school's website</a></p></div>`,
    { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "sandbox allow-popups allow-popups-to-escape-sandbox; default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'" } }
  );

/** Fetches a page or document from the school's site and returns it so it can show inside the app. */
export async function viewResponse(target: string): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(target, { headers: { 'user-agent': CHROME, accept: 'text/html,application/pdf,*/*' }, redirect: 'follow', signal: AbortSignal.timeout(20000) });
  } catch {
    return message('The school\'s website did not answer.', target);
  }
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    return message(res.status === 404 || res.status === 410 ? 'This address no longer exists on the school\'s website.' : `The school's website refused to show this (error ${res.status}).`, target);
  }
  if (Number(res.headers.get('content-length') ?? 0) > MAX_BYTES) {
    await res.body?.cancel().catch(() => undefined);
    return message('This file is too large to show here.', target);
  }
  const type = (res.headers.get('content-type') ?? '').toLowerCase();
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length > MAX_BYTES) return message('This file is too large to show here.', target);

  const isPdf = bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
  if (isPdf) {
    const name = decodeURIComponent(new URL(res.url || target).pathname.split('/').pop() || 'document.pdf').replace(/[^\w .-]/g, '');
    return new Response(bytes, {
      headers: { 'content-type': 'application/pdf', 'content-disposition': `inline; filename="${name}"`, 'cache-control': 'private, max-age=300', 'x-content-type-options': 'nosniff', 'content-security-policy': "frame-ancestors 'self'" }
    });
  }

  if (type.includes('text/html')) {
    const final = res.url || target;
    let html = new TextDecoder().decode(bytes);
    // Links and pictures still point at the school's site. Scripts and automatic redirects are removed.
    html = html
      .replace(/<script\b[\s\S]*?<\/script>/gi, '')
      .replace(/<meta[^>]+http-equiv=["']?(refresh|content-security-policy)[^>]*>/gi, '')
      .replace(/<base\b[^>]*>/gi, '');
    const base = `<base href="${final.replace(/"/g, '&quot;')}" target="_blank">`;
    html = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => m + base) : base + html;
    return new Response(html, {
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        // A sandboxed page cannot run scripts or touch this app, even if opened on its own.
        'content-security-policy': "sandbox allow-popups allow-popups-to-escape-sandbox; frame-ancestors 'self'"
      }
    });
  }

  return message('This type of file cannot be shown here.', target);
}
