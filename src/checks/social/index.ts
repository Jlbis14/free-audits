// Social media presence (brief P0.2). A link to the school's own profile or channel is a presence.
// An embedded video or post, a share button or a login link is not: those are counted separately, or not at all.
import type { Check, CheckContext, PageData } from '../../types';
import { homePage, livePages } from '../helpers';

export type SocialKind = 'profile' | 'embed' | 'share' | 'other';

export interface Platform {
  id: string;
  name: string;
  hosts: RegExp;
  /** What a link to this platform is. */
  classify(u: URL): SocialKind;
  /** Name of the profile check: 'channel' for YouTube, 'page' for Facebook and LinkedIn, 'profile' for the rest. */
  profileWord: string;
  embeds: boolean;
}

const seg = (u: URL): string[] => u.pathname.split('/').filter(Boolean);

export const PLATFORMS: Platform[] = [
  {
    id: 'youtube',
    name: 'YouTube',
    hosts: /(^|\.)(youtube\.com|youtube-nocookie\.com|youtu\.be)$/i,
    profileWord: 'channel',
    embeds: true,
    classify: (u) => {
      const s = seg(u);
      if (/youtu\.be$/i.test(u.hostname)) return 'embed';
      if (/youtube-nocookie/i.test(u.hostname)) return 'embed';
      if (/^@/.test(s[0] ?? '') || ['channel', 'c', 'user'].includes(s[0] ?? '')) return 'profile';
      if (['watch', 'embed', 'shorts', 'playlist', 'live', 'v'].includes(s[0] ?? '')) return 'embed';
      if (['share', 'sharer'].includes(s[0] ?? '')) return 'share';
      // Old custom addresses such as youtube.com/MySchoolName.
      if (s.length === 1 && !['results', 'feed', 'redirect', 'account', 'signin', 'logout', 'about', 'premium'].includes(s[0])) return 'profile';
      return 'other';
    }
  },
  {
    id: 'facebook',
    name: 'Facebook',
    hosts: /(^|\.)(facebook\.com|fb\.com|fb\.me)$/i,
    profileWord: 'page',
    embeds: true,
    classify: (u) => {
      const s = seg(u);
      const first = (s[0] ?? '').toLowerCase();
      if (['sharer', 'sharer.php', 'share.php', 'share', 'dialog', 'login', 'login.php', 'l.php', 'tr', 'recover', 'privacy', 'policies', 'help'].includes(first)) return 'share';
      if (first === 'plugins') return 'embed';
      if (s.length >= 3 && ['posts', 'videos', 'photos'].includes((s[1] ?? '').toLowerCase())) return 'embed';
      if (first === 'watch' || first === 'events') return 'embed';
      if (first === 'profile.php' && u.searchParams.get('id')) return 'profile';
      if (first === 'groups' && s[1]) return 'profile';
      if (first === 'pages' && s[1]) return 'profile';
      if (s.length >= 1 && /^[\w.-]+$/.test(s[0])) return 'profile';
      return 'other';
    }
  },
  {
    id: 'x',
    name: 'X (Twitter)',
    hosts: /(^|\.)(twitter\.com|x\.com)$/i,
    profileWord: 'profile',
    embeds: true,
    classify: (u) => {
      const s = seg(u);
      const first = (s[0] ?? '').toLowerCase();
      if (/^platform\./i.test(u.hostname)) return 'embed';
      if (['intent', 'share', 'home', 'login', 'i', 'search', 'hashtag', 'compose', 'privacy', 'tos', 'settings'].includes(first)) return 'share';
      if (s[1] === 'status') return 'embed';
      if (s.length >= 1 && /^\w{1,15}$/.test(s[0])) return 'profile';
      return 'other';
    }
  },
  {
    id: 'instagram',
    name: 'Instagram',
    hosts: /(^|\.)(instagram\.com|instagr\.am)$/i,
    profileWord: 'profile',
    embeds: true,
    classify: (u) => {
      const s = seg(u);
      const first = (s[0] ?? '').toLowerCase();
      if (['p', 'reel', 'reels', 'tv'].includes(first)) return 'embed';
      if (['accounts', 'explore', 'about', 'legal', 'direct'].includes(first)) return 'share';
      if (s.length >= 1 && /^[\w.]+$/.test(s[0])) return 'profile';
      return 'other';
    }
  },
  {
    id: 'linkedin',
    name: 'LinkedIn',
    hosts: /(^|\.)linkedin\.com$/i,
    profileWord: 'page',
    embeds: false,
    classify: (u) => {
      const first = (seg(u)[0] ?? '').toLowerCase();
      if (['company', 'school', 'showcase'].includes(first)) return 'profile';
      if (['sharing', 'shareArticle', 'cws', 'login', 'signup'].map((x) => x.toLowerCase()).includes(first)) return 'share';
      return 'other';
    }
  },
  {
    id: 'tiktok',
    name: 'TikTok',
    hosts: /(^|\.)tiktok\.com$/i,
    profileWord: 'profile',
    embeds: true,
    classify: (u) => {
      const s = seg(u);
      if (s[1] === 'video' || s[0] === 'embed' || s[0] === 'v') return 'embed';
      if (/^@/.test(s[0] ?? '')) return 'profile';
      return 'other';
    }
  }
];

export interface Sighting {
  url: string;
  page: string;
  /** home-header, home-footer, home-nav, home-main, or key-page. */
  where: string;
  kind: SocialKind;
}

const RANK: Record<string, number> = { 'home-header': 0, 'home-footer': 1, 'home-nav': 2, 'home-main': 3, 'key-page': 4 };

const cache = new WeakMap<object, Map<string, Sighting[]>>();

/** Every link and frame to a platform, on the home page first (header and footer, then the body), then the other key pages. */
export function sightings(ctx: Pick<CheckContext, 'pages' | 'school'>, p: Platform): Sighting[] {
  let per = cache.get(ctx);
  if (!per) cache.set(ctx, (per = new Map()));
  const known = per.get(p.id);
  if (known) return known;
  const pages = livePages(ctx as CheckContext);
  const home = homePage(pages, ctx.school.url);
  const out: Sighting[] = [];
  const look = (page: PageData, isHome: boolean): void => {
    const add = (href: string, zone: string, frame: boolean): void => {
      let u: URL;
      try {
        u = new URL(href);
      } catch {
        return;
      }
      if (!p.hosts.test(u.hostname)) return;
      const kind = frame ? (p.classify(u) === 'share' ? 'share' : 'embed') : p.classify(u);
      out.push({ url: href, page: page.url, where: isHome ? `home-${zone}` : 'key-page', kind });
    };
    for (const l of page.links) add(l.href, l.zone ?? 'main', false);
    for (const f of page.iframes ?? []) add(f, 'main', true);
  };
  if (home) look(home, true);
  for (const page of pages) if (page !== home) look(page, false);
  const sorted = out.sort((a, b) => RANK[a.where] - RANK[b.where] || (a.url < b.url ? -1 : a.url > b.url ? 1 : 0));
  per.set(p.id, sorted);
  return sorted;
}

const label = (w: string): string =>
  ({ 'home-header': 'in the home page header', 'home-footer': 'in the home page footer', 'home-nav': 'in the home page menu', 'home-main': 'on the home page', 'key-page': 'on another key page' })[w] ?? w;

function profileCheck(p: Platform): Check {
  return {
    id: `social.${p.id}.${p.profileWord}`,
    module: 'social',
    category: 'social-presence',
    title: `${p.name} ${p.profileWord}`,
    severity: 'low',
    version: 1,
    scored: false,
    run: (ctx) => {
      const all = sightings(ctx, p);
      const best = all.find((s) => s.kind === 'profile');
      const embeds = all.filter((s) => s.kind === 'embed').length;
      const shares = all.filter((s) => s.kind === 'share').length;
      const evidence = { profile: !!best, embed: embeds > 0, share_or_login_links: shares, where: best?.where ?? null, url: best?.url ?? null };
      if (best) return { status: 'pass', summary: `Links to a ${p.name} ${p.profileWord} ${label(best.where)}.`, urls: [{ url: best.url, note: `Linked from ${best.page}` }], evidence, home_value: String(best.where.startsWith('home')) };
      const why = embeds ? ` The site embeds ${p.name} content, but does not link to a ${p.profileWord}.` : shares ? ` Only share or sign-in links were found, which do not count.` : '';
      return { status: 'warn', summary: `No link to a ${p.name} ${p.profileWord} was found on the key pages.${why}`, fix: `If the school has a ${p.name} ${p.profileWord}, link to it from the header or footer.`, evidence, home_value: 'false' };
    }
  };
}

function embedCheck(p: Platform): Check {
  return {
    id: `social.${p.id}.embed`,
    module: 'social',
    category: 'social-presence',
    title: `${p.name} content embedded`,
    severity: 'low',
    version: 2,
    scored: false,
    run: (ctx) => {
      const e = sightings(ctx, p).filter((s) => s.kind === 'embed');
      const evidence = { embed: e.length > 0, count: e.length, where: e[0]?.where ?? null };
      if (e.length) return { status: 'pass', summary: `${e.length} embedded ${p.name} item${e.length === 1 ? '' : 's'} or link${e.length === 1 ? '' : 's'} to single posts or videos, first ${label(e[0].where)}.`, urls: e.slice(0, 10).map((s) => ({ url: s.url, note: s.page })), evidence, home_value: String(e.some((s) => s.where.startsWith('home'))) };
      // Embedding posts or videos is a choice, not a requirement: its absence never counts against a school.
      return { status: 'na', summary: `No embedded ${p.name} content on the key pages. This is not required.`, evidence, home_value: 'false' };
    }
  };
}

export const socialChecks: Check[] = PLATFORMS.flatMap((p) => [profileCheck(p), ...(p.embeds ? [embedCheck(p)] : [])]);
