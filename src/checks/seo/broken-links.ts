import type { Check } from '../../types';
import { fail, isExtraPage, livePages, pass, plural, warn } from '../helpers';

export const brokenLinks: Check = {
  id: 'seo.broken-links',
  module: 'seo',
  category: 'links',
  title: 'Broken internal links',
  severity: 'high',
  run: (ctx) => {
    const broken = new Map<string, number>();
    for (const p of ctx.pages) if (!isExtraPage(p) && !p.blocked && (p.status === 0 || p.status >= 400)) broken.set(p.url, p.status);
    if (!broken.size) return pass('No crawled internal page returned an error.');
    const urls = [];
    for (const p of livePages(ctx)) {
      for (const l of p.links) {
        if (l.internal && broken.has(l.href)) urls.push({ url: l.href, note: `Status ${broken.get(l.href) || 'no reply'}, linked from ${p.url}` });
      }
    }
    const listed = urls.length ? urls : [...broken].map(([url, s]) => ({ url, note: `Status ${s || 'no reply'}` }));
    const result = broken.size > 5 ? fail : warn;
    return result(`${plural(broken.size, 'internal page')} returned an error.`, 'Fix or remove the links, or redirect the old address to a live page.', listed.slice(0, 100));
  }
};
