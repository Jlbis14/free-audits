import type { Check } from '../../types';
import { perPage } from '../helpers';

export const openGraph: Check = {
  id: 'seo.open-graph',
  module: 'seo',
  category: 'social',
  title: 'Open Graph tags',
  severity: 'low',
  run: (ctx) =>
    perPage(
      ctx,
      (p) => {
        const missing = ['og:title', 'og:description', 'og:image'].filter((k) => !p.og[k]);
        return missing.length ? `Missing ${missing.join(', ')}` : null;
      },
      {
        ok: 'Open Graph title, description and image are present on every page.',
        bad: (n, t) => `Open Graph tags incomplete on ${n} of ${t} pages.`,
        fix: 'Add og:title, og:description and og:image so links look right when shared on social media.'
      }
    )
};
