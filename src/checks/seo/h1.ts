import type { Check } from '../../types';
import { twoLevel } from '../helpers';

export const h1: Check = {
  id: 'seo.h1',
  module: 'seo',
  category: 'structure',
  title: 'One H1 per page',
  severity: 'high',
  // Version 2: hidden headings, menus and mobile copies are ignored (brief P2), and the home page is reported on its own (P0.1).
  version: 2,
  run: (ctx) =>
    twoLevel(
      ctx,
      (p) => {
        if (p.h1.length === 0) return 'absent';
        if (p.h1.length > 1) return { state: 'poor', note: `${p.h1.length} visible H1 headings (${p.h1.slice(0, 3).map((h) => `"${h.slice(0, 40)}"`).join(', ')})` };
        return 'present';
      },
      {
        what: 'a visible H1 heading',
        fix: 'Use a single H1 that names the page. Use H2 and below for sections.',
        homeValue: (p) => p.h1.join(' | ') || null
      }
    )
};
