import puppeteer from '@cloudflare/puppeteer';
import axeSource from 'axe-core/axe.min.js';
import type { AxeResult, AxeViolation } from '../types';

const RUN = `axe.run().then(r => r.violations.map(v => ({ id: v.id, impact: v.impact || 'minor', help: v.help, nodes: v.nodes.length })))`;

export async function runAxe(browser: Fetcher, urls: string[]): Promise<AxeResult[]> {
  const session = await puppeteer.launch(browser);
  const out: AxeResult[] = [];
  try {
    for (const url of urls) {
      const page = await session.newPage();
      try {
        await page.goto(url, { waitUntil: 'networkidle0', timeout: 30000 });
        await page.evaluate(axeSource);
        out.push({ url, violations: (await page.evaluate(RUN)) as AxeViolation[] });
      } catch {
        // A page that fails to render is reported by the other checks.
      } finally {
        await page.close();
      }
    }
  } finally {
    await session.close();
  }
  return out;
}
