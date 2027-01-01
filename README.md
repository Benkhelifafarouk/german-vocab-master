# Vocab Deck

[![Deploy](https://github.com/Benkhelifafarouk/vocab-deck/actions/workflows/deploy.yml/badge.svg)](https://github.com/Benkhelifafarouk/vocab-deck/actions/workflows/deploy.yml)
[![Android APK](https://github.com/Benkhelifafarouk/vocab-deck/actions/workflows/android-release.yml/badge.svg)](https://github.com/Benkhelifafarouk/vocab-deck/actions/workflows/android-release.yml)
**Live app:** https://benkhelifafarouk.github.io/vocab-deck/
**Android APK:** https://github.com/Benkhelifafarouk/vocab-deck/releases/latest
**Repository:** https://github.com/Benkhelifafarouk/vocab-deck

An **offline-first Progressive Web App** for permanently remembering vocabulary.
Import messy word lists from ChatGPT (TXT / Markdown / CSV / paste) and the app
extracts, organises and schedules every word for review — the memory science of
Anki with the simplicity of a single-purpose app.

Organise your words in a strict two-level hierarchy: **Space → Deck**. Every
import creates one deck named after the file it came from
(`Verben_B1.txt` → *Verben B1*), and every word belongs to exactly one deck.

> Not a dictionary. Not a note app. A memory system.

📖 **[USER-GUIDE.md](./USER-GUIDE.md)** — how to use the app day to day
🚀 **[PUSH.md](./PUSH.md)** — publish it to your own GitHub Pages URL

---

## Features

| | |
| --- | --- |
| **Import** | TXT · Markdown · CSV · copy-paste, including full ChatGPT conversation exports |
| **Extraction** | Word, article, plural, verb forms, Arabic + English meanings, examples — chat noise ignored |
| **Never loses words** | Ambiguous lines go to a *Needs review* bucket instead of being dropped |
| **Deduplication** | Re-importing merges and enriches; it never creates duplicates |
| **Spaces** | Root `base` space with sub-spaces (`verbs`, `economics`), create new spaces, import inside a chosen space, filter/review by space |
| **Flashcard Decks** | Every space holds decks; each `.txt` import creates one deck named after the file (`Verben_B1.txt` → *Verben B1*). Rename, delete, reorder. **Flashcards** and **Quiz** buttons are scoped to the deck |
| **No auto-splitting** | One file always means exactly one deck — the app never re-chunks or splits your list behind your back |
| **Auto-sort toggle** | *Advanced settings → Auto-categorize on import* (keyword rules, not 100% accurate — uncertain/unmatched words go to *Needs review* for manual sorting) |
| **Categories** | 30 topics assignable automatically, editable per word — in the import preview and later |
| **Spaced repetition** | SM-2 with Anki-style learning steps; forgotten words get top priority |
| **Today's Review** | One tap, no configuration |
| **Quiz modes** | Active recall · flashcards · typing · multiple choice · mixed |
| **Directions** | DE→AR · AR→DE · DE→EN · EN→DE |
| **Word pools** | Due · New · Wrong words · Favorites · Recent · Random · All |
| **Memory helper** | Compound splitting, gender rules, false friends, separable verbs, opposites |
| **Two hints** | Save up to 2 personal hints per word; hidden during review, revealed one at a time |
| **Search** | Instant, across German / English / Arabic / category |
| **Statistics** | Totals, streak, accuracy, retention, 14-day history |
| **Favorites** | Star any word; practise favourites as their own pool |
| **Offline PWA** | Installable, fully functional with no connection |
| **Android app** | Capacitor 7 wrapper → installable APK published on GitHub Releases |
| **Backup** | JSON export / import + automatic local snapshots — hints and spaces included, backward-compatible with older backups |
| **Languages** | English · Deutsch · العربية (RTL) · Français |
| **Responsive** | Phone tab bar; desktop navigation rail and multi-column layouts |

---

## Quick start

```bash
npm install
npm run dev          # http://localhost:5173
```

Requires **Node 20+**.

### All commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Dev server with hot reload |
| `npm run build` | Production PWA → `dist/` |
| `npm run preview` | Serve the production build locally |
| `npm run typecheck` | Strict TypeScript check |
| `npm test` | Run every test suite |
| `npm test -- e2e` | Run only suites matching "e2e" |
| `npm run build:single` | One self-contained HTML file (easy sharing) |
| `npm run mobile:sync` | Build web app and sync assets into `android/` |
| `npm run mobile:apk` | Build the Android release APK (needs JDK 21 + Android SDK 35) |
| `npm run mobile:assets` | Regenerate the mobile logo and legacy launcher icons |

---

## Deployment

`dist/` is a static site. Every asset path, the service-worker scope and the
manifest are **relative**, and routing uses `HashRouter`, so it works from the
GitHub Pages sub-path
([`/vocab-deck/`](https://benkhelifafarouk.github.io/vocab-deck/))
as well as from a domain root — no configuration needed.

### GitHub Pages (CI included)

The live site is deployed to
**https://benkhelifafarouk.github.io/vocab-deck/** by
`.github/workflows/deploy.yml`, which runs install → typecheck → **tests** →
build → publish on every push to `main`. See **[PUSH.md](./PUSH.md)** for the
deploy flow.

### Cloudflare Pages / Netlify

Build command `npm run build`, output directory `dist`.

### Vercel

Framework preset “Vite”. No extra configuration.

> **HTTPS is required** for installation and offline mode. Over plain HTTP or
> `file://` the app still runs, but the browser will not register the service
> worker or offer to install it.

---

## Android app (Capacitor)

The same React/Vite app is packaged as a native Android application with
**Capacitor 7**. All web assets are bundled inside the APK, so vocabulary,
SM-2 review, quizzes, memory helper, two-hint recall, spaces, RTL languages, and JSON
backup/restore work **fully offline**.

- **App name:** Vocab Deck
- **Package ID:** `com.benkhelifafarouk.vocabdeck`
- **Min / target SDK:** API 23 (Android 6.0) → API 35 (Android 15)
- **Web dir:** `dist/` (synced into `android/app/src/main/assets/public`)

### Download

Grab the latest installable APK from
**[GitHub Releases](https://github.com/Benkhelifafarouk/vocab-deck/releases/latest)**
(`vocab-deck-v0.1.0-mvp.apk`). On your phone, allow installation from
unknown sources when prompted, then open the app.

### Build locally

Requires **JDK 21** and the **Android SDK** with platform 35 and build-tools
35.0.0 (`ANDROID_HOME` / `ANDROID_SDK_ROOT` set).

```bash
npm install
npm run mobile:apk        # build web → cap sync android → gradlew assembleRelease
# APK: android/app/build/outputs/apk/release/app-release.apk
```

### CI & releases

`.github/workflows/android-release.yml` builds the APK on every `v*` tag and on
manual **workflow_dispatch**, then publishes a GitHub Release with the APK and
its SHA-256 checksum attached.

```bash
git tag v1.2.0
git push origin v1.2.0
```

Or run the workflow manually from the **Actions** tab and supply a tag (for
example `v1.2.0`); the tag is created if it does not exist yet.

### Signing

By default CI signs the release APK with the Android debug key so it is
immediately installable for sideloading. For a production/Play-ready signature,
add these repository secrets and the workflow will use them automatically:

| Secret | Purpose |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | Base64-encoded `.keystore` / `.jks` file |
| `ANDROID_KEYSTORE_PASSWORD` | Keystore password |
| `ANDROID_KEY_ALIAS` | Key alias |
| `ANDROID_KEY_PASSWORD` | Key password |

```bash
base64 -w0 my-release.keystore > keystore.b64   # paste into ANDROID_KEYSTORE_BASE64
```

### Native niceties

- Hardware **Back** follows in-app history and exits from the home screen.
- Backup export opens the Android **share sheet** (save to Files/Drive or send
  to another device); import uses the system file picker.
- Adaptive launcher icon, splash screen and app theme use the brand indigo
  palette.

---

## Architecture

| Layer | Choice | Why |
| --- | --- | --- |
| UI | React 18 + Vite + TypeScript (strict) | Fast builds, no `any` |
| Styling | Tailwind CSS + shadcn/ui (Radix + CVA) | Logical properties give RTL for free |
| Storage | Dexie over IndexedDB | Handles 100k+ rows; reactive via `useLiveQuery` |
| State | Zustand (ephemeral only) | IndexedDB is the single source of truth |
| Scheduling | Custom SM-2 engine | Pure functions, fully unit-tested |
| i18n | i18next | Four languages, RTL-aware |
| PWA | vite-plugin-pwa (Workbox) | Precaching + installability |
| Mobile | Capacitor 7 (Android) | Wraps the same `dist/` build into an offline APK |

```
src/
  app/         router, responsive shell, navigation, settings store
  components/  ui/ (shadcn-style primitives), shared/
  features/    home · decks · review · quiz · import · vocabulary · statistics · settings
  db/          Dexie schema, repositories, backup
  srs/         SM-2 engine + study-queue scheduler
  parsing/     parsers, extractor, ChatGPT tables, categoriser, dedup/merge
  memory/      gender rules, compounds, antonyms, pitfalls, orchestrator
  i18n/        de · ar · en · fr
  lib/         types, utils, stats, tts, categories, hints, spaces, decks
  styles/      design tokens + globals
scripts/       test suites, the test runner and mobile asset/APK helpers
test-fixtures/ real ChatGPT exports used by the tests
android/       Capacitor Android project (Gradle wrapper, icons, splash)
capacitor.config.ts  app id, name and web directory for the native shell
```

### Data model

**Space → Deck → word.** `spaces` (indexed on `id`, `name`, `parentId`) ·
`decks` (indexed on `id`, `spaceId`, `order`) · `vocabulary` (indexed on
`normalized`, `category`, `spaceId`, **`deckId`**, `dueDate`, `memoryLevel`,
`importedDate`, `wrongCount`) · `reviewLogs` · `sessions` · `settings` ·
`imports`.

Every vocabulary row carries **both** a `spaceId` and a `deckId`. The Flashcards
and Quiz read paths query `vocabulary.where('deckId').equals(deckId)`, so a deck
can never surface a word from a sibling deck — that guarantee is covered by the
`decks-smoke.ts` suite.

Backups round-trip all seven tables. Older backups without `spaces`/`spaceId`/
`decks`/`deckId` still restore (words land in the root space and the root deck).
The Dexie v1 → v2 migration adds the `spaces` table and assigns existing rows
to the root `base` space in place; the v2 → v3 migration adds the `decks` table
and a `deckId` index, assigning existing rows to the root deck — preserving
every word, hint and SRS value.

### Spaced repetition

Each card carries an ease factor (2.5 start, 1.3 floor), interval, reps and
lapses. New cards pass through 1-minute and 10-minute learning steps before
graduating to day-scale intervals. Forgetting a graduated card records a lapse,
lowers its ease, and sends it back to the front of the queue. The daily queue is
ordered: lapsed → most overdue → new (capped by your daily limits).

---

## Testing

```bash
npm test
```

Eight suites, no test framework — just esbuild + Node:

| Suite | Covers |
| --- | --- |
| `smoke.ts` | Extractor + SM-2, asserted against **real ChatGPT exports** |
| `quiz-smoke.ts` | Answer grading, directions, distractor generation |
| `memory-smoke.ts` | Gender rules, compounds, antonyms, pitfalls, performance |
| `e2e-smoke.ts` | Full journey against a **real IndexedDB**: import → merge → review → SRS → quiz → search → stats → backup/restore |
| `hints-smoke.ts` | Two-hint sanitising, progressive reveal, merge/backup compatibility, locale parity |
| `spaces-smoke.ts` | Space hierarchy, v1 → v2 migration, space-scoped import, auto-sort toggle + Needs review routing, manual category review, backup/restore with spaces, unchanged hints |
| `decks-smoke.ts` | **Two-deck isolation inside one space**, strict `deckId` scoping for Flashcards/Quiz, **zero auto-splitting**, deck CRUD + rename/delete/reorder, backup/restore with decks, v2 → v3 migration, ar/en/de/fr locale parity |
| `ui-smoke.ts` | Renders the **real React app** in jsdom: all four languages, RTL, responsive shell, hint reveal, import advanced settings + new-space import, vocabulary filtering by space/category, graceful failure when storage is blocked |

The two fixtures in `test-fixtures/` are genuine ChatGPT conversation exports,
so parser changes are validated against real-world input rather than idealised
samples.

---

## Privacy

Everything stays on your device. There is no account, no server, no analytics
and no network request after the page loads. Your vocabulary lives in your
browser's IndexedDB, and the only way data leaves is when *you* export a backup.

---

## Licence

**Proprietary and Confidential.**
Copyright (c) 2026-2027 Farouk Benkhelifa. All rights reserved.

This repository is private and closed-source. See **[LICENSE](./LICENSE)**.
