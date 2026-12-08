import puppeteer from '@cloudflare/puppeteer';
import { BROWSER_AGENTS, bust } from './fetch';

/** Loads pages in real Chrome. Used only for pages the site refused to plain requests. */
export async function renderPages(browser: Fetcher, urls: string[]): Promise<{ url: string; html: string; status: number }[]> {
  const session = await puppeteer.launch(browser);
  const out: { url: string; html: string; status: number }[] = [];
  try {
    for (const url of urls) {
      const page = await session.newPage();
      try {
        await page.setUserAgent(BROWSER_AGENTS[0]);
        await page.setExtraHTTPHeaders({ 'Accept-Language': 'en-GB,en;q=0.9', 'Cache-Control': 'no-cache' });
        const res = await page.goto(bust(url), { waitUntil: 'domcontentloaded', timeout: 30000 });
        out.push({ url, html: await page.content(), status: res?.status() ?? 0 });
      } catch {
        // Stays marked as blocked.
      } finally {
        await page.close();
      }
    }
  } finally {
    await session.close();
  }
  return out;
}
