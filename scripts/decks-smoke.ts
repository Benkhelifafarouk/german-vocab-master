/**
 * Proprietary and Confidential
 * Copyright (c) 2026-2027 Farouk Benkhelifa. All rights reserved.
 *
 * Vocab Deck feature tests: the two-level Space -> Deck hierarchy.
 *
 * Covered:
 *   1. Deck helpers (file name -> deck name, slugs, ordering, moves).
 *   2. Two-deck isolation inside ONE space (the core guarantee).
 *   3. Strict `deckId` scoping for the Flashcards and Quiz read paths.
 *   4. Zero auto-splitting / re-chunking on import.
 *   5. Deck CRUD, rename, delete, reorder in IndexedDB.
 *   6. Backup / restore with decks, and the v2 -> v3 migration.
 *   7. ar / en / de (+ fr) translation parity for the new deck keys.
 */
import 'fake-indexeddb/auto';
import Dexie from 'dexie';

import { db } from '@/db/database';
import {
  commitImport,
  createDeck,
  createSpace,
  deleteDeck,
  ensureDeckForFile,
  getDeckSummaries,
  getDeckVocabulary,
  listDecksInSpace,
  moveDeck,
  moveWordsToDeck,
  renameDeck,
  searchVocabulary,
} from '@/db/repositories';
import { exportBackup, importBackup, parseBackup } from '@/db/backup';
import { buildPreview } from '@/parsing/pipeline';
import { buildQueue } from '@/srs/scheduler';
import { buildQuizItem } from '@/features/quiz/session';
import { DEFAULT_SPACES, ROOT_SPACE_ID } from '@/lib/spaces';
import {
  AUTO_SPLIT_ENABLED,
  ROOT_DECK_ID,
  countDecksInSpace,
  deckIndexForSpace,
  deckNameFromFilename,
  decksForSpace,
  moveDeck as moveDeckInList,
  normalizeDeckId,
  normalizeDeckName,
  normalizeDecks,
  planDecksForImport,
  renumberDecks,
  resolveDeckId,
  sortDecks,
  slugifyDeckId,
  uniqueDeckId,
} from '@/lib/decks';
import type { DatabaseBackup, Deck, ParsedCandidate, VocabularyEntry } from '@/lib/types';
import en from '@/i18n/locales/en';
import de from '@/i18n/locales/de';
import ar from '@/i18n/locales/ar';
import fr from '@/i18n/locales/fr';

let failures = 0;
function assert(label: string, cond: boolean, detail = '') {
  console.log(`${cond ? '✓' : '✗'} ${label}${!cond && detail ? ` — ${detail}` : ''}`);
  if (!cond) failures += 1;
}

function cand(german: string, overrides: Partial<ParsedCandidate> = {}): ParsedCandidate {
  return {
    german,
    article: null,
    plural: null,
    pos: 'noun',
    verbForms: null,
    arabic: '',
    english: '',
    examples: [],
    category: 'unknown',
    confidence: 0.9,
    raw: german,
    ...overrides,
  };
}

function flatten(obj: Record<string, unknown>, prefix = ''): string[] {
  const keys: string[] = [];
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...flatten(v as Record<string, unknown>, key));
    } else {
      keys.push(key);
    }
  }
  return keys;
}

async function reset() {
  await Promise.all([
    db.vocabulary.clear(),
    db.reviewLogs.clear(),
    db.sessions.clear(),
    db.imports.clear(),
    db.settings.clear(),
    db.spaces.clear(),
    db.decks.clear(),
  ]);
  await db.spaces.bulkAdd(DEFAULT_SPACES);
}

function deck(id: string, name: string, spaceId: string, order: number, createdAt = 1): Deck {
  return { id, name, spaceId, order, createdAt };
}

async function main() {
  // ---------------------------------------------------------- deck helpers ---
  console.log('--- 1. deck helpers (names, slugs, ordering, moves) ---');
  assert(
    'deck name drops the extension and turns underscores into spaces',
    deckNameFromFilename('Verben_B1.txt') === 'Verben B1',
    deckNameFromFilename('Verben_B1.txt'),
  );
  assert(
    'deck name collapses repeated whitespace',
    deckNameFromFilename('  Nouns   and   Verbs .md ') === 'Nouns and Verbs',
    JSON.stringify(deckNameFromFilename('  Nouns   and   Verbs .md ')),
  );
  assert(
    'deck name keeps parentheses that belong to the title',
    deckNameFromFilename('Adjectives (nouns).txt') === 'Adjectives (nouns)',
    deckNameFromFilename('Adjectives (nouns).txt'),
  );
  assert(
    'deck name ignores a directory prefix',
    deckNameFromFilename('downloads/decks/Verben_B1.txt') === 'Verben B1',
    deckNameFromFilename('downloads/decks/Verben_B1.txt'),
  );
  assert('normalizeDeckName trims and collapses', normalizeDeckName('  A   B  ') === 'A B');
  assert('normalizeDeckName caps the length', normalizeDeckName('x'.repeat(200)).length === 60);
  assert('normalizeDeckId falls back to the root deck', normalizeDeckId('  ') === ROOT_DECK_ID && normalizeDeckId(undefined) === ROOT_DECK_ID);
  assert('slugifyDeckId handles accents and spaces', slugifyDeckId('Verben B1') === 'verben-b1');
  assert('uniqueDeckId avoids collisions', uniqueDeckId('Verben', ['verben', 'verben-2']) === 'verben-3');

  const ordered = sortDecks([
    deck('c', 'C', 'base', 2, 30),
    deck('a', 'A', 'base', 0, 10),
    deck('b', 'B', 'base', 1, 20),
  ]);
  assert('sortDecks follows the explicit order', ordered.map((d) => d.id).join(',') === 'a,b,c');
  const byName = sortDecks([
    deck('z', 'Zebra', 'base', 0, 10),
    deck('a', 'Apple', 'base', 0, 10),
  ]);
  assert('sortDecks falls back to the name', byName.map((d) => d.id).join(',') === 'a,z');

  const mixed = decksForSpace(
    [
      deck('in', 'Inside', 'base', 0),
      deck('out', 'Outside', 'other', 0),
      deck('in2', 'Inside 2', 'base', 1),
    ],
    'base',
  );
  assert(
    'decksForSpace never leaks a deck from another space',
    mixed.map((d) => d.id).join(',') === 'in,in2',
    mixed.map((d) => d.id).join(','),
  );
  assert('countDecksInSpace counts only that space', countDecksInSpace([
    deck('in', 'Inside', 'base', 0),
    deck('out', 'Outside', 'other', 0),
  ], 'base') === 1);

  const renumbered = renumberDecks([
    deck('a', 'A', 'base', 5),
    deck('b', 'B', 'base', 9),
    deck('c', 'C', 'other', 4),
  ], 'base');
  assert(
    'renumberDecks makes the order dense inside one space',
    renumbered.find((d) => d.id === 'a')!.order === 0 &&
      renumbered.find((d) => d.id === 'b')!.order === 1 &&
      renumbered.find((d) => d.id === 'c')!.order === 4,
  );

  const moved = moveDeckInList(
    [deck('a', 'A', 'base', 0), deck('b', 'B', 'base', 1), deck('c', 'C', 'base', 2)],
    'a',
    1,
  );
  assert('moveDeck moves a deck down', moved.find((d) => d.id === 'a')!.order === 1 && moved.find((d) => d.id === 'b')!.order === 0);
  const movedUp = moveDeckInList(
    [deck('a', 'A', 'base', 0), deck('b', 'B', 'base', 1), deck('c', 'C', 'base', 2)],
    'c',
    -1,
  );
  assert('moveDeck moves a deck up', movedUp.find((d) => d.id === 'c')!.order === 1);
  const edge = moveDeckInList([deck('a', 'A', 'base', 0)], 'a', -1);
  assert('moveDeck past the edge is a no-op', edge[0].order === 0);

  const index = deckIndexForSpace(
    [deck('in', 'Inside', 'base', 0), deck('out', 'Outside', 'other', 0)],
    'base',
  );
  assert('deckIndexForSpace only indexes the requested space', index.has('in') && !index.has('out'));
  assert('resolveDeckId keeps a known deck', resolveDeckId([deck('x', 'X', 'base', 0)], 'x') === 'x');
  assert('resolveDeckId falls back to the root deck', resolveDeckId([deck('x', 'X', 'base', 0)], 'gone') === ROOT_DECK_ID);

  const sanitized = normalizeDecks([
    deck('x', '  X  ', 'base', 0),
    deck('x', 'duplicate', 'base', 1),
    deck('root', 'Root', 'base', 2),
    { id: '', name: 'bad' },
    null,
  ]);
  assert('normalizeDecks dedupes ids and drops malformed rows', sanitized.length === 1 && sanitized[0].name === 'X');
  assert(
    'normalizeDecks drops decks pointing at an unknown space',
    normalizeDecks([deck('x', 'X', 'ghost', 0)], new Set(['base'])).length === 0,
  );

  // --------------------------------------------------- zero auto-splitting ---
  console.log('\n--- 2. zero auto-splitting / re-chunking ---');
  assert('auto-splitting is disabled by default', AUTO_SPLIT_ENABLED === false);
  const plan = planDecksForImport('Verben_B1.txt');
  assert('an import plans exactly one deck', plan.deckCount === 1 && plan.deckNames.length === 1);
  assert('the planned deck is named after the file', plan.deckNames[0] === 'Verben B1', plan.deckNames[0]);
  const planWithChunks = planDecksForImport('Verben_B1.txt', ['Verben Teil 1', 'Verben Teil 2']);
  assert(
    'even with chunk names a single file still yields one deck',
    planWithChunks.deckCount === 1 && planWithChunks.deckNames[0] === 'Verben B1',
    planWithChunks.deckNames.join(','),
  );
  const planNoName = planDecksForImport('');
  assert('an unnamed import still yields exactly one deck', planNoName.deckCount === 1 && planNoName.deckNames[0] === 'Imported deck');

  // ----------------------------------------------------- deck CRUD in DB ----
  console.log('\n--- 3. deck CRUD + rename/delete/reorder in IndexedDB ---');
  await reset();
  const verbsDeck = await createDeck('Verben', 'base');
  const nounsDeck = await createDeck('Nouns', 'base');
  assert('createDeck slugifies the id', verbsDeck.id === 'verben' && nounsDeck.id === 'nouns');
  assert('createDeck attaches to the requested space', verbsDeck.spaceId === 'base');
  assert('createDeck appends the new deck after its siblings', nounsDeck.order === verbsDeck.order + 1);

  const listedDecks = await listDecksInSpace('base');
  assert('listDecksInSpace returns both decks in order', listedDecks.map((d) => d.id).join(',') === 'verben,nouns');

  const renamed = await renameDeck(verbsDeck.id, '  Verben B1  ');
  assert('renameDeck trims the new name', renamed?.name === 'Verben B1');
  const afterRename = await db.decks.get(verbsDeck.id);
  assert('renameDeck persists the new name', afterRename?.name === 'Verben B1');

  await moveDeck(verbsDeck.id, 1);
  const afterMove = await listDecksInSpace('base');
  assert('moveDeck reorders the deck inside its space', afterMove.map((d) => d.id).join(',') === 'nouns,verben');
  await moveDeck(verbsDeck.id, -1);
  const afterMoveBack = await listDecksInSpace('base');
  assert('moveDeck can move a deck back up', afterMoveBack.map((d) => d.id).join(',') === 'verben,nouns');

  // ------------------------------------------- two-deck isolation in a space --
  console.log('\n--- 4. two-deck isolation inside ONE space ---');
  await reset();
  const deckA = await ensureDeckForFile('Verben_B1.txt', 'base');
  const deckB = await ensureDeckForFile('Substantive_A1.txt', 'base');
  assert('each file creates its own deck', deckA.id !== deckB.id);
  assert('the deck name comes from the file', deckA.name === 'Verben B1' && deckB.name === 'Substantive A1');

  const textA = 'gehen — to go — يذهب\nkommen — to come — يأتي';
  const textB = 'das Haus — house — بيت\nder Wagen — car — سيارة';
  const previewA = buildPreview(textA, [], 'Verben_B1.txt', undefined, { spaceId: 'base' });
  await commitImport({
    fresh: previewA.fresh,
    merges: previewA.merges,
    needsReview: previewA.needsReview,
    filename: 'Verben_B1.txt',
    spaceId: 'base',
    deckId: deckA.id,
  });
  const previewB = buildPreview(textB, [], 'Substantive_A1.txt', undefined, { spaceId: 'base' });
  await commitImport({
    fresh: previewB.fresh,
    merges: previewB.merges,
    needsReview: previewB.needsReview,
    filename: 'Substantive_A1.txt',
    spaceId: 'base',
    deckId: deckB.id,
  });

  const allWords = await db.vocabulary.toArray();
  assert('both decks contributed their words', allWords.length === 4, `${allWords.length}`);
  assert(
    'every word carries the deck id of its own deck',
    allWords.filter((w) => w.deckId === deckA.id).length === 2 &&
      allWords.filter((w) => w.deckId === deckB.id).length === 2,
  );
  assert(
    'both decks live in the same space',
    allWords.every((w) => w.spaceId === 'base'),
  );

  const wordsA = await getDeckVocabulary(deckA.id);
  const wordsB = await getDeckVocabulary(deckB.id);
  assert('deck A only sees its own words', wordsA.length === 2 && wordsA.every((w) => w.normalized === 'gehen' || w.normalized === 'kommen'));
  assert('deck B only sees its own words', wordsB.length === 2 && wordsB.every((w) => w.normalized === 'haus' || w.normalized === 'wagen'));
  assert(
    'the two decks share no word',
    wordsA.every((a) => !wordsB.some((b) => b.id === a.id)),
  );

  const summaries = await getDeckSummaries('base');
  assert('deck summaries count the words per deck', summaries.length === 2 && summaries.every((s) => s.count === 2));
  assert(
    'deck summaries carry the right names',
    summaries.map((s) => s.deck.name).sort().join(',') === 'Substantive A1,Verben B1',
    summaries.map((s) => s.deck.name).join(','),
  );

  // ------------------------------------------------ strict deckId scoping ----
  console.log('\n--- 5. strict deckId scoping for Flashcards and Quiz ---');
  const scopedA = await db.vocabulary.where('deckId').equals(deckA.id).toArray();
  const scopedB = await db.vocabulary.where('deckId').equals(deckB.id).toArray();
  assert(
    'the raw deckId index query is scoped',
    scopedA.length === 2 && scopedB.length === 2 && scopedA.every((w) => w.deckId === deckA.id),
  );

  const searchA = await searchVocabulary('', 300, ['base'], [deckA.id]);
  const searchB = await searchVocabulary('', 300, ['base'], [deckB.id]);
  assert('search scoped to deck A returns only deck A', searchA.length === 2 && searchA.every((w) => w.deckId === deckA.id));
  assert('search scoped to deck B returns only deck B', searchB.length === 2 && searchB.every((w) => w.deckId === deckB.id));

  const searchBoth = await searchVocabulary('', 300, ['base'], [deckA.id, deckB.id]);
  assert('search scoped to both decks returns everything in the space', searchBoth.length === 4);
  const searchOtherSpace = await searchVocabulary('', 300, ['other'], [deckA.id]);
  assert('a deck id from another space yields nothing', searchOtherSpace.length === 0);

  // The Flashcards / Quiz read path: the queue is built from a deck-scoped
  // list, so a sibling deck can never surface.
  const queueA = buildQueue(wordsA, { now: Date.now() });
  const queueB = buildQueue(wordsB, { now: Date.now() });
  assert('the flashcard queue for deck A only holds deck A words', queueA.every((q) => wordsA.some((w) => w.id === q.id)));
  assert('the flashcard queue for deck B only holds deck B words', queueB.every((q) => wordsB.some((w) => w.id === q.id)));
  assert(
    'the two queues share no word',
    queueA.every((a) => !queueB.some((b) => b.id === a.id)),
  );

  const quizA = wordsA.map((w) => buildQuizItem(w, wordsA, 'multiple-choice', 'de-en'));
  const quizB = wordsB.map((w) => buildQuizItem(w, wordsB, 'multiple-choice', 'de-en'));
  assert(
    'the quiz items for deck A only come from deck A',
    quizA.every((q) => wordsA.some((w) => w.id === q.entry.id)),
  );
  assert(
    'the quiz items for deck B only come from deck B',
    quizB.every((q) => wordsB.some((w) => w.id === q.entry.id)),
  );
  assert(
    'the two quiz sets share no word',
    quizA.every((a) => !quizB.some((b) => b.entry.id === a.entry.id)),
  );

  // Moving a word between decks keeps the decks isolated.
  const hausEntry = wordsB.find((w) => w.normalized === 'haus')!;
  await moveWordsToDeck([hausEntry.id], deckA.id);
  const afterMoveA = await getDeckVocabulary(deckA.id);
  const afterMoveB = await getDeckVocabulary(deckB.id);
  assert('moving a word re-scopes it to the target deck', afterMoveA.length === 3 && afterMoveB.length === 1);
  assert(
    'the moved word is gone from the source deck',
    afterMoveB.every((w) => w.id !== hausEntry.id),
  );

  // Deleting a deck keeps its words (they fall back to the root deck).
  await deleteDeck(deckA.id);
  const afterDelete = await getDeckVocabulary(deckB.id);
  assert('deleting deck A leaves deck B untouched', afterDelete.length === 1);
  const orphan = await db.vocabulary.get(hausEntry.id);
  assert('words of a deleted deck fall back to the root deck', orphan?.deckId === ROOT_DECK_ID);
  const rootWords = await getDeckVocabulary(ROOT_DECK_ID);
  assert('the root deck holds the re-homed words', rootWords.length === 3, `${rootWords.length}`);

  // A deck id from another space is rejected on import.
  await reset();
  const otherSpace = await createSpace('Business English');
  const otherDeck = await createDeck('Other', otherSpace.id);
  assert('the second space exists', otherDeck.spaceId === otherSpace.id, otherDeck.spaceId);
  const strayPreview = buildPreview('das Haus — house — بيت', [], 'stray', undefined, { spaceId: 'base' });
  const strayRecord = await commitImport({
    fresh: strayPreview.fresh,
    merges: strayPreview.merges,
    needsReview: strayPreview.needsReview,
    filename: 'stray',
    spaceId: 'base',
    deckId: otherDeck.id,
  });
  const strayWord = (await db.vocabulary.where('normalized').equals('haus').first())!;
  assert(
    'a deck from another space is refused and the word lands in the root deck',
    strayWord.deckId === ROOT_DECK_ID && strayRecord.deckId === ROOT_DECK_ID,
    `${strayWord.deckId}`,
  );

  // ------------------------------------------- backup / restore with decks --
  console.log('\n--- 6. backup / restore with decks ---');
  await reset();
  const backupDeckA = await ensureDeckForFile('Verben_B1.txt', 'base');
  const backupDeckB = await ensureDeckForFile('Substantive_A1.txt', 'base');
  const bPreview = buildPreview('gehen — to go — يذهب\ndas Haus — house — بيت', [], 'backup', undefined, { spaceId: 'base' });
  await commitImport({
    fresh: bPreview.fresh,
    merges: bPreview.merges,
    needsReview: bPreview.needsReview,
    filename: 'backup.txt',
    spaceId: 'base',
    deckId: backupDeckA.id,
  });
  const backup = await exportBackup();
  assert('the backup carries the decks', (backup.decks?.length ?? 0) === 2, `${backup.decks?.length ?? 0}`);
  assert(
    'the backup marks the app as vocab-deck',
    backup.app === 'vocab-deck',
  );
  assert(
    'the backup keeps each word in its deck',
    backup.vocabulary.every((e) => !!e.deckId),
  );

  const parsed = parseBackup(JSON.stringify(backup));
  assert('the parsed backup keeps the decks', (parsed.decks?.length ?? 0) === 2);
  await reset();
  await importBackup(parsed, 'replace');
  const restoredDecks = await listDecksInSpace('base');
  assert('restore brings both decks back', restoredDecks.length === 2);
  const restoredA = await getDeckVocabulary(backupDeckA.id);
  const restoredB = await getDeckVocabulary(backupDeckB.id);
  assert(
    'restore keeps the words in their deck',
    restoredA.length === 2 && restoredB.length === 0,
    `A=${restoredA.length} B=${restoredB.length}`,
  );
  assert(
    'restore re-creates a deck even when it held no words',
    restoredDecks.some((d) => d.id === backupDeckB.id),
  );

  // A legacy backup (no decks array) must still restore.
  const legacyRaw = JSON.parse(JSON.stringify(backup)) as DatabaseBackup;
  delete legacyRaw.decks;
  for (const entry of legacyRaw.vocabulary) delete entry.deckId;
  const legacyParsed = parseBackup(JSON.stringify(legacyRaw));
  assert(
    'a legacy backup without decks still parses',
    legacyParsed.vocabulary.length === 2,
    `${legacyParsed.vocabulary.length}`,
  );
  await reset();
  await importBackup(legacyParsed, 'replace');
  const legacyWords = await db.vocabulary.toArray();
  assert(
    'a legacy restore places the words in the root deck',
    legacyWords.length === 2 && legacyWords.every((e) => e.deckId === ROOT_DECK_ID),
    `${legacyWords.length}`,
  );

  // --------------------------------------------------- v2 -> v3 migration ----
  console.log('\n--- 7. safe v2 -> v3 migration assigns the root deck ---');
  await db.close();
  await db.delete();
  const legacy = new Dexie('vocab-deck');
  legacy.version(1).stores({
    vocabulary:
      'id, normalized, category, dueDate, memoryLevel, importedDate, wrongCount, lastReviewDate',
    reviewLogs: 'id, vocabId, ts',
    sessions: 'id, date',
    settings: 'id',
    imports: 'id, date',
  });
  legacy.version(2).stores({
    vocabulary:
      'id, normalized, category, dueDate, memoryLevel, importedDate, wrongCount, lastReviewDate, spaceId',
    reviewLogs: 'id, vocabId, ts',
    sessions: 'id, date',
    settings: 'id',
    imports: 'id, date',
    spaces: 'id, name, parentId',
  });
  await legacy.open();
  await legacy.table('spaces').bulkAdd(DEFAULT_SPACES);
  await legacy.table('vocabulary').add({
    id: 'legacy-1',
    german: 'Haus',
    normalized: 'haus',
    article: 'das',
    plural: null,
    pos: 'noun',
    verbForms: null,
    arabic: 'بيت',
    english: 'house',
    examples: [],
    category: 'housing',
    spaceId: 'base',
    difficulty: 'medium',
    notes: '',
    source: 'legacy',
    importedDate: 1,
    reviewCount: 0,
    correctCount: 0,
    wrongCount: 0,
    memoryLevel: 'new',
    easeFactor: 2.5,
    interval: 0,
    reps: 0,
    lapses: 0,
    learningStep: 0,
    dueDate: 1,
    lastReviewDate: null,
    mastered: false,
    favorite: false,
  });
  legacy.close();

  await db.open();
  const migrated = await db.vocabulary.get('legacy-1');
  assert('the migration keeps the word row', !!migrated && migrated.german === 'Haus');
  assert('the migration assigns the root deck', migrated?.deckId === ROOT_DECK_ID, `${migrated?.deckId}`);
  assert('the migration keeps the space', migrated?.spaceId === 'base');
  assert('the migration seeds the deck table empty', (await db.decks.count()) === 0);
  assert(
    'the root deck can read the migrated word',
    (await getDeckVocabulary(ROOT_DECK_ID)).length === 1,
  );

  // ----------------------------------------------------------- localization --
  console.log('\n--- 8. ar / en / de / fr translation parity ---');
  const enKeys = new Set(flatten(en as unknown as Record<string, unknown>));
  const deckKeys = [...enKeys].filter((k) => k.startsWith('decks.'));
  assert('English defines the deck keys', deckKeys.length > 0, `${deckKeys.length}`);
  assert(
    'English defines the deck navigation key',
    enKeys.has('nav.decks'),
  );
  for (const [code, locale] of Object.entries({ de, ar, fr })) {
    const keys = new Set(flatten(locale as unknown as Record<string, unknown>));
    const missing = [...enKeys].filter((k) => !keys.has(k));
    const extra = [...keys].filter((k) => !enKeys.has(k));
    assert(`${code} has every English key`, missing.length === 0, missing.join(', '));
    assert(`${code} has no extra keys`, extra.length === 0, extra.join(', '));
    assert(
      `${code} translates every deck key`,
      deckKeys.every((k) => keys.has(k)),
    );
  }
  assert(
    'the app name is Vocab Deck in every locale',
    en.app.name === 'Vocab Deck' &&
      de.app.name === 'Vocab Deck' &&
      ar.app.name === 'Vocab Deck' &&
      fr.app.name === 'Vocab Deck',
    [en.app.name, de.app.name, ar.app.name, fr.app.name].join(' | '),
  );

  console.log(`\n${failures === 0 ? 'ALL PASSED ✅' : failures + ' FAILED ❌'}`);
  await db.close();
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('Decks suite crashed:', err);
  process.exit(1);
});
