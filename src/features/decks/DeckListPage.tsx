/**
 * Proprietary and Confidential
 * Copyright (c) 2026-2027 Farouk Benkhelifa. All rights reserved.
 */
import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import {
  ArrowDown,
  ArrowUp,
  Layers,
  PencilLine,
  Plus,
  SquareStack,
  Trash2,
  Zap,
} from 'lucide-react';
import type { Deck } from '@/lib/types';
import { db } from '@/db/database';
import {
  createDeck,
  deleteDeck,
  getDeckSummaries,
  moveDeck,
  renameDeck,
} from '@/db/repositories';
import { BUILTIN_SPACE_IDS, ROOT_SPACE_ID } from '@/lib/spaces';
import { MAX_DECK_NAME_LENGTH, normalizeDeckName } from '@/lib/decks';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/empty-state';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

/**
 * Deck list for one Space.
 *
 * This is the second level of the hierarchy: a Space owns Decks, and each Deck
 * owns a set of words. Every deck row offers the primary *Flashcards* button
 * plus a deck-scoped *Quiz* button — both scoped to this deck only.
 */
export function DeckListPage() {
  const { spaceId } = useParams<{ spaceId: string }>();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const targetSpace = spaceId ?? ROOT_SPACE_ID;

  const space = useLiveQuery(
    () => db.spaces.get(targetSpace),
    [targetSpace],
  );
  const summaries = useLiveQuery(
    () => getDeckSummaries(targetSpace),
    [targetSpace],
  );
  const decks: Deck[] = summaries?.map((s) => s.deck) ?? [];

  const [newDeckName, setNewDeckName] = useState('');
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState<Deck | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [deleting, setDeleting] = useState<Deck | null>(null);

  useEffect(() => {
    setNewDeckName('');
  }, [targetSpace]);

  const spaceName = space
    ? BUILTIN_SPACE_IDS.has(space.id)
      ? t(`spaces.${space.id}`)
      : space.name
    : t('spaces.base');

  async function handleCreate() {
    const clean = normalizeDeckName(newDeckName);
    if (!clean || creating) return;
    setCreating(true);
    try {
      await createDeck(clean, targetSpace);
      setNewDeckName('');
    } finally {
      setCreating(false);
    }
  }

  async function handleRename() {
    if (!renaming) return;
    const clean = normalizeDeckName(renameValue);
    if (!clean) return;
    await renameDeck(renaming.id, clean);
    setRenaming(null);
  }

  async function handleDelete() {
    if (!deleting) return;
    await deleteDeck(deleting.id);
    setDeleting(null);
  }

  async function handleMove(deckId: string, delta: number) {
    await moveDeck(deckId, delta);
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title={spaceName}
        subtitle={t('decks.subtitle', { space: spaceName })}
        onBack={() => navigate('/decks')}
      />

      <section className="space-y-2">
        <h2 className="px-1 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          {t('decks.listTitle')}
        </h2>

        {decks.length === 0 ? (
          <EmptyState
            icon={Layers}
            title={t('decks.emptyTitle')}
            description={t('decks.emptyDesc')}
            action={
              <Button onClick={() => navigate('/import', { state: { spaceId: targetSpace } })}>
                <Plus />
                {t('decks.emptyCta')}
              </Button>
            }
          />
        ) : (
          <div className="space-y-2">
            {decks.map((deck, index) => {
              const count =
                summaries?.find((s) => s.deck.id === deck.id)?.count ?? 0;
              return (
                <Card key={deck.id} className="p-3">
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold">{deck.name}</p>
                      <p className="text-sm text-muted-foreground">
                        {t('decks.wordCount', { count })}
                      </p>
                    </div>
                    <Badge variant="secondary" className="shrink-0">
                      {t('decks.countLabel', { count })}
                    </Badge>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      className="flex-1"
                      onClick={() =>
                        navigate(`/study/deck/${deck.id}`, {
                          state: { mode: 'flashcard' },
                        })
                      }
                    >
                      <SquareStack />
                      {t('decks.flashcards')}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="flex-1"
                      onClick={() =>
                        navigate(`/study/deck/${deck.id}`, {
                          state: { mode: 'quiz' },
                        })
                      }
                    >
                      <Zap />
                      {t('decks.quiz')}
                    </Button>
                  </div>

                  <div className="mt-2 flex items-center justify-end gap-1">
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-8"
                      disabled={index === 0}
                      onClick={() => void handleMove(deck.id, -1)}
                      aria-label={t('decks.moveUp')}
                    >
                      <ArrowUp className="size-4" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-8"
                      disabled={index === decks.length - 1}
                      onClick={() => void handleMove(deck.id, 1)}
                      aria-label={t('decks.moveDown')}
                    >
                      <ArrowDown className="size-4" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-8"
                      onClick={() => {
                        setRenaming(deck);
                        setRenameValue(deck.name);
                      }}
                      aria-label={t('decks.rename')}
                    >
                      <PencilLine className="size-4" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-8 text-destructive"
                      onClick={() => setDeleting(deck)}
                      aria-label={t('decks.delete')}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </section>

      <section className="space-y-2">
        <h2 className="px-1 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          {t('decks.newDeck')}
        </h2>
        <Card className="space-y-3 p-4">
          <div className="space-y-1.5">
            <Label htmlFor="new-deck">{t('decks.deckNameLabel')}</Label>
            <Input
              id="new-deck"
              value={newDeckName}
              onChange={(e) => setNewDeckName(e.target.value)}
              placeholder={t('decks.newDeckPlaceholder')}
              maxLength={MAX_DECK_NAME_LENGTH}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleCreate();
                }
              }}
            />
          </div>
          <Button
            variant="outline"
            className="w-full"
            disabled={!normalizeDeckName(newDeckName) || creating}
            onClick={() => void handleCreate()}
          >
            <Plus />
            {t('decks.createDeck')}
          </Button>
        </Card>
      </section>

      <Dialog open={renaming !== null} onOpenChange={(open) => !open && setRenaming(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('decks.renameTitle')}</DialogTitle>
            <DialogDescription>{t('decks.renameDesc')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="rename-deck">{t('decks.deckNameLabel')}</Label>
            <Input
              id="rename-deck"
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              maxLength={MAX_DECK_NAME_LENGTH}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleRename();
                }
              }}
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRenaming(null)}>
              {t('common.cancel')}
            </Button>
            <Button
              disabled={!normalizeDeckName(renameValue)}
              onClick={() => void handleRename()}
            >
              {t('common.save')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={deleting !== null} onOpenChange={(open) => !open && setDeleting(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('decks.deleteTitle')}</DialogTitle>
            <DialogDescription>
              {t('decks.deleteDesc', { name: deleting?.name ?? '' })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleting(null)}>
              {t('common.cancel')}
            </Button>
            <Button variant="destructive" onClick={() => void handleDelete()}>
              {t('common.delete')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
