import type { Check } from '../../types';
import { twoLevel } from '../helpers';

export const metaDescription: Check = {
  id: 'seo.meta-description',
  module: 'seo',
  category: 'metadata',
  title: 'Meta descriptions',
  severity: 'medium',
  version: 2,
  run: (ctx) =>
    twoLevel(
      ctx,
      (p) => {
        const d = p.metaDescription?.trim();
        if (!d) return 'absent';
        if (d.length < 70) return { state: 'poor', note: `too short (${d.length} characters)` };
        if (d.length > 165) return { state: 'poor', note: `too long (${d.length} characters)` };
        return 'present';
      },
      {
        what: 'a meta description',
        fix: 'Add a meta description of 70 to 165 characters that says what the page offers a parent or pupil.',
        poorFix: 'Rewrite the description at 70 to 165 characters.',
        homeValue: (p) => p.metaDescription?.trim() || null
      }
    )
};
