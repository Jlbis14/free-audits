import type { Check } from '../../types';
import { fail, livePages, pass, plural, warn } from '../helpers';

export const imageAlt: Check = {
  id: 'seo.image-alt',
  module: 'seo',
  category: 'structure',
  title: 'Image alt text',
  severity: 'high',
  run: (ctx) => {
    const pages = livePages(ctx);
    let total = 0;
    const bad: { url: string; note: string }[] = [];
    for (const p of pages) {
      const missing = p.images.filter((i) => i.alt === null).length;
      total += p.images.length;
      if (missing) bad.push({ url: p.url, note: plural(missing, 'image') + ' without alt text' });
    }
    if (!bad.length) return pass('Every image has an alt attribute.');
    const count = bad.reduce((n, b) => n + Number(b.note.split(' ')[0]), 0);
    const result = count / Math.max(total, 1) > 0.1 ? fail : warn;
    return result(`${plural(count, 'image')} on ${plural(bad.length, 'page')} lack${count === 1 ? 's' : ''} an alt attribute.`, 'Describe each informative image in the alt attribute. Use an empty alt for purely decorative images.', bad.slice(0, 100));
  }
};
