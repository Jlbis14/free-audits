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
  urn?: number | null;
  la_code?: string;
  type?: string;
  trust_uid?: string;
  /** The trust's own website, where trust-wide policies may live. */
  trust_url?: string;
  sector?: Sector;
}

/** Where a piece of evidence was found. */
export type FoundOn = 'school' | 'trust' | 'la' | 'gov' | 'other';
export type Confidence = 'high' | 'medium' | 'low';
/** Statutory items have three outcomes, plus partial for details that are only half there. */
/** listed: named on a page with no link to it (a policy list in plain text). Not found, but reported apart. */
export type Outcome = 'found' | 'not_found' | 'not_determined' | 'partial' | 'listed';

/** One status per site, recorded before any check runs. Sites that are not 'ok' are left out of every percentage. */
export type ReachStatus =
  | 'ok'
  | 'redirect_offsite'
  | 'dns_fail'
  | 'tls_error'
  | 'timeout'
  | 'connect_error'
  | 'http_4xx'
  | 'http_5xx'
  | 'blocked'
  | 'robots_disallow'
  | 'robots_unreachable'
  | 'parked'
  | 'no_website'
  | 'opted_out';

export interface LinkInfo {
  href: string;
  text: string;
  internal: boolean;
  /** Where on the page the link sits. Header and footer links are the site's own profile links. */
  zone?: 'header' | 'nav' | 'footer' | 'main';
  /** For a link that says only "here" or "click here": the sentence around it, which says what it links to. */
  context?: string;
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
  /** Short list items, cells and paragraphs in the content with no link in them, such as a policy named but not linked. */
  unlinked?: string[];
  cookieBanner: boolean;
  /** Addresses of embedded frames, such as YouTube videos or Facebook posts. */
  iframes?: string[];
  /** H1 headings including hidden ones (mobile menus, off-canvas panels). h1 holds only the visible ones. */
  h1All?: string[];
  /** Generator meta tag, used to tell which website builder the school uses. */
  generator?: string | null;
  /** Website builder or CMS, for example 'e4education' or 'WordPress'. */
  builder?: string;
  /** Very little text and some scripts: probably built by JavaScript, so worth loading in a browser. */
  thin?: boolean;
  /** Which key page slot this page fills, for example 'home' or 'policies'. */
  slot?: string;
  /** Why the page could not be fetched, for status 0. */
  fetchError?: string;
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
  /** Text read from the document, start and end only. */
  text?: string;
  blocked?: boolean;
  /** For an HTML page: its main-area links and embedded frames, so documents one click further on can be opened next round. */
  links?: { href: string; text: string; context?: string }[];
  /** Blocked because robots.txt for its host does not allow it (or could not be read), not refused by the server. */
  robots?: boolean;
  /** pdf, docx or html; 'other' when the text could not be read. */
  kind?: 'pdf' | 'docx' | 'html' | 'other';
  /** Title of an HTML page or the first line of a document. */
  title?: string;
  finalUrl?: string;
  /** Why the document could not be fetched, for status 0. */
  error?: string;
  /** Item ids whose content rules matched the whole text, with the phrase that matched. Worked out before the text is shortened. */
  matches?: Record<string, string>;
  /** Item ids whose text keywords (strong, item-specific wording) appear anywhere in the document, whatever it was opened for. */
  textHits?: string[];
  /** Item ids ruled out by the document's own title, for example an exams complaints policy. */
  negated?: string[];
  /** For the SENCO: a named person, or contact details with no name. */
  senco?: { state: 'named' | 'contact'; snippet: string };
  /** Characters of readable text. 0 means the document could not be read (a scan, or an unknown format). */
  textLength?: number;
  rendered?: boolean;
}

export interface RobotsInfo {
  found: boolean;
  text: string;
  sitemaps: string[];
  rules?: { allow: string[]; disallow: string[] };
  /** HTTP status of robots.txt, 0 when no answer came. */
  status?: number;
  error?: string;
  errorKind?: string;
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
  /** Words in a page title, heading, link text or address that make a page or document a candidate. */
  keywords: string[];
  /** Every pattern must appear in the candidate's text for a high confidence match. Absent: a candidate on a listed host is enough. */
  content?: string[];
  /** A candidate whose title, link text, address or opening words match any of these is not this item (for example "exams complaints"). */
  negative?: string[];
  /** Off-site sources that count besides the school and its trust, for example 'la' for admissions. */
  allowOn?: FoundOn[];
  /** The evidence should cover the whole school, not one subject: a page about one subject alone is only partial. */
  wholeSchool?: boolean;
  linkHosts?: string[];
  maxAgeMonths: number | null;
  phases?: Phase[];
  /** Only these kinds of school have to publish it, for example the trust's articles of association. */
  sectors?: Exclude<Sector, 'all'>[];
  /** Also found when the words appear in a page's own text, for details that sit inside a page, such as the length of the school week. */
  textKeywords?: string[];
  /** Extra words for choosing follow-up pages to read, for example the RE page that states the right to withdraw. */
  followKeywords?: string[];
  /** What DfE (or another statutory source) asks for: 'must' or 'should' for each kind of school. */
  dfe?: { maintained?: Basis; academy?: Basis; source?: string; condition?: string };
  /** In an academy that is part of a multi-academy trust, the trust publishes this on its own website, not the school. */
  trustDuty?: boolean;
  fix: string;
}

export interface CheckContext {
  school: Pick<School, 'name' | 'url' | 'group_name' | 'phase'> & { sector?: Sector; trust_url?: string; type?: string };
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

/** For checks of a tag or feature on each page: the home page, and the share of key pages that have it. */
export interface PageMetrics {
  home_present: boolean | null;
  pages_checked: number;
  pages_present: number;
  rate_all_pages: number | null;
}

export interface CheckResult {
  status: Status;
  summary: string;
  fix?: string;
  urls?: UrlNote[];
  outcome?: Outcome;
  confidence?: Confidence;
  found_on?: FoundOn;
  /** Anything that shows how the result was reached: matched phrase, page title, rejected candidates, date source. */
  evidence?: Record<string, unknown>;
  metrics?: PageMetrics;
  /** The home page value, for example 'true' or the og:image address. */
  home_value?: string | null;
}

export interface Check {
  id: string;
  module: 'seo' | 'audit' | 'social';
  category: string;
  title: string;
  severity: Severity;
  /** Bumped whenever the check's logic changes, so old and new results are never mixed. Default 1. */
  version?: number;
  /** false for checks that are reported but never count towards the score. */
  scored?: boolean;
  run(ctx: CheckContext): CheckResult | Promise<CheckResult>;
}

export interface StoredResult extends CheckResult {
  checkId: string;
  module: string;
  category: string;
  title: string;
  severity: Severity;
  version?: number;
  scored?: boolean;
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
  /** Page explaining the audit and how to opt out, named in the user agent. Defaults to SOURCE_URL. */
  AUDIT_INFO_URL?: string;
  /** Git commit of the deployed engine, if not set at build time. */
  ENGINE_VERSION?: string;
  /** "true" to read every page the crawl can find (up to MAX_PAGES) after the key pages. Default: key pages only. */
  DEEP_CRAWL?: string;
  /** "false" skips the follow-up pages read for the statutory checks. */
  FOLLOW_UPS?: string;
  /** "true" to allow localhost and private addresses as schools. Local testing only. */
  ALLOW_PRIVATE_HOSTS?: string;
}
