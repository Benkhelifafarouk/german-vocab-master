/**
 * Proprietary and Confidential
 * Copyright (c) 2026-2027 Farouk Benkhelifa. All rights reserved.
 */
import type { ParsedCandidate, VocabularyEntry } from '@/lib/types';
import { mergeHints } from '@/lib/hints';

export function uniqueExamples(list: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const e = raw.trim();
    const key = e.toLowerCase();
    if (e && !seen.has(key)) {
      seen.add(key);
      out.push(e);
    }
  }
  return out.slice(0, 8);
}

/** Merge two candidates that resolve to the same word, keeping the richer data. */
export function mergeCandidates(
  a: ParsedCandidate,
  b: ParsedCandidate,
): ParsedCandidate {
  const hints = mergeHints(a, b);
  const category = a.category !== 'unknown' ? a.category : b.category;
  const categoryConfident =
    a.category !== 'unknown'
      ? (a.categoryConfident ?? false)
      : (b.categoryConfident ?? false);
  return {
    german: a.german,
    article: a.article ?? b.article,
    plural: a.plural ?? b.plural,
    pos: a.pos !== 'other' ? a.pos : b.pos,
    verbForms: a.verbForms ?? b.verbForms,
    arabic: a.arabic || b.arabic,
    english: a.english || b.english,
    examples: uniqueExamples([...a.examples, ...b.examples]),
    category,
    categoryConfident,
    hint1: hints.hint1,
    hint2: hints.hint2,
    confidence: Math.max(a.confidence, b.confidence),
    raw: a.raw,
  };
}

/** Fold a freshly parsed candidate into an existing stored entry. */
export function applyCandidateToEntry(
  existing: VocabularyEntry,
  c: ParsedCandidate,
): VocabularyEntry {
  const hints = mergeHints(existing, c);
  return {
    ...existing,
    article: existing.article ?? c.article,
    plural: existing.plural ?? c.plural,
    verbForms: existing.verbForms ?? c.verbForms,
    arabic: existing.arabic || c.arabic,
    english: existing.english || c.english,
    examples: uniqueExamples([...existing.examples, ...c.examples]),
    category:
      existing.category !== 'unknown' ? existing.category : c.category,
    pos: existing.pos !== 'other' ? existing.pos : c.pos,
    hint1: hints.hint1,
    hint2: hints.hint2,
  };
}
