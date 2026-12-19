// Before any check runs, decide whether the site can be audited at all, and if not, say exactly why.
import { fetchFollow, type ErrorKind, type Fetched, type Fetcher } from './fetch';
import { isAllowed, parseRobots, type RobotsRules } from './robots';
import { hostKey } from './url';
import type { ReachStatus } from '../types';

export interface ReachAttempt {
  at: string;
  via: 'fetch' | 'browser';
  robotsStatus?: number;
  robotsError?: string;
  status: number;
  finalUrl: string;
  error?: string;
  errorKind?: ErrorKind;
  title?: string;
  outcome: ReachStatus;
}

export interface ReachResult {
  status: ReachStatus;
  /** Where the home page ended up, after redirects. */
  finalUrl: string;
  /** The origin to audit, after www and https redirects on the same site. */
  origin: string;
  attempts: ReachAttempt[];
  /** robots.txt rules, if it could be read. */
  rules?: RobotsRules;
  /** The home page body, when it loaded. */
  body?: string;
  /** Read through a real browser because a plain request did not work. */
  rendered?: boolean;
}

/** Statuses that may clear up on their own, so they are tried again later before they are final. */
export const TRANSIENT: ReadonlySet<ReachStatus> = new Set(['timeout', 'connect_error', 'dns_fail', 'http_5xx', 'blocked', 'robots_unreachable']);
/** Three attempts, at least ten minutes from first to last (brief P0.3). */
export const REACH_ATTEMPTS = 3;
export const REACH_RETRY_MS = 5 * 60_000;

const PARKED =
  /(this domain (name )?(is|may be) (for sale|parked)|domain (is )?for sale|buy this domain|parked (free|domain)|sedoparking|parkingcrew|bodis\.com|dan\.com\/buy|hugedomains|domain has expired|renew (this|your) domain|this site can.t be reached|future home of something quite cool|website coming soon|domain is not configured|godaddy\.com\/domainsearch|wwwizer\.com|naked domain redirect service|awaiting (instruction|content)|domain (has been )?registered (by|with|for)|this domain has been registered|default (web )?page for this (domain|server)|account (has been )?suspended)/i;
const CHALLENGE_TITLE = /(just a moment|attention required|access denied|request rejected|security check|sucuri website firewall|ddos protection|checking your browser|one moment, please|checking the site connection security)/i;

const titleOf = (html: string): string => (/<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1] ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);

/** What one fetch of the home page says about the site. */
export function classifyHome(r: Pick<Fetched, 'status' | 'finalUrl' | 'body' | 'error' | 'errorKind' | 'blocked'>, startUrl: string): ReachStatus {
  if (r.status === 0) {
    if (r.errorKind === 'dns') return 'dns_fail';
    if (r.errorKind === 'tls') return 'tls_error';
    if (r.errorKind === 'timeout') return 'timeout';
    return 'connect_error';
  }
  // Cloudflare's own error codes in front of a school's server.
  if (r.status === 525 || r.status === 526) return 'tls_error';
  if (r.status === 522 || r.status === 524) return 'timeout';
  if (r.status === 530 && /1016|origin dns/i.test(r.body)) return 'dns_fail';
  if (r.blocked || r.status === 403 || r.status === 429 || CHALLENGE_TITLE.test(titleOf(r.body))) return 'blocked';
  if (r.status >= 500) return 'http_5xx';
  if (r.status >= 400) return 'http_4xx';
  if (PARKED.test(r.body.slice(0, 20000)) && r.body.length < 60000) return 'parked';
  if (hostKey(r.finalUrl) && hostKey(r.finalUrl) !== hostKey(startUrl)) return 'redirect_offsite';
  return 'ok';
}

export interface ReachOptions {
  fetcher?: Fetcher;
  /** Loads the home page in a real browser: the second fetch path. */
  render?: (url: string) => Promise<{ html: string; status: number } | null>;
  respectRobots?: boolean;
  now?: Date;
}

/**
 * One attempt at reaching the site: robots.txt first, then the home page by plain fetch, then in a browser if that failed.
 * RFC 9309: robots.txt that answers 4xx means no rules; 5xx or no answer means "assume everything is disallowed for now".
 */
export async function reachOnce(schoolUrl: string, opts: ReachOptions = {}): Promise<ReachResult> {
  const fetcher = opts.fetcher ?? fetch;
  const at = (opts.now ?? new Date()).toISOString();
  if (!schoolUrl.trim()) return { status: 'no_website', finalUrl: '', origin: '', attempts: [{ at, via: 'fetch', status: 0, finalUrl: '', outcome: 'no_website' }] };
  const origin = new URL(schoolUrl).origin;
  const polite = opts.respectRobots !== false;

  // robots.txt first, so a site that asks us not to visit is never fetched.
  const readRules = async (o: string): Promise<{ state: 'rules' | 'none' | 'unreachable' | 'unknown'; rules?: RobotsRules; status: number; error?: string }> => {
    const r = await fetchFollow(o + '/robots.txt', fetcher);
    if (r.status === 0 && (r.errorKind === 'dns' || r.errorKind === 'tls')) return { state: 'unknown', status: 0, error: r.error };
    if (r.status === 0 || r.status >= 500) return { state: 'unreachable', status: r.status, error: r.error };
    if (r.status === 200 && !/<html/i.test(r.body.slice(0, 500))) return { state: 'rules', rules: parseRobots(r.body), status: 200 };
    return { state: 'none', status: r.status };
  };
  let robots = polite ? await readRules(origin) : { state: 'none' as const, status: 0 };
  const attempt: ReachAttempt = { at, via: 'fetch', robotsStatus: robots.status, status: 0, finalUrl: '', outcome: 'ok' };
  if (robots.error) attempt.robotsError = robots.error;
  if (robots.state === 'rules' && !isAllowed(origin + '/', robots.rules)) {
    attempt.outcome = 'robots_disallow';
    return { status: 'robots_disallow', finalUrl: origin + '/', origin, attempts: [attempt], rules: robots.rules };
  }

  // The home page is tried even when robots.txt did not answer, so the evidence shows whether the site itself is up.
  const home = await fetchFollow(origin + '/', fetcher);
  let status = classifyHome(home, origin);
  Object.assign(attempt, { status: home.status, finalUrl: home.finalUrl, outcome: status, title: titleOf(home.body) });
  if (home.error) Object.assign(attempt, { error: home.error, errorKind: home.errorKind });
  const attempts = [attempt];
  let body = home.body;
  let finalUrl = home.finalUrl;
  let rendered = false;

  // Second fetch path: a real browser, for sites that refuse or fail a plain request.
  if ((status === 'blocked' || status === 'http_5xx' || status === 'timeout' || status === 'connect_error') && opts.render) {
    const r = await opts.render(origin + '/').catch(() => null);
    if (r) {
      const viaBrowser = classifyHome({ status: r.status || 200, finalUrl: origin + '/', body: r.html, blocked: false }, origin);
      attempts.push({ at, via: 'browser', status: r.status, finalUrl: origin + '/', outcome: viaBrowser, title: titleOf(r.html) });
      if (viaBrowser === 'ok') {
        status = 'ok';
        body = r.html;
        rendered = true;
        finalUrl = origin + '/';
      }
    }
  }
  if (status !== 'ok') return { status, finalUrl, origin, attempts };

  // Audit the address the site settles on (often www and https) when it stays on the same site.
  let auditOrigin = origin;
  try {
    auditOrigin = new URL(finalUrl).origin;
  } catch {
    auditOrigin = origin;
  }
  if (polite && auditOrigin !== origin) {
    robots = await readRules(auditOrigin);
    attempt.robotsStatus = robots.status;
    if (robots.error) attempt.robotsError = robots.error;
  }
  if (robots.state === 'unreachable' || robots.state === 'unknown') {
    // RFC 9309: an unreachable robots.txt means "assume everything is disallowed for now". Try again later.
    attempts[attempts.length - 1].outcome = 'robots_unreachable';
    return { status: 'robots_unreachable', finalUrl, origin: auditOrigin, attempts };
  }
  if (robots.state === 'rules' && !isAllowed(auditOrigin + '/', robots.rules)) {
    attempts[attempts.length - 1].outcome = 'robots_disallow';
    return { status: 'robots_disallow', finalUrl, origin: auditOrigin, attempts, rules: robots.rules };
  }
  return { status, finalUrl, origin: auditOrigin, attempts, rules: robots.state === 'rules' ? robots.rules : undefined, body, rendered };
}

/** Plain words for a site that could not be audited. */
export function reachMessage(status: ReachStatus | string): string {
  return (
    {
      robots_disallow: "The site's robots.txt asks automated tools not to visit, so it was not audited.",
      robots_unreachable: "The site's robots.txt did not answer, so the site was not audited. Try again later.",
      dns_fail: 'The address could not be found (DNS). Check the address and try again.',
      tls_error: "The site's security certificate could not be checked, so it was not audited.",
      timeout: 'The site took too long to answer. Try again later.',
      connect_error: 'The site did not accept a connection. Try again later.',
      http_4xx: 'The home page could not be read (it returned an error). Check the address and try again.',
      http_5xx: 'The home page could not be read: the server reported an error. Try again later.',
      blocked: 'The site refused automated visits, so it could not be audited.',
      parked: 'The address shows a domain parking page, not a school website.',
      redirect_offsite: 'The address sends visitors to a different website. Audit that website instead.',
      no_website: 'No website address was given.',
      opted_out: 'This site has asked not to be audited.'
    } as Record<string, string>
  )[status] ?? 'The home page could not be read. Check the address and try again.';
}
