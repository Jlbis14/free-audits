import type { Check } from '../../types';
import { normalise } from '../../crawler/url';
import { perPage } from '../helpers';

export const canonical: Check = {
  id: 'seo.canonical',
  module: 'seo',
  category: 'technical',
  title: 'Canonical links',
  severity: 'medium',
  run: (ctx) =>
    perPage(
      ctx,
      (p) => {
        if (!p.canonical) return 'No canonical link';
        const c = normalise(p.canonical, p.finalUrl);
        return c ? null : 'Canonical link is not a valid address';
      },
      {
        ok: 'Every page declares a canonical link.',
        bad: (n, t) => `Canonical link missing or invalid on ${n} of ${t} pages.`,
        fix: 'Add a canonical link element that points to the preferred address of each page.'
      }
    )
};
