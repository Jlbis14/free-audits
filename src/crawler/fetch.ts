import { pdfInfoDate } from './dates';
import { pdfText } from './pdf-text';
import type { DocMeta } from '../types';

export const USER_AGENT = 'SchoolAuditBot/0.1 (website audit for schools)';

// Used only when a site refuses the audit bot.
export const BROWSER_AGENTS = [
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0'
];

type Redirect = 'manual' | 'follow';
export type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

export interface Fetched {
  status: number;
  finalUrl: string;
  contentType: string;
  body: string;
  hops: number;
  firstStatus: number;
  blocked: boolean;
}

export interface FetchOptions {
  /** Pause before each retry with a browser identity, in milliseconds. */
  retryDelays?: number[];
}

const DEFAULT_DELAYS = [800, 2000];
const BLOCK_STATUS = new Set([403, 406, 429, 503]);
const CHALLENGE = /<title>\s*(just a moment|attention required|access denied|request rejected|security check)/i;
const BUST = '_cb';
// Large policies often carry images. Read the first part, where the text and dates are, and stop.
const DOC_READ_BYTES = 6_000_000;
const DOC_TAIL_BYTES = 131_072;

const sleep = (ms: number): Promise<void> => (ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve());

/** Adds a throwaway parameter so no cache between us and the site can answer. */
export function bust(url: string): string {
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

function init(agent: string, extra: Record<string, string> = {}, redirect: Redirect = 'manual', timeout = 15000): RequestInit {
  const headers: Record<string, string> = {
    'User-Agent': agent,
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

/** Fetches with the bot identity, then retries with browser identities if the site refuses. */
async function fetchOnce(url: string, fetcher: Fetcher, opts: FetchOptions, extra?: Record<string, string>, redirect?: Redirect, timeout?: number): Promise<Response | null> {
  const delays = opts.retryDelays ?? DEFAULT_DELAYS;
  const agents = [USER_AGENT, ...BROWSER_AGENTS.slice(0, delays.length)];
  let last: Response | null = null;
  for (let i = 0; i < agents.length; i++) {
    if (i > 0) await sleep(delays[i - 1]);
    try {
      last = await fetcher(bust(url), init(agents[i], extra, redirect, timeout));
    } catch {
      last = null;
      continue;
    }
    if (!isBlockedStatus(last.status) || i === agents.length - 1) return last;
    await last.body?.cancel().catch(() => undefined);
  }
  return last;
}

export async function fetchFollow(url: string, fetcher: Fetcher = fetch, withBody = true, opts: FetchOptions = {}): Promise<Fetched> {
  let current = url;
  let firstStatus = 0;
  for (let hop = 0; hop <= 5; hop++) {
    const res = await fetchOnce(current, fetcher, opts);
    if (!res) return { status: 0, finalUrl: current, contentType: '', body: '', hops: hop, firstStatus, blocked: false };
    if (hop === 0) firstStatus = res.status;
    const loc = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && loc) {
      await res.body?.cancel();
      current = unbust(new URL(loc, current).href);
      continue;
    }
    const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
    const body = withBody && /html|xml|text|json/.test(contentType) ? await res.text() : '';
    if (!withBody || !body) await res.body?.cancel().catch(() => undefined);
    const blocked = isBlockedStatus(res.status) || (/html/.test(contentType) && CHALLENGE.test(body.slice(0, 4000)));
    return { status: res.status, finalUrl: current, contentType, body, hops: hop, firstStatus, blocked };
  }
  return { status: 0, finalUrl: current, contentType: '', body: '', hops: 6, firstStatus, blocked: false };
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

/** Keeps the start and end of a document, where review dates usually sit. */
const clip = (text: string): string => (text.length <= 4000 ? text : `${text.slice(0, 2500)}\n${text.slice(-1500)}`);

export async function fetchDocMeta(url: string, fetcher: Fetcher = fetch, opts: FetchOptions = {}): Promise<DocMeta> {
  const res = await fetchOnce(url, fetcher, opts, {}, 'follow', 30000);
  if (!res) return { url, status: 0, contentType: '', lastModified: null, pdfDate: null };
  const contentType = (res.headers.get('content-type') ?? '').toLowerCase();
  const meta: DocMeta = { url, status: res.status, contentType, lastModified: res.headers.get('last-modified'), pdfDate: null };
  if (isBlockedStatus(res.status)) meta.blocked = true;
  if (!res.ok || !/pdf|octet-stream/.test(contentType)) {
    await res.body?.cancel().catch(() => undefined);
    return meta;
  }
  try {
    const { bytes, truncated } = await readUpTo(res, DOC_READ_BYTES);
    // Some servers label PDFs as generic downloads, so check the file itself.
    if (!isPdf(bytes)) return meta;
    meta.contentType = 'application/pdf';
    meta.pdfDate = pdfInfoDate(bytes.subarray(0, 262144)) ?? pdfInfoDate(bytes.subarray(-65536));
    if (!meta.pdfDate && truncated) {
      // The document information with its date usually sits at the end of the file.
      const tail = await fetchOnce(url, fetcher, opts, { Range: `bytes=-${DOC_TAIL_BYTES}` }, 'follow', 20000);
      if (tail && tail.status === 206) meta.pdfDate = pdfInfoDate(new Uint8Array(await tail.arrayBuffer()));
      else await tail?.body?.cancel().catch(() => undefined);
    }
    const text = await pdfText(bytes);
    if (text) meta.text = clip(text);
  } catch {
    // Keep what we have.
  }
  return meta;
}
