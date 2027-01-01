/**
 * Proprietary and Confidential
 * Copyright (c) 2026-2027 Farouk Benkhelifa. All rights reserved.
 */

/**
 * Deck helpers.
 *
 * The app has a strict two-level hierarchy:
 *
 *     Space  ->  Deck  ->  vocabulary rows
 *
 * A Space is a coarse container ("German", "Business English"). A Deck is a
 * flashcard deck that lives inside exactly one Space and owns a set of
 * vocabulary rows. Every vocabulary row carries a `deckId`, and every read
 * path (Flashcards, Quiz, search, statistics) is scoped by `deckId` so a deck
 * can never show words belonging to a sibling deck.
 *
 * Importing a `.txt` file creates one deck named after the file
 * (`Verben_B1.txt` -> `Verben B1`). Auto-splitting and re-chunking are
 * disabled by default: one file always means exactly one deck.
 */
import type { Deck, Space } from './types';

export const ROOT_DECK_ID = 'root';
export const MAX_DECK_NAME_LENGTH = 60;

/**
 * Auto-splitting / re-chunking is disabled.
 *
 * The app never divides an imported file into several decks and never
 * re-chunks an existing deck. One file always means exactly one deck. The
 * flag is exported as a named constant so the guarantee is explicit and can
 * be asserted in tests instead of being an implicit property of the code.
 */
export const AUTO_SPLIT_ENABLED = false;

/**
 * The deck plan for a single import.
 *
 * A file import resolves to exactly one deck name. The plan is deliberately
 * a list so a future "split by header" mode could return more than one
 * entry — but while `AUTO_SPLIT_ENABLED` is false the list always holds a
 * single deck, which is what the tests assert.
 */
export interface DeckPlan {
  /** The deck names this import creates. Always exactly one while auto-split is off. */
  deckNames: string[];
  /** Number of decks the import will produce. */
  deckCount: number;
}

/**
 * Compute the deck plan for an import.
 *
 * With auto-splitting disabled (the default) this always returns exactly one
 * deck named after the source file. When auto-splitting is enabled the
 * caller may supply explicit chunk names; the file name is still the first
 * entry so the import keeps a stable identity.
 */
export function planDecksForImport(
  sourceName: string,
  chunkNames?: readonly string[],
): DeckPlan {
  const base = deckNameFromFilename(sourceName) || 'Imported deck';
  if (!AUTO_SPLIT_ENABLED) {
    return { deckNames: [base], deckCount: 1 };
  }
  const extra = (chunkNames ?? [])
    .map((n) => normalizeDeckName(n))
    .filter((n) => n && n !== base);
  const deckNames = [base, ...extra];
  return { deckNames, deckCount: deckNames.length };
}

/**
 * Turn a file name into a deck name.
 *
 * `Verben_B1.txt` -> `Verben B1`, `Adjectives (nouns).md` -> `Adjectives (nouns)`.
 * The extension is dropped, separators become spaces and runs of whitespace
 * collapse into a single space.
 */
export function deckNameFromFilename(filename: string): string {
  const base = filename.trim().replace(/\\/g, '/').split('/').pop() ?? filename;
  const withoutExt = base.replace(/\.[^./\\]+$/, '');
  return withoutExt
    .replace(/[_\t]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_DECK_NAME_LENGTH);
}

/** Trim, collapse whitespace and cap the length of a user-entered deck name. */
export function normalizeDeckName(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, MAX_DECK_NAME_LENGTH);
}

/** URL/id-safe slug for a deck name (ASCII, lowercase, hyphenated). */
export function slugifyDeckId(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
    .replace(/-+$/g, '');
  return slug || 'deck';
}

/** Generate a unique deck id from a name, suffixing `-2`, `-3`, … on clash. */
export function uniqueDeckId(name: string, existingIds: Iterable<string>): string {
  const taken = new Set(existingIds);
  const base = slugifyDeckId(name);
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

/** Normalise a stored/imported deck id; blank values fall back to the root deck. */
export function normalizeDeckId(value: unknown): string {
  if (typeof value !== 'string') return ROOT_DECK_ID;
  const trimmed = value.trim();
  return trimmed || ROOT_DECK_ID;
}

/**
 * Sanitise a list of decks (e.g. from a backup): drop malformed rows, dedupe
 * ids, normalise names and force the space link onto a known space.
 */
export function normalizeDecks(
  input: unknown,
  validSpaceIds?: ReadonlySet<string>,
): Deck[] {
  if (!Array.isArray(input)) return [];
  const out: Deck[] = [];
  const seen = new Set<string>();
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Partial<Deck>;
    const id = typeof r.id === 'string' ? r.id.trim() : '';
    if (!id || id === ROOT_DECK_ID || seen.has(id)) continue;
    const name = normalizeDeckName(r.name) || id;
    const spaceId = typeof r.spaceId === 'string' ? r.spaceId.trim() : '';
    if (validSpaceIds && (!spaceId || !validSpaceIds.has(spaceId))) continue;
    seen.add(id);
    out.push({
      id,
      name,
      spaceId,
      order:
        typeof r.order === 'number' && Number.isFinite(r.order) ? r.order : 0,
      createdAt:
        typeof r.createdAt === 'number' && Number.isFinite(r.createdAt)
          ? r.createdAt
          : Date.now(),
    });
  }
  return out;
}

/**
 * Order decks for display: by their explicit `order` first, then by creation
 * time, then by name. Returns a new array — the input is not mutated.
 */
export function sortDecks(decks: Deck[]): Deck[] {
  return [...decks].sort(
    (a, b) =>
      a.order - b.order ||
      a.createdAt - b.createdAt ||
      a.name.localeCompare(b.name),
  );
}

/**
 * Decks that belong to one space, in display order. The result is always
 * scoped to exactly one space — a deck of another space never leaks in.
 */
export function decksForSpace(decks: Deck[], spaceId: string): Deck[] {
  return sortDecks(decks.filter((d) => d.spaceId === spaceId));
}

/**
 * Renumber the decks of one space so their `order` values are a dense
 * 0..n-1 sequence. Keeps reordering and rename/delete stable.
 */
export function renumberDecks(decks: Deck[], spaceId: string): Deck[] {
  const ordered = decksForSpace(decks, spaceId);
  const orderById = new Map(ordered.map((d, index) => [d.id, index]));
  return decks.map((d) =>
    orderById.has(d.id) ? { ...d, order: orderById.get(d.id)! } : d,
  );
}

/**
 * Move a deck inside its space by `delta` positions (-1 = up, +1 = down).
 * Returns the new deck list; the caller persists it. Out-of-range moves are
 * a no-op so a drag past the edge cannot corrupt the order.
 */
export function moveDeck(
  decks: Deck[],
  deckId: string,
  delta: number,
): Deck[] {
  const target = decks.find((d) => d.id === deckId);
  if (!target) return decks;
  const ordered = decksForSpace(decks, target.spaceId);
  const index = ordered.findIndex((d) => d.id === deckId);
  const nextIndex = index + delta;
  if (index < 0 || nextIndex < 0 || nextIndex >= ordered.length) return decks;

  const reordered = [...ordered];
  const [moved] = reordered.splice(index, 1);
  reordered.splice(nextIndex, 0, moved);
  const orderById = new Map(reordered.map((d, i) => [d.id, i]));
  return decks.map((d) =>
    orderById.has(d.id) ? { ...d, order: orderById.get(d.id)! } : d,
  );
}

/**
 * Build the id -> deck lookup used to scope vocabulary rows. Only decks that
 * belong to `spaceId` are included, so a query built from this map can never
 * reach into a sibling space.
 */
export function deckIndexForSpace(
  decks: Deck[],
  spaceId: string,
): Map<string, Deck> {
  const map = new Map<string, Deck>();
  for (const deck of decks) {
    if (deck.spaceId === spaceId) map.set(deck.id, deck);
  }
  return map;
}

/**
 * The deck a word belongs to, given the deck table. Falls back to the root
 * deck when the referenced deck no longer exists.
 */
export function resolveDeckId(decks: Deck[], deckId: unknown): string {
  const id = normalizeDeckId(deckId);
  if (id === ROOT_DECK_ID) return ROOT_DECK_ID;
  return decks.some((d) => d.id === id) ? id : ROOT_DECK_ID;
}

/** Total number of decks inside a space (used for empty-state messaging). */
export function countDecksInSpace(decks: Deck[], spaceId: string): number {
  return decks.filter((d) => d.spaceId === spaceId).length;
}

/**
 * Every space id that owns at least one deck. Used to decide whether a space
 * still shows an empty state.
 */
export function spacesWithDecks(decks: Deck[]): Set<string> {
  return new Set(decks.map((d) => d.spaceId));
}

/** Convenience: the owning space of a deck, when it still exists. */
export function spaceOfDeck(
  decks: Deck[],
  deckId: string,
  spaces: Space[],
): Space | undefined {
  const deck = decks.find((d) => d.id === deckId);
  if (!deck) return undefined;
  return spaces.find((s) => s.id === deck.spaceId);
}
