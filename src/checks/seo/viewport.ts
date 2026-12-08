import type { Check } from '../../types';
import { perPage } from '../helpers';

export const viewport: Check = {
  id: 'seo.viewport',
  module: 'seo',
  category: 'technical',
  title: 'Mobile viewport',
  severity: 'high',
  run: (ctx) =>
    perPage(ctx, (p) => (p.viewport && /width\s*=\s*device-width/i.test(p.viewport) ? null : 'No mobile viewport'), {
      ok: 'Every page declares a mobile viewport.',
      bad: (n, t) => `Mobile viewport missing on ${n} of ${t} pages.`,
      fix: 'Add <meta name="viewport" content="width=device-width, initial-scale=1"> to the page head.'
    })
};
