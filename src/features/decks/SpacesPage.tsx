/**
 * Proprietary and Confidential
 * Copyright (c) 2026-2027 Farouk Benkhelifa. All rights reserved.
 */
import { useNavigate } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { ChevronRight, FolderTree, Layers } from 'lucide-react';
import { db } from '@/db/database';
import { listDecksInSpace } from '@/db/repositories';
import { BUILTIN_SPACE_IDS } from '@/lib/spaces';
import { PageHeader } from '@/components/shared/page-header';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';

/**
 * Top level of the hierarchy: the list of Spaces. Tapping a Space opens its
 * Decks, where each deck can be studied on its own.
 */
export function SpacesPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const spaces = useLiveQuery(
    () => db.spaces.toArray(),
    [],
    undefined,
  );

  const ordered = [...(spaces ?? [])].sort(
    (a, b) => a.createdAt - b.createdAt || a.name.localeCompare(b.name),
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('decks.spacesTitle')}
        subtitle={t('decks.spacesSubtitle')}
      />

      <div className="space-y-2">
        {ordered.map((space) => {
          const label = BUILTIN_SPACE_IDS.has(space.id)
            ? t(`spaces.${space.id}`)
            : space.name;
          return (
            <DeckCountRow
              key={space.id}
              spaceId={space.id}
              label={label}
              onOpen={() => navigate(`/decks/${space.id}`)}
            />
          );
        })}
      </div>
    </div>
  );
}

function DeckCountRow({
  spaceId,
  label,
  onOpen,
}: {
  spaceId: string;
  label: string;
  onOpen: () => void;
}) {
  const { t } = useTranslation();
  const decks = useLiveQuery(
    () => listDecksInSpace(spaceId),
    [spaceId],
    [],
  );

  return (
    <Card
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onOpen();
        }
      }}
      className="flex cursor-pointer items-center gap-3 p-4 transition-colors hover:border-primary/40"
    >
      <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
        <FolderTree className="size-5" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{label}</span>
        <span className="block text-sm text-muted-foreground">
          {t('decks.deckCount', { count: decks.length })}
        </span>
      </span>
      {decks.length > 0 && (
        <Badge variant="secondary" className="shrink-0">
          <Layers className="size-3" />
          {decks.length}
        </Badge>
      )}
      <ChevronRight className="size-5 shrink-0 text-muted-foreground rtl:rotate-180" />
    </Card>
  );
}
