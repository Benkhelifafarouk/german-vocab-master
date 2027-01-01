import { CATEGORY_KEYWORDS } from '@/lib/categories';
import type { PartOfSpeech } from '@/lib/types';
import { normalizeSearch } from '@/lib/utils';

export interface CategoryResult {
  category: string;
  /**
   * True when a topic keyword dictionary matched confidently. False when the
   * category fell back to a part-of-speech bucket or `unknown`.
   */
  confident: boolean;
  /** Raw keyword score (>= 2 means a confident topic match). */
  score: number;
}

/**
 * Assigns a topic category using keyword dictionaries, with a part-of-speech
 * fallback (verbs / nouns / adjectives / expressions) and finally "unknown".
 * Substring matching is intentional — German compounds like "Krankenhaus"
 * should still match the "krank" stem.
 *
 * Keyword rules are a best-effort heuristic, not a guarantee: callers should
 * send `unknown` (and low-confidence) results to manual review.
 */
export function categorizeDetailed(
  german: string,
  english: string,
  pos: PartOfSpeech,
): CategoryResult {
  const hay = normalizeSearch(`${german} ${english}`);
  const tokens = new Set(hay.split(/[^a-zäöüß]+/i).filter(Boolean));

  let best = '';
  let bestScore = 0;
  for (const cat in CATEGORY_KEYWORDS) {
    let score = 0;
    for (const kw of CATEGORY_KEYWORDS[cat]) {
      if (kw.length >= 4) {
        if (hay.includes(kw)) score += 2;
      } else if (tokens.has(kw)) {
        score += 1;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = cat;
    }
  }
  if (bestScore >= 2) return { category: best, confident: true, score: bestScore };

  switch (pos) {
    case 'verb':
      return { category: 'verbs', confident: false, score: bestScore };
    case 'adjective':
      return { category: 'adjectives', confident: false, score: bestScore };
    case 'noun':
      return { category: 'nouns', confident: false, score: bestScore };
    case 'phrase':
      return { category: 'expressions', confident: false, score: bestScore };
    default:
      return { category: 'unknown', confident: false, score: bestScore };
  }
}

/** Category id for a word; see `categorizeDetailed` for the confidence info. */
export function categorize(
  german: string,
  english: string,
  pos: PartOfSpeech,
): string {
  return categorizeDetailed(german, english, pos).category;
}
