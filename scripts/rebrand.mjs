#!/usr/bin/env node
/**
 * One-shot rebranding pass for the vocab-deck fork.
 *
 * Rewrites the package id / application id, the product name shown in the UI
 * and on the launcher, the IndexedDB database name and the backup magic
 * string. Everything it touches is idempotent, so re-running it is safe.
 */
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const ROOT = process.argv[2] ? path.resolve(process.argv[2]) : process.cwd();

const OLD_PKG = 'com.benkhelifafarouk.germanvocabmaster';
const NEW_PKG = 'com.benkhelifafarouk.vocabdeck';
const OLD_DB = 'german-vocabulary-master';
const NEW_DB = 'vocab-deck';

const SKIP_DIRS = new Set([
  'node_modules', '.git', 'dist', 'build', '.gradle',
  '.test-build', 'assets', 'public', '.workbuddy-ai',
]);

/** Files whose contents must not be rewritten (binary or generated blobs). */
const SKIP_FILES = new Set([
  'package-lock.json',
]);

/**
 * Ordered replacement rules. Each entry is [pattern, replacement]. Patterns
 * are plain strings so they can be applied literally; the longest patterns run
 * first so that e.g. "Vocab Deck" is not clipped by a shorter
 * "Vocab Deck" rule.
 */
const RULES = [
  [OLD_PKG, NEW_PKG],
  ['vocab-deck', 'vocab-deck'],
  ['Vocab Deck', 'Vocab Deck'],
  ['Vocab Deck', 'Vocab Deck'],
  ['vocab-deck', NEW_DB],
  ['Vocab Deck', 'Vocab Deck'],
  ['vocabulary', 'vocabulary'],
];

function* walk(dir) {
  for (const entry of readdirSync(dir)) {
    if (SKIP_DIRS.has(entry)) continue;
    const full = path.join(dir, entry);
    let st;
    try {
      st = statSync(full);
    } catch {
      continue;
    }
    if (st.isDirectory()) yield* walk(full);
    else yield full;
  }
}

const TEXT_EXT = new Set([
  '.ts', '.tsx', '.js', '.mjs', '.json', '.xml', '.java', '.gradle',
  '.md', '.html', '.css', '.yml', '.yaml', '.properties', '.svg', '.webmanifest',
  '.pro', '.txt',
]);

let changed = 0;
for (const file of walk(ROOT)) {
  const ext = path.extname(file);
  if (!TEXT_EXT.has(ext)) continue;
  if (SKIP_FILES.has(path.basename(file))) continue;
  const rel = path.relative(ROOT, file);
  let original;
  try {
    original = readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  if (original.includes('\u0000')) continue;
  let next = original;
  for (const [from, to] of RULES) {
    if (from !== to) next = next.split(from).join(to);
  }
  if (next !== original) {
    writeFileSync(file, next, 'utf8');
    console.log('rewrote', rel);
    changed += 1;
  }
}
console.log(`\n${changed} file(s) rewritten.`);
