import type { Check } from '../../types';
import { fail, na, pass, warn } from '../helpers';

export const webVitals: Check = {
  id: 'seo.web-vitals',
  module: 'seo',
  category: 'performance',
  title: 'Core Web Vitals',
  severity: 'high',
  // Optional: runs only with a PageSpeed Insights key, so it never counts towards the score (brief P0.7).
  scored: false,
  run: (ctx) => {
    const v = ctx.vitals;
    if (!v) return na('PageSpeed Insights was not run.');
    const problems: string[] = [];
    if (v.lcpMs !== null && v.lcpMs > 4000) problems.push(`LCP ${(v.lcpMs / 1000).toFixed(1)}s`);
    if (v.cls !== null && v.cls > 0.25) problems.push(`CLS ${v.cls.toFixed(2)}`);
    if (v.tbtMs !== null && v.tbtMs > 600) problems.push(`TBT ${Math.round(v.tbtMs)}ms`);
    const urls = [{ url: v.url, note: `Performance score ${v.performance ?? 'unknown'}` }];
    if (problems.length) return fail(`Poor results on mobile: ${problems.join(', ')}.`, 'Compress images, defer scripts and remove unused plugins. Re-test on PageSpeed Insights.', urls);
    const slow = (v.lcpMs ?? 0) > 2500 || (v.cls ?? 0) > 0.1 || (v.tbtMs ?? 0) > 200;
    if (slow) return warn('Core Web Vitals need improvement on mobile.', 'Reduce image sizes and render-blocking scripts.', urls);
    return pass('Core Web Vitals are within the good range on mobile.');
  }
};
