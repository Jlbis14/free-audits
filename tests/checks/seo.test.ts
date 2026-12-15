import { describe, expect, it } from 'vitest';
import { brokenLinks } from '../../src/checks/seo/broken-links';
import { canonical } from '../../src/checks/seo/canonical';
import { h1 } from '../../src/checks/seo/h1';
import { headingOrder } from '../../src/checks/seo/heading-order';
import { https } from '../../src/checks/seo/https';
import { imageAlt } from '../../src/checks/seo/image-alt';
import { metaDescription } from '../../src/checks/seo/meta-description';
import { metaDuplicates } from '../../src/checks/seo/meta-duplicates';
import { ogDescription, ogImage, ogTitle } from '../../src/checks/seo/open-graph';
import { robotsMeta } from '../../src/checks/seo/robots-meta';
import { robotsTxt } from '../../src/checks/seo/robots-txt';
import { sitemap } from '../../src/checks/seo/sitemap';
import { structuredData } from '../../src/checks/seo/structured-data';
import { title } from '../../src/checks/seo/title';
import { titleDuplicates } from '../../src/checks/seo/title-duplicates';
import { twitterCard } from '../../src/checks/seo/twitter-card';
import { viewport } from '../../src/checks/seo/viewport';
import { webVitals } from '../../src/checks/seo/web-vitals';
import { emptyPage } from '../../src/crawler/parse';
import { ctxOf, fixture, page } from '../helpers';

const goodPage = page(fixture('good.html'));
const badPage = page(fixture('bad.html'), 'https://school.example/bad');
const good = ctxOf([goodPage]);
const bad = ctxOf([badPage]);

describe('page level checks', () => {
  it.each([
    ['title', title],
    ['meta description', metaDescription],
    ['h1', h1],
    ['heading order', headingOrder],
    ['canonical', canonical],
    ['og:image', ogImage],
    ['og:title', ogTitle],
    ['og:description', ogDescription],
    ['twitter card', twitterCard],
    ['viewport', viewport],
    ['image alt', imageAlt]
  ])('%s passes on a good page', async (_n, check) => {
    expect((await check.run(good)).status).toBe('pass');
  });

  // The bad page is the only page, so it is the home page. A tag that is there but poor (a 2 character title, two H1s) warns;
  // a tag the home page lacks fails (brief P0.1).
  it.each([
    ['title', title, 'warn'],
    ['meta description', metaDescription, 'fail'],
    ['h1', h1, 'warn'],
    ['heading order', headingOrder, 'fail'],
    ['canonical', canonical, 'fail'],
    ['og:image', ogImage, 'fail'],
    ['twitter card', twitterCard, 'fail'],
    ['viewport', viewport, 'fail'],
    ['image alt', imageAlt, 'fail']
  ])('%s flags a bad page', async (_n, check, status) => {
    const r = await check.run(bad);
    expect(r.status).toBe(status);
    expect(r.urls?.[0]?.url).toBe('https://school.example/bad');
    expect(r.fix).toBeTruthy();
  });

  it('reports og:image on the home page and across key pages separately (brief P0.1 acceptance)', async () => {
    const withImage = (u: string) => page('<html><head><meta property="og:image" content="https://school.example/a.jpg"></head><body><h1>x</h1></body></html>', u);
    const without = (u: string) => page('<html><head></head><body><h1>x</h1></body></html>', u);
    const pages = [withImage('https://school.example/'), withImage('https://school.example/a'), without('https://school.example/b'), without('https://school.example/c')];
    const r = await ogImage.run(ctxOf(pages));
    expect(r.metrics).toEqual({ home_present: true, pages_checked: 4, pages_present: 2, rate_all_pages: 0.5 });
    expect(r.status).toBe('warn');
    expect(r.home_value).toBe('https://school.example/a.jpg');
    // Missing on the home page fails, even when other pages have it.
    const r2 = await ogImage.run(ctxOf([without('https://school.example/'), withImage('https://school.example/a')]));
    expect(r2.status).toBe('fail');
    expect(r2.metrics?.home_present).toBe(false);
    // On the home page and on at least 90% of pages passes.
    expect((await ogImage.run(ctxOf([withImage('https://school.example/'), withImage('https://school.example/a')]))).status).toBe('pass');
  });

  it('ignores H1s in menus, hidden panels and mobile copies (brief P2)', async () => {
    const home = page(`<html><body>
      <nav><h1>Home</h1></nav>
      <div class="mobile-menu"><h1>Creating the best</h1></div>
      <header><h1>Creating the best</h1></header>
      <div aria-hidden="true"><h1>Old banner</h1></div>
      <main><h2>Welcome</h2></main></body></html>`);
    expect(home.h1).toEqual(['Creating the best']);
    expect(home.h1All?.length).toBe(4);
    expect((await h1.run(ctxOf([home]))).status).toBe('pass');
  });

  it('treats an empty alt as decorative', () => {
    expect(badPage.images.map((i) => i.alt)).toEqual([null, '']);
  });

  it('flags noindex', async () => {
    expect((await robotsMeta.run(bad)).status).toBe('fail');
    expect((await robotsMeta.run(good)).status).toBe('pass');
  });
});

describe('duplicates', () => {
  const a = page(fixture('good.html'), 'https://school.example/a');
  const b = page(fixture('good.html'), 'https://school.example/b');
  it('finds shared titles and descriptions', async () => {
    const c = ctxOf([a, b]);
    expect((await titleDuplicates.run(c)).status).toBe('warn');
    expect((await metaDuplicates.run(c)).status).toBe('warn');
  });
  it('passes when unique', async () => {
    expect((await titleDuplicates.run(good)).status).toBe('pass');
  });
});

describe('links', () => {
  it('lists broken internal pages with the page that links to them', async () => {
    const home = page('<html><body><h1>x</h1><a href="/gone">Gone</a></body></html>');
    const gone = emptyPage('https://school.example/gone', 404);
    const r = await brokenLinks.run(ctxOf([home, gone]));
    expect(r.status).toBe('warn');
    expect(r.urls?.[0]?.note).toContain('404');
  });
  it('passes when nothing is broken', async () => {
    expect((await brokenLinks.run(good)).status).toBe('pass');
  });
});

describe('site level checks', () => {
  it('structured data', async () => {
    expect((await structuredData.run(good)).status).toBe('pass');
    expect((await structuredData.run(bad)).status).toBe('warn');
    const broken = page('<html><head><script type="application/ld+json">{oops</script></head></html>');
    expect((await structuredData.run(ctxOf([broken]))).status).toBe('fail');
  });
  it('sitemap', async () => {
    expect((await sitemap.run(good)).status).toBe('pass');
    expect((await sitemap.run(ctxOf([goodPage], { sitemap: { found: false, url: null, urls: [] } }))).status).toBe('fail');
    expect((await sitemap.run(ctxOf([goodPage], { robots: { found: true, text: '', sitemaps: [] } }))).status).toBe('warn');
  });
  it('robots.txt', async () => {
    expect((await robotsTxt.run(good)).status).toBe('pass');
    expect((await robotsTxt.run(ctxOf([goodPage], { robots: { found: false, text: '', sitemaps: [] } }))).status).toBe('warn');
    expect((await robotsTxt.run(ctxOf([goodPage], { robots: { found: true, text: 'User-agent: *\nDisallow: /', sitemaps: [] } }))).status).toBe('fail');
  });
  it('https', async () => {
    expect((await https.run(good)).status).toBe('pass');
    expect((await https.run(ctxOf([goodPage], { https: { secure: false, httpRedirects: null } }))).status).toBe('fail');
    expect((await https.run(ctxOf([goodPage], { https: { secure: true, httpRedirects: false } }))).status).toBe('warn');
  });
  it('web vitals', async () => {
    expect((await webVitals.run(good)).status).toBe('na');
    const v = (lcpMs: number) => ctxOf([goodPage], { vitals: { url: 'https://school.example/', performance: 80, lcpMs, cls: 0.01, tbtMs: 50 } });
    expect((await webVitals.run(v(1800))).status).toBe('pass');
    expect((await webVitals.run(v(3000))).status).toBe('warn');
    expect((await webVitals.run(v(5200))).status).toBe('fail');
  });
});
