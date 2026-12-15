import { fetchFollow, type Fetcher } from './fetch';
import { isAllowed, parseRobots, type RobotsRules } from './robots';
import { hostKey, isSameSite } from './url';

/** robots.txt rules per host: null when the host has none, 'unreachable' when it did not answer (treated as disallow, RFC 9309). */
export type HostRules = Record<string, RobotsRules | null | 'unreachable'>;

/** May this address be fetched? The audited site's rules are given; other hosts (trust sites, file hosts) are read once each. */
export async function mayFetch(url: string, origin: string, siteRules: RobotsRules | undefined, cache: HostRules, fetcher: Fetcher = fetch, respect = true): Promise<boolean> {
  if (!respect) return true;
  if (isSameSite(url, origin)) return isAllowed(url, siteRules);
  const host = hostKey(url);
  if (!host) return false;
  if (!(host in cache)) {
    const r = await fetchFollow(new URL(url).origin + '/robots.txt', fetcher);
    cache[host] = r.status === 0 || r.status >= 500 ? 'unreachable' : r.status === 200 && !/<html/i.test(r.body.slice(0, 500)) ? parseRobots(r.body) : null;
  }
  const rules = cache[host];
  return rules === 'unreachable' ? false : isAllowed(url, rules ?? undefined);
}
