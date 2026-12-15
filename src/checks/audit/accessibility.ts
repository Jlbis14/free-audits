import type { Check } from '../../types';
import { fail, na, pass, plural, warn } from '../helpers';

export const accessibility: Check = {
  id: 'audit.accessibility',
  module: 'audit',
  category: 'accessibility',
  title: 'Accessibility scan',
  severity: 'high',
  // Optional: runs only where a browser is available, so it never counts towards the score (brief P0.7).
  scored: false,
  run: (ctx) => {
    if (!ctx.axe) return na('The accessibility scan was not run.');
    const serious = ctx.axe.flatMap((r) => r.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious').map((v) => ({ url: r.url, note: `${v.help} (${v.nodes} elements)` })));
    const minor = ctx.axe.flatMap((r) => r.violations.filter((v) => v.impact !== 'critical' && v.impact !== 'serious').map((v) => ({ url: r.url, note: `${v.help} (${v.nodes} elements)` })));
    if (serious.length) return fail(`${plural(serious.length, 'serious accessibility issue')} on ${plural(ctx.axe.length, 'page')}.`, 'Fix colour contrast, labels, link names and alt text first. Re-run the scan after each change.', [...serious, ...minor].slice(0, 100));
    if (minor.length) return warn(`${plural(minor.length, 'minor accessibility issue')}.`, 'Work through the listed items when the page is next edited.', minor.slice(0, 100));
    return pass('The scan found no automated accessibility issues.');
  }
};
