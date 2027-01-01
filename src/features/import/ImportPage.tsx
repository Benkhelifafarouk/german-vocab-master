/**
 * Proprietary and Confidential
 * Copyright (c) 2026-2027 Farouk Benkhelifa. All rights reserved.
 */
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import {
  Check,
  FileText,
  FolderTree,
  Layers,
  Loader2,
  Plus,
  Settings2,
  Sparkles,
  Upload,
} from 'lucide-react';
import type { ImportPreview, ParsedCandidate, Space } from '@/lib/types';
import { CATEGORIES } from '@/lib/categories';
import {
  BUILTIN_SPACE_IDS,
  DEFAULT_SPACES,
  ROOT_SPACE_ID,
  flattenSpaceTree,
  normalizeSpaceName,
} from '@/lib/spaces';
import { deckNameFromFilename } from '@/lib/decks';
import { db } from '@/db/database';
import { buildPreview, detectSourceName } from '@/parsing/pipeline';
import {
  commitImport,
  createDeck,
  createSpace,
  ensureDeckForFile,
  listDecksInSpace,
  listSpaces,
} from '@/db/repositories';
import { autoBackup } from '@/db/backup';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { NativeSelect } from '@/components/ui/select-native';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { EmptyState } from '@/components/shared/empty-state';

type Step = 'input' | 'preview' | 'done';
type EditableBucket = 'fresh' | 'needsReview';

function SpaceSelect({
  spaces,
  value,
  onChange,
  labelForSpace,
  id,
  className,
  ariaLabel,
}: {
  spaces: Space[];
  value: string;
  onChange: (id: string) => void;
  labelForSpace: (space: Space) => string;
  id?: string;
  className?: string;
  ariaLabel?: string;
}) {
  const flat = spaces.length
    ? flattenSpaceTree(spaces)
    : [{ space: DEFAULT_SPACES[0], depth: 0 }];
  return (
    <NativeSelect
      id={id}
      aria-label={ariaLabel}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={className}
    >
      {flat.map(({ space, depth }) => (
        <option key={space.id} value={space.id}>
          {`${depth > 0 ? '— '.repeat(depth) : ''}${labelForSpace(space)}`}
        </option>
      ))}
    </NativeSelect>
  );
}

function CandidateRow({
  c,
  muted,
  onCategoryChange,
}: {
  c: ParsedCandidate;
  muted?: boolean;
  onCategoryChange?: (category: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center justify-between gap-3 border-b border-border/60 py-2 last:border-0">
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">
          {c.article && <span className="text-muted-foreground">{c.article} </span>}
          {c.german}
        </p>
        <p className="truncate text-sm text-muted-foreground">
          {[c.arabic, c.english].filter(Boolean).join(' · ') || '—'}
        </p>
      </div>
      {onCategoryChange ? (
        <div className="w-36 shrink-0">
          <NativeSelect
            aria-label={`${t('import.categoryLabel')} — ${c.german}`}
            value={c.category}
            onChange={(e) => onCategoryChange(e.target.value)}
            className="h-8 rounded-lg px-2 pe-7 text-xs"
          >
            {CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {t(`category.${cat}`)}
              </option>
            ))}
          </NativeSelect>
        </div>
      ) : (
        <Badge variant={muted ? 'muted' : 'secondary'} className="shrink-0">
          {t(`category.${c.category}`)}
        </Badge>
      )}
    </div>
  );
}

function Bucket({
  title,
  tone,
  items,
  render,
}: {
  title: string;
  tone: 'default' | 'success' | 'warning' | 'muted';
  items: unknown[];
  render: () => React.ReactNode;
}) {
  if (items.length === 0) return null;
  return (
    <Card className="p-4">
      <div className="mb-1 flex items-center gap-2">
        <Badge variant={tone}>{items.length}</Badge>
        <h3 className="font-semibold">{title}</h3>
      </div>
      <div className="max-h-64 overflow-y-auto">{render()}</div>
    </Card>
  );
}

export function ImportPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const fileRef = useRef<HTMLInputElement>(null);

  const spaces = useLiveQuery(() => listSpaces(), []) ?? [];
  // The space can be preselected by the navigation state (coming from a deck
  // list) or by a query parameter.
  const preselectedSpace =
    (location.state as { spaceId?: string } | null)?.spaceId ??
    searchParams.get('space');
  const [spaceId, setSpaceId] = useState(
    () => preselectedSpace || ROOT_SPACE_ID,
  );
  const [newSpaceName, setNewSpaceName] = useState('');
  const [creatingSpace, setCreatingSpace] = useState(false);
  const [autoCategorize, setAutoCategorize] = useState(true);

  const [step, setStep] = useState<Step>('input');
  const [text, setText] = useState('');
  const [source, setSource] = useState('');
  /** Original file name of the dropped/selected file (drives the deck name). */
  const [filename, setFilename] = useState('');
  const [analyzing, setAnalyzing] = useState(false);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [includeReview, setIncludeReview] = useState(true);
  const [result, setResult] = useState<{ added: number; merged: number } | null>(
    null,
  );

  // If the selected space no longer exists once the list loads/changes, fall
  // back to root. Only re-run when the space list changes: a newly created
  // space is selected before the live query catches up, and must not be reset.
  useEffect(() => {
    if (spaces.length > 0 && !spaces.some((s) => s.id === spaceId)) {
      setSpaceId(ROOT_SPACE_ID);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spaces]);

  function labelForSpace(space: Space): string {
    return BUILTIN_SPACE_IDS.has(space.id)
      ? t(`spaces.${space.id}`)
      : space.name;
  }

  const selectedSpace = spaces.find((s) => s.id === spaceId);
  const selectedSpaceName = selectedSpace
    ? labelForSpace(selectedSpace)
    : t('spaces.base');

  /**
   * The deck this import will land in. For a dropped `.txt` file the deck is
   * named after the file (`Verben_B1.txt` -> `Verben B1`); pasted text falls
   * back to the source label. Auto-splitting is disabled — one file always
   * produces exactly one deck.
   */
  const deckName = deckNameFromFilename(filename || source || 'Imported deck');

  async function handleFile(file: File) {
    const content = await file.text();
    setText(content);
    setFilename(file.name);
    if (!source) {
      // ChatGPT exports carry their conversation title on the first line —
      // a much better source label than the mangled filename.
      const title = detectSourceName(content);
      setSource(title ?? file.name.replace(/\.[^.]+$/, ''));
    }
  }

  async function handleCreateSpace() {
    const clean = normalizeSpaceName(newSpaceName);
    if (!clean || creatingSpace) return;
    setCreatingSpace(true);
    try {
      const created = await createSpace(clean, ROOT_SPACE_ID);
      setSpaceId(created.id);
      setNewSpaceName('');
    } finally {
      setCreatingSpace(false);
    }
  }

  async function analyze() {
    if (!text.trim()) return;
    setAnalyzing(true);
    try {
      const existing = await db.vocabulary.toArray();
      const src = source.trim() || detectSourceName(text) || 'Import';
      const result = buildPreview(text, existing, src, undefined, {
        autoCategorize,
        spaceId,
      });
      setPreview(result);
      setStep('preview');
    } finally {
      setAnalyzing(false);
    }
  }

  async function commit() {
    if (!preview) return;
    // One file = one deck. The deck is created (or reused) inside the target
    // space and every imported word is scoped to it.
    const deck = filename
      ? await ensureDeckForFile(filename, spaceId)
      : await createDeck(deckName, spaceId);
    const rec = await commitImport({
      fresh: preview.fresh,
      merges: preview.merges,
      needsReview: includeReview ? preview.needsReview : [],
      filename: preview.source,
      spaceId,
      deckId: deck.id,
    });
    setResult({ added: rec.added, merged: rec.merged });
    void autoBackup();
    setStep('done');
  }

  function updateCandidateCategory(
    bucket: EditableBucket,
    index: number,
    category: string,
  ) {
    setPreview((p) => {
      if (!p) return p;
      const next = p[bucket].map((c, i) =>
        i === index ? { ...c, category, categoryConfident: true } : c,
      );
      return bucket === 'fresh'
        ? { ...p, fresh: next }
        : { ...p, needsReview: next };
    });
  }

  if (step === 'done' && result) {
    return (
      <div>
        <PageHeader title={t('import.title')} onBack={() => navigate('/')} />
        <div className="pt-6 text-center">
          <div className="mx-auto mb-4 flex size-16 items-center justify-center rounded-2xl bg-success/15 text-success">
            <Check className="size-8" />
          </div>
          <h2 className="text-xl font-bold">{t('import.committedTitle')}</h2>
          <p className="mt-2 text-muted-foreground">
            {t('import.committedDesc', {
              added: result.added,
              merged: result.merged,
            })}
          </p>
          <p className="mt-1 inline-flex items-center gap-1.5 text-sm text-muted-foreground">
            <FolderTree className="size-4 text-primary" />
            {t('import.committedSpace', { space: selectedSpaceName })}
          </p>
          <div className="mx-auto mt-6 flex max-w-xs flex-col gap-2">
            <Button size="lg" onClick={() => navigate('/study/new')}>
              {t('import.reviewNow')}
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                setText('');
                setSource('');
                setFilename('');
                setPreview(null);
                setResult(null);
                setStep('input');
              }}
            >
              {t('import.importMore')}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (step === 'preview' && preview) {
    const total =
      preview.fresh.length + (includeReview ? preview.needsReview.length : 0);
    const nothing =
      preview.fresh.length === 0 &&
      preview.merges.length === 0 &&
      preview.needsReview.length === 0;

    return (
      <div className="space-y-4">
        <PageHeader
          title={t('import.previewTitle')}
          onBack={() => setStep('input')}
        />

        {nothing ? (
          <EmptyState
            icon={Sparkles}
            title={t('import.nothingFound')}
            description={t('import.nothingFoundDesc')}
            action={
              <Button onClick={() => setStep('input')}>
                {t('import.reanalyze')}
              </Button>
            }
          />
        ) : (
          <>
            <Card className="flex items-center justify-between gap-3 p-3">
              <div className="flex min-w-0 items-center gap-2 text-sm">
                <FolderTree className="size-4 shrink-0 text-primary" />
                <Label htmlFor="preview-space" className="truncate">
                  {t('import.targetSpace')}
                </Label>
              </div>
              <div className="w-44 shrink-0">
                <SpaceSelect
                  id="preview-space"
                  spaces={spaces}
                  value={spaceId}
                  onChange={setSpaceId}
                  labelForSpace={labelForSpace}
                  ariaLabel={t('import.targetSpace')}
                  className="h-9 text-sm"
                />
              </div>
            </Card>

            <Bucket
              title={t('import.newWords')}
              tone="success"
              items={preview.fresh}
              render={() =>
                preview.fresh.map((c, i) => (
                  <CandidateRow
                    key={`${c.german}-${i}`}
                    c={c}
                    onCategoryChange={(category) =>
                      updateCandidateCategory('fresh', i, category)
                    }
                  />
                ))
              }
            />
            <Bucket
              title={t('import.merged')}
              tone="default"
              items={preview.merges}
              render={() =>
                preview.merges.map((m, i) => (
                  <CandidateRow key={`${m.candidate.german}-${i}`} c={m.candidate} muted />
                ))
              }
            />
            {preview.needsReview.length > 0 && (
              <Card className="p-4">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Badge variant="warning">{preview.needsReview.length}</Badge>
                    <h3 className="font-semibold">{t('import.needsReview')}</h3>
                  </div>
                  <Switch
                    checked={includeReview}
                    onCheckedChange={setIncludeReview}
                    aria-label={t('import.includeReview')}
                  />
                </div>
                <p className="mb-2 text-xs text-muted-foreground">
                  {preview.autoCategorize === false
                    ? t('import.autoCategorizeOffNote')
                    : t('import.needsReviewHint')}
                </p>
                <div className="max-h-64 overflow-y-auto">
                  {preview.needsReview.map((c, i) => (
                    <CandidateRow
                      key={`${c.german}-${i}`}
                      c={c}
                      onCategoryChange={(category) =>
                        updateCandidateCategory('needsReview', i, category)
                      }
                    />
                  ))}
                </div>
              </Card>
            )}

            <div className="sticky bottom-20 z-10 space-y-1.5">
              <Button
                size="lg"
                className="w-full shadow-lg"
                disabled={total === 0}
                onClick={() => void commit()}
              >
                {preview.merges.length > 0
                  ? t('import.commitMergedToSpace', {
                      count: total,
                      merged: preview.merges.length,
                      space: selectedSpaceName,
                    })
                  : t('import.commitToSpace', {
                      count: total,
                      space: selectedSpaceName,
                    })}
              </Button>
            </div>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader title={t('import.title')} subtitle={t('import.subtitle')} onBack={() => navigate('/')} />

      <Tabs defaultValue="paste">
        <TabsList className="w-full">
          <TabsTrigger value="paste" className="flex-1">
            {t('import.pasteTab')}
          </TabsTrigger>
          <TabsTrigger value="file" className="flex-1">
            {t('import.fileTab')}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="paste">
          <Textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={t('import.pastePlaceholder')}
            className="min-h-[220px]"
          />
        </TabsContent>

        <TabsContent value="file">
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const f = e.dataTransfer.files?.[0];
              if (f) void handleFile(f);
            }}
            className="flex min-h-[180px] w-full flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-border p-6 text-center transition-colors hover:border-primary/50"
          >
            {text ? (
              <>
                <FileText className="size-8 text-primary" />
                <p className="text-sm font-medium">
                  {source || 'file'} · {text.length} chars
                </p>
              </>
            ) : (
              <>
                <Upload className="size-8 text-muted-foreground" />
                <p className="text-sm font-medium">{t('import.dropHere')}</p>
                <p className="text-xs text-muted-foreground">{t('import.orBrowse')}</p>
              </>
            )}
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".txt,.md,.markdown,.csv,text/plain,text/markdown,text/csv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleFile(f);
            }}
          />
        </TabsContent>
      </Tabs>

      <div className="space-y-1.5">
        <Label htmlFor="source">{t('import.sourceLabel')}</Label>
        <Input
          id="source"
          value={source}
          onChange={(e) => setSource(e.target.value)}
          placeholder={t('import.sourcePlaceholder')}
        />
      </div>

      <section className="space-y-2">
        <h2 className="flex items-center gap-1.5 px-1 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          <Layers className="size-3.5" />
          {t('decks.deckSection')}
        </h2>
        <Card className="space-y-2 p-4">
          <div className="flex items-center gap-2 text-sm">
            <Layers className="size-4 shrink-0 text-primary" />
            <span className="font-medium">{deckName}</span>
          </div>
          <p className="text-xs text-muted-foreground">
            {t('decks.autoSplitOffNote')}
          </p>
        </Card>
      </section>

      <section className="space-y-2">
        <h2 className="px-1 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          {t('import.spaceSection')}
        </h2>
        <Card className="space-y-3 p-4">
          <div className="space-y-1.5">
            <Label htmlFor="import-space" className="flex items-center gap-1.5">
              <FolderTree className="size-4 text-primary" />
              {t('import.targetSpace')}
            </Label>
            <SpaceSelect
              id="import-space"
              spaces={spaces}
              value={spaceId}
              onChange={setSpaceId}
              labelForSpace={labelForSpace}
              ariaLabel={t('import.targetSpace')}
            />
            <p className="text-xs text-muted-foreground">
              {t('import.spaceHint', { space: selectedSpaceName })}
            </p>
          </div>
          <div className="flex gap-2">
            <Input
              value={newSpaceName}
              onChange={(e) => setNewSpaceName(e.target.value)}
              placeholder={t('import.newSpacePlaceholder')}
              aria-label={t('import.newSpacePlaceholder')}
              maxLength={40}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  void handleCreateSpace();
                }
              }}
            />
            <Button
              type="button"
              variant="outline"
              className="shrink-0"
              disabled={!normalizeSpaceName(newSpaceName) || creatingSpace}
              onClick={() => void handleCreateSpace()}
            >
              <Plus />
              {t('import.createSpace')}
            </Button>
          </div>
        </Card>
      </section>

      <section className="space-y-2">
        <h2 className="flex items-center gap-1.5 px-1 text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          <Settings2 className="size-3.5" />
          {t('import.advancedSettings')}
        </h2>
        <Card className="p-4">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0 space-y-1">
              <Label htmlFor="auto-categorize" className="font-medium">
                {t('import.autoCategorize')}
              </Label>
              <p className="text-sm text-muted-foreground">
                {t('import.autoCategorizeHint')}
              </p>
            </div>
            <Switch
              id="auto-categorize"
              checked={autoCategorize}
              onCheckedChange={setAutoCategorize}
              aria-label={t('import.autoCategorize')}
            />
          </div>
          {!autoCategorize && (
            <p className="mt-2 text-xs text-warning">
              {t('import.autoCategorizeOffNote')}
            </p>
          )}
        </Card>
      </section>

      <p className="text-xs text-muted-foreground">{t('import.formatsHint')}</p>

      <div className="space-y-1.5">
        <Button
          size="lg"
          className="w-full"
          disabled={!text.trim() || analyzing}
          onClick={() => void analyze()}
        >
          {analyzing ? <Loader2 className="animate-spin" /> : <Sparkles />}
          {analyzing ? t('import.analyzing') : t('import.importInsideSpace')}
        </Button>
        <p className="text-center text-xs text-muted-foreground">
          {t('import.spaceHint', { space: selectedSpaceName })}
        </p>
      </div>
    </div>
  );
}
