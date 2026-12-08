import type { Check } from '../../types';
import { duplicates, fail, livePages, pass, plural, warn } from '../helpers';

export const titleDuplicates: Check = {
  id: 'seo.title-duplicates',
  module: 'seo',
  category: 'metadata',
  title: 'Duplicate titles',
  severity: 'medium',
  run: (ctx) => {
    const dupes = duplicates(livePages(ctx), (p) => p.title);
    if (!dupes.size) return pass('No two pages share a title.');
    const urls = [...dupes].flatMap(([t, list]) => list.map((url) => ({ url, note: t })));
    const result = urls.length > 10 ? fail : warn;
    return result(`${plural(dupes.size, 'title')} ${dupes.size === 1 ? 'is' : 'are'} used on more than one page.`, 'Write a distinct title for each page so search results can tell them apart.', urls.slice(0, 100));
  }
};
