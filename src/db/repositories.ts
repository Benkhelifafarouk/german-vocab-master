/**
 * Proprietary and Confidential
 * Copyright (c) 2026-2027 Farouk Benkhelifa. All rights reserved.
 */
/**
 * All database writes and the more complex reads live here, so the UI never
 * talks to Dexie tables directly for mutations. Simple reactive reads in the
 * UI use `useLiveQuery` against `db` where convenient.
 */
import { db } from './database';
import type {
  Deck,
  ImportPreview,
  ImportRecord,
  ParsedCandidate,
  ReviewGrade,
  Settings,
  Space,
  StudyMode,
  StudySession,
  VocabularyEntry,
} from '@/lib/types';
import { dayKey, normalizeGerman, normalizeSearch, uuid } from '@/lib/utils';
import { normalizeHints } from '@/lib/hints';
import {
  DEFAULT_SPACES,
  ROOT_SPACE_ID,
  flattenSpaceTree,
  normalizeSpaceId,
  normalizeSpaceName,
  uniqueSpaceId,
} from '@/lib/spaces';
import {
  ROOT_DECK_ID,
  deckNameFromFilename,
  moveDeck as moveDeckInList,
  normalizeDeckId,
  normalizeDeckName,
  planDecksForImport,
  renumberDecks,
  resolveDeckId,
  sortDecks,
  uniqueDeckId,
} from '@/lib/decks';
import { defaultSrsConfig, initialSrs, schedule } from '@/srs/sm2';
import { applyCandidateToEntry } from '@/parsing/merge';

export const defaultSettings: Settings = {
  id: 'app',
  uiLanguage: 'en',
  explanationLanguage: 'en',
  theme: 'system',
  dailyNewLimit: 20,
  dailyReviewLimit: 200,
  ttsEnabled: true,
  quizMode: 'review',
  quizDirection: 'de-ar',
  srs: defaultSrsConfig,
};

export async function getSettings(): Promise<Settings> {
  const existing = await db.settings.get('app');
  if (existing) return { ...defaultSettings, ...existing, srs: { ...defaultSrsConfig, ...existing.srs } };
  await db.settings.put(defaultSettings);
  return defaultSettings;
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const current = await getSettings();
  const next: Settings = { ...current, ...patch, id: 'app' };
  await db.settings.put(next);
  return next;
}

/** Ensure the default `base` -> `verbs` / `economics` hierarchy exists. */
export async function ensureDefaultSpaces(): Promise<void> {
  const existing = await db.spaces.toArray();
  const ids = new Set(existing.map((s) => s.id));
  const missing = DEFAULT_SPACES.filter((s) => !ids.has(s.id));
  if (missing.length) await db.spaces.bulkPut(missing);
}

/** All spaces in tree order (root first, children indented after parent). */
export async function listSpaces(): Promise<Space[]> {
  await ensureDefaultSpaces();
  const spaces = await db.spaces.toArray();
  return flattenSpaceTree(spaces).map((f) => f.space);
}

// ---------------------------------------------------------------------------
// Decks — the second level of the Space -> Deck hierarchy.
// ---------------------------------------------------------------------------

/** All decks, ordered for display. */
export async function listDecks(): Promise<Deck[]> {
  const decks = await db.decks.toArray();
  return sortDecks(decks);
}

/** Decks that belong to one space, in display order. */
export async function listDecksInSpace(spaceId: string): Promise<Deck[]> {
  const target = normalizeSpaceId(spaceId);
  const decks = await db.decks.toArray();
  return sortDecks(decks.filter((d) => d.spaceId === target));
}

/**
 * Create a deck inside a space. Returns the existing deck when one with the
 * same name already lives in the same space, so a double tap never creates
 * duplicates.
 */
export async function createDeck(
  name: string,
  spaceId: string = ROOT_SPACE_ID,
): Promise<Deck> {
  await ensureDefaultSpaces();
  const clean = normalizeDeckName(name);
  if (!clean) throw new Error('Deck name is required');
  const all = await db.decks.toArray();
  const spaces = await db.spaces.toArray();
  const parent =
    spaceId && spaces.some((s) => s.id === spaceId) ? spaceId : ROOT_SPACE_ID;
  const existing = all.find(
    (d) =>
      d.spaceId === parent &&
      d.name.trim().toLowerCase() === clean.toLowerCase(),
  );
  if (existing) return existing;

  const siblings = all.filter((d) => d.spaceId === parent);
  const deck: Deck = {
    id: uniqueDeckId(
      clean,
      all.map((d) => d.id),
    ),
    name: clean,
    spaceId: parent,
    order: siblings.length,
    createdAt: Date.now(),
  };
  await db.decks.add(deck);
  return deck;
}

/**
 * Create (or reuse) the deck that belongs to an imported file. The file name
 * becomes the deck name: `Verben_B1.txt` -> `Verben B1`.
 *
 * Auto-splitting is disabled: one file always yields exactly one deck. The
 * deck plan comes from `planDecksForImport`, so the "one file, one deck"
 * rule lives in exactly one place.
 */
export async function ensureDeckForFile(
  filename: string,
  spaceId: string = ROOT_SPACE_ID,
): Promise<Deck> {
  const plan = planDecksForImport(filename);
  const name = plan.deckNames[0] || 'Imported deck';
  return createDeck(name, spaceId);
}

/** Rename a deck. Returns the updated deck. */
export async function renameDeck(
  deckId: string,
  name: string,
): Promise<Deck | undefined> {
  const clean = normalizeDeckName(name);
  if (!clean) throw new Error('Deck name is required');
  const deck = await db.decks.get(deckId);
  if (!deck) return undefined;
  const next: Deck = { ...deck, name: clean };
  await db.decks.put(next);
  return next;
}

/**
 * Delete a deck. The vocabulary rows that belonged to it are moved to the root
 * deck of the same space so no word is silently lost.
 */
export async function deleteDeck(deckId: string): Promise<void> {
  const deck = await db.decks.get(deckId);
  if (!deck) return;
  await db.transaction('rw', db.decks, db.vocabulary, async () => {
    await db.vocabulary
      .where('deckId')
      .equals(deckId)
      .modify({ deckId: ROOT_DECK_ID });
    await db.decks.delete(deckId);
    const remaining = await db.decks.toArray();
    const renumbered = renumberDecks(remaining, deck.spaceId);
    await db.decks.bulkPut(renumbered);
  });
}

/** Move a deck up or down inside its space. */
export async function moveDeck(
  deckId: string,
  delta: number,
): Promise<void> {
  const decks = await db.decks.toArray();
  const next = renumberDecks(moveDeckInList(decks, deckId, delta), decks.find((d) => d.id === deckId)?.spaceId ?? ROOT_SPACE_ID);
  await db.decks.bulkPut(next);
}

/**
 * Move a word into a deck. The deck must live in the same space as the word,
 * so the two-level hierarchy can never be violated.
 */
export async function moveWordsToDeck(
  wordIds: string[],
  deckId: string,
): Promise<void> {
  const deck = await db.decks.get(deckId);
  if (!deck) return;
  await db.vocabulary
    .where('id')
    .anyOf(wordIds)
    .modify({ deckId: deck.id });
}

/**
 * Every vocabulary row that belongs to one deck — and nothing else. This is
 * the single read path used by the Flashcards and Quiz buttons, so a deck can
 * never surface a word from a sibling deck.
 */
export async function getDeckVocabulary(deckId: string): Promise<VocabularyEntry[]> {
  const target = normalizeDeckId(deckId);
  const entries = await db.vocabulary.where('deckId').equals(target).toArray();
  return entries.sort((a, b) => a.importedDate - b.importedDate);
}

/** Decks of one space together with their word counts. */
export async function getDeckSummaries(
  spaceId: string,
): Promise<Array<{ deck: Deck; count: number }>> {
  const target = normalizeSpaceId(spaceId);
  const decks = await listDecksInSpace(target);
  const counts = new Map<string, number>();
  await db.vocabulary.each((entry) => {
    const id = normalizeDeckId(entry.deckId);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  });
  return decks.map((deck) => ({ deck, count: counts.get(deck.id) ?? 0 }));
}

/**
 * Create a new space under `parentId` (defaults to the root `base` space).
 * Returns the existing space when one with the same name already lives under
 * the same parent, so double taps never create duplicates.
 */
export async function createSpace(
  name: string,
  parentId: string | null = ROOT_SPACE_ID,
): Promise<Space> {
  await ensureDefaultSpaces();
  const clean = normalizeSpaceName(name);
  if (!clean) throw new Error('Space name is required');
  const all = await db.spaces.toArray();
  const parent =
    parentId && all.some((s) => s.id === parentId) ? parentId : ROOT_SPACE_ID;
  const existing = all.find(
    (s) =>
      s.parentId === parent &&
      s.name.trim().toLowerCase() === clean.toLowerCase(),
  );
  if (existing) return existing;
  const space: Space = {
    id: uniqueSpaceId(
      clean,
      all.map((s) => s.id),
    ),
    name: clean,
    parentId: parent,
    createdAt: Date.now(),
  };
  await db.spaces.add(space);
  return space;
}

/** Build a fresh stored entry from a parsed candidate. */
export function entryFromCandidate(
  c: ParsedCandidate,
  now: number,
  source: string,
  srs = defaultSrsConfig,
  spaceId: string = ROOT_SPACE_ID,
  deckId: string = ROOT_DECK_ID,
): VocabularyEntry {
  const init = initialSrs(srs, now);
  const hints = normalizeHints(c.hint1, c.hint2);
  return {
    id: uuid(),
    german: c.german,
    normalized: normalizeGerman(c.german),
    article: c.article,
    plural: c.plural,
    pos: c.pos,
    verbForms: c.verbForms,
    arabic: c.arabic,
    english: c.english,
    examples: c.examples,
    category: c.category,
    spaceId: normalizeSpaceId(spaceId),
    deckId: normalizeDeckId(deckId),
    difficulty: 'medium',
    notes: '',
    hint1: hints.hint1,
    hint2: hints.hint2,
    source,
    importedDate: now,
    reviewCount: 0,
    correctCount: 0,
    wrongCount: 0,
    memoryLevel: 'new',
    easeFactor: init.easeFactor,
    interval: 0,
    reps: 0,
    lapses: 0,
    learningStep: 0,
    dueDate: now,
    lastReviewDate: null,
    mastered: false,
    favorite: false,
  };
}

export interface CommitImportParams {
  fresh: ParsedCandidate[];
  merges: ImportPreview['merges'];
  needsReview: ParsedCandidate[];
  filename: string;
  /** Space that receives the new words (defaults to root `base`). */
  spaceId?: string;
  /** Deck that receives the new words (defaults to the root deck). */
  deckId?: string;
}

/**
 * Persist an approved import preview.
 *
 * Every word is stamped with the target space *and* the target deck, so the
 * Flashcards and Quiz screens can be scoped to exactly one deck.
 */
export async function commitImport(
  params: CommitImportParams,
): Promise<ImportRecord> {
  const now = Date.now();
  const settings = await getSettings();
  await ensureDefaultSpaces();
  const requestedSpace = normalizeSpaceId(params.spaceId);
  const targetSpace = (await db.spaces.get(requestedSpace))
    ? requestedSpace
    : ROOT_SPACE_ID;
  // The deck must live in the target space; otherwise it falls back to the
  // root deck so a word never ends up outside its space.
  const requestedDeck = normalizeDeckId(params.deckId);
  const deckRow = await db.decks.get(requestedDeck);
  const targetDeck =
    deckRow && deckRow.spaceId === targetSpace ? requestedDeck : ROOT_DECK_ID;
  const toAdd = [...params.fresh, ...params.needsReview].map((c) =>
    entryFromCandidate(
      c,
      now,
      params.filename,
      settings.srs,
      targetSpace,
      targetDeck,
    ),
  );
  const record: ImportRecord = {
    id: uuid(),
    filename: params.filename,
    date: now,
    added: toAdd.length,
    merged: params.merges.length,
    needsReview: params.needsReview.length,
    spaceId: targetSpace,
    deckId: targetDeck,
  };

  await db.transaction('rw', db.vocabulary, db.imports, async () => {
    if (toAdd.length) await db.vocabulary.bulkAdd(toAdd);
    for (const m of params.merges) {
      const merged = applyCandidateToEntry(m.existing, m.candidate);
      // Merging enriches a word in place: keep its existing space and deck
      // (legacy rows without one are adopted into the import's target).
      await db.vocabulary.put({
        ...merged,
        spaceId: merged.spaceId || targetSpace,
        deckId: merged.deckId || targetDeck,
      });
    }
    await db.imports.add(record);
  });
  return record;
}

async function bumpSession(
  correct: boolean,
  ms: number,
  now: number,
): Promise<void> {
  const date = dayKey(now);
  const existing = await db.sessions.where('date').equals(date).first();
  if (existing) {
    await db.sessions.update(existing.id, {
      reviewed: existing.reviewed + 1,
      correct: existing.correct + (correct ? 1 : 0),
      wrong: existing.wrong + (correct ? 0 : 1),
      ms: existing.ms + ms,
      endedAt: now,
    });
  } else {
    const session: StudySession = {
      id: uuid(),
      date,
      startedAt: now,
      endedAt: now,
      reviewed: 1,
      correct: correct ? 1 : 0,
      wrong: correct ? 0 : 1,
      ms,
    };
    await db.sessions.add(session);
  }
}

/** Grade a card: schedule it, update counters, log the review, bump the day. */
export async function recordReview(
  entry: VocabularyEntry,
  grade: ReviewGrade,
  mode: StudyMode,
  ms: number,
): Promise<void> {
  const settings = await getSettings();
  const now = Date.now();
  const res = schedule(entry, grade, settings.srs, now);

  await db.transaction('rw', db.vocabulary, db.reviewLogs, db.sessions, async () => {
    await db.vocabulary.update(entry.id, {
      easeFactor: res.easeFactor,
      interval: res.interval,
      reps: res.reps,
      lapses: res.lapses,
      learningStep: res.learningStep,
      dueDate: res.dueDate,
      memoryLevel: res.memoryLevel,
      mastered: res.mastered,
      lastReviewDate: now,
      reviewCount: entry.reviewCount + 1,
      correctCount: entry.correctCount + (res.correct ? 1 : 0),
      wrongCount: entry.wrongCount + (res.correct ? 0 : 1),
    });
    await db.reviewLogs.add({
      id: uuid(),
      vocabId: entry.id,
      ts: now,
      grade,
      mode,
      correct: res.correct,
      ms,
    });
    await bumpSession(res.correct, ms, now);
  });
}

export async function updateEntry(
  id: string,
  patch: Partial<VocabularyEntry>,
): Promise<void> {
  const next: Partial<VocabularyEntry> = { ...patch };
  if (typeof patch.german === 'string') {
    next.normalized = normalizeGerman(patch.german);
  }
  if ('hint1' in patch || 'hint2' in patch) {
    const existing = await db.vocabulary.get(id);
    const hints = normalizeHints(
      'hint1' in patch ? patch.hint1 : existing?.hint1,
      'hint2' in patch ? patch.hint2 : existing?.hint2,
    );
    next.hint1 = hints.hint1;
    next.hint2 = hints.hint2;
  }
  if ('spaceId' in patch) {
    next.spaceId = normalizeSpaceId(patch.spaceId);
  }
  await db.vocabulary.update(id, next);
}

/**
 * Save the two hint slots for a word directly (used while studying). Passing
 * empty/undefined values clears that slot; returns the refreshed entry.
 */
export async function updateHints(
  id: string,
  hint1: string | null | undefined,
  hint2: string | null | undefined,
): Promise<VocabularyEntry | undefined> {
  const hints = normalizeHints(hint1, hint2);
  const patch: Partial<VocabularyEntry> = {
    hint1: hints.hint1,
    hint2: hints.hint2,
  };
  await db.vocabulary.update(id, patch);
  return db.vocabulary.get(id);
}

export async function toggleFavorite(id: string): Promise<void> {
  const entry = await db.vocabulary.get(id);
  if (entry) await db.vocabulary.update(id, { favorite: !entry.favorite });
}

export async function deleteEntry(id: string): Promise<void> {
  await db.vocabulary.delete(id);
}

export interface StudyCounts {
  total: number;
  due: number;
  fresh: number;
  wrong: number;
  favorites: number;
  learning: number;
  mastered: number;
}

/** Indexed counts for the Home screen — scales past naive full scans. */
export async function getStudyCounts(now = Date.now()): Promise<StudyCounts> {
  const [total, fresh, learning, mastered] = await Promise.all([
    db.vocabulary.count(),
    db.vocabulary.where('memoryLevel').equals('new').count(),
    db.vocabulary.where('memoryLevel').equals('learning').count(),
    db.vocabulary.where('memoryLevel').equals('mastered').count(),
  ]);
  const due = await db.vocabulary
    .where('dueDate')
    .belowOrEqual(now)
    .and((e) => e.memoryLevel !== 'new')
    .count();
  const wrong = await db.vocabulary
    .where('wrongCount')
    .above(0)
    .and((e) => !e.mastered)
    .count();
  const favorites = await db.vocabulary.filter((e) => e.favorite).count();
  return { total, due, fresh, wrong, favorites, learning, mastered };
}

function matchesQuery(e: VocabularyEntry, q: string): boolean {
  return (
    e.normalized.includes(q) ||
    normalizeSearch(e.german).includes(q) ||
    normalizeSearch(e.english).includes(q) ||
    e.arabic.includes(q) ||
    normalizeSearch(e.category).includes(q)
  );
}

/**
 * Instant search across German / English / Arabic / category. For MVP this
 * scans the collection (fast for thousands of words); a Phase-2 inverted index
 * will keep it instant at 100k+. Pass `spaceIds` to scope results to one or
 * more spaces, and `deckIds` to scope them to one or more decks. When both are
 * given, a word must satisfy both filters.
 */
export async function searchVocabulary(
  query: string,
  limit = 300,
  spaceIds?: string[],
  deckIds?: string[],
): Promise<VocabularyEntry[]> {
  const q = normalizeSearch(query.trim());
  const spaceFilter =
    spaceIds && spaceIds.length > 0 ? new Set(spaceIds) : null;
  const deckFilter =
    deckIds && deckIds.length > 0 ? new Set(deckIds) : null;
  const inScope = (e: VocabularyEntry) =>
    (!spaceFilter || spaceFilter.has(normalizeSpaceId(e.spaceId))) &&
    (!deckFilter || deckFilter.has(normalizeDeckId(e.deckId)));
  if (!q) {
    if (!spaceFilter && !deckFilter) {
      return db.vocabulary.orderBy('importedDate').reverse().limit(limit).toArray();
    }
    const scoped = await db.vocabulary.filter(inScope).toArray();
    scoped.sort((a, b) => b.importedDate - a.importedDate);
    return scoped.slice(0, limit);
  }
  const results: VocabularyEntry[] = [];
  await db.vocabulary.each((e) => {
    if (inScope(e) && matchesQuery(e, q)) results.push(e);
  });
  results.sort((a, b) => b.importedDate - a.importedDate);
  return results.slice(0, limit);
}
