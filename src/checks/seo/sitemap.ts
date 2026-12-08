import type { Check } from '../../types';
import { fail, pass, warn } from '../helpers';

export const sitemap: Check = {
  id: 'seo.sitemap',
  module: 'seo',
  category: 'technical',
  title: 'XML sitemap',
  severity: 'medium',
  run: (ctx) => {
    if (!ctx.sitemap.found) return fail('No XML sitemap was found.', 'Publish a sitemap at /sitemap.xml and list it in robots.txt.');
    if (!ctx.robots.sitemaps.length) return warn('The sitemap exists but robots.txt does not mention it.', 'Add a Sitemap line to robots.txt.');
    return pass(`A sitemap was found with ${ctx.sitemap.urls.length} addresses.`);
  }
};
