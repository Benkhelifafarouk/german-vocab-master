import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Lightbulb, Trash2 } from 'lucide-react';
import type { VocabularyEntry } from '@/lib/types';
import { MAX_HINT_LENGTH } from '@/lib/hints';
import { updateHints } from '@/db/repositories';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

/**
 * Lightweight on-the-spot editor for a word's two hints. Opened from an active
 * study/quiz card without touching session progress; saving persists straight
 * to IndexedDB and hands the refreshed entry back to the caller.
 */
export function HintDialog({
  entry,
  open,
  onOpenChange,
  onSaved,
}: {
  entry: VocabularyEntry | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (updated: VocabularyEntry) => void;
}) {
  const { t } = useTranslation();
  const [hint1, setHint1] = useState('');
  const [hint2, setHint2] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setHint1(entry?.hint1 ?? '');
    setHint2(entry?.hint2 ?? '');
  }, [entry?.id, entry?.hint1, entry?.hint2, open]);

  if (!entry) return null;

  const word = `${entry.article ? `${entry.article} ` : ''}${entry.german}`;
  const hasSavedHints = !!(entry.hint1?.trim() || entry.hint2?.trim());

  async function persist(clear = false) {
    if (saving) return;
    setSaving(true);
    try {
      const updated = clear
        ? await updateHints(entry!.id, undefined, undefined)
        : await updateHints(entry!.id, hint1, hint2);
      if (updated) onSaved(updated);
      onOpenChange(false);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Lightbulb className="size-5 shrink-0 text-warning" />
            <span className="min-w-0 break-words">
              {t('hints.title', { word })}
            </span>
          </DialogTitle>
          <DialogDescription>{t('hints.desc')}</DialogDescription>
        </DialogHeader>

        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void persist();
          }}
        >
          <div className="space-y-1.5">
            <Label htmlFor="study-hint-1">{t('hints.field1')}</Label>
            <Input
              id="study-hint-1"
              value={hint1}
              onChange={(e) => setHint1(e.target.value)}
              placeholder={t('hints.placeholder1')}
              maxLength={MAX_HINT_LENGTH}
              dir="auto"
              autoComplete="off"
              autoFocus
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="study-hint-2">{t('hints.field2')}</Label>
            <Input
              id="study-hint-2"
              value={hint2}
              onChange={(e) => setHint2(e.target.value)}
              placeholder={t('hints.placeholder2')}
              maxLength={MAX_HINT_LENGTH}
              dir="auto"
              autoComplete="off"
            />
          </div>

          <p className="text-xs text-muted-foreground">{t('hints.limitNote')}</p>

          <div className="mt-4 flex items-center justify-between gap-2">
            {hasSavedHints ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="px-2 text-destructive hover:text-destructive"
                disabled={saving}
                onClick={() => void persist(true)}
              >
                <Trash2 />
                {t('hints.remove')}
              </Button>
            ) : (
              <span />
            )}
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
              >
                {t('common.cancel')}
              </Button>
              <Button type="submit" disabled={saving}>
                {t('common.save')}
              </Button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
