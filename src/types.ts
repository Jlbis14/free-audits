export type Severity = 'critical' | 'high' | 'medium' | 'low';
export type Status = 'pass' | 'warn' | 'fail' | 'na';
export type Phase = 'primary' | 'secondary' | 'all';
/** Maintained schools and academies have different publishing duties. 'all' means not known. */
export type Sector = 'maintained' | 'academy' | 'all';
export type Basis = 'must' | 'should';

export interface School {
  id: number;
  owner_id?: number;
  name: string;
  url: string;
  group_name: string;
  phase: Phase;
  active: number;
}

export interface LinkInfo {
  href: string;
  text: string;
  internal: boolean;
}

export interface ImageInfo {
  src: string;
  alt: string | null;
}

export interface PageData {
  url: string;
  finalUrl: string;
  status: number;
  isHtml: boolean;
  title: string | null;
  metaDescription: string | null;
  h1: string[];
  subheadings: string[];
  headings: number[];
  canonical: string | null;
  robotsMeta: string | null;
  viewport: string | null;
  lang: string | null;
  og: Record<string, string>;
  twitter: Record<string, string>;
  images: ImageInfo[];
  links: LinkInfo[];
  schemaTypes: string[];
  text: string;
  /** Text of the page's own content, without menus, sidebars and footers. */
  mainText?: string;
  cookieBanner: boolean;
  /** The site refused the request, so the page could not be checked. */
  blocked?: boolean;
  /** Fetched through a real browser after the site refused a plain request. */
  rendered?: boolean;
}

export interface DocMeta {
  url: string;
  status: number;
  contentType: string;
  lastModified: string | null;
  pdfDate: string | null;
  /** Text read from a PDF, start and end only. */
  text?: string;
  blocked?: boolean;
}

export interface RobotsInfo {
  found: boolean;
  text: string;
  sitemaps: string[];
  rules?: { allow: string[]; disallow: string[] };
}

export interface SitemapInfo {
  found: boolean;
  url: string | null;
  urls: string[];
}

export interface HttpsInfo {
  secure: boolean;
  httpRedirects: boolean | null;
}

export interface Vitals {
  url: string;
  performance: number | null;
  lcpMs: number | null;
  cls: number | null;
  tbtMs: number | null;
}

export interface AxeViolation {
  id: string;
  impact: string;
  help: string;
  nodes: number;
}

export interface AxeResult {
  url: string;
  violations: AxeViolation[];
}

export interface AuditItem {
  id: string;
  title: string;
  severity: Severity;
  keywords: string[];
  linkHosts?: string[];
  maxAgeMonths: number | null;
  phases?: Phase[];
  /** Only these kinds of school have to publish it, for example the trust's articles of association. */
  sectors?: Exclude<Sector, 'all'>[];
  /** Also found when the words appear in a page's own text, for details that sit inside a page, such as the length of the school week. */
  textKeywords?: string[];
  /** What DfE (or another statutory source) asks for: 'must' or 'should' for each kind of school. */
  dfe?: { maintained?: Basis; academy?: Basis; source?: string; condition?: string };
  fix: string;
}

export interface CheckContext {
  school: Pick<School, 'name' | 'url' | 'group_name' | 'phase'> & { sector?: Sector };
  now: Date;
  pages: PageData[];
  robots: RobotsInfo;
  sitemap: SitemapInfo;
  https: HttpsInfo;
  documents: Record<string, DocMeta>;
  vitals: Vitals | null;
  axe: AxeResult[] | null;
  items: AuditItem[];
}

export interface UrlNote {
  url: string;
  note?: string;
}

export interface CheckResult {
  status: Status;
  summary: string;
  fix?: string;
  urls?: UrlNote[];
}

export interface Check {
  id: string;
  module: 'seo' | 'audit';
  category: string;
  title: string;
  severity: Severity;
  run(ctx: CheckContext): CheckResult | Promise<CheckResult>;
}

export interface StoredResult extends CheckResult {
  checkId: string;
  module: string;
  category: string;
  title: string;
  severity: Severity;
}

export interface ScoringConfig {
  severityWeights: Record<Severity, number>;
  statusPoints: { pass: number; warn: number; fail: number };
  categories: Record<string, { label: string; module: string; weight: number }>;
}

export interface Env {
  DB: D1Database;
  AUDIT_WORKFLOW?: Workflow;
  BROWSER?: Fetcher;
  PSI_API_KEY?: string;
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  ALLOW_UNAUTHENTICATED?: string;
  MAX_PAGES?: string;
  AI_KEY?: string;
  AI_URL?: string;
  AI_MODEL?: string;
  /** "accounts" for public sign up with email links, otherwise Cloudflare Access. */
  AUTH_MODE?: string;
  EMAIL_API_KEY?: string;
  EMAIL_API_URL?: string;
  EMAIL_FROM?: string;
  /** Show sign in links on screen instead of emailing them. Local testing only. */
  DEV_LOGIN_LINKS?: string;
  /** Link to the source code, shown in the footer. Required by the AGPL when the app is offered to others. */
  SOURCE_URL?: string;
  /** "false" to ignore robots.txt Disallow rules, for auditing sites you are responsible for. */
  RESPECT_ROBOTS?: string;
  /** "true" to allow localhost and private addresses as schools. Local testing only. */
  ALLOW_PRIVATE_HOSTS?: string;
}
