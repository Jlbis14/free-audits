import type { Check } from '../../types';
import { perPage } from '../helpers';

export const headingOrder: Check = {
  id: 'seo.heading-order',
  module: 'seo',
  category: 'structure',
  title: 'Heading order',
  severity: 'medium',
  run: (ctx) =>
    perPage(
      ctx,
      (p) => {
        let prev = 0;
        for (const level of p.headings) {
          if (prev && level > prev + 1) return `H${prev} is followed by H${level}`;
          prev = level;
        }
        return null;
      },
      {
        ok: 'Headings follow a logical order on every page.',
        bad: (n, t) => `Heading levels are skipped on ${n} of ${t} pages.`,
        fix: 'Do not skip levels. An H2 section should use H3 for its sub-sections, never H4.'
      }
    )
};
