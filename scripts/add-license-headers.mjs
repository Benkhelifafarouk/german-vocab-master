/**
 * Adds the proprietary header to the key source files of the project.
 *
 * Idempotent: files that already carry the header are left untouched.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const ROOT = process.argv[2] ? path.resolve(process.argv[2]) : process.cwd();

const TS_HEADER = `/**
 * Proprietary and Confidential
 * Copyright (c) 2026-2027 Farouk Benkhelifa. All rights reserved.
 */
`;

const JAVA_HEADER = `/*
 * Proprietary and Confidential
 * Copyright (c) 2026-2027 Farouk Benkhelifa. All rights reserved.
 */
`;

const TARGETS = [
  'src/lib/types.ts',
  'src/lib/spaces.ts',
  'src/lib/decks.ts',
  'src/db/database.ts',
  'src/db/repositories.ts',
  'src/db/backup.ts',
  'src/parsing/pipeline.ts',
  'src/parsing/extract.ts',
  'src/parsing/merge.ts',
  'src/srs/scheduler.ts',
  'src/srs/sm2.ts',
  'src/features/quiz/session.ts',
  'src/i18n/index.ts',
  'src/i18n/locales/en.ts',
  'src/i18n/locales/de.ts',
  'src/i18n/locales/ar.ts',
  'src/i18n/locales/fr.ts',
  'src/app/App.tsx',
  'src/app/nav.tsx',
  'src/app/store.ts',
  'src/features/home/HomePage.tsx',
  'src/features/import/ImportPage.tsx',
  'src/features/decks/DeckListPage.tsx',
  'src/features/decks/SpacesPage.tsx',
  'src/features/review/StudyPage.tsx',
  'android/app/src/main/java/com/benkhelifafarouk/vocabdeck/MainActivity.java',
];

const MARKER = 'Proprietary and Confidential';

let changed = 0;
for (const rel of TARGETS) {
  const file = path.join(ROOT, rel);
  let content;
  try {
    content = readFileSync(file, 'utf8');
  } catch {
    console.log('skip (missing)', rel);
    continue;
  }
  if (content.includes(MARKER)) {
    console.log('skip (already headed)', rel);
    continue;
  }
  const header = rel.endsWith('.java') ? JAVA_HEADER : TS_HEADER;
  writeFileSync(file, header + content, 'utf8');
  console.log('headed', rel);
  changed += 1;
}
console.log(`\n${changed} file(s) updated.`);
