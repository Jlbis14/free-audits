const MONTHS: Record<string, number> = {
  jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3, may: 4, jun: 5, june: 5,
  jul: 6, july: 6, aug: 7, august: 7, sep: 8, sept: 8, september: 8, oct: 9, october: 9, nov: 10, november: 10,
  dec: 11, december: 11
};

const MONTH = '(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const DMY = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH}\\.?,?\\s+(20\\d{2})\\b`, 'gi');
const MY = new RegExp(`\\b${MONTH}\\.?,?\\s+(20\\d{2})\\b`, 'gi');
const NUMERIC = /\b(\d{1,2})[/.](\d{1,2})[/.](20\d{2})\b/g;
const ISO = /\b(20\d{2})-(\d{2})-(\d{2})\b/g;

const month = (s: string): number => MONTHS[s.toLowerCase().replace('.', '')] ?? MONTHS[s.toLowerCase().slice(0, 3)];
const valid = (d: Date): boolean => !Number.isNaN(d.getTime()) && d.getUTCFullYear() >= 2000;

export function extractDates(text: string): Date[] {
  const out: Date[] = [];
  for (const m of text.matchAll(DMY)) out.push(new Date(Date.UTC(+m[3], month(m[2]), +m[1])));
  for (const m of text.matchAll(NUMERIC)) {
    if (+m[2] >= 1 && +m[2] <= 12 && +m[1] >= 1 && +m[1] <= 31) out.push(new Date(Date.UTC(+m[3], +m[2] - 1, +m[1])));
  }
  for (const m of text.matchAll(ISO)) out.push(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])));
  const dayless = text.replace(DMY, ' ');
  for (const m of dayless.matchAll(MY)) out.push(new Date(Date.UTC(+m[2], month(m[1]), 1)));
  return out.filter(valid);
}

const NEXT_REVIEW = /(next\s+review|review\s+due|due\s+for\s+review|review\s+date|to\s+be\s+reviewed)[^0-9a-z]{0,12}(?:on|by|in|:|-)?\s*([^.;]{0,50})/gi;
const DOCUMENTED = /(last\s+reviewed|last\s+review|reviewed|updated|last\s+updated|approved|approval\s+date|date\s+approved|date\s+of\s+approval|ratified|adopted|date\s+of\s+issue|issued|published|policy\s+date|version\s+date|effective\s+from)[^0-9a-z]{0,12}(?:on|by|in|:|-)?\s*([^.;]{0,50})/gi;

function near(text: string, re: RegExp): Date[] {
  const out: Date[] = [];
  for (const m of text.matchAll(re)) out.push(...extractDates(m[2] ?? ''));
  return out;
}

export const nextReviewDates = (text: string): Date[] => near(text, NEXT_REVIEW);
export const documentedDates = (text: string): Date[] => near(text, DOCUMENTED);

const YEAR_RANGE = /\b(20\d{2})\s*(?:-|\/|to|–)\s*(?:20)?(\d{2})\b/g;

export function academicYearStarts(text: string): number[] {
  const out: number[] = [];
  for (const m of text.matchAll(YEAR_RANGE)) {
    const start = +m[1];
    const end = 2000 + +m[2];
    if (end === start + 1) out.push(start);
  }
  return out;
}

export function currentAcademicStart(now: Date): number {
  return now.getUTCMonth() >= 8 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
}

export function monthsBetween(from: Date, to: Date): number {
  return (to.getUTCFullYear() - from.getUTCFullYear()) * 12 + (to.getUTCMonth() - from.getUTCMonth()) + (to.getUTCDate() >= from.getUTCDate() ? 0 : -1);
}

export function pdfInfoDate(bytes: Uint8Array): string | null {
  const text = new TextDecoder('latin1').decode(bytes);
  const mod = /\/ModDate\s*\(D:(\d{8})/.exec(text) ?? /\/CreationDate\s*\(D:(\d{8})/.exec(text);
  if (!mod) return null;
  const s = mod[1];
  return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
}

const WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
const DAY_DATE = new RegExp(`\\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*\\.?,?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\s+${MONTH}\\b(?!\\s+\\d{4})`, 'gi');

/**
 * Dates written as "Monday 7 June" with no year, as term date pages often do.
 * The weekday tells us the year: we take the nearest year to now where the day matches.
 */
export function weekdayDates(text: string, now: Date): Date[] {
  const out: Date[] = [];
  for (const m of text.matchAll(DAY_DATE)) {
    const want = WEEKDAYS.indexOf(m[1].slice(0, 3).toLowerCase());
    const day = Number(m[2]);
    const month = MONTHS[m[3].slice(0, 3).toLowerCase()];
    if (month === undefined || day < 1 || day > 31) continue;
    const y = now.getUTCFullYear();
    const fits = [y, y + 1, y - 1, y + 2, y - 2]
      .map((year) => new Date(Date.UTC(year, month, day)))
      .filter((d) => d.getUTCDate() === day && d.getUTCDay() === want);
    if (fits[0]) out.push(fits[0]);
  }
  return out;
}

/** Four-digit years mentioned in the text, for example "Summer 2026 results". */
export function yearsMentioned(text: string): number[] {
  return [...text.matchAll(/\b(20[1-4]\d)\b/g)].map((m) => Number(m[1]));
}
