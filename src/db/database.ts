import Dexie, { type Table } from 'dexie';
import type {
  ImportRecord,
  ReviewLog,
  Settings,
  Space,
  StudySession,
  VocabularyEntry,
} from '@/lib/types';
import { DEFAULT_SPACES, ROOT_SPACE_ID } from '@/lib/spaces';

/**
 * IndexedDB schema (via Dexie). Only valid IndexedDB key paths are indexed —
 * booleans (favorite / mastered) are filtered in memory instead. `normalized`
 * powers both dedup and prefix search; `dueDate` + `memoryLevel` power the
 * study queue; `wrongCount` powers the "wrong words" pool.
 *
 * v2 adds the `spaces` table and a `spaceId` index on vocabulary. Existing
 * rows are migrated in place (assigned to the root `base` space) so user data
 * and hints are preserved.
 */
export class VocabDB extends Dexie {
  vocabulary!: Table<VocabularyEntry, string>;
  reviewLogs!: Table<ReviewLog, string>;
  sessions!: Table<StudySession, string>;
  settings!: Table<Settings, string>;
  imports!: Table<ImportRecord, string>;
  spaces!: Table<Space, string>;

  constructor() {
    super('german-vocabulary-master');
    this.version(1).stores({
      vocabulary:
        'id, normalized, category, dueDate, memoryLevel, importedDate, wrongCount, lastReviewDate',
      reviewLogs: 'id, vocabId, ts',
      sessions: 'id, date',
      settings: 'id',
      imports: 'id, date',
    });

    this.version(2)
      .stores({
        vocabulary:
          'id, normalized, category, spaceId, dueDate, memoryLevel, importedDate, wrongCount, lastReviewDate',
        reviewLogs: 'id, vocabId, ts',
        sessions: 'id, date',
        settings: 'id',
        imports: 'id, date',
        spaces: 'id, parentId',
      })
      .upgrade(async (tx) => {
        // Seed the default hierarchy if it is missing.
        const spaces = tx.table('spaces');
        for (const space of DEFAULT_SPACES) {
          if (!(await spaces.get(space.id))) await spaces.put(space);
        }
        // Assign legacy words to the root space without touching anything else.
        await tx
          .table('vocabulary')
          .toCollection()
          .modify((entry: VocabularyEntry) => {
            if (!entry.spaceId) entry.spaceId = ROOT_SPACE_ID;
          });
      });

    // Fresh databases skip the upgrade path, so seed defaults on creation too.
    this.on('populate', (tx) => {
      const spaces = tx.table('spaces');
      return Promise.all(
        DEFAULT_SPACES.map(async (space) => {
          if (!(await spaces.get(space.id))) await spaces.add(space);
        }),
      );
    });
  }
}

export const db = new VocabDB();
