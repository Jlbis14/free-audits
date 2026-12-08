import type { Check } from '../../types';
import { fail, pass, warn } from '../helpers';

export const robotsTxt: Check = {
  id: 'seo.robots-txt',
  module: 'seo',
  category: 'technical',
  title: 'robots.txt',
  severity: 'medium',
  run: (ctx) => {
    if (!ctx.robots.found) return warn('No robots.txt was found.', 'Publish a robots.txt that allows search engines and points to the sitemap.');
    if (/^\s*disallow:\s*\/\s*$/im.test(ctx.robots.text) && /user-agent:\s*\*/i.test(ctx.robots.text)) {
      return fail('robots.txt blocks the whole site for all crawlers.', 'Remove the "Disallow: /" line unless the site is meant to be hidden.');
    }
    return pass('robots.txt is present and does not block the site.');
  }
};
