import type { Check } from '../../types';
import { perPage } from '../helpers';

export const title: Check = {
  id: 'seo.title',
  module: 'seo',
  category: 'metadata',
  title: 'Page titles',
  severity: 'high',
  run: (ctx) =>
    perPage(
      ctx,
      (p) => {
        if (!p.title) return 'No title';
        if (p.title.length < 20) return `Too short (${p.title.length} characters)`;
        if (p.title.length > 65) return `Too long (${p.title.length} characters)`;
        return null;
      },
      {
        ok: 'Every page has a title of a sensible length.',
        bad: (n, t) => `Title missing or badly sized on ${n} of ${t} pages.`,
        fix: 'Give each page a unique title of 20 to 65 characters that starts with what the page is about.'
      }
    )
};
