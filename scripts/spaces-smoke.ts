/**
 * v1.2.0 feature tests: space hierarchy + space-scoped import, the auto-sort
 * toggle (honest fallback to Needs review), manual category review, backup /
 * restore compatibility with spaces, safe v1 -> v2 IndexedDB migration, and
 * unchanged two-hint behaviour alongside spaces.
 */
import 'fake-indexeddb/auto';
import Dexie from 'dexie';

import { db } from '@/db/database';
import {
  commitImport,
  createSpace,
  listSpaces,
  searchVocabulary,
  updateEntry,
  updateHints,
} from '@/db/repositories';
import { exportBackup, importBackup, parseBackup } from '@/db/backup';
import { buildPreview, extractFromText } from '@/parsing/pipeline';
import {
  DEFAULT_SPACES,
  ROOT_SPACE_ID,
  descendantSpaceIds,
  flattenSpaceTree,
  mergeSpaceLists,
  normalizeSpaceId,
  normalizeSpaceName,
  normalizeSpaces,
  slugifySpaceId,
  uniqueSpaceId,
} from '@/lib/spaces';
import {
  entryHints,
  getHintRevealState,
  revealNextHint,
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
    spaceId: 'base',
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
    db.spaces.clear(),
  ]);
  await db.spaces.bulkAdd(DEFAULT_SPACES);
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
  // ------------------------------------------------------------ pure helpers --
  console.log('--- 1. space helpers (default hierarchy, slugs, tree) ---');
  const base = DEFAULT_SPACES.find((s) => s.id === 'base')!;
  const verbs = DEFAULT_SPACES.find((s) => s.id === 'verbs')!;
  const economics = DEFAULT_SPACES.find((s) => s.id === 'economics')!;
  assert('default root is base with no parent', base.parentId === null);
  assert(
    'default sub-spaces verbs + economics sit under base',
    verbs.parentId === 'base' && economics.parentId === 'base',
  );
  assert('normalizeSpaceName trims and collapses', normalizeSpaceName('  Business   English  ') === 'Business English');
  assert('normalizeSpaceName drops blanks', normalizeSpaceName('   ') === '');
  assert('normalizeSpaceId defaults blanks to base', normalizeSpaceId('  ') === 'base' && normalizeSpaceId(undefined) === 'base');
  assert('slugifySpaceId handles accents and spaces', slugifySpaceId('Économie Générale') === 'economie-generale');
  assert('uniqueSpaceId avoids collisions', uniqueSpaceId('Verbs', ['base', 'verbs']) === 'verbs-2');
  const tree = flattenSpaceTree([
    ...DEFAULT_SPACES,
    { id: 'finance', name: 'Finance', parentId: 'base', createdAt: 3 },
    { id: 'micro', name: 'Micro', parentId: 'economics', createdAt: 4 },
  ]);
  assert(
    'tree orders base, children, then grandchildren',
    tree.map((t) => `${t.space.id}:${t.depth}`).join(',') ===
      'base:0,verbs:1,economics:1,micro:2,finance:1',
    tree.map((t) => `${t.space.id}:${t.depth}`).join(','),
  );
  assert(
    'descendantSpaceIds walks nested spaces',
    descendantSpaceIds(
      [...DEFAULT_SPACES, { id: 'micro', name: 'Micro', parentId: 'economics', createdAt: 4 }],
      'base',
    ).sort().join(',') === 'base,economics,micro,verbs',
  );
  const cleanedSpaces = normalizeSpaces([
    { id: 'x', name: '  X  ', parentId: 'base', createdAt: 1 },
    { id: 'x', name: 'duplicate', parentId: 'base', createdAt: 2 },
    { id: 'self', name: 'Self', parentId: 'self', createdAt: 3 },
    { id: '', name: 'bad' },
    null,
  ]);
  assert('normalizeSpaces dedupes and drops malformed rows', cleanedSpaces.length === 2);
  assert('normalizeSpaces turns self-parent into root', cleanedSpaces[1].parentId === null);
  const mergedSpaces = mergeSpaceLists(DEFAULT_SPACES, [
    { id: 'finance', name: 'Finance', parentId: 'missing', createdAt: 9 },
  ]);
  assert(
    'mergeSpaceLists keeps defaults and re-attaches orphans to base',
    mergedSpaces.some((s) => s.id === 'base') &&
      mergedSpaces.find((s) => s.id === 'finance')?.parentId === 'base',
  );

  // ------------------------------------------------- v1 -> v2 migration ------
  console.log('\n--- 2. safe v1 -> v2 migration preserves user data + hints ---');
  await db.close();
  await db.delete();
  const legacy = new Dexie('german-vocabulary-master');
  legacy.version(1).stores({
    vocabulary:
      'id, normalized, category, dueDate, memoryLevel, importedDate, wrongCount, lastReviewDate',
    reviewLogs: 'id, vocabId, ts',
    sessions: 'id, date',
    settings: 'id',
    imports: 'id, date',
  });
  await legacy.open();
  const legacyEntry = baseEntry({
    id: 'legacy-1',
    hint1: 'old hint',
    hint2: 'second old hint',
    favorite: true,
    reviewCount: 4,
    memoryLevel: 'review',
  });
  delete (legacyEntry as Partial<VocabularyEntry>).spaceId;
  await legacy.table('vocabulary').add(legacyEntry);
  await legacy.table('reviewLogs').add({
    id: 'log-1',
    vocabId: 'legacy-1',
    ts: 100,
    grade: 'good',
    mode: 'review',
    correct: true,
    ms: 500,
  });
  legacy.close();

  await db.open();
  const migratedSpaces = await db.spaces.toArray();
  assert('migration seeds base + verbs + economics', migratedSpaces.length === 3);
  assert(
    'migrated hierarchy keeps base as root',
    migratedSpaces.find((s) => s.id === 'base')?.parentId === null &&
      migratedSpaces.find((s) => s.id === 'verbs')?.parentId === 'base' &&
      migratedSpaces.find((s) => s.id === 'economics')?.parentId === 'base',
  );
  const migrated = await db.vocabulary.get('legacy-1');
  assert('migration keeps the word row', !!migrated && migrated.german === 'Haus');
  assert('migration keeps SRS state and favorite', migrated?.reviewCount === 4 && migrated?.favorite === true);
  assert('migration keeps both hints', migrated?.hint1 === 'old hint' && migrated?.hint2 === 'second old hint');
  assert('migration assigns legacy words to base', migrated?.spaceId === 'base');
  assert('migration keeps review logs', (await db.reviewLogs.count()) === 1);

  // -------------------------------------------------------- spaces in DB -----
  console.log('\n--- 3. spaces CRUD in IndexedDB ---');
  await reset();
  const listed = await listSpaces();
  assert(
    'listSpaces returns the default hierarchy in order',
    listed.map((s) => s.id).join(',') === 'base,verbs,economics',
  );
  const created = await createSpace('  Business English  ', ROOT_SPACE_ID);
  assert('createSpace trims the name', created.name === 'Business English');
  assert('createSpace slugifies the id', created.id === 'business-english');
  assert('createSpace attaches to base by default', created.parentId === 'base');
  const dup = await createSpace('business english', ROOT_SPACE_ID);
  assert('duplicate space name returns the existing space', dup.id === created.id);
  assert('duplicate creation does not add a row', (await db.spaces.count()) === 4);
  const nested = await createSpace('Finance', created.id);
  assert('createSpace supports nested sub-spaces', nested.parentId === created.id && nested.id === 'finance');
  const afterCreate = await listSpaces();
  assert(
    'listSpaces reflects new spaces in tree order',
    afterCreate.map((s) => s.id).join(',') ===
      'base,verbs,economics,business-english,finance',
    afterCreate.map((s) => s.id).join(','),
  );
  let emptyNameThrew = false;
  try {
    await createSpace('   ');
  } catch {
    emptyNameThrew = true;
  }
  assert('createSpace rejects an empty name', emptyNameThrew);

  // -------------------------------------------------------- auto-sort toggle --
  console.log('\n--- 4. auto-sort toggle (honest fallback to Needs review) ---');
  await reset();
  const autoText = [
    'der Kellner — waiter — النادل',
    'die Rechnung — bill — الفاتورة',
    'genug — enough — كفاية',
  ].join('\n');
  const onPreview = buildPreview(autoText, [], 'auto-on');
  assert('auto-sort is on by default', onPreview.autoCategorize === true);
  assert('auto-sort records the target space', onPreview.spaceId === 'base');
  assert(
    'keyword-matched words go to New with their topic category',
    onPreview.fresh.length === 2 &&
      onPreview.fresh.every((c) => c.category === 'restaurant'),
    JSON.stringify(onPreview.fresh.map((c) => [c.german, c.category])),
  );
  assert(
    'unmatched words are routed to Needs review',
    onPreview.needsReview.length === 1 &&
      onPreview.needsReview[0].german === 'genug' &&
      onPreview.needsReview[0].category === 'unknown',
    JSON.stringify(onPreview.needsReview.map((c) => [c.german, c.category])),
  );
  assert(
    'auto-categorized words are marked confident, unmatched are not',
    onPreview.fresh.every((c) => c.categoryConfident === true) &&
      onPreview.needsReview.every((c) => c.categoryConfident === false),
  );

  const offPreview = buildPreview(autoText, [], 'auto-off', undefined, {
    autoCategorize: false,
  });
  assert('auto-sort off is reflected on the preview', offPreview.autoCategorize === false);
  assert('auto-sort off puts nothing in New', offPreview.fresh.length === 0);
  assert('auto-sort off leaves every word in Needs review', offPreview.needsReview.length === 3);
  assert(
    'auto-sort off leaves categories uncategorized',
    offPreview.needsReview.every(
      (c) => c.category === 'unknown' && c.categoryConfident === false,
    ),
  );
  const offExtract = extractFromText(autoText, 'auto-off', { autoCategorize: false });
  assert(
    'extractFromText honours the toggle for keyword matches too',
    offExtract.every((c) => c.category === 'unknown'),
  );

  // ------------------------------------------------- space-scoped import -----
  console.log('\n--- 5. space-scoped import + category review ---');
  const verbsPreview = buildPreview(autoText, [], 'verbs-import', undefined, {
    spaceId: 'verbs',
  });
  assert('preview carries the chosen space', verbsPreview.spaceId === 'verbs');
  const verbsRecord = await commitImport({
    fresh: verbsPreview.fresh,
    merges: [],
    needsReview: verbsPreview.needsReview,
    filename: 'verbs-import',
    spaceId: 'verbs',
  });
  const verbsWords = await db.vocabulary.toArray();
  assert('all imported words land in the chosen space', verbsWords.length === 3 && verbsWords.every((e) => e.spaceId === 'verbs'));
  assert('import record remembers the space', verbsRecord.spaceId === 'verbs');
  const kellner = verbsWords.find((e) => e.normalized === 'kellner')!;
  const genug = verbsWords.find((e) => e.normalized === 'genug')!;
  assert('keywords kept their category in the space', kellner.category === 'restaurant');
  assert('unmatched word stays uncategorized until reviewed', genug.category === 'unknown');

  // Inline category review on the preview (what the preview dropdown does).
  const reviewPreview = buildPreview('genug — enough — كفاية', verbsWords, 'review');
  assert('existing word routes to merge, not review', reviewPreview.needsReview.length === 0);
  await reset();
  const reviewText = 'genug — enough — كفاية';
  const reviewable = buildPreview(reviewText, [], 'review', undefined, {
    spaceId: 'economics',
  });
  const reviewed = reviewable.needsReview.map((c) =>
    c.german === 'genug' ? { ...c, category: 'food', categoryConfident: true } : c,
  );
  await commitImport({
    fresh: reviewable.fresh,
    merges: [],
    needsReview: reviewed,
    filename: 'review',
    spaceId: 'economics',
  });
  const reviewedEntry = (await db.vocabulary.where('normalized').equals('genug').first())!;
  assert('category chosen during review is persisted', reviewedEntry.category === 'food');
  assert('reviewed word lands in its target space', reviewedEntry.spaceId === 'economics');

  // Manual category + space edit after import.
  await updateEntry(reviewedEntry.id, { category: 'business', spaceId: 'verbs' });
  const edited = (await db.vocabulary.get(reviewedEntry.id))!;
  assert('manual category edit persists', edited.category === 'business');
  assert('manual space move persists', edited.spaceId === 'verbs');

  // Import into base by default, custom space, and unknown-space fallback.
  const basePreview = buildPreview('die Wohnung — apartment — شقة', [], 'base-import');
  await commitImport({
    fresh: basePreview.fresh,
    merges: [],
    needsReview: basePreview.needsReview,
    filename: 'base-import',
  });
  const wohnung = (await db.vocabulary.where('normalized').equals('wohnung').first())!;
  assert('import without a space lands in base', wohnung.spaceId === 'base');
  const finance = await createSpace('Finance');
  const financePreview = buildPreview('die Rechnung — bill — الفاتورة', [], 'finance-import', undefined, {
    spaceId: finance.id,
  });
  await commitImport({
    fresh: financePreview.fresh,
    merges: [],
    needsReview: financePreview.needsReview,
    filename: 'finance-import',
    spaceId: finance.id,
  });
  const rechnung = (await db.vocabulary.where('normalized').equals('rechnung').first())!;
  assert('import into a new space lands there', rechnung.spaceId === 'finance');
  const fallbackPreview = buildPreview('das Haus — house — بيت', [], 'fallback', undefined, {
    spaceId: 'does-not-exist',
  });
  const fallbackRecord = await commitImport({
    fresh: fallbackPreview.fresh,
    merges: [],
    needsReview: fallbackPreview.needsReview,
    filename: 'fallback',
    spaceId: 'does-not-exist',
  });
  const haus = (await db.vocabulary.where('normalized').equals('haus').first())!;
  assert('unknown target space falls back to base', haus.spaceId === 'base' && fallbackRecord.spaceId === 'base');

  // Filtering by space and category.
  const financeWords = await searchVocabulary('', 300, ['finance']);
  assert('space filter returns only words in that space', financeWords.length === 1 && financeWords[0].normalized === 'rechnung');
  const baseWords = await searchVocabulary('', 300, ['base']);
  assert(
    'base filter excludes sub-space words',
    baseWords.length === 2 &&
      baseWords.every((e) => e.spaceId === 'base') &&
      baseWords.some((e) => e.normalized === 'wohnung'),
  );
  const allWords = await searchVocabulary('');
  assert('unfiltered search still sees every space', allWords.length === 4);
  const verbsSearch = await searchVocabulary('genug', 300, ['verbs']);
  assert('text + space filter combines', verbsSearch.length === 1 && verbsSearch[0].category === 'business');
  const wrongSpaceSearch = await searchVocabulary('genug', 300, ['base']);
  assert('text match outside the space is excluded', wrongSpaceSearch.length === 0);
  const categoryInSpace = await searchVocabulary('business', 300, ['verbs']);
  assert('category + space review works', categoryInSpace.length === 1 && categoryInSpace[0].normalized === 'genug');

  // Merge preserves the existing space and hints.
  await updateHints(haus.id, 'sounds like house', 'starts with H');
  const freshHaus = (await db.vocabulary.get(haus.id))!;
  const mergePreview = buildPreview('Haus — house — بيت', [freshHaus], 'merge-space', undefined, {
    autoCategorize: false,
    spaceId: 'economics',
  });
  await commitImport({
    fresh: mergePreview.fresh,
    merges: mergePreview.merges,
    needsReview: mergePreview.needsReview,
    filename: 'merge-space',
    spaceId: 'economics',
  });
  const hausAfterMerge = (await db.vocabulary.get(haus.id))!;
  assert('merge keeps the existing space', hausAfterMerge.spaceId === 'base');
  assert('merge keeps the existing hints', hausAfterMerge.hint1 === 'sounds like house' && hausAfterMerge.hint2 === 'starts with H');
  assert('merge did not duplicate the word', (await db.vocabulary.where('normalized').equals('haus').count()) === 1);

  // ------------------------------------------------ backup with spaces -------
  console.log('\n--- 6. backup/restore with spaces + backward compatibility ---');
  const financeWord = (await db.vocabulary.where('normalized').equals('rechnung').first())!;
  await updateHints(financeWord.id, 'sounds like receipt', 'R word');
  const backup = await exportBackup();
  assert(
    'export includes default + custom spaces',
    !!backup.spaces &&
      ['base', 'verbs', 'economics', 'finance'].every((id) =>
        backup.spaces!.some((s) => s.id === id),
      ),
  );
  const backupFinance = backup.vocabulary.find((e) => e.normalized === 'rechnung')!;
  assert('exported word keeps its space', backupFinance.spaceId === 'finance');
  assert('exported word keeps its hints', backupFinance.hint1 === 'sounds like receipt' && backupFinance.hint2 === 'R word');

  const parsedBackup = parseBackup(JSON.stringify(backup));
  assert(
    'parsed backup keeps spaces and word spaceId',
    parsedBackup.spaces?.some((s) => s.id === 'finance') === true &&
      parsedBackup.vocabulary.find((e) => e.normalized === 'rechnung')?.spaceId === 'finance',
  );
  assert(
    'parsed backup keeps hints',
    parsedBackup.vocabulary.find((e) => e.normalized === 'rechnung')?.hint1 === 'sounds like receipt',
  );

  await reset();
  await importBackup(parsedBackup, 'replace');
  const restoredSpaces = await db.spaces.toArray();
  assert(
    'replace restore brings custom spaces back',
    restoredSpaces.some((s) => s.id === 'finance' && s.parentId === 'base'),
  );
  const restoredFinance = (await db.vocabulary.where('normalized').equals('rechnung').first())!;
  assert('replace restore keeps the word space', restoredFinance.spaceId === 'finance');
  assert('replace restore keeps hints', restoredFinance.hint1 === 'sounds like receipt' && restoredFinance.hint2 === 'R word');
  const restoredHaus = (await db.vocabulary.where('normalized').equals('haus').first())!;
  assert('replace restore keeps base word + hints', restoredHaus.spaceId === 'base' && restoredHaus.hint1 === 'sounds like house');

  // Legacy backup: no spaces array, no spaceId, no hints.
  const legacyRaw = JSON.parse(JSON.stringify(backup)) as DatabaseBackup;
  delete legacyRaw.spaces;
  for (const entry of legacyRaw.vocabulary) {
    delete entry.spaceId;
    delete entry.hint1;
    delete entry.hint2;
  }
  const legacyParsed = parseBackup(JSON.stringify(legacyRaw));
  assert(
    'legacy backup without spaces still parses',
    legacyParsed.vocabulary.length === 4 &&
      legacyParsed.vocabulary.every((e) => e.spaceId === 'base' && e.hint1 === undefined),
  );
  await reset();
  await db.spaces.clear();
  await importBackup(legacyParsed, 'replace');
  const legacySpaces = await db.spaces.toArray();
  assert('legacy restore re-seeds the default spaces', legacySpaces.length === 3);
  const legacyWords = await db.vocabulary.toArray();
  assert('legacy restore places every word in base', legacyWords.length === 4 && legacyWords.every((e) => e.spaceId === 'base'));

  // Merge restore: adds new spaces/words, keeps local spaces + hints.
  await reset();
  const localPreview = buildPreview('das Haus — house — بيت', [], 'local', undefined, {
    spaceId: 'base',
  });
  await commitImport({
    fresh: localPreview.fresh,
    merges: [],
    needsReview: localPreview.needsReview,
    filename: 'local',
  });
  const localHaus = (await db.vocabulary.where('normalized').equals('haus').first())!;
  await updateHints(localHaus.id, 'local clue');
  const mergeBackup: DatabaseBackup = {
    app: 'german-vocabulary-master',
    version: 2,
    exportedAt: Date.now(),
    vocabulary: [
      baseEntry({ id: 'b1', hint1: 'backup clue', hint2: 'backup extra' }),
      baseEntry({
        id: 'b2',
        german: 'Vertrag',
        normalized: 'vertrag',
        article: 'der',
        arabic: 'عقد',
        english: 'contract',
        category: 'business',
        spaceId: 'legal',
        hint1: 'law',
      }),
    ],
    reviewLogs: [],
    sessions: [],
    settings: null,
    imports: [],
    spaces: [{ id: 'legal', name: 'Legal', parentId: 'base', createdAt: 5 }],
  };
  const mergeResult = await importBackup(mergeBackup, 'merge');
  const legalSpace = await db.spaces.get('legal');
  const vertrag = (await db.vocabulary.where('normalized').equals('vertrag').first())!;
  const mergedHaus = (await db.vocabulary.where('normalized').equals('haus').first())!;
  assert('merge restore adds missing spaces from the backup', legalSpace?.name === 'Legal' && legalSpace.parentId === 'base');
  assert('merge restore adds new words into their backup space', vertrag.spaceId === 'legal' && vertrag.hint1 === 'law');
  assert('merge restore keeps local hints and fills the missing slot', mergedHaus.hint1 === 'local clue' && mergedHaus.hint2 === 'backup extra');
  assert('merge restore keeps the local space for existing words', mergedHaus.spaceId === 'base');
  assert('merge restore reports added/skipped counts', mergeResult.added === 1 && mergeResult.skipped === 1);

  // ------------------------------------------------- unchanged hint behaviour --
  console.log('\n--- 7. two-hint behaviour unchanged ---');
  const hinted = baseEntry({ hint1: 'first clue', hint2: 'second clue' });
  assert('entry hints still resolve in order', entryHints(hinted).join('|') === 'first clue|second clue');
  const s0 = getHintRevealState(hinted, 0);
  assert('hints still hidden by default', s0.visible.length === 0 && s0.nextHintNumber === 1);
  const s1 = getHintRevealState(hinted, revealNextHint(0, 2));
  assert('first reveal shows Hint 1 only', s1.visible.length === 1 && s1.visible[0] === 'first clue' && s1.nextHintNumber === 2);
  const s2 = getHintRevealState(hinted, revealNextHint(1, 2));
  assert('second reveal shows Hint 1 then Hint 2', s2.visible.length === 2 && s2.visible[1] === 'second clue' && !s2.canRevealMore);
  const hintsBackup = await exportBackup();
  const hintsHaus = hintsBackup.vocabulary.find((e) => e.normalized === 'haus')!;
  assert('hints still export alongside spaceId', hintsHaus.hint1 === 'local clue' && hintsHaus.spaceId === 'base');

  // ----------------------------------------------------------- localization --
  console.log('\n--- 8. translations in sync across all 4 locales ---');
  const enKeys = new Set(flatten(en as unknown as Record<string, unknown>));
  const newImportKeys = [...enKeys].filter((k) => k.startsWith('import.'));
  const newSpaceKeys = [...enKeys].filter((k) => k.startsWith('spaces.'));
  assert('English defines the new space keys', newSpaceKeys.length === 5, `${newSpaceKeys.length}`);
  assert(
    'English defines the advanced-settings + space import keys',
    ['import.advancedSettings', 'import.autoCategorize', 'import.importInsideSpace'].every((k) => enKeys.has(k)),
  );
  for (const [code, locale] of Object.entries({ de, ar, fr })) {
    const keys = new Set(flatten(locale as unknown as Record<string, unknown>));
    const missing = [...enKeys].filter((k) => !keys.has(k));
    const extra = [...keys].filter((k) => !enKeys.has(k));
    assert(`${code} has every English key`, missing.length === 0, missing.join(', '));
    assert(`${code} has no extra keys`, extra.length === 0, extra.join(', '));
    assert(
      `${code} translates all import + space keys`,
      [...newImportKeys, ...newSpaceKeys].every((k) => keys.has(k)),
    );
  }
  assert(
    'Arabic labels match the requested wording',
    ar.import.advancedSettings === 'إعدادات إضافية' &&
      ar.import.autoCategorize === 'الفرز التلقائي عند الاستيراد' &&
      ar.import.importInsideSpace === 'استيراد داخل هذه المساحة',
  );
  assert(
    'English labels match the requested wording',
    en.import.advancedSettings === 'Advanced settings' &&
      en.import.autoCategorize === 'Auto-categorize on import' &&
      en.import.importInsideSpace === 'Import inside this Space',
  );

  console.log(`\n${failures === 0 ? 'ALL PASSED ✅' : failures + ' FAILED ❌'}`);
  await db.close();
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error('Spaces suite crashed:', err);
  process.exit(1);
});
