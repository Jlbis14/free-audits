import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parsePage } from '../src/crawler/parse';
import type { CheckContext, PageData } from '../src/types';

export const NOW = new Date('2026-12-04T09:00:00Z');

export const page = (html: string, url = 'https://school.example/', status = 200): PageData => parsePage(html, url, status);

export function ctxOf(pages: PageData[], over: Partial<CheckContext> = {}): CheckContext {
  return {
    school: { name: 'Test School', url: 'https://school.example', group_name: 'Test', phase: 'secondary' },
    now: NOW,
    pages,
    robots: { found: true, text: 'User-agent: *\nAllow: /', sitemaps: ['https://school.example/sitemap.xml'] },
    sitemap: { found: true, url: 'https://school.example/sitemap.xml', urls: ['https://school.example/'] },
    https: { secure: true, httpRedirects: true },
    documents: {},
    vitals: null,
    axe: null,
    items: [],
    ...over
  };
}

export const fixture = (name: string): string => readFileSync(join(__dirname, 'fixtures', name), 'utf8');

