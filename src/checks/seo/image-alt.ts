import type { Check } from '../../types';
import { twoLevel } from '../helpers';

export const imageAlt: Check = {
  id: 'seo.image-alt',
  module: 'seo',
  category: 'structure',
  title: 'Image alt text',
  severity: 'high',
  version: 2,
  run: (ctx) =>
    twoLevel(
      ctx,
      (p) => {
        // A page with no images has nothing missing.
        const missing = p.images.filter((i) => i.alt === null).length;
        if (!missing) return 'present';
        if (missing / Math.max(p.images.length, 1) > 0.1) return { state: 'absent', note: `${missing} of ${p.images.length} images have no alt attribute` };
        return { state: 'poor', note: `${missing} of ${p.images.length} images have no alt attribute` };
      },
      {
        what: 'alt text on its images',
        fix: 'Describe each informative image in the alt attribute. Use an empty alt for purely decorative images.',
        homeValue: (p) => `${p.images.filter((i) => i.alt !== null).length}/${p.images.length}`
      }
    )
};
