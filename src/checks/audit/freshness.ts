import { academicYearStarts, currentAcademicStart, documentedDates, extractDates, monthsBetween, nextReviewDates, weekdayDates, yearsMentioned } from '../../crawler/dates';
import type { DocMeta } from '../../types';

export interface Freshness {
  state: 'current' | 'stale' | 'unknown';
  reason: string;
  date: Date | null;
}

export interface FreshnessInput {
  maxAgeMonths: number;
  text: string;
  docs: DocMeta[];
  names: string[];
  now: Date;
}

const latest = (dates: Date[]): Date | null => (dates.length ? new Date(Math.max(...dates.map((d) => d.getTime()))) : null);
const fmt = (d: Date): string => d.toISOString().slice(0, 10);
const label = (start: number): string => `${start}-${String(start + 1).slice(2)}`;

export function assessFreshness(input: FreshnessInput): Freshness {
  const { maxAgeMonths, text, docs, names, now } = input;
  const current = currentAcademicStart(now);
  const docText = docs.map((d) => d.text ?? '').filter(Boolean).join('\n');
  const allText = docText ? `${text}\n${docText}` : text;

  const nextReview = latest(nextReviewDates(allText));
  if (nextReview && nextReview.getTime() >= now.getTime()) {
    return { state: 'current', reason: `Next review is due ${fmt(nextReview)}.`, date: nextReview };
  }

  const nameYears = academicYearStarts(names.join(' '));
  const textYears = academicYearStarts(`${text.slice(0, 5000)}\n${docText}`);
  const newestName = nameYears.length ? Math.max(...nameYears) : null;
  const newestAny = Math.max(-1, ...nameYears, ...textYears);
  if (newestName !== null && newestAny < current) {
    return { state: 'stale', reason: `The file or link name refers to ${label(newestName)}, not ${label(current)}.`, date: null };
  }

  const stated = latest(documentedDates(allText));
  if (!stated && newestName !== null && newestName >= current) {
    return { state: 'current', reason: `The file or link name refers to ${label(newestName)}.`, date: null };
  }

  const pdf = latest(docs.filter((d) => d.pdfDate).map((d) => new Date(d.pdfDate as string)));
  const modified = latest(docs.filter((d) => d.lastModified).map((d) => new Date(d.lastModified as string)).filter((d) => !Number.isNaN(d.getTime())));
  const date = stated ?? pdf ?? modified;

  if (date) {
    const age = monthsBetween(date, now);
    if (age > maxAgeMonths) return { state: 'stale', reason: `Last dated ${fmt(date)}, which is ${age} months ago.`, date };
    return { state: 'current', reason: `Dated ${fmt(date)}.`, date };
  }

  const newestText = textYears.length ? Math.max(...textYears) : null;
  if (newestText !== null) {
    if (newestText < current) return { state: 'stale', reason: `The latest academic year mentioned is ${label(newestText)}.`, date: null };
    return { state: 'current', reason: `Refers to ${label(newestText)}.`, date: null };
  }

  // Pages such as term dates list upcoming dates rather than a review date.
  const listed = [...extractDates(text), ...weekdayDates(text, now)];
  const upcoming = latest(listed.filter((d) => d.getTime() >= now.getTime() && monthsBetween(now, d) <= 24));
  if (upcoming) return { state: 'current', reason: `Lists dates up to ${fmt(upcoming)}.`, date: upcoming };
  const lastListed = latest(listed);
  if (lastListed && monthsBetween(lastListed, now) > maxAgeMonths) {
    return { state: 'stale', reason: `The latest date listed is ${fmt(lastListed)}.`, date: lastListed };
  }

  // Results pages usually name the exam year: summer 2026 results are current for 2026-27.
  const years = yearsMentioned(text.slice(0, 20000)).filter((y) => y <= now.getUTCFullYear() + 1);
  const newestYear = years.length ? Math.max(...years) : null;
  if (newestYear !== null && newestYear >= current) return { state: 'current', reason: `Mentions ${newestYear}.`, date: null };

  return { state: 'unknown', reason: 'No review date could be read.', date: null };
}
