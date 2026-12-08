import type { Check } from '../../types';
import { duplicates, fail, livePages, pass, plural, warn } from '../helpers';

export const metaDuplicates: Check = {
  id: 'seo.meta-duplicates',
  module: 'seo',
  category: 'metadata',
  title: 'Duplicate meta descriptions',
  severity: 'low',
  run: (ctx) => {
    const dupes = duplicates(livePages(ctx), (p) => p.metaDescription);
    if (!dupes.size) return pass('No two pages share a meta description.');
    const urls = [...dupes].flatMap(([, list]) => list.map((url) => ({ url })));
    const result = urls.length > 10 ? fail : warn;
    return result(`${plural(dupes.size, 'meta description')} ${dupes.size === 1 ? 'is' : 'are'} used on more than one page.`, 'Write a distinct meta description for each page.', urls.slice(0, 100));
  }
};
