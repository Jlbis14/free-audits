import type { Check } from '../../types';
import { twoLevel } from '../helpers';

export const title: Check = {
  id: 'seo.title',
  module: 'seo',
  category: 'metadata',
  title: 'Page titles',
  severity: 'high',
  version: 2,
  run: (ctx) =>
    twoLevel(
      ctx,
      (p) => {
        const t = p.title?.trim();
        if (!t) return 'absent';
        if (t.length < 20) return { state: 'poor', note: `too short (${t.length} characters)` };
        if (t.length > 65) return { state: 'poor', note: `too long (${t.length} characters)` };
        return 'present';
      },
      {
        what: 'a page title',
        fix: 'Give each page a unique title of 20 to 65 characters that starts with what the page is about.',
        poorFix: 'Rewrite the title at 20 to 65 characters.',
        homeValue: (p) => p.title?.trim() || null
      }
    )
};
