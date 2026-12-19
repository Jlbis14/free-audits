import { pdfInfoDate } from './dates';
import { docxText, xlsxText } from './docx-text';
import { parsePage } from './parse';
import { pdfText } from './pdf-text';
import type { DocMeta } from '../types';

// The audit always says who it is. It never pretends to be a browser.
export const AGENT_NAME = 'SchoolWebsiteAudit/2.0';
export const DEFAULT_INFO_URL = 'https://github.com/Jlbis14/free-audits';

interface FetchConfig {
  infoUrl: string;
  /** Smallest gap between two requests to one host, in milliseconds. */
  minGapMs: number;
  /** Pauses before the retries after a 429 or 503 when the site gives no Retry-After. */
  retryDelays: number[];
}

// Two retries after 429 or 503: three tries in all, then give up and record it.
const config: FetchConfig = { infoUrl: DEFAULT_INFO_URL, minGapMs: 1000, retryDelays: [2000, 4000] };

/** Sets the page named in the user agent and the per-host pace. Called once per request or workflow step. */
export function configureFetch(c: Partial<FetchConfig>): void {
  if (c.infoUrl) config.infoUrl = c.infoUrl;
  if (typeof c.minGapMs === 'number' && c.minGapMs >= 0) config.minGapMs = c.minGapMs;
  if (c.retryDelays) config.retryDelays = c.retryDelays;
}

export const userAgent = (): string => `${AGENT_NAME} (+${config.infoUrl})`;
/** Kept for older callers: the user agent with the default information page. */
export const USER_AGENT = `${AGENT_NAME} (+${DEFAULT_INFO_URL})`;

type Redirect = 'manual' | 'follow';
export type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

export type ErrorKind = 'dns' | 'tls' | 'timeout' | 'network';

export interface Fetched {
  status: number;
  finalUrl: string;
  contentType: string;
  body: string;
  hops: number;
  firstStatus: number;
  blocked: boolean;
  /** Why no answer came back, when status is 0. */
  error?: string;
  errorKind?: ErrorKind;
  /** Retry-After from the last answer, in seconds. */
  retryAfter?: number;
}

export interface FetchOptions {
  /** Pause before each retry after a 429 or 503 (when the site gives no Retry-After), in milliseconds. */
  retryDelays?: number[];
  /** Documents: after a 400, 404 or 410, ask once more without the cache-buster. */
  plainRetry?: boolean;
}

const MAX_RETRY_AFTER_MS = 20_000;
const BLOCK_STATUS = new Set([403, 406, 429]);
const RETRY_STATUS = new Set([429, 503]);
const CHALLENGE = /<title>\s*(just a moment|attention required|access denied|request rejected|security check|sucuri website firewall|ddos protection|one moment, please)|please wait while your request is being verified|checking the site connection security/i;
// Bot checks that answer with a short page sending the browser elsewhere (SiteGround's sgcaptcha answers 202).
const CHALLENGE_REDIRECT = /http-equiv=["']?refresh["']?[^>]*(sgcaptcha|cdn-cgi\/challenge|_incapsula_resource|__cf_chl)/i;

/** A bot check or refusal page instead of the page asked for. */
export function isChallenge(html: string): boolean {
  const head = html.slice(0, 4000);
  return CHALLENGE.test(head) || CHALLENGE_REDIRECT.test(head);
}
const BUST = '_cb';
const NOT_THERE = new Set([400, 404, 410]);
// Large policies often carry images. Read the first part, where the text and dates are, and stop.
const DOC_READ_BYTES = 6_000_000;
const DOC_TAIL_BYTES = 131_072;

const sleep = (ms: number): Promise<void> => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

/** Adds a throwaway parameter so no cache between us and the site can answer. */
// Signed file links (S3, Azure, Google Cloud) stop working if anything is added to them (round 4 hand check).
const SIGNED = /[?&](x-amz-signature|x-goog-signature|signature|sig|token|expires|se)=/i;

export function bust(url: string): string {
  if (SIGNED.test(url)) return url;
  try {
    const u = new URL(url);
    u.searchParams.set(BUST, Math.random().toString(36).slice(2, 10));
    return u.href;
  } catch {
    return url;
  }
}

/** Removes the cache busting parameter so stored addresses stay clean. */
export function unbust(url: string): string {
  try {
    const u = new URL(url);
    if (!u.searchParams.has(BUST)) return url;
    u.searchParams.delete(BUST);
    return u.href;
  } catch {
    return url;
  }
}

// One request at a time to each host, at least minGapMs apart.
const hostQueue = new Map<string, Promise<number>>();

async function pace(url: string): Promise<void> {
  let host = '';
  try {
    host = new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return;
  }
  const gap = config.minGapMs;
  if (gap <= 0) return;
  const prev = hostQueue.get(host) ?? Promise.resolve(0);
  const mine = prev.then(async (last) => {
    const wait = last + gap - Date.now();
    if (wait > 0) await sleep(wait);
    return Date.now();
  });
  hostQueue.set(host, mine);
  await mine;
}

function init(extra: Record<string, string> = {}, redirect: Redirect = 'manual', timeout = 15000): RequestInit {
  const headers: Record<string, string> = {
    'User-Agent': userAgent(),
    Accept: 'text/html,application/xhtml+xml,application/pdf,*/*;q=0.8',
    'Accept-Language': 'en-GB,en;q=0.9',
    'Cache-Control': 'no-cache',
    Pragma: 'no-cache',
    ...extra
  };
  // cf tells Cloudflare not to serve or keep a cached copy. Ignored outside Workers.
  return { headers, redirect, signal: AbortSignal.timeout(timeout), cf: { cacheTtl: 0, cacheEverything: false } } as RequestInit;
}

export const isBlockedStatus = (status: number): boolean => BLOCK_STATUS.has(status);

/** Names the kind of failure from an error thrown by fetch. */
export function classifyError(err: unknown): { kind: ErrorKind; message: string } {
  const e = err as { name?: string; message?: string; cause?: { code?: string; message?: string } };
  const message = [e?.name, e?.message, e?.cause?.code, e?.cause?.message].filter(Boolean).join(': ').slice(0, 300) || String(err);
  if (/timeout|timed? ?out|aborterror|etimedout/i.test(message)) return { kind: 'timeout', message };
  if (/enotfound|eai_again|getaddrinfo|dns|name not resolved|nxdomain|could not resolve/i.test(message)) return { kind: 'dns', message };
  if (/certificate|ssl|tls|cert_|self.signed|handshake|unable to verify/i.test(message)) return { kind: 'tls', message };
  return { kind: 'network', message };
}

function retryAfterMs(res: Response): number | null {
  const h = res.headers.get('retry-after');
  if (!h) return null;
  const secs = Number(h);
  if (Number.isFinite(secs)) return secs * 1000;
  const at = Date.parse(h);
  return Number.isNaN(at) ? null : Math.max(0, at - Date.now());
}

interface Attempt {
  res: Response | null;
  error?: { kind: ErrorKind; message: string };
}

/** One request, paced per host. 429 and 503 are retried with back-off (honouring Retry-After); a network failure is retried once. */
async function fetchOnce(url: string, fetcher: Fetcher, opts: FetchOptions, extra?: Record<string, string>, redirect?: Redirect, timeout?: number): Promise<Attempt> {
  const delays = opts.retryDelays ?? config.retryDelays;
  let last: Attempt = { res: null };
  let networkRetried = false;
  let plainTried = false;
  for (let i = 0; i <= delays.length; i++) {
    await pace(url);
    try {
      last = { res: await fetcher(bust(url), init(extra, redirect, timeout)) };
    } catch (err) {
      last = { res: null, error: classifyError(err) };
      // DNS and certificate failures will not change in a few seconds.
      if (!networkRetried && i < delays.length && (last.error?.kind === 'timeout' || last.error?.kind === 'network')) {
        networkRetried = true;
        await sleep(delays[i]);
        continue;
      }
      return last;
    }
    const res = last.res as Response;
    // Some redirect pages match their address exactly, so the cache-buster turns them into a 404 (a trust's
    // /chargingremissions link to its policy PDF, round 4 hand check, 16 Dec 2026). Ask once more without it.
    if (opts.plainRetry && NOT_THERE.has(res.status) && !plainTried) {
      plainTried = true;
      await res.body?.cancel().catch(() => undefined);
      await pace(url);
      try {
        return { res: await fetcher(url, init(extra, redirect, timeout)) };
      } catch (err) {
        return { res: null, error: classifyError(err) };
      }
    }
    if (!RETRY_STATUS.has(res.status) || i === delays.length) return last;
    const wait = Math.min(retryAfterMs(res) ?? delays[i], MAX_RETRY_AFTER_MS);
    await res.body?.cancel().catch(() => undefined);
    await sleep(wait);
  }
  return last;
}

export async function fetchFollow(url: string, fetcher: Fetcher = fetch, withBody = true, opts: FetchOptions = {}): Promise<Fetched> {
  let current = url;
  let firstStatus = 0;
  for (let hop = 0; hop <= 5; hop++) {
    const { res, error } = await fetchOnce(current, fetcher, opts);
    if (!res) return { status: 0, finalUrl: current, contentType: '', body: '', hops: hop, firstStatus, blocked: false, error: error?.message ?? 'No response', errorKind: error?.kind ?? 'network' };
    if (hop === 0) firstStatus = res.status;
    const loc = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && loc) {
      await res.body?.cancel();
      current = unbust(new URL(loc, current).href);
      continue;
    }
    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    let body = '';
    try {
      body = withBody && /html|xml|text|json/.test(contentType) ? await res.text() : '';
    } catch (err) {
      const e = classifyError(err);
      return { status: 0, finalUrl: current, contentType, body: '', hops: hop, firstStatus, blocked: false, error: e.message, errorKind: e.kind };
    }
    if (!withBody || !body) await res.body?.cancel().catch(() => undefined);
    const blocked = isBlockedStatus(res.status) || (/html/.test(contentType) && (CHALLENGE.test(body.slice(0, 4000)) || CHALLENGE_REDIRECT.test(body.slice(0, 4000))));
    const ra = retryAfterMs(res);
    return { status: res.status, finalUrl: current, contentType, body, hops: hop, firstStatus, blocked, ...(ra !== null ? { retryAfter: Math.round(ra / 1000) } : {}) };
  }
  return { status: 0, finalUrl: current, contentType: '', body: '', hops: 6, firstStatus, blocked: false, error: 'Too many redirects', errorKind: 'network' };
}

/** Reads a response body up to a limit, then stops the download. */
async function readUpTo(res: Response, limit: number): Promise<{ bytes: Uint8Array; truncated: boolean }> {
  const reader = res.body?.getReader();
  if (!reader) return { bytes: new Uint8Array(), truncated: false };
  const parts: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    total += value.length;
    if (total >= limit) {
      truncated = true;
      await reader.cancel().catch(() => undefined);
      break;
    }
  }
  const bytes = new Uint8Array(Math.min(total, limit));
  let at = 0;
  for (const p of parts) {
    const take = Math.min(p.length, bytes.length - at);
    bytes.set(p.subarray(0, take), at);
    at += take;
    if (at >= bytes.length) break;
  }
  return { bytes, truncated };
}

const isPdf = (bytes: Uint8Array): boolean => bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46;
const isZip = (bytes: Uint8Array): boolean => bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;

/** Keeps the start and end of a document, where titles and review dates usually sit. */
export const clip = (text: string): string => (text.length <= 6000 ? text : `${text.slice(0, 4500)}\n${text.slice(-1500)}`);

/**
 * Document viewers that show a file inside a web page. The file itself is at another address.
 * Google Drive and Google Docs are rewritten to their download or plain text export.
 */
export function directDocUrl(url: string): string {
  try {
    const u = new URL(url);
    const drive = /^\/file\/d\/([^/]+)/.exec(u.pathname);
    if (u.hostname === 'drive.google.com' && drive) return `https://drive.google.com/uc?export=download&id=${drive[1]}`;
    if (u.hostname === 'drive.google.com' && u.pathname === '/open' && u.searchParams.get('id')) return `https://drive.google.com/uc?export=download&id=${u.searchParams.get('id')}`;
    const gdoc = /^\/document\/d\/([^/]+)/.exec(u.pathname);
    if (u.hostname === 'docs.google.com' && gdoc) return `https://docs.google.com/document/d/${gdoc[1]}/export?format=txt`;
    if ((u.hostname === '1drv.ms' || u.hostname.endsWith('sharepoint.com') || u.hostname === 'onedrive.live.com') && !u.searchParams.has('download')) {
      u.searchParams.set('download', '1');
      return u.href;
    }
  } catch {
    // Not an address we can rewrite.
  }
  return url;
}

/** Looks at the whole text before it is shortened, for example to find which policies it is. */
export type Analyse = (text: string, title: string) => Pick<DocMeta, 'matches' | 'negated' | 'senco' | 'textHits'>;

const firstLine = (text: string): string => text.trim().split(/\n|\s{3,}/)[0]?.slice(0, 160) ?? '';

/** Fetches a policy document or page and reads its text: PDF, Word (.docx), plain text or HTML. */
export async function fetchDocMeta(url: string, fetcher: Fetcher = fetch, opts: FetchOptions = {}, analyse?: Analyse): Promise<DocMeta> {
  const { res, error } = await fetchOnce(directDocUrl(url), fetcher, { ...opts, plainRetry: true }, {}, 'follow', 30000);
  if (!res) return { url, status: 0, contentType: '', lastModified: null, pdfDate: null, error: error?.message ?? 'No response', kind: 'other', textLength: 0 };
  const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
  const meta: DocMeta = { url, status: res.status, contentType, lastModified: res.headers.get('last-modified'), pdfDate: null, kind: 'other', textLength: 0 };
  if (res.url && res.url !== directDocUrl(url)) meta.finalUrl = unbust(res.url);
  if (isBlockedStatus(res.status)) meta.blocked = true;
  if (!res.ok) {
    await res.body?.cancel().catch(() => undefined);
    return meta;
  }
  const finish = (text: string, title: string): DocMeta => {
    const t = text.replace(/[ \t]+/g, ' ').trim();
    meta.textLength = t.length;
    if (t) {
      meta.text = clip(t);
      meta.title = title || firstLine(t);
      if (analyse) Object.assign(meta, analyse(t, meta.title));
    }
    return meta;
  };
  try {
    if (/html/.test(contentType)) {
      const body = await res.text();
      if (CHALLENGE.test(body.slice(0, 4000))) {
        meta.blocked = true;
        return meta;
      }
      const page = parsePage(body, url, res.status, meta.finalUrl ?? url);
      meta.kind = 'html';
      const hop = [
        ...page.links.filter((l) => l.zone !== 'header' && l.zone !== 'nav' && l.zone !== 'footer').map((l) => ({ href: l.href, text: l.text, ...(l.context ? { context: l.context } : {}) })),
        ...(page.iframes ?? []).map((src) => ({ href: src, text: '' }))
      ];
      if (hop.length) meta.links = hop.slice(0, 300);
      return finish(page.mainText || page.text, page.title ?? '');
    }
    if (/^text\/plain/.test(contentType)) {
      meta.kind = 'html';
      return finish(await res.text(), '');
    }
    const { bytes, truncated } = await readUpTo(res, DOC_READ_BYTES);
    // Some servers label PDFs and Word files as generic downloads, so check the file itself.
    if (isPdf(bytes)) {
      meta.contentType = 'application/pdf';
      meta.kind = 'pdf';
      meta.pdfDate = pdfInfoDate(bytes.subarray(0, 262144)) ?? pdfInfoDate(bytes.subarray(-65536));
      if (!meta.pdfDate && truncated) {
        // The document information with its date usually sits at the end of the file.
        const tail = await fetchOnce(directDocUrl(url), fetcher, opts, { Range: `bytes=-${DOC_TAIL_BYTES}` }, 'follow', 20000);
        if (tail.res && tail.res.status === 206) meta.pdfDate = pdfInfoDate(new Uint8Array(await tail.res.arrayBuffer()));
        else await tail.res?.body?.cancel().catch(() => undefined);
      }
      return finish(await pdfText(bytes), '');
    }
    if (isZip(bytes) && !truncated) {
      const text = await docxText(bytes);
      if (text !== null) {
        meta.kind = 'docx';
        meta.contentType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
        return finish(text, '');
      }
      const sheet = await xlsxText(bytes);
      if (sheet !== null) {
        meta.kind = 'docx';
        meta.contentType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
        return finish(sheet, '');
      }
    }
  } catch {
    // Keep what we have: the status and dates are still useful.
  }
  return meta;
}
