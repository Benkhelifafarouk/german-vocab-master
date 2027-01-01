/**
 * Proprietary and Confidential
 * Copyright (c) 2026-2027 Farouk Benkhelifa. All rights reserved.
 */
/**
 * Space/group helpers.
 *
 * Vocabulary is organized into a root space (`base`) with sub-spaces such as
 * `verbs` and `economics`. Users can create additional spaces under the root.
 * All helpers here are pure so they can be unit-tested and reused by the
 * import pipeline, the backup layer and the UI.
 */
import type { Space } from './types';

export const ROOT_SPACE_ID = 'base';
export const MAX_SPACE_NAME_LENGTH = 40;

/** Spaces seeded for every library (and restored for legacy backups). */
export const DEFAULT_SPACES: Space[] = [
  { id: 'base', name: 'Base', parentId: null, createdAt: 0 },
  { id: 'verbs', name: 'Verbs', parentId: 'base', createdAt: 1 },
  { id: 'economics', name: 'Economics', parentId: 'base', createdAt: 2 },
];

/** Built-in space ids whose labels come from i18n (`spaces.<id>`). */
export const BUILTIN_SPACE_IDS: ReadonlySet<string> = new Set(
  DEFAULT_SPACES.map((s) => s.id),
);

/** Normalise a stored/imported space id; blank values fall back to root. */
export function normalizeSpaceId(value: unknown): string {
  if (typeof value !== 'string') return ROOT_SPACE_ID;
  const trimmed = value.trim();
  return trimmed || ROOT_SPACE_ID;
}

/** Trim, collapse whitespace and cap the length of a user-entered space name. */
export function normalizeSpaceName(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, MAX_SPACE_NAME_LENGTH);
}

/** URL/id-safe slug for a space name (ASCII, lowercase, hyphenated). */
export function slugifySpaceId(name: string): string {
  const slug = name
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
    .replace(/-+$/g, '');
  return slug || 'space';
}

/** Generate a unique space id from a name, suffixing `-2`, `-3`, … on clash. */
export function uniqueSpaceId(name: string, existingIds: Iterable<string>): string {
  const taken = new Set(existingIds);
  const base = slugifySpaceId(name);
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

export interface FlatSpace {
  space: Space;
  depth: number;
}

/**
 * Flatten the space tree in depth-first order (roots first, children after
 * their parent). Orphans whose parent is missing are still shown at depth 0 so
 * no data becomes unreachable.
 */
export function flattenSpaceTree(spaces: Space[]): FlatSpace[] {
  const children = new Map<string | null, Space[]>();
  for (const s of spaces) {
    const key = s.parentId ?? null;
    if (!children.has(key)) children.set(key, []);
    children.get(key)!.push(s);
  }
  for (const list of children.values()) {
    list.sort(
      (a, b) => a.createdAt - b.createdAt || a.name.localeCompare(b.name),
    );
  }
  const out: FlatSpace[] = [];
  const seen = new Set<string>();
  const walk = (parentId: string | null, depth: number) => {
    for (const s of children.get(parentId) ?? []) {
      if (seen.has(s.id)) continue;
      seen.add(s.id);
      out.push({ space: s, depth });
      walk(s.id, depth + 1);
    }
  };
  walk(null, 0);
  for (const s of spaces) {
    if (!seen.has(s.id)) {
      seen.add(s.id);
      out.push({ space: s, depth: 0 });
    }
  }
  return out;
}

/** Ids of a space and all of its descendants. */
export function descendantSpaceIds(spaces: Space[], id: string): string[] {
  const out = [id];
  const seen = new Set(out);
  let changed = true;
  while (changed) {
    changed = false;
    for (const s of spaces) {
      if (s.parentId && seen.has(s.parentId) && !seen.has(s.id)) {
        seen.add(s.id);
        out.push(s.id);
        changed = true;
      }
    }
  }
  return out;
}

/**
 * Sanitise a list of spaces (e.g. from a backup): drop malformed/duplicate
 * ids, normalise names, and treat self-parenting as a root space.
 */
export function normalizeSpaces(input: unknown): Space[] {
  if (!Array.isArray(input)) return [];
  const out: Space[] = [];
  const seen = new Set<string>();
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Partial<Space>;
    const id = typeof r.id === 'string' ? r.id.trim() : '';
    if (!id || seen.has(id)) continue;
    const name = normalizeSpaceName(r.name) || id;
    const rawParent =
      typeof r.parentId === 'string' && r.parentId.trim()
        ? r.parentId.trim()
        : null;
    seen.add(id);
    out.push({
      id,
      name,
      parentId: rawParent === id ? null : rawParent,
      createdAt:
        typeof r.createdAt === 'number' && Number.isFinite(r.createdAt)
          ? r.createdAt
          : Date.now(),
    });
  }
  return out;
}

/**
 * Merge several space lists, keeping the first occurrence of each id. Missing
 * parents are re-attached to the root space so the hierarchy stays connected.
 */
export function mergeSpaceLists(...lists: Space[][]): Space[] {
  const map = new Map<string, Space>();
  for (const list of lists) {
    for (const space of list) {
      if (space?.id && !map.has(space.id)) map.set(space.id, space);
    }
  }
  const ids = new Set(map.keys());
  const out: Space[] = [];
  for (const space of map.values()) {
    const parentId =
      space.parentId && ids.has(space.parentId) && space.parentId !== space.id
        ? space.parentId
        : space.id === ROOT_SPACE_ID
          ? null
          : ROOT_SPACE_ID;
    out.push({ ...space, parentId: space.id === ROOT_SPACE_ID ? null : parentId });
  }
  return out;
}
