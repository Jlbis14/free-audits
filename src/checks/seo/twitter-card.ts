import type { Check } from '../../types';
import { perPage } from '../helpers';

export const twitterCard: Check = {
  id: 'seo.twitter-card',
  module: 'seo',
  category: 'social',
  title: 'Twitter card tags',
  severity: 'low',
  run: (ctx) =>
    perPage(ctx, (p) => (p.twitter['twitter:card'] ? null : 'No twitter:card'), {
      ok: 'Every page declares a Twitter card.',
      bad: (n, t) => `Twitter card missing on ${n} of ${t} pages.`,
      fix: 'Add a twitter:card tag, normally summary_large_image.'
    })
};
