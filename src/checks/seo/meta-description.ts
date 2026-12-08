import type { Check } from '../../types';
import { perPage } from '../helpers';

export const metaDescription: Check = {
  id: 'seo.meta-description',
  module: 'seo',
  category: 'metadata',
  title: 'Meta descriptions',
  severity: 'medium',
  run: (ctx) =>
    perPage(
      ctx,
      (p) => {
        if (!p.metaDescription) return 'No meta description';
        if (p.metaDescription.length < 70) return `Too short (${p.metaDescription.length} characters)`;
        if (p.metaDescription.length > 165) return `Too long (${p.metaDescription.length} characters)`;
        return null;
      },
      {
        ok: 'Every page has a meta description of a sensible length.',
        bad: (n, t) => `Meta description missing or badly sized on ${n} of ${t} pages.`,
        fix: 'Add a meta description of 70 to 165 characters that says what the page offers a parent or pupil.'
      }
    )
};
