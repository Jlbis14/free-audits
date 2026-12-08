import { describe, expect, it } from 'vitest';
import { headline, plainFor } from '../src/dashboard/plain';
import { runProgress } from '../src/dashboard/views';
import { allChecks } from '../src/checks/registry';
import { loadPages, savePages } from '../src/db/queries';
import { parsePage } from '../src/crawler/parse';
import { testDb } from './d1';

describe('plain wording', () => {
  it('covers every check', () => {
    const missing = allChecks().map((c) => c.id).filter((id) => !plainFor(id));
    expect(missing).toEqual([]);
  });

  it('turns a result into a plain headline', () => {
    expect(headline('seo.image-alt', 'fail', 'Image alt text')).toBe('Picture descriptions: needs fixing');
    expect(headline('audit.behaviour.current', 'pass', 'x')).toBe('Behaviour policy kept up to date: fine');
  });
});

describe('large crawls', () => {
  it('estimates progress from pages read and waiting', () => {
    const p = runProgress('crawl', 100, null, null, 300);
    expect(p.label).toContain('100 of about 400');
    expect(p.pct).toBe(6 + 16);
  });

  it('loads more than one slice of pages', async () => {
    const db = testDb();
    await db.prepare("INSERT INTO schools (id, name, url) VALUES (1, 'S', 'https://s.example')").run();
    await db.prepare("INSERT INTO runs (id, school_id) VALUES (1, 1)").run();
    const pages = Array.from({ length: 450 }, (_, i) => parsePage(`<html><body><h1>P${i}</h1></body></html>`, `https://s.example/p${i}`, 200));
    await savePages(db, 1, pages);
    expect((await loadPages(db, 1)).length).toBe(450);
  });

  it('keeps stored page text short', () => {
    const long = 'word '.repeat(20000);
    const p = parsePage(`<html><body><header>Call 01234 000000</header><main>${long}</main><footer>RB1 4QH</footer></body></html>`, 'https://s.example/', 200);
    expect(p.text.length).toBeLessThan(8100);
    expect(p.text).toContain('01234');
    expect(p.text).toContain('RB1');
  });
});
