import type { Vitals } from '../types';
import type { Fetcher } from './fetch';

interface Lighthouse {
  lighthouseResult?: {
    categories?: { performance?: { score?: number | null } };
    audits?: Record<string, { numericValue?: number } | undefined>;
  };
}

export function parseVitals(json: Lighthouse, url: string): Vitals | null {
  const lh = json.lighthouseResult;
  if (!lh) return null;
  const score = lh.categories?.performance?.score;
  return {
    url,
    performance: typeof score === 'number' ? Math.round(score * 100) : null,
    lcpMs: lh.audits?.['largest-contentful-paint']?.numericValue ?? null,
    cls: lh.audits?.['cumulative-layout-shift']?.numericValue ?? null,
    tbtMs: lh.audits?.['total-blocking-time']?.numericValue ?? null
  };
}

export async function fetchVitals(url: string, key: string | undefined, fetcher: Fetcher = fetch): Promise<Vitals | null> {
  if (!key) return null;
  const api = new URL('https://www.googleapis.com/pagespeedonline/v5/runPagespeed');
  api.searchParams.set('url', url);
  api.searchParams.set('strategy', 'mobile');
  api.searchParams.set('category', 'performance');
  api.searchParams.set('key', key);
  const res = await fetcher(api.href, { signal: AbortSignal.timeout(60000) });
  if (!res.ok) return null;
  return parseVitals((await res.json()) as Lighthouse, url);
}
