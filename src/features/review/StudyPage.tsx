/**
 * Proprietary and Confidential
 * Copyright (c) 2026-2027 Farouk Benkhelifa. All rights reserved.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Check, Home, Lightbulb, PencilLine, RotateCcw, Settings2, Sparkles, X } from 'lucide-react';
import type {
  QuizDirection,
  ReviewGrade,
  SessionSource,
  StudyMode,
  VocabularyEntry,
} from '@/lib/types';
import { db } from '@/db/database';
import { getSettings, recordReview } from '@/db/repositories';
import { buildQueue } from '@/srs/scheduler';
import { defaultSrsConfig, gradeOutcomes, schedule } from '@/srs/sm2';
import { useAppStore } from '@/app/store';
import { buildMemoryContext, generateInsights } from '@/memory/mnemonic';
import { MemoryPanel } from '@/components/shared/memory-panel';
import { cn, pct, relativeDue } from '@/lib/utils';
import {
  entryHints,
  getHintRevealState,
  revealNextHint,
} from '@/lib/hints';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { EmptyState } from '@/components/shared/empty-state';
import { TtsButton } from '@/components/shared/tts-button';
import { buildQuizItem, isRtlFace } from '@/features/quiz/session';
import type { AnswerVerdict } from '@/features/quiz/answer';
import { TypingCard } from '@/features/quiz/TypingCard';
import { ChoiceCard } from '@/features/quiz/ChoiceCard';
import { HintDialog } from '@/features/quiz/HintDialog';
import { SessionSettings } from '@/features/quiz/SessionSettings';

const ARTICLE_COLOR: Record<string, string> = {
  der: 'bg-blue-500/15 text-blue-600 dark:text-blue-300',
  die: 'bg-rose-500/15 text-rose-600 dark:text-rose-300',
  das: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300',
};

const GRADES: {
  grade: ReviewGrade;
  variant: 'destructive' | 'outline' | 'default' | 'success';
  key: string;
}[] = [
  { grade: 'again', variant: 'destructive', key: 'review.again' },
  { grade: 'hard', variant: 'outline', key: 'review.hard' },
  { grade: 'good', variant: 'default', key: 'review.good' },
  { grade: 'easy', variant: 'success', key: 'review.easy' },
];

const SOURCES: SessionSource[] = [
  'due',
  'new',
  'wrong',
  'favorites',
  'recent',
  'random',
  'all',
];

function parseSource(value: string | undefined): SessionSource {
  return SOURCES.includes(value as SessionSource)
    ? (value as SessionSource)
    : 'due';
}

/** Auto-graded modes map their outcome onto the SM-2 grades. */
function verdictToGrade(v: AnswerVerdict): ReviewGrade {
  if (v === 'correct') return 'good';
  if (v === 'almost') return 'hard';
  return 'again';
}

export function StudyPage() {
  const { source, deckId } = useParams<{ source: string; deckId?: string }>();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.update);
  const srs = settings?.srs ?? defaultSrsConfig;

  const [pool, setPool] = useState<SessionSource>(() => parseSource(source));
  const [mode, setMode] = useState<StudyMode>(settings?.quizMode ?? 'review');
  const [direction, setDirection] = useState<QuizDirection>(
    settings?.quizDirection ?? 'de-ar',
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sessionKey, setSessionKey] = useState(0);

  const [all, setAll] = useState<VocabularyEntry[] | null>(null);
  const [queue, setQueue] = useState<VocabularyEntry[]>([]);
  const [revealed, setRevealed] = useState(false);
  const [revealedHints, setRevealedHints] = useState(0);
  const [hintOpen, setHintOpen] = useState(false);
  const [reviewed, setReviewed] = useState(0);
  const [correct, setCorrect] = useState(0);
  const [finished, setFinished] = useState(false);
  const startRef = useRef(Date.now());
  const busyRef = useRef(false);

  // A deck session is strictly scoped: only the words of this deck are
  // loaded, so neither the flashcards nor the quiz can reach a sibling deck.
  const scopedDeckId = deckId?.trim() || null;

  // Load the pool and build the queue whenever the source or session changes.
  useEffect(() => {
    let active = true;
    void (async () => {
      const entries = scopedDeckId
        ? await db.vocabulary.where('deckId').equals(scopedDeckId).toArray()
        : await db.vocabulary.toArray();
      const cfg = await getSettings();
      if (!active) return;
      setAll(entries);
      setQueue(
        buildQueue(entries, {
          source: pool,
          newLimit: cfg.dailyNewLimit,
          reviewLimit: cfg.dailyReviewLimit,
        }),
      );
      setRevealed(false);
      setRevealedHints(0);
      setHintOpen(false);
      setFinished(false);
      startRef.current = Date.now();
    })();
    return () => {
      active = false;
    };
  }, [pool, sessionKey, scopedDeckId]);

  const current = queue.length > 0 ? queue[0] : null;

  // Hints always start hidden on a new card so active recall stays intact.
  useEffect(() => {
    setRevealedHints(0);
  }, [current?.id]);

  // Rebuild the quiz item only when the card's quiz content, mode or direction
  // changes, so multiple-choice options stay stable when hints are edited.
  const currentId = current?.id;
  const currentGerman = current?.german;
  const currentArticle = current?.article;
  const currentArabic = current?.arabic;
  const currentEnglish = current?.english;
  const currentCategory = current?.category;
  const item = useMemo(() => {
    if (!current || !all) return null;
    return buildQuizItem(current, all, mode, direction);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    currentId,
    currentGerman,
    currentArticle,
    currentArabic,
    currentEnglish,
    currentCategory,
    all,
    mode,
    direction,
  ]);

  // Indexes for the memory helper are built once per loaded pool, not per card.
  const memoryCtx = useMemo(() => buildMemoryContext(all ?? []), [all]);
  const insights = useMemo(
    () => (current ? generateInsights(current, memoryCtx) : null),
    [current, memoryCtx],
  );

  const advance = useCallback(
    async (grade: ReviewGrade) => {
      if (!current || busyRef.current) return;
      busyRef.current = true;
      try {
        const ms = Date.now() - startRef.current;
        const res = schedule(current, grade, srs);
        await recordReview(current, grade, mode, ms);
        setReviewed((n) => n + 1);
        if (res.correct) setCorrect((n) => n + 1);

        const updated = res.repeatInSession
          ? await db.vocabulary.get(current.id)
          : undefined;
        setQueue((prev) => {
          const rest = prev.slice(1);
          if (updated) rest.splice(Math.min(rest.length, 6), 0, updated);
          if (rest.length === 0) setFinished(true);
          return rest;
        });
        // Keep the in-memory pool fresh so distractors reflect edits.
        if (updated) {
          setAll((prev) =>
            prev ? prev.map((e) => (e.id === updated.id ? updated : e)) : prev,
          );
        }
        setRevealed(false);
        setRevealedHints(0);
        startRef.current = Date.now();
      } finally {
        busyRef.current = false;
      }
    },
    [current, mode, srs],
  );

  // Keyboard shortcuts for the self-graded modes (suspended while a dialog is open).
  useEffect(() => {
    if (
      !item ||
      item.mode === 'typing' ||
      item.mode === 'multiple-choice' ||
      hintOpen ||
      settingsOpen
    ) {
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest?.('[role="dialog"]')) return;
      if (!revealed && (e.code === 'Space' || e.code === 'Enter')) {
        e.preventDefault();
        setRevealed(true);
      } else if (revealed && ['1', '2', '3', '4'].includes(e.key)) {
        e.preventDefault();
        void advance(GRADES[Number(e.key) - 1].grade);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [item, revealed, advance, hintOpen, settingsOpen]);

  const restartSession = useCallback(() => {
    setReviewed(0);
    setCorrect(0);
    setFinished(false);
    setRevealed(false);
    setRevealedHints(0);
    setHintOpen(false);
    setSessionKey((k) => k + 1);
  }, []);

  /** Persist a hint edit without disturbing the current queue/progress. */
  const handleHintsSaved = useCallback((updated: VocabularyEntry) => {
    setQueue((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
    setRevealedHints((n) => Math.min(n, entryHints(updated).length));
  }, []);

  function persistMode(m: StudyMode) {
    setMode(m);
    void updateSettings({ quizMode: m });
    if (finished) restartSession();
  }
  function persistDirection(d: QuizDirection) {
    setDirection(d);
    void updateSettings({ quizDirection: d });
    if (finished) restartSession();
  }
  function changePool(p: SessionSource) {
    setSettingsOpen(false);
    setReviewed(0);
    setCorrect(0);
    setRevealed(false);
    setRevealedHints(0);
    if (p !== pool) setPool(p);
    else if (finished) setSessionKey((k) => k + 1);
  }

  if (all === null) {
    return <div className="grid min-h-dvh place-items-center text-muted-foreground">…</div>;
  }

  // ---- Session complete ----
  if (finished && reviewed > 0) {
    return (
      <div className="grid min-h-dvh place-items-center bg-background px-6">
        <div className="w-full max-w-sm text-center">
          <div className="mx-auto mb-4 flex size-16 items-center justify-center rounded-2xl bg-success/15 text-success">
            <Check className="size-8" />
          </div>
          <h1 className="text-2xl font-bold">{t('review.doneTitle')}</h1>
          <p className="mt-2 text-muted-foreground">
            {t('review.doneDesc', { count: reviewed, accuracy: pct(correct, reviewed) })}
          </p>
          <div className="mt-6 flex flex-col gap-2">
            <Button size="lg" onClick={restartSession}>
              <RotateCcw />
              {t('quiz.practiceAgain')}
            </Button>
            <Button variant="outline" onClick={() => setSettingsOpen(true)}>
              <Settings2 />
              {t('quiz.settingsTitle')}
            </Button>
            <Button variant="ghost" onClick={() => navigate('/')}>
              <Home />
              {t('review.backHome')}
            </Button>
          </div>
        </div>
        <SessionSettings
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          mode={mode}
          direction={direction}
          pool={pool}
          onModeChange={persistMode}
          onDirectionChange={persistDirection}
          onPoolChange={changePool}
        />
      </div>
    );
  }

  // ---- Nothing in this pile ----
  if (!current || !item) {
    return (
      <div className="grid min-h-dvh place-items-center bg-background px-6">
        <div className="w-full max-w-sm">
          <EmptyState
            icon={Sparkles}
            title={t('review.emptyTitle')}
            description={t('review.emptyDesc')}
            action={
              <div className="flex flex-col gap-2">
                <Button onClick={() => navigate('/')}>{t('review.backHome')}</Button>
                <Button variant="outline" onClick={() => setSettingsOpen(true)}>
                  <Settings2 />
                  {t('quiz.changePool')}
                </Button>
              </div>
            }
          />
        </div>
        <SessionSettings
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
          mode={mode}
          direction={direction}
          pool={pool}
          onModeChange={persistMode}
          onDirectionChange={persistDirection}
          onPoolChange={changePool}
        />
      </div>
    );
  }

  const outcomes = gradeOutcomes(current, srs);
  const progress = (reviewed / (reviewed + queue.length)) * 100;
  const promptRtl = isRtlFace(item.promptFace);
  const answerRtl = isRtlFace(item.answerFace);
  const selfGraded = item.mode === 'review' || item.mode === 'flashcard';
  const hintState = getHintRevealState(current, revealedHints);

  return (
    <div className="flex min-h-dvh flex-col bg-background">
      <header className="mx-auto flex w-full max-w-2xl items-center gap-2 px-4 pt-4 lg:max-w-3xl lg:pt-8">
        <Button
          variant="ghost"
          size="icon"
          className="-ms-2"
          onClick={() => navigate('/')}
          aria-label={t('common.close')}
        >
          <X />
        </Button>
        <Progress value={progress} className="flex-1" />
        <span className="w-12 text-end text-sm tabular-nums text-muted-foreground">
          {queue.length}
        </span>
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setSettingsOpen(true)}
          aria-label={t('quiz.settingsTitle')}
        >
          <Settings2 />
        </Button>
      </header>

      <div className="mx-auto flex w-full max-w-2xl flex-1 flex-col px-4 py-6 lg:max-w-3xl lg:py-10">
        <div className="flex flex-1 flex-col items-center justify-center text-center">
          {/* Prompt side */}
          {item.promptFace === 'german' && current.article && (
            <span
              className={cn(
                'mb-3 rounded-full px-3 py-1 text-sm font-semibold',
                ARTICLE_COLOR[current.article],
              )}
            >
              {current.article}
            </span>
          )}
          <div className="flex items-center gap-2">
            <h1
              className={cn(
                'text-4xl font-bold tracking-tight sm:text-5xl lg:text-6xl',
                promptRtl && 'lang-ar',
              )}
              dir={promptRtl ? 'rtl' : 'ltr'}
            >
              {item.promptText}
            </h1>
            {item.promptFace === 'german' && (
              <TtsButton
                text={`${current.article ? current.article + ' ' : ''}${current.german}`}
              />
            )}
          </div>
          {item.promptFace === 'german' && current.plural && (
            <p className="mt-2 text-sm text-muted-foreground">Pl. {current.plural}</p>
          )}

          {/* Hints — hidden by default; revealed one at a time on demand */}
          <div className="mt-4 flex w-full max-w-md flex-col items-center gap-2 lg:max-w-xl">
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              {hintState.canRevealMore && (
                <Button
                  variant="outline"
                  size="sm"
                  className="rounded-full"
                  onClick={() =>
                    setRevealedHints((n) =>
                      revealNextHint(n, hintState.hints.length),
                    )
                  }
                >
                  <Lightbulb className="text-warning" />
                  {hintState.nextHintNumber === 2
                    ? t('hints.show2')
                    : t('hints.show1')}
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                className="rounded-full text-muted-foreground hover:text-foreground"
                onClick={() => setHintOpen(true)}
              >
                <PencilLine />
                {t('hints.addEdit')}
              </Button>
            </div>

            {hintState.visible.length > 0 && (
              <div className="w-full animate-fade-in space-y-1.5">
                {hintState.visible.map((hint, i) => (
                  <div
                    key={`${i}-${hint}`}
                    className="flex items-start gap-2 rounded-xl border border-warning/30 bg-warning/10 px-3 py-2 text-start text-sm"
                  >
                    <Lightbulb className="mt-0.5 size-4 shrink-0 text-warning" />
                    <p className="min-w-0 flex-1 break-words" dir="auto">
                      <span className="me-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                        {t('hints.label', { n: i + 1 })}
                      </span>
                      {hint}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {selfGraded && !revealed && (
            <p className="mt-6 text-sm text-muted-foreground">{t('review.thinkPrompt')}</p>
          )}

          {/* Answer side — revealed for self-graded modes */}
          {selfGraded && revealed && (
            <div className="mt-6 w-full max-w-md animate-fade-in space-y-4 text-center lg:max-w-xl">
              <div className="h-px w-full bg-border" />
              <p
                className={cn('text-3xl font-semibold', answerRtl && 'lang-ar')}
                dir={answerRtl ? 'rtl' : 'ltr'}
              >
                {item.answerText}
              </p>
              {item.answerFace !== 'english' && current.english && (
                <p className="text-lg text-muted-foreground">{current.english}</p>
              )}
              {item.promptFace !== 'german' && (
                <p className="text-lg font-medium">
                  {current.article ? `${current.article} ` : ''}
                  {current.german}
                </p>
              )}
              {current.examples.length > 0 && (
                <div className="rounded-xl bg-secondary p-3 text-start text-sm">
                  {current.examples.slice(0, 2).map((ex, i) => (
                    <p key={i} className="text-secondary-foreground">“{ex}”</p>
                  ))}
                </div>
              )}
              {insights && <MemoryPanel insights={insights} />}
            </div>
          )}

          {/* Active modes */}
          {item.mode === 'typing' && (
            <div className="mt-8 w-full">
              <TypingCard
                key={`${current.id}-${item.direction}`}
                item={item}
                onResolved={(v) => void advance(verdictToGrade(v))}
              />
            </div>
          )}
          {item.mode === 'multiple-choice' && (
            <div className="mt-8 w-full">
              <ChoiceCard
                key={`${current.id}-${item.direction}`}
                item={item}
                onResolved={(ok) => void advance(ok ? 'good' : 'again')}
              />
            </div>
          )}
        </div>

        {selfGraded && (
          <div className="mx-auto w-full max-w-md lg:max-w-xl">
            {!revealed ? (
              <Button size="lg" className="w-full" onClick={() => setRevealed(true)}>
                {t('review.showAnswer')}
              </Button>
            ) : (
              <div className="grid grid-cols-4 gap-2">
                {GRADES.map(({ grade, variant, key }) => (
                  <Button
                    key={grade}
                    variant={variant}
                    className="h-auto flex-col gap-0.5 py-2.5"
                    onClick={() => void advance(grade)}
                  >
                    <span>{t(key)}</span>
                    <span className="text-[10px] font-normal opacity-70">
                      {relativeDue(outcomes[grade])}
                    </span>
                  </Button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <SessionSettings
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        mode={mode}
        direction={direction}
        pool={pool}
        onModeChange={persistMode}
        onDirectionChange={persistDirection}
        onPoolChange={changePool}
      />
      <HintDialog
        entry={current}
        open={hintOpen}
        onOpenChange={setHintOpen}
        onSaved={handleHintsSaved}
      />
    </div>
  );
}
