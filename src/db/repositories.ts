/**
 * All database writes and the more complex reads live here, so the UI never
 * talks to Dexie tables directly for mutations. Simple reactive reads in the
 * UI use `useLiveQuery` against `db` where convenient.
 */
import { db } from './database';
import type {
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
}

/** Persist an approved import preview. */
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
  const toAdd = [...params.fresh, ...params.needsReview].map((c) =>
    entryFromCandidate(c, now, params.filename, settings.srs, targetSpace),
  );
  const record: ImportRecord = {
    id: uuid(),
    filename: params.filename,
    date: now,
    added: toAdd.length,
    merged: params.merges.length,
    needsReview: params.needsReview.length,
    spaceId: targetSpace,
  };

  await db.transaction('rw', db.vocabulary, db.imports, async () => {
    if (toAdd.length) await db.vocabulary.bulkAdd(toAdd);
    for (const m of params.merges) {
      const merged = applyCandidateToEntry(m.existing, m.candidate);
      // Merging enriches a word in place: keep its existing space (legacy rows
      // without one are adopted into the import's target space).
      await db.vocabulary.put({
        ...merged,
        spaceId: merged.spaceId || targetSpace,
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
 * more spaces.
 */
export async function searchVocabulary(
  query: string,
  limit = 300,
  spaceIds?: string[],
): Promise<VocabularyEntry[]> {
  const q = normalizeSearch(query.trim());
  const spaceFilter =
    spaceIds && spaceIds.length > 0 ? new Set(spaceIds) : null;
  const inScope = (e: VocabularyEntry) =>
    !spaceFilter || spaceFilter.has(normalizeSpaceId(e.spaceId));
  if (!q) {
    if (!spaceFilter) {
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
