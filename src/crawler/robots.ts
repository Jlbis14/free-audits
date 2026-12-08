// Reads robots.txt rules and decides whether an address may be fetched.
// Follows the common standard (RFC 9309): the group naming this tool wins, otherwise the "*" group.
// The longest matching rule decides, and Allow wins a tie. "*" and "$" wildcards are supported.

export interface RobotsRules {
  allow: string[];
  disallow: string[];
}

export const BOT_TOKEN = 'schoolauditbot';

export function parseRobots(text: string, token: string = BOT_TOKEN): RobotsRules {
  const groups: { agents: string[]; allow: string[]; disallow: string[] }[] = [];
  let current: (typeof groups)[number] | null = null;
  let lastWasAgent = false;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim();
    const m = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!m) continue;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === 'user-agent') {
      if (!current || !lastWasAgent) {
        current = { agents: [], allow: [], disallow: [] };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue;
    if (key === 'allow' && value) current.allow.push(value);
    if (key === 'disallow' && value) current.disallow.push(value);
  }
  const mine = groups.filter((g) => g.agents.some((a) => a !== '*' && token.includes(a)));
  const chosen = mine.length ? mine : groups.filter((g) => g.agents.includes('*'));
  return { allow: chosen.flatMap((g) => g.allow), disallow: chosen.flatMap((g) => g.disallow) };
}

function matches(pattern: string, path: string): number {
  const anchored = pattern.endsWith('$');
  const body = anchored ? pattern.slice(0, -1) : pattern;
  const re = new RegExp('^' + body.split('*').map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + (anchored ? '$' : ''));
  return re.test(path) ? pattern.length : -1;
}

export function isAllowed(url: string, rules: RobotsRules | undefined): boolean {
  if (!rules || (!rules.allow.length && !rules.disallow.length)) return true;
  let path: string;
  try {
    const u = new URL(url);
    path = u.pathname + u.search;
  } catch {
    return true;
  }
  if (path === '/robots.txt') return true;
  const allow = Math.max(-1, ...rules.allow.map((p) => matches(p, path)));
  const disallow = Math.max(-1, ...rules.disallow.map((p) => matches(p, path)));
  return allow >= disallow;
}
