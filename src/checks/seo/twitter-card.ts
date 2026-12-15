import type { Check } from '../../types';
import { twoLevel } from '../helpers';

export const twitterCard: Check = {
  id: 'seo.twitter-card',
  module: 'seo',
  category: 'social',
  title: 'Twitter card tags',
  severity: 'low',
  version: 2,
  run: (ctx) =>
    twoLevel(ctx, (p) => (p.twitter['twitter:card'] ? 'present' : 'absent'), {
      what: 'a twitter:card tag',
      fix: 'Add a twitter:card tag, normally summary_large_image.',
      homeValue: (p) => p.twitter['twitter:card'] || null
    })
};
