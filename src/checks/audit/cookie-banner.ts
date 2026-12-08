import type { Check } from '../../types';
import { fail, livePages, pass } from '../helpers';

export const cookieBanner: Check = {
  id: 'audit.cookie-banner',
  module: 'audit',
  category: 'statutory',
  title: 'Cookie banner',
  severity: 'medium',
  run: (ctx) => {
    const pages = livePages(ctx);
    const home = pages[0];
    if (!home) return fail('No page was available to check.', 'Check that the site is reachable.');
    if (pages.some((p) => p.cookieBanner)) return pass('A cookie consent tool was detected.');
    return fail('No cookie consent banner was detected.', 'Add a consent banner that lets visitors refuse non-essential cookies, and link it to the cookie policy.', [{ url: home.url }]);
  }
};
