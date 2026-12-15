import type { Check } from '../../types';
import { twoLevel } from '../helpers';

export const viewport: Check = {
  id: 'seo.viewport',
  module: 'seo',
  category: 'technical',
  title: 'Mobile viewport',
  severity: 'high',
  version: 2,
  run: (ctx) =>
    twoLevel(ctx, (p) => (p.viewport && /width\s*=\s*device-width/i.test(p.viewport) ? 'present' : 'absent'), {
      what: 'a mobile viewport tag',
      fix: 'Add <meta name="viewport" content="width=device-width, initial-scale=1"> to the page head.',
      homeValue: (p) => p.viewport || null
    })
};
