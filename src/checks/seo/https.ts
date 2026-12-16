import type { Check } from '../../types';
import { fail, pass, plural, warn, isExtraPage } from '../helpers';

export const https: Check = {
  id: 'seo.https',
  module: 'seo',
  category: 'technical',
  title: 'HTTPS and redirects',
  severity: 'critical',
  run: (ctx) => {
    if (!ctx.https.secure) return fail('The site does not load over HTTPS.', 'Install a certificate and serve every page over HTTPS.');
    if (ctx.https.httpRedirects === false) return warn('The plain http address does not redirect to https.', 'Add a permanent redirect from http to https for every address.');
    const mixed = ctx.pages.filter((p) => !isExtraPage(p) && p.isHtml && p.links.some((l) => l.internal && l.href.startsWith('http://')));
    if (mixed.length) return warn(`${plural(mixed.length, 'page')} ${mixed.length === 1 ? 'links' : 'link'} to http addresses on the same site.`, 'Update internal links to use https.', mixed.slice(0, 50).map((p) => ({ url: p.url })));
    return pass('The site is served over HTTPS and http redirects to it.');
  }
};
