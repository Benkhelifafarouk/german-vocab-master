/**
 * Data safety: full database export/import as JSON, plus a best-effort
 * automatic snapshot into localStorage that acts as a safety net for smaller
 * libraries. "Never lose vocabulary."
 */
import { Capacitor } from '@capacitor/core';
import { db } from './database';
import type { DatabaseBackup, Space, VocabularyEntry } from '@/lib/types';
import { dayKey } from '@/lib/utils';
import { mergeHints, normalizeHints } from '@/lib/hints';
import {
  DEFAULT_SPACES,
  ROOT_SPACE_ID,
  mergeSpaceLists,
  normalizeSpaceId,
  normalizeSpaces,
} from '@/lib/spaces';
import { ensureDefaultSpaces } from './repositories';

const BACKUP_VERSION = 2;
const LS_KEY = 'gvm:autobackup';
const LS_MAX_BYTES = 4_000_000;
const AUTO_BACKUP_LIMIT = 5000;

export async function exportBackup(): Promise<DatabaseBackup> {
  await ensureDefaultSpaces();
  const [vocabulary, reviewLogs, sessions, imports, settings, spaces] =
    await Promise.all([
      db.vocabulary.toArray(),
      db.reviewLogs.toArray(),
      db.sessions.toArray(),
      db.imports.toArray(),
      db.settings.get('app'),
      db.spaces.toArray(),
    ]);
  return {
    app: 'german-vocabulary-master',
    version: BACKUP_VERSION,
    exportedAt: Date.now(),
    vocabulary,
    reviewLogs,
    sessions,
    settings: settings ?? null,
    imports,
    spaces,
  };
}

export function backupToBlob(backup: DatabaseBackup): Blob {
  return new Blob([JSON.stringify(backup, null, 2)], {
    type: 'application/json',
  });
}

export async function downloadBackup(): Promise<void> {
  const backup = await exportBackup();
  const filename = `german-vocab-backup-${dayKey()}.json`;

  // Inside the Capacitor Android shell a blob-anchor download is a no-op, so
  // write the JSON to the cache and open the system share sheet instead — the
  // learner can save it to Files/Drive or send it to another device.
  if (Capacitor.isNativePlatform()) {
    try {
      const [{ Filesystem, Directory, Encoding }, { Share }] = await Promise.all([
        import('@capacitor/filesystem'),
        import('@capacitor/share'),
      ]);
      const written = await Filesystem.writeFile({
        path: filename,
        data: JSON.stringify(backup, null, 2),
        directory: Directory.Cache,
        encoding: Encoding.UTF8,
      });
      await Share.share({
        title: filename,
        text: 'German Vocab Master backup',
        url: written.uri,
        dialogTitle: 'Save or share backup',
      });
      return;
    } catch (err) {
      console.warn('Native backup export failed, using browser download', err);
    }
  }

  const url = URL.createObjectURL(backupToBlob(backup));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/**
 * Normalise one backup row: legacy rows without hints or a space stay valid
 * (hints are trimmed/compacted, missing spaces fall back to the root space).
 */
function normalizeBackupEntry(entry: VocabularyEntry): VocabularyEntry {
  return {
    ...entry,
    ...normalizeHints(entry.hint1, entry.hint2),
    spaceId: normalizeSpaceId(entry.spaceId),
  };
}

/** Spaces that must exist after restoring a backup (defaults always present). */
function resolvedBackupSpaces(backup: DatabaseBackup): Space[] {
  return mergeSpaceLists(DEFAULT_SPACES, normalizeSpaces(backup.spaces));
}

export function parseBackup(text: string): DatabaseBackup {
  const data = JSON.parse(text) as DatabaseBackup;
  if (data?.app !== 'german-vocabulary-master' || !Array.isArray(data.vocabulary)) {
    throw new Error('Not a valid German Vocabulary Master backup file.');
  }
  return {
    ...data,
    vocabulary: data.vocabulary.map(normalizeBackupEntry),
    spaces: normalizeSpaces(data.spaces),
  };
}

export interface ImportResult {
  added: number;
  skipped: number;
  mode: 'merge' | 'replace';
}

export async function importBackup(
  backup: DatabaseBackup,
  mode: 'merge' | 'replace',
): Promise<ImportResult> {
  let added = 0;
  let skipped = 0;

  await db.transaction(
    'rw',
    [
      db.vocabulary,
      db.reviewLogs,
      db.sessions,
      db.imports,
      db.settings,
      db.spaces,
    ],
    async () => {
      const backupSpaces = resolvedBackupSpaces(backup);
      const validSpaceIds = new Set(backupSpaces.map((s) => s.id));
      const normalizeForRestore = (entry: VocabularyEntry): VocabularyEntry => {
        const normalized = normalizeBackupEntry(entry);
        return validSpaceIds.has(normalizeSpaceId(normalized.spaceId))
          ? normalized
          : { ...normalized, spaceId: ROOT_SPACE_ID };
      };

      if (mode === 'replace') {
        await Promise.all([
          db.vocabulary.clear(),
          db.reviewLogs.clear(),
          db.sessions.clear(),
          db.imports.clear(),
          db.spaces.clear(),
        ]);
        await db.spaces.bulkPut(backupSpaces);
        const vocabulary = backup.vocabulary.map(normalizeForRestore);
        await db.vocabulary.bulkPut(vocabulary);
        await db.reviewLogs.bulkPut(backup.reviewLogs ?? []);
        await db.sessions.bulkPut(backup.sessions ?? []);
        await db.imports.bulkPut(backup.imports ?? []);
        added = vocabulary.length;
      } else {
        const existingSpaces = await db.spaces.toArray();
        const existingSpaceIds = new Set(existingSpaces.map((s) => s.id));
        const missingSpaces = backupSpaces.filter(
          (s) => !existingSpaceIds.has(s.id),
        );
        if (missingSpaces.length) await db.spaces.bulkPut(missingSpaces);
        const allSpaceIds = new Set([
          ...existingSpaceIds,
          ...backupSpaces.map((s) => s.id),
        ]);

        const existingEntries = await db.vocabulary.toArray();
        const existingByKey = new Map(
          existingEntries.map((e) => [e.normalized, e]),
        );
        const toAdd: VocabularyEntry[] = [];
        const toEnrich: VocabularyEntry[] = [];
        for (const raw of backup.vocabulary) {
          const entry = normalizeForRestore(raw);
          if (!allSpaceIds.has(normalizeSpaceId(entry.spaceId))) {
            entry.spaceId = ROOT_SPACE_ID;
          }
          const ex = existingByKey.get(entry.normalized);
          if (ex) {
            skipped += 1;
            // Preserve the user's existing hints; only fill slots the local
            // word is missing from the backup row.
            const hints = mergeHints(ex, entry);
            if (hints.hint1 !== ex.hint1 || hints.hint2 !== ex.hint2) {
              toEnrich.push({ ...ex, ...hints });
            }
          } else {
            existingByKey.set(entry.normalized, entry);
            toAdd.push(entry);
          }
        }
        if (toAdd.length) await db.vocabulary.bulkPut(toAdd);
        if (toEnrich.length) await db.vocabulary.bulkPut(toEnrich);
        added = toAdd.length;
      }
      // A merge keeps the current app preferences; only a full replace adopts
      // the settings stored inside the backup.
      if (mode === 'replace' && backup.settings) {
        await db.settings.put(backup.settings);
      }
    },
  );

  return { added, skipped, mode };
}

export interface AutoBackupInfo {
  exportedAt: number;
  count: number;
}

/** Silently persist a snapshot to localStorage when the library is small. */
export async function autoBackup(): Promise<void> {
  try {
    const count = await db.vocabulary.count();
    if (count === 0 || count > AUTO_BACKUP_LIMIT) return;
    const backup = await exportBackup();
    const json = JSON.stringify(backup);
    if (json.length <= LS_MAX_BYTES) localStorage.setItem(LS_KEY, json);
  } catch {
    /* storage may be full or unavailable — non-fatal */
  }
}

export function getAutoBackupInfo(): AutoBackupInfo | null {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as DatabaseBackup;
    return { exportedAt: data.exportedAt, count: data.vocabulary.length };
  } catch {
    return null;
  }
}

export async function restoreAutoBackup(): Promise<ImportResult | null> {
  const raw = localStorage.getItem(LS_KEY);
  if (!raw) return null;
  return importBackup(parseBackup(raw), 'replace');
}
