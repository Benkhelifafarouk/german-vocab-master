import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { FolderPlus, FolderTree, Library, Search, Star } from 'lucide-react';
import type { Space, VocabularyEntry } from '@/lib/types';
import {
  BUILTIN_SPACE_IDS,
  flattenSpaceTree,
  normalizeSpaceId,
} from '@/lib/spaces';
import { listSpaces, searchVocabulary, toggleFavorite } from '@/db/repositories';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/empty-state';
import { LevelBadge } from '@/components/shared/level-badge';
import { TtsButton } from '@/components/shared/tts-button';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { EditWordDialog } from './EditWordDialog';
import { buildMemoryContext, generateInsights } from '@/memory/mnemonic';
import { cn } from '@/lib/utils';

function WordRow({
  entry,
  onOpen,
  spaceName,
}: {
  entry: VocabularyEntry;
  onOpen: (e: VocabularyEntry) => void;
  spaceName?: string;
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onOpen(entry)}
      onKeyDown={(e) => e.key === 'Enter' && onOpen(entry)}
      className="flex cursor-pointer items-center gap-3 rounded-xl border border-transparent px-3 py-2.5 transition-colors hover:border-border hover:bg-card"
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          void toggleFavorite(entry.id);
        }}
        className="shrink-0 text-muted-foreground transition-colors hover:text-warning"
        aria-label="Favorite"
      >
        <Star
          className={cn(
            'size-5',
            entry.favorite && 'fill-warning text-warning',
          )}
        />
      </button>
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">
          {entry.article && (
            <span className="text-muted-foreground">{entry.article} </span>
          )}
          {entry.german}
        </p>
        <p className="truncate text-sm text-muted-foreground">
          {[entry.arabic, entry.english].filter(Boolean).join(' · ') || '—'}
        </p>
      </div>
      {spaceName && (
        <Badge variant="outline" className="hidden shrink-0 sm:inline-flex">
          {spaceName}
        </Badge>
      )}
      <TtsButton
        text={`${entry.article ? entry.article + ' ' : ''}${entry.german}`}
        className="size-9"
      />
      <LevelBadge level={entry.memoryLevel} />
    </div>
  );
}

export function VocabularyPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [spaceFilter, setSpaceFilter] = useState<string | null>(null);
  const [category, setCategory] = useState<string | null>(null);
  const [editing, setEditing] = useState<VocabularyEntry | null>(null);
  const [open, setOpen] = useState(false);

  const spaces = useLiveQuery(() => listSpaces(), []) ?? [];
  const flatSpaces = useMemo(() => flattenSpaceTree(spaces), [spaces]);

  useEffect(() => {
    const id = setTimeout(() => setDebounced(query), 180);
    return () => clearTimeout(id);
  }, [query]);

  const spaceIds = useMemo(
    () => (spaceFilter ? [spaceFilter] : undefined),
    [spaceFilter],
  );
  const results = useLiveQuery(
    () => searchVocabulary(debounced, 300, spaceIds),
    [debounced, spaceIds],
  );

  function labelForSpace(space: Space): string {
    return BUILTIN_SPACE_IDS.has(space.id)
      ? t(`spaces.${space.id}`)
      : space.name;
  }

  const spaceNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const space of spaces) {
      map.set(
        space.id,
        BUILTIN_SPACE_IDS.has(space.id)
          ? t(`spaces.${space.id}`)
          : space.name,
      );
    }
    return map;
    // `t` changes identity when the interface language changes.
  }, [spaces, t]);

  const categoriesPresent = useMemo(() => {
    const set = new Set<string>();
    (results ?? []).forEach((r) => set.add(r.category));
    return [...set].sort();
  }, [results]);

  const filtered = useMemo(
    () => (results ?? []).filter((r) => !category || r.category === category),
    [results, category],
  );

  // Built from the current result set so related-word suggestions stay relevant
  // without scanning the whole collection on every keystroke.
  const memoryCtx = useMemo(() => buildMemoryContext(results ?? []), [results]);
  const insights = useMemo(
    () => (editing ? generateInsights(editing, memoryCtx) : null),
    [editing, memoryCtx],
  );

  const openEntry = (e: VocabularyEntry) => {
    setEditing(e);
    setOpen(true);
  };

  if (results && results.length === 0 && !debounced && !spaceFilter) {
    return (
      <div>
        <PageHeader title={t('vocab.title')} onBack={() => navigate('/')} />
        <EmptyState
          icon={Library}
          title={t('vocab.empty')}
          description={t('vocab.emptyDesc')}
          action={
            <Button onClick={() => navigate('/import')}>
              {t('home.importCta')}
            </Button>
          }
        />
      </div>
    );
  }

  const selectedSpace = spaces.find((s) => s.id === spaceFilter);

  return (
    <div>
      <PageHeader
        title={t('vocab.title')}
        subtitle={t('vocab.resultCount', { count: filtered.length })}
        onBack={() => navigate('/')}
        right={
          spaceFilter ? (
            <Button
              size="sm"
              variant="outline"
              aria-label={t('vocab.importIntoSpace')}
              onClick={() =>
                navigate(`/import?space=${encodeURIComponent(spaceFilter)}`)
              }
            >
              <FolderPlus className="size-4" />
              <span className="hidden sm:inline">{t('vocab.importIntoSpace')}</span>
            </Button>
          ) : undefined
        }
      />

      <div className="relative mb-3">
        <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t('vocab.searchPlaceholder')}
          className="ps-10"
        />
      </div>

      {flatSpaces.length > 0 && (
        <div className="no-scrollbar mb-2 flex gap-2 overflow-x-auto pb-1">
          <FilterChip
            active={spaceFilter === null}
            label={t('spaces.all')}
            icon
            onClick={() => {
              setSpaceFilter(null);
              setCategory(null);
            }}
          />
          {flatSpaces.map(({ space, depth }) => (
            <FilterChip
              key={space.id}
              active={spaceFilter === space.id}
              label={`${depth > 0 ? '— '.repeat(depth) : ''}${labelForSpace(space)}`}
              onClick={() => {
                setSpaceFilter(space.id);
                setCategory(null);
              }}
            />
          ))}
        </div>
      )}

      {categoriesPresent.length > 1 && (
        <div className="no-scrollbar mb-3 flex gap-2 overflow-x-auto pb-1">
          <FilterChip
            active={category === null}
            label={t('vocab.filterAll')}
            onClick={() => setCategory(null)}
          />
          {categoriesPresent.map((c) => (
            <FilterChip
              key={c}
              active={category === c}
              label={t(`category.${c}`)}
              onClick={() => setCategory(c)}
            />
          ))}
        </div>
      )}

      {filtered.length === 0 ? (
        spaceFilter && !debounced ? (
          <EmptyState
            icon={FolderTree}
            title={t('vocab.spaceEmpty')}
            description={
              selectedSpace
                ? t('import.spaceHint', { space: labelForSpace(selectedSpace) })
                : undefined
            }
            action={
              <Button
                onClick={() =>
                  navigate(`/import?space=${encodeURIComponent(spaceFilter)}`)
                }
              >
                <FolderPlus className="size-4" />
                {t('vocab.importIntoSpace')}
              </Button>
            }
          />
        ) : (
          <p className="py-12 text-center text-sm text-muted-foreground">
            {t('vocab.noResults', { query: debounced })}
          </p>
        )
      ) : (
        <div className="space-y-1 lg:grid lg:grid-cols-2 lg:gap-x-4 lg:space-y-0">
          {filtered.map((e) => (
            <WordRow
              key={e.id}
              entry={e}
              onOpen={openEntry}
              spaceName={
                spaceFilter === null
                  ? spaceNames.get(normalizeSpaceId(e.spaceId))
                  : undefined
              }
            />
          ))}
        </div>
      )}

      <EditWordDialog
        entry={editing}
        open={open}
        onOpenChange={setOpen}
        insights={insights}
      />
    </div>
  );
}

function FilterChip({
  active,
  label,
  onClick,
  icon,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
  icon?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-3.5 py-1.5 text-sm font-medium transition-colors',
        active
          ? 'bg-primary text-primary-foreground'
          : 'bg-secondary text-secondary-foreground hover:bg-secondary/70',
      )}
    >
      {icon && <FolderTree className="size-3.5" />}
      {label}
    </button>
  );
}
