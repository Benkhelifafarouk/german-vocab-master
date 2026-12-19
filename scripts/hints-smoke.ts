/**
 * Two-hint system tests: hint sanitising / max-2 enforcement, progressive
 * reveal, merge behaviour on re-import, IndexedDB persistence, backup/restore
 * backward compatibility and locale parity.
 */
import 'fake-indexeddb/auto';

import { db } from '@/db/database';
import {
  commitImport,
  updateEntry,
  updateHints,
} from '@/db/repositories';
import {
  exportBackup,
  importBackup,
  parseBackup,
} from '@/db/backup';
import { buildPreview } from '@/parsing/pipeline';
import { applyCandidateToEntry, mergeCandidates } from '@/parsing/merge';
import {
  MAX_HINTS,
  MAX_HINT_LENGTH,
  entryHints,
  getHintRevealState,
  mergeHints,
  normalizeHints,
  resolveHints,
  revealNextHint,
  sanitizeHint,
} from '@/lib/hints';
import type {
  DatabaseBackup,
  ParsedCandidate,
  VocabularyEntry,
} from '@/lib/types';
import en from '@/i18n/locales/en';
import de from '@/i18n/locales/de';
import ar from '@/i18n/locales/ar';
import fr from '@/i18n/locales/fr';

let failures = 0;
function assert(label: string, cond: boolean, detail = '') {
  console.log(`${cond ? '✓' : '✗'} ${label}${!cond && detail ? ` — ${detail}` : ''}`);
  if (!cond) failures += 1;
}

function cand(
  german: string,
  overrides: Partial<ParsedCandidate> = {},
): ParsedCandidate {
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

function baseEntry(overrides: Partial<VocabularyEntry> = {}): VocabularyEntry {
  return {
    id: 'e1',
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
    difficulty: 'medium',
    notes: '',
    source: 'test',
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
    ...overrides,
  };
}

async function reset() {
  await Promise.all([
    db.vocabulary.clear(),
    db.reviewLogs.clear(),
    db.sessions.clear(),
    db.imports.clear(),
    db.settings.clear(),
  ]);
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

async function main() {
  // ------------------------------------------------------- pure hint helpers --
  console.log('--- 1. hint sanitising (trim, max 2, max length) ---');
  assert('max hints is 2', MAX_HINTS === 2);
  assert('sanitize trims whitespace', sanitizeHint('  erste  ') === 'erste');
  assert('sanitize collapses internal whitespace', sanitizeHint('a   b') === 'a b');
  assert('sanitize drops blank strings', sanitizeHint('   ') === undefined);
  assert('sanitize ignores non-strings', sanitizeHint(42) === undefined);
  assert(
    'sanitize caps hint length',
    sanitizeHint('x'.repeat(MAX_HINT_LENGTH + 20))?.length === MAX_HINT_LENGTH,
  );

  const n1 = normalizeHints('  first  ', '  second  ');
  assert('normalize trims both hints', n1.hint1 === 'first' && n1.hint2 === 'second');
  const n2 = normalizeHints('', 'second only');
  assert(
    'normalize compacts a lone hint2 into hint1',
    n2.hint1 === 'second only' && n2.hint2 === undefined,
  );
  const n3 = normalizeHints('  ', '');
  assert('normalize drops empty hints', n3.hint1 === undefined && n3.hint2 === undefined);
  const n4 = normalizeHints('first', 'first');
  assert('normalize keeps two slots (duplicates allowed as-is)', n4.hint1 === 'first' && n4.hint2 === 'first');

  assert('legacy entry without hints yields []', entryHints(baseEntry()).length === 0);
  assert('legacy null entry yields []', entryHints(null).length === 0);
  assert(
    'entry with both hints yields two ordered hints',
    JSON.stringify(entryHints(baseEntry({ hint1: ' a ', hint2: ' b ' }))) ===
      JSON.stringify(['a', 'b']),
  );
  assert(
    'entry with blank hint slots yields []',
    entryHints(baseEntry({ hint1: '   ', hint2: '' })).length === 0,
  );
  assert(
    'entry with only hint2 still reveals it first',
    JSON.stringify(entryHints(baseEntry({ hint2: ' only ' }))) ===
      JSON.stringify(['only']),
  );
  assert(
    'resolveHints caps raw lists at 2',
    JSON.stringify(resolveHints(['one', 'two', 'three'])) ===
      JSON.stringify(['one', 'two']),
  );

  // ------------------------------------------------------ progressive reveal --
  console.log('\n--- 2. progressive hidden-hint reveal ---');
  const twoHints = baseEntry({ hint1: 'sounds like house', hint2: 'starts with H' });
  const s0 = getHintRevealState(twoHints, 0);
  assert('hints hidden by default', s0.visible.length === 0 && s0.revealed === 0);
  assert('offers Hint 1 first', s0.canRevealMore && s0.nextHintNumber === 1);
  assert('two hints available', s0.hints.length === 2);

  const r1 = revealNextHint(s0.revealed, s0.hints.length);
  const s1 = getHintRevealState(twoHints, r1);
  assert('first click reveals only Hint 1', r1 === 1 && s1.visible.length === 1 && s1.visible[0] === 'sounds like house');
  assert('offers Hint 2 after Hint 1', s1.canRevealMore && s1.nextHintNumber === 2);

  const r2 = revealNextHint(s1.revealed, s1.hints.length);
  const s2 = getHintRevealState(twoHints, r2);
  assert(
    'second click reveals Hint 1 + Hint 2',
    r2 === 2 && s2.visible.length === 2 && s2.visible[1] === 'starts with H',
  );
  assert('no more hints after Hint 2', !s2.canRevealMore && s2.nextHintNumber === null);
  assert('reveal never exceeds max 2', revealNextHint(2, 2) === 2 && revealNextHint(2, 9) === 2);

  const single = getHintRevealState(baseEntry({ hint1: 'only hint' }), 0);
  assert('one-hint card offers Hint 1 only', single.canRevealMore && single.nextHintNumber === 1);
  const singleAfter = getHintRevealState(baseEntry({ hint1: 'only hint' }), 1);
  assert('one-hint card stops after Hint 1', !singleAfter.canRevealMore && singleAfter.nextHintNumber === null);

  const none = getHintRevealState(baseEntry(), 0);
  assert('card without hints offers no reveal', !none.canRevealMore && none.nextHintNumber === null);
  assert('revealNextHint is a no-op without hints', revealNextHint(0, 0) === 0);

  const clamped = getHintRevealState(twoHints, 5);
  assert('over-revealed counter is clamped', clamped.revealed === 2 && clamped.visible.length === 2);
  const negative = getHintRevealState(twoHints, -3);
  assert('negative counter is clamped to 0', negative.revealed === 0 && negative.visible.length === 0);
  const overList = getHintRevealState(['a', 'b', 'c', 'd'], 0);
  assert('reveal state caps at 2 even for corrupt data', overList.hints.length === 2);

  // ------------------------------------------------------- merge / dedup -----
  console.log('\n--- 3. merge helpers preserve existing hints ---');
  const m1 = mergeHints({ hint1: 'mine', hint2: 'second' }, {});
  assert('existing hints survive when incoming has none', m1.hint1 === 'mine' && m1.hint2 === 'second');
  const m2 = mergeHints({}, { hint1: 'theirs', hint2: 'extra' });
  assert('incoming hints fill an empty entry', m2.hint1 === 'theirs' && m2.hint2 === 'extra');
  const m3 = mergeHints({ hint1: 'mine' }, { hint1: 'theirs', hint2: 'extra' });
  assert('existing hint1 wins, missing hint2 is filled', m3.hint1 === 'mine' && m3.hint2 === 'extra');
  const m4 = mergeHints({ hint1: 'mine', hint2: 'second' }, { hint1: 'theirs', hint2: 'other' });
  assert('both existing hints win over incoming', m4.hint1 === 'mine' && m4.hint2 === 'second');
  const m5 = mergeHints({ hint1: 'same' }, { hint1: 'same', hint2: 'same' });
  assert('duplicate hints collapse to one slot', m5.hint1 === 'same' && m5.hint2 === undefined);
  const m6 = mergeHints({ hint1: '  ', hint2: ' padded ' }, { hint1: 'new' });
  assert('merge trims and compacts existing hints before filling', m6.hint1 === 'padded' && m6.hint2 === undefined);

  const ca = cand('Haus', { hint1: 'candidate one' });
  const cb = cand('Haus', { hint2: 'candidate two' });
  const mergedCand = mergeCandidates(ca, cb);
  assert(
    'mergeCandidates keeps both candidate hints',
    mergedCand.hint1 === 'candidate one' && mergedCand.hint2 === 'candidate two',
  );

  const existingWithHints = baseEntry({ hint1: 'my hint', hint2: 'my second' });
  const applied = applyCandidateToEntry(existingWithHints, cand('Haus'));
  assert(
    'applyCandidateToEntry preserves existing hints when candidate has none',
    applied.hint1 === 'my hint' && applied.hint2 === 'my second',
  );
  const appliedFill = applyCandidateToEntry(
    baseEntry({ hint1: 'my hint' }),
    cand('Haus', { hint2: 'imported hint' }),
  );
  assert(
    'applyCandidateToEntry fills a missing hint slot',
    appliedFill.hint1 === 'my hint' && appliedFill.hint2 === 'imported hint',
  );

  // -------------------------------------------------- IndexedDB persistence --
  await db.open();
  await reset();
  console.log('\n--- 4. hint storage in IndexedDB ---');
  await commitImport({
    fresh: [
      cand('Haus', { article: 'das', arabic: 'بيت', english: 'house', category: 'housing' }),
      cand('Tisch', { article: 'der', arabic: 'طاولة', english: 'table', category: 'housing' }),
    ],
    merges: [],
    needsReview: [],
    filename: 'hint-test',
  });
  const haus = (await db.vocabulary.where('normalized').equals('haus').first())!;
  const tisch = (await db.vocabulary.where('normalized').equals('tisch').first())!;
  assert('imported entries have no hints by default', haus.hint1 === undefined && haus.hint2 === undefined);

  const saved = await updateHints(haus.id, '  sounds like "house"  ', '  starts with H  ');
  assert(
    'updateHints trims and returns the refreshed entry',
    saved?.hint1 === 'sounds like "house"' && saved?.hint2 === 'starts with H',
  );
  const persisted = await db.vocabulary.get(haus.id);
  assert(
    'hints persist across a fresh read',
    persisted?.hint1 === 'sounds like "house"' && persisted?.hint2 === 'starts with H',
  );

  const oneLeft = await updateHints(haus.id, 'only one', '   ');
  assert(
    'saving one hint clears the other slot',
    oneLeft?.hint1 === 'only one' && oneLeft?.hint2 === undefined,
  );
  const promoted = await updateHints(haus.id, '', 'second only');
  assert(
    'saving only hint2 compacts it into hint1',
    promoted?.hint1 === 'second only' && promoted?.hint2 === undefined,
  );
  const cleared = await updateHints(haus.id, '   ', '');
  assert('clearing both hints persists', cleared?.hint1 === undefined && cleared?.hint2 === undefined);

  await updateEntry(tisch.id, { hint1: 'table', hint2: '  furniture  ' });
  const tischEdited = await db.vocabulary.get(tisch.id);
  assert(
    'Edit Word dialog path saves trimmed hints',
    tischEdited?.hint1 === 'table' && tischEdited?.hint2 === 'furniture',
  );
  await updateEntry(tisch.id, { hint1: 'desk' });
  const tischPartial = await db.vocabulary.get(tisch.id);
  assert(
    'updating one hint slot keeps the other',
    tischPartial?.hint1 === 'desk' && tischPartial?.hint2 === 'furniture',
  );
  await updateEntry(tisch.id, { hint1: '', hint2: '' });
  const tischCleared = await db.vocabulary.get(tisch.id);
  assert(
    'updating both slots empty clears hints',
    tischCleared?.hint1 === undefined && tischCleared?.hint2 === undefined,
  );

  // -------------------------------------------------------- backup/restore ---
  console.log('\n--- 5. backup export/import compatibility ---');
  await updateHints(haus.id, 'house clue', 'H clue');
  const backup = await exportBackup();
  const backupHaus = backup.vocabulary.find((e) => e.normalized === 'haus');
  assert('exported backup contains hint1/hint2', backupHaus?.hint1 === 'house clue' && backupHaus?.hint2 === 'H clue');
  const rawJson = JSON.stringify(backup);
  assert('backup JSON serialises hints', rawJson.includes('"hint1":"house clue"') && rawJson.includes('"hint2":"H clue"'));
  const parsed = parseBackup(rawJson);
  const parsedHaus = parsed.vocabulary.find((e) => e.normalized === 'haus');
  assert('parsed backup keeps hints', parsedHaus?.hint1 === 'house clue' && parsedHaus?.hint2 === 'H clue');

  // Replace restore.
  await reset();
  await importBackup(backup, 'replace');
  const restoredHaus = (await db.vocabulary.where('normalized').equals('haus').first())!;
  assert(
    'replace restore brings hints back',
    restoredHaus.hint1 === 'house clue' && restoredHaus.hint2 === 'H clue',
  );

  // Legacy backup (no hint properties at all).
  const legacyRaw = JSON.parse(rawJson) as DatabaseBackup;
  for (const entry of legacyRaw.vocabulary) {
    delete entry.hint1;
    delete entry.hint2;
  }
  const legacyParsed = parseBackup(JSON.stringify(legacyRaw));
  assert(
    'legacy backup without hints parses cleanly',
    legacyParsed.vocabulary.length === 2 &&
      legacyParsed.vocabulary.every((e) => e.hint1 === undefined && e.hint2 === undefined),
  );
  await reset();
  await importBackup(legacyParsed, 'replace');
  const legacyRestored = (await db.vocabulary.where('normalized').equals('haus').first())!;
  assert(
    'legacy backup restores words with empty hints',
    legacyRestored.german === 'Haus' &&
      legacyRestored.hint1 === undefined &&
      legacyRestored.hint2 === undefined,
  );

  // parseBackup normalises messy hint fields.
  const messyRaw = JSON.parse(rawJson) as DatabaseBackup;
  const messyHaus = messyRaw.vocabulary.find((e) => e.normalized === 'haus')!;
  messyHaus.hint1 = '   ';
  messyHaus.hint2 = '  kept  ';
  const messyParsed = parseBackup(JSON.stringify(messyRaw));
  const messyEntry = messyParsed.vocabulary.find((e) => e.normalized === 'haus')!;
  assert(
    'parseBackup trims and compacts hint fields',
    messyEntry.hint1 === 'kept' && messyEntry.hint2 === undefined,
  );

  // Merge restore: keep existing hints, fill missing slots, add new words.
  await reset();
  await commitImport({
    fresh: [
      cand('Haus', { article: 'das', arabic: 'بيت', english: 'house', category: 'housing' }),
      cand('Tisch', { article: 'der', arabic: 'طاولة', english: 'table', category: 'housing' }),
    ],
    merges: [],
    needsReview: [],
    filename: 'merge-test',
  });
  const localHaus = (await db.vocabulary.where('normalized').equals('haus').first())!;
  await updateHints(localHaus.id, 'local clue');

  const mergeBackup: DatabaseBackup = {
    app: 'german-vocabulary-master',
    version: 1,
    exportedAt: Date.now(),
    vocabulary: [
      baseEntry({ id: 'b1', hint1: 'backup clue', hint2: 'backup extra' }),
      baseEntry({
        id: 'b2',
        german: 'Tisch',
        normalized: 'tisch',
        article: 'der',
        arabic: 'طاولة',
        english: 'table',
        hint1: 'table clue',
        hint2: 'furniture clue',
      }),
      baseEntry({
        id: 'b3',
        german: 'Stuhl',
        normalized: 'stuhl',
        article: 'der',
        arabic: 'كرسي',
        english: 'chair',
        hint1: 'chair clue',
        hint2: 'seat',
      }),
    ],
    reviewLogs: [],
    sessions: [],
    settings: null,
    imports: [],
  };
  const mergeResult = await importBackup(mergeBackup, 'merge');
  const mergedHaus = (await db.vocabulary.where('normalized').equals('haus').first())!;
  const mergedTisch = (await db.vocabulary.where('normalized').equals('tisch').first())!;
  const mergedStuhl = (await db.vocabulary.where('normalized').equals('stuhl').first())!;
  assert(
    'merge restore keeps existing hint and fills the missing slot',
    mergedHaus.hint1 === 'local clue' && mergedHaus.hint2 === 'backup extra',
  );
  assert(
    'merge restore fills hints on a word that had none',
    mergedTisch.hint1 === 'table clue' && mergedTisch.hint2 === 'furniture clue',
  );
  assert(
    'merge restore adds new words with their hints',
    mergedStuhl?.hint1 === 'chair clue' && mergedStuhl?.hint2 === 'seat',
  );
  assert(
    'merge restore reports added/skipped counts',
    mergeResult.added === 1 && mergeResult.skipped === 2,
  );

  // Existing hints survive a merge with a legacy backup row that has no hints.
  const noHintsBackup: DatabaseBackup = {
    ...mergeBackup,
    vocabulary: [baseEntry({ id: 'legacy-haus' })],
  };
  await importBackup(noHintsBackup, 'merge');
  const stillThere = (await db.vocabulary.where('normalized').equals('haus').first())!;
  assert(
    'legacy backup row without hints never erases existing hints',
    stillThere.hint1 === 'local clue' && stillThere.hint2 === 'backup extra',
  );

  // Re-importing vocabulary through the pipeline preserves hints.
  console.log('\n--- 6. re-import merge preserves hints ---');
  const existingPool = await db.vocabulary.toArray();
  const preview = buildPreview('Haus — house', existingPool, 'reimport');
  assert('re-imported Haus routes to merge', preview.merges.some((m) => m.existing.normalized === 'haus'));
  await commitImport({
    fresh: preview.fresh,
    merges: preview.merges,
    needsReview: [],
    filename: 'reimport',
  });
  const reimported = (await db.vocabulary.where('normalized').equals('haus').first())!;
  assert(
    're-import merge keeps the saved hints',
    reimported.hint1 === 'local clue' && reimported.hint2 === 'backup extra',
  );

  // ----------------------------------------------------------- localization --
  console.log('\n--- 7. translations in sync across all 4 locales ---');
  const enKeys = new Set(flatten(en as unknown as Record<string, unknown>));
  const hintKeys = [...enKeys].filter((k) => k.startsWith('hints.'));
  assert('English defines the hint keys', hintKeys.length >= 14, `${hintKeys.length}`);
  for (const [code, locale] of Object.entries({ de, ar, fr })) {
    const keys = new Set(flatten(locale as unknown as Record<string, unknown>));
    const missing = [...enKeys].filter((k) => !keys.has(k));
    const extra = [...keys].filter((k) => !enKeys.has(k));
    assert(`${code} has every English key`, missing.length === 0, missing.join(', '));
    assert(`${code} has no extra keys`, extra.length === 0, extra.join(', '));
    assert(
      `${code} translates all hint keys`,
      hintKeys.every((k) => keys.has(k)),
    );
  }
  assert(
    'Arabic hint labels match the requested wording',
    ar.hints.addEdit === 'إضافة / تعديل تلميح' &&
      ar.hints.show1 === 'إظهار التلميح الأول' &&
      ar.hints.show2 === 'إظهار التلميح الثاني',
  );

  console.log(`\n${failures === 0 ? 'ALL PASSED ✅' : failures + ' FAILED ❌'}`);
  await db.close();
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('Hint suite crashed:', err);
  process.exit(1);
});
