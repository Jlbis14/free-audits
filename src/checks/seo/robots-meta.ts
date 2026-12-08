import type { Check } from '../../types';
import { fail, livePages, pass, plural, urlList } from '../helpers';

export const robotsMeta: Check = {
  id: 'seo.robots-meta',
  module: 'seo',
  category: 'technical',
  title: 'Pages blocked from search',
  severity: 'critical',
  run: (ctx) => {
    const blocked = livePages(ctx).filter((p) => p.robotsMeta && /noindex/.test(p.robotsMeta));
    if (!blocked.length) return pass('No crawled page asks search engines to ignore it.');
    return fail(`${plural(blocked.length, 'page')} ${blocked.length === 1 ? 'carries' : 'carry'} a noindex tag.`, 'Remove the noindex tag from pages that should appear in search. Keep it only on private or duplicate pages.', urlList(blocked.map((p) => p.url), 'noindex'));
  }
};
