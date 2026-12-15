import puppeteer from '@cloudflare/puppeteer';
import { bust, userAgent } from './fetch';

/**
 * Loads pages in real Chrome: for pages that a plain request could not read (refused, 503, or built by JavaScript).
 * The browser keeps its own identity and adds ours, so the site can still tell who is visiting.
 */
export async function renderPages(browser: Fetcher, urls: string[]): Promise<{ url: string; html: string; status: number }[]> {
  const session = await puppeteer.launch(browser);
  const out: { url: string; html: string; status: number }[] = [];
  let agent = '';
  try {
    agent = `${await session.userAgent()} ${userAgent()}`;
    for (const url of urls) {
      const page = await session.newPage();
      try {
        await page.setUserAgent(agent);
        await page.setExtraHTTPHeaders({ 'Accept-Language': 'en-GB,en;q=0.9', 'Cache-Control': 'no-cache' });
        const res = await page.goto(bust(url), { waitUntil: 'networkidle2', timeout: 30000 });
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
