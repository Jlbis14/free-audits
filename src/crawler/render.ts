import puppeteer from '@cloudflare/puppeteer';
import { bust, isChallenge, userAgent } from './fetch';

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
        let html = await page.content();
        // Some hosts show a short "One moment, please" check that reloads itself: wait for the real page once.
        if (isChallenge(html)) {
          await page.waitForNavigation({ waitUntil: 'networkidle2', timeout: 10000 }).catch(() => undefined);
          html = await page.content();
        }
        out.push({ url, html, status: res?.status() ?? 0 });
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
