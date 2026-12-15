import type { Check, PageData } from '../../types';
import { twoLevel } from '../helpers';

// Brief P0.1: Open Graph is three separate tags. og:image is what makes a sharing preview, so it is reported on its own.
const og = (key: 'og:title' | 'og:description' | 'og:image', title: string, what: string, fix: string, severity: Check['severity']): Check => ({
  id: `seo.${key.replace(':', '-')}`,
  module: 'seo',
  category: 'social',
  title,
  severity,
  version: 2,
  run: (ctx) =>
    twoLevel(ctx, (p: PageData) => (p.og[key] ? 'present' : 'absent'), {
      what,
      fix,
      homeValue: (p) => p.og[key] || null
    })
});

export const ogImage = og('og:image', 'Sharing preview image (og:image)', 'a sharing preview image (og:image)', 'Add an og:image tag (1200 by 630 pixels) so links show a picture when shared on social media and messaging apps.', 'medium');
export const ogTitle = og('og:title', 'Sharing title (og:title)', 'an og:title tag', 'Add an og:title tag so shared links show the right page title.', 'low');
export const ogDescription = og('og:description', 'Sharing description (og:description)', 'an og:description tag', 'Add an og:description tag so shared links show a short summary.', 'low');
