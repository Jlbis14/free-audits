import type { Check } from '../../types';
import { brokenLinks } from './broken-links';
import { canonical } from './canonical';
import { h1 } from './h1';
import { headingOrder } from './heading-order';
import { https } from './https';
import { imageAlt } from './image-alt';
import { metaDescription } from './meta-description';
import { metaDuplicates } from './meta-duplicates';
import { ogDescription, ogImage, ogTitle } from './open-graph';
import { robotsMeta } from './robots-meta';
import { robotsTxt } from './robots-txt';
import { sitemap } from './sitemap';
import { structuredData } from './structured-data';
import { title } from './title';
import { titleDuplicates } from './title-duplicates';
import { twitterCard } from './twitter-card';
import { viewport } from './viewport';
import { webVitals } from './web-vitals';

export const seoChecks: Check[] = [
  title, titleDuplicates, metaDescription, metaDuplicates, h1, headingOrder, canonical, robotsMeta,
  ogImage, ogTitle, ogDescription, twitterCard, imageAlt, brokenLinks, structuredData, sitemap, robotsTxt, https, viewport, webVitals
];
