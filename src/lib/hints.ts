/**
 * Two-hint system helpers.
 *
 * Every vocabulary entry can carry up to two short, optional hints
 * (`hint1` / `hint2`). Hints are stored trimmed, empty hints are dropped, and
 * a second hint without a first is promoted so progressive reveal always has
 * a Hint 1 to show before Hint 2.
 */
import type { VocabularyEntry } from './types';

export const MAX_HINTS = 2;
export const MAX_HINT_LENGTH = 160;

export interface HintFields {
  hint1?: string;
  hint2?: string;
}

export type HintSource =
  | Pick<VocabularyEntry, 'hint1' | 'hint2'>
  | ReadonlyArray<string | null | undefined>
  | null
  | undefined;

/** Trim a single hint; blank or non-string values become `undefined`. */
export function sanitizeHint(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.replace(/\s+/g, ' ').trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, MAX_HINT_LENGTH);
}

/**
 * Normalise the two hint slots: trim, drop blanks, cap the length, and keep
 * the hints compacted in order (hint2 alone becomes hint1).
 */
export function normalizeHints(hint1: unknown, hint2: unknown): HintFields {
  const hints = [sanitizeHint(hint1), sanitizeHint(hint2)]
    .filter((h): h is string => !!h)
    .slice(0, MAX_HINTS);
  return { hint1: hints[0], hint2: hints[1] };
}

/** Ordered, non-empty hints for an entry or raw list (max 2). */
export function resolveHints(source: HintSource): string[] {
  if (!source) return [];
  if (Array.isArray(source)) {
    return source
      .map((h) => sanitizeHint(h))
      .filter((h): h is string => !!h)
      .slice(0, MAX_HINTS);
  }
  const entry = source as Pick<VocabularyEntry, 'hint1' | 'hint2'>;
  return [entry.hint1, entry.hint2]
    .map((h) => sanitizeHint(h))
    .filter((h): h is string => !!h)
    .slice(0, MAX_HINTS);
}

/** Hints stored on an entry; legacy entries without hints return `[]`. */
export function entryHints(
  entry: Pick<VocabularyEntry, 'hint1' | 'hint2'> | null | undefined,
): string[] {
  return resolveHints(entry);
}

/**
 * Merge hints when re-importing / merging: existing hints always win, and
 * missing slots are filled from the matching incoming slot. Duplicates are
 * dropped and the result is trimmed/compacted to at most two hints.
 */
export function mergeHints(
  existing: HintFields | null | undefined,
  incoming: HintFields | null | undefined,
): HintFields {
  const ex = normalizeHints(existing?.hint1, existing?.hint2);
  const inc1 = sanitizeHint(incoming?.hint1);
  const inc2 = sanitizeHint(incoming?.hint2);
  let hint1 = ex.hint1 ?? inc1;
  let hint2 = ex.hint2 ?? inc2;
  if (hint1 && hint2 && hint1 === hint2) hint2 = undefined;
  return normalizeHints(hint1, hint2);
}

export interface HintRevealState {
  /** Up to two saved hints, in reveal order. */
  hints: string[];
  /** Clamped number of hints currently revealed (0..hints.length). */
  revealed: number;
  /** The hints that may be displayed right now. */
  visible: string[];
  /** True while another hint can still be revealed. */
  canRevealMore: boolean;
  /** Which "Show Hint N" button to offer next, or null when done. */
  nextHintNumber: 1 | 2 | null;
}

/**
 * Progressive reveal state for a card: hints start hidden (revealed = 0),
 * then Hint 1, then Hint 2 — never more than two.
 */
export function getHintRevealState(
  source: HintSource,
  revealedCount = 0,
): HintRevealState {
  const hints = resolveHints(source);
  const count = Number.isFinite(revealedCount) ? Math.trunc(revealedCount) : 0;
  const revealed = Math.max(0, Math.min(count, hints.length));
  const canRevealMore = revealed < hints.length;
  return {
    hints,
    revealed,
    visible: hints.slice(0, revealed),
    canRevealMore,
    nextHintNumber: canRevealMore ? ((revealed + 1) as 1 | 2) : null,
  };
}

/** Advance the reveal counter by one, capped at the available hints (max 2). */
export function revealNextHint(revealedCount: number, hintCount: number): number {
  const max = Math.max(
    0,
    Math.min(Number.isFinite(hintCount) ? Math.trunc(hintCount) : 0, MAX_HINTS),
  );
  const current = Math.max(
    0,
    Math.min(Number.isFinite(revealedCount) ? Math.trunc(revealedCount) : 0, max),
  );
  return current < max ? current + 1 : current;
}
