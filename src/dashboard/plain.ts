import { auditItems } from '../checks/registry';

/** Plain wording for people who do not work on websites. The technical wording stays on the check page. */
export interface Plain {
  name: string;
  what: string;
  why: string;
  todo: string;
}

const SEO: Record<string, Plain> = {
  'seo.title': {
    name: 'Page names in Google',
    what: 'Each page has a name. It is the blue link people click in Google and the words on the browser tab.',
    why: 'A clear name helps parents find the right page and trust what they are clicking.',
    todo: 'Give each page a short, clear name, such as "Term dates | Riverside Academy". Your website editor usually has a box for this under SEO.'
  },
  'seo.title-duplicates': {
    name: 'Pages with the same name',
    what: 'Some pages share exactly the same name.',
    why: 'Google cannot tell them apart, so it may show the wrong one.',
    todo: 'Give every page its own name that says what is on it.'
  },
  'seo.meta-description': {
    name: 'Page summaries in Google',
    what: 'The two lines of text under the link in Google results.',
    why: 'A good summary makes people more likely to click. Without one, Google picks random text from the page.',
    todo: 'Write one or two sentences saying what the page is about. Look for "description" in your website editor.'
  },
  'seo.meta-duplicates': {
    name: 'Pages with the same summary',
    what: 'Several pages use the same summary text in Google.',
    why: 'They all look alike in search results, so people cannot tell which to click.',
    todo: 'Write a different summary for each page.'
  },
  'seo.h1': {
    name: 'Main heading on each page',
    what: 'Every page should have one big main heading at the top.',
    why: 'It tells visitors and Google what the page is about, and screen readers use it to find their way.',
    todo: 'Make sure each page has one main heading, set as "Heading 1" in your editor.'
  },
  'seo.heading-order': {
    name: 'Headings in order',
    what: 'Headings should go in order: main heading, then smaller ones underneath.',
    why: 'Blind visitors jump between headings to find things. Skipped levels confuse them.',
    todo: 'Use heading sizes in order, Heading 2 under Heading 1 and so on, rather than picking them for their look.'
  },
  'seo.image-alt': {
    name: 'Picture descriptions',
    what: 'Each picture can have a short description that is read aloud to blind visitors.',
    why: 'Without it, some visitors miss what the picture shows. It is also an accessibility requirement.',
    todo: 'Add a short description to each picture in your media library, such as "Year 7 students in the science lab".'
  },
  'seo.broken-links': {
    name: 'Links that go nowhere',
    what: 'Some links lead to a page or file that no longer exists.',
    why: 'Parents hit a dead end and the site looks neglected.',
    todo: 'Open each address listed, then fix the link or remove it.'
  },
  'seo.https': {
    name: 'Secure connection (the padlock)',
    what: 'Whether your site shows the padlock in the browser.',
    why: 'Browsers warn people away from sites without it.',
    todo: 'Ask your website provider to turn on HTTPS for every page.'
  },
  'seo.viewport': {
    name: 'Works on phones',
    what: 'Whether pages resize to fit a phone screen.',
    why: 'Most parents visit on their phone.',
    todo: 'Ask your website provider to make the site mobile friendly.'
  },
  'seo.robots-txt': {
    name: 'Instructions for search engines',
    what: 'A small file that tells Google which parts of the site to look at.',
    why: 'If it is wrong, Google may skip your pages.',
    todo: 'Ask your website provider to check the robots.txt file.'
  },
  'seo.sitemap': {
    name: 'Map of the site for Google',
    what: 'A list of all your pages that Google reads.',
    why: 'It helps Google find new and changed pages quickly.',
    todo: 'Ask your website provider to turn on the sitemap. Most website systems have one built in.'
  },
  'seo.canonical': {
    name: 'Duplicate pages',
    what: 'A hidden note telling Google which copy of a page is the real one.',
    why: 'Without it, Google may show an old or duplicate copy.',
    todo: 'Ask your website provider to check the canonical settings.'
  },
  'seo.robots-meta': {
    name: 'Pages hidden from Google',
    what: 'Some pages are set to stay out of Google.',
    why: 'If an important page is hidden, parents cannot find it by searching.',
    todo: 'Check the pages listed. If any should be found in Google, untick "hide from search engines" in your editor.'
  },
  'seo.structured-data': {
    name: 'School details for Google',
    what: 'Hidden details such as your school name, address and phone number, written in a way Google understands.',
    why: 'Google can show them neatly in search results and on maps.',
    todo: 'Ask your website provider to add school details (schema) to the home page.'
  },
  'seo.og-image': {
    name: 'Sharing picture on Facebook and WhatsApp',
    what: 'The picture that appears when someone shares a link to your site.',
    why: 'Without it, shared links show no picture, and parents are less likely to tap them.',
    todo: 'Set a sharing picture for the home page first, then for each page. Many editors have a "social" tab for this.'
  },
  'seo.og-title': {
    name: 'Sharing title',
    what: 'The title that appears when someone shares a link.',
    why: 'A clear title tells people what they are about to open.',
    todo: 'Set a sharing title for each page, usually in the same "social" settings as the picture.'
  },
  'seo.og-description': {
    name: 'Sharing description',
    what: 'The short summary that appears under a shared link.',
    why: 'It tells people why the page is worth opening.',
    todo: 'Write a one-line summary for each page in the "social" settings.'
  },
  'seo.twitter-card': {
    name: 'Previews on X',
    what: 'The picture and title that appear when a link is shared on X.',
    why: 'A good preview gets more clicks.',
    todo: 'Set a sharing picture and title for X, usually in the same place as the Facebook settings.'
  },
  'seo.web-vitals': {
    name: 'Page speed',
    what: 'How quickly your home page loads on a phone.',
    why: 'People give up on slow pages, and Google ranks slow sites lower.',
    todo: 'Make large pictures smaller before uploading and ask your website provider about speed.'
  },
  'audit.contact-details': {
    name: 'Contact details',
    what: 'Your address, phone number and email.',
    why: 'Schools must publish them, and parents need them.',
    todo: 'Put the address, phone number and email in the footer of every page.'
  },
  'audit.cookie-banner': {
    name: 'Cookie message',
    what: 'The message asking visitors to accept or refuse cookies.',
    why: 'UK law requires consent before most cookies are set.',
    todo: 'Add a cookie message with Accept and Reject buttons. Most website systems have a plugin for this.'
  },
  'audit.broken-policy-links': {
    name: 'Links to policies that do not open',
    what: 'Links to policies or required pages that lead nowhere.',
    why: 'Parents and inspectors who follow an old link think the policy is missing.',
    todo: 'Update or remove each link listed, usually old copies of a policy.'
  },
  'audit.accessibility': {
    name: 'Easy to use for disabled visitors',
    what: 'An automatic test of common problems such as low contrast text or unlabelled buttons.',
    why: 'Schools must make their website accessible.',
    todo: 'Share the listed problems with your website provider.'
  }
};

const SOCIAL_NAMES: Record<string, string> = { youtube: 'YouTube', facebook: 'Facebook', x: 'X (Twitter)', instagram: 'Instagram', linkedin: 'LinkedIn', tiktok: 'TikTok' };

function socialPlain(checkId: string): Plain | null {
  const m = /^social\.([a-z]+)\.(channel|page|profile|embed)$/.exec(checkId);
  const name = m && SOCIAL_NAMES[m[1]];
  if (!m || !name) return null;
  if (m[2] === 'embed') {
    return {
      name: `${name} posts or videos on your site`,
      what: `Whether your pages show ${name} posts or videos.`,
      why: 'This is for information only. It does not count towards the score.',
      todo: 'Nothing to do.'
    };
  }
  return {
    name: `Link to your ${name} ${m[2]}`,
    what: `Whether your header or footer links to the school's own ${name} ${m[2]}. A shared video or a share button does not count.`,
    why: 'Parents look for your social accounts from the website. This does not count towards the score.',
    todo: `If the school has a ${name} ${m[2]}, add a link to it in the footer.`
  };
}

const ITEM_WHY = 'Schools must publish this on their website. Ofsted and parents look for it.';

/** Plain wording for any check, including the statutory items from config. */
export function plainFor(checkId: string): Plain | null {
  if (SEO[checkId]) return SEO[checkId];
  if (checkId.startsWith('social.')) return socialPlain(checkId);
  const m = /^audit\.([a-z0-9-]+)(\.current)?$/.exec(checkId);
  const item = m && auditItems.find((i) => i.id === m[1]);
  if (!item) return null;
  const thing = item.title.charAt(0).toLowerCase() + item.title.slice(1);
  if (m[2]) {
    return {
      name: `${item.title} kept up to date`,
      what: `Whether your ${thing} shows a recent date or the current school year.`,
      why: 'Out of date documents can break the rules and give parents wrong information.',
      todo: `Check the ${thing} has been reviewed in the last year. Put the review date and next review date on the first page, then upload the new version.`
    };
  }
  return {
    name: item.title,
    what: `Whether your website has your ${thing} and the link works.`,
    why: ITEM_WHY,
    todo: `Make sure the ${thing} is on the website, linked from a page parents can find, such as Key Information.`
  };
}

/** A one-line headline for a result, in plain words. */
export function headline(checkId: string, status: string, fallback: string): string {
  const p = plainFor(checkId);
  if (!p) return fallback;
  if (status === 'pass') return `${p.name}: fine`;
  if (status === 'warn') return `${p.name}: worth a look`;
  if (status === 'fail') return `${p.name}: needs fixing`;
  return `${p.name}: not checked`;
}

export const STATUS_WORD: Record<string, string> = { fail: 'Fix', warn: 'Check', pass: 'Fine', na: 'Not checked' };
