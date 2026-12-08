import type { Check } from '../../types';
import { perPage } from '../helpers';

export const h1: Check = {
  id: 'seo.h1',
  module: 'seo',
  category: 'structure',
  title: 'One H1 per page',
  severity: 'high',
  run: (ctx) =>
    perPage(
      ctx,
      (p) => (p.h1.length === 0 ? 'No H1' : p.h1.length > 1 ? `${p.h1.length} H1 headings` : null),
      {
        ok: 'Every page has exactly one H1.',
        bad: (n, t) => `Not exactly one H1 on ${n} of ${t} pages.`,
        fix: 'Use a single H1 that names the page. Use H2 and below for sections.'
      }
    )
};
