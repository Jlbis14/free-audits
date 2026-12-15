import type { Check } from '../../types';
import { normalise } from '../../crawler/url';
import { twoLevel } from '../helpers';

export const canonical: Check = {
  id: 'seo.canonical',
  module: 'seo',
  category: 'technical',
  title: 'Canonical links',
  severity: 'medium',
  version: 2,
  run: (ctx) =>
    twoLevel(
      ctx,
      (p) => {
        if (!p.canonical) return 'absent';
        return normalise(p.canonical, p.finalUrl) ? 'present' : { state: 'poor', note: 'the canonical link is not a valid address' };
      },
      {
        what: 'a canonical link',
        fix: 'Add a canonical link element that points to the preferred address of each page.',
        homeValue: (p) => p.canonical || null
      }
    )
};
