import type { ScoringConfig, StoredResult } from '../types';

export interface ScoreSet {
  categories: Record<string, number>;
  overall: number | null;
}

const round = (n: number): number => Math.round(n * 10) / 10;

export function score(results: StoredResult[], config: ScoringConfig): ScoreSet {
  const sums: Record<string, { got: number; max: number }> = {};
  for (const r of results) {
    // Checks that are reported but never scored (social presence, optional heavy checks) stay out, on every run (brief P0.7).
    if (r.status === 'na' || r.scored === false) continue;
    const weight = config.severityWeights[r.severity] ?? 1;
    const s = (sums[r.category] ??= { got: 0, max: 0 });
    s.got += weight * config.statusPoints[r.status as 'pass' | 'warn' | 'fail'];
    s.max += weight;
  }

  const categories: Record<string, number> = {};
  let weighted = 0;
  let total = 0;
  for (const [id, s] of Object.entries(sums)) {
    if (s.max === 0) continue;
    const pct = (s.got / s.max) * 100;
    categories[id] = round(pct);
    const w = config.categories[id]?.weight ?? 1;
    weighted += pct * w;
    total += w;
  }
  return { categories, overall: total ? round(weighted / total) : null };
}

export const band = (score: number | null): 'good' | 'fair' | 'poor' | 'none' =>
  score === null ? 'none' : score >= 80 ? 'good' : score >= 60 ? 'fair' : 'poor';
