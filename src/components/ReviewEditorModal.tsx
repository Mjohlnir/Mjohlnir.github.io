import React, { useEffect, useState } from 'react';
import { EyeOff, X } from 'lucide-react';
import type { AtlasReview, ReviewCategory } from '@/src/types/atlas';
import { getScoreBandMeta, REVIEW_CATEGORY_LABELS } from '@/src/lib/reviews';

export interface ReviewEditorDraft {
  score: number;
  title: string;
  body: string;
  ratingOnly: boolean;
  containsSpoilers: boolean;
}

interface ReviewEditorModalProps {
  open: boolean;
  mediaTitle: string;
  category: ReviewCategory;
  initialReview?: AtlasReview | null;
  onClose: () => void;
  onSave: (draft: ReviewEditorDraft) => Promise<void>;
}

export const ReviewEditorModal: React.FC<ReviewEditorModalProps> = ({
  open,
  mediaTitle,
  category,
  initialReview,
  onClose,
  onSave,
}) => {
  const [score, setScore] = useState(80);
  const [ratingOnly, setRatingOnly] = useState(false);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [containsSpoilers, setContainsSpoilers] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setScore(initialReview ? Math.max(0, Math.min(100, Math.round(initialReview.score))) : 80);
    setRatingOnly(Boolean(initialReview?.ratingOnly));
    setTitle(initialReview?.title || '');
    setBody(initialReview?.body || '');
    setContainsSpoilers(Boolean(initialReview?.containsSpoilers));
    setError(null);
  }, [open, initialReview]);

  if (!open) return null;

  const band = getScoreBandMeta(score);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clampedScore = Math.max(0, Math.min(100, Math.round(score)));
    if (!ratingOnly && body.trim().length === 0) {
      setError('Escreva sua crítica ou marque a opção "Dar apenas nota".');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave({
        score: clampedScore,
        ratingOnly,
        title: ratingOnly ? '' : title.trim().slice(0, 140),
        body: ratingOnly ? '' : body.trim().slice(0, 4000),
        containsSpoilers: ratingOnly ? false : containsSpoilers,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível publicar sua avaliação.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={initialReview ? 'Editar minha avaliação' : 'Avaliar obra'}
    >
      <form
        onSubmit={handleSubmit}
        className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/12 bg-[#0d1016] shadow-2xl"
      >
        <div className="flex items-start justify-between gap-4 border-b border-white/10 px-6 py-5">
          <div className="min-w-0">
            <div className="text-xs font-medium text-slate-400">
              {REVIEW_CATEGORY_LABELS[category]} · {mediaTitle}
            </div>
            <h2 className="mt-0.5 text-xl font-bold text-white">
              {initialReview ? 'Editar minha avaliação' : 'Escrever avaliação'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white"
            aria-label="Fechar"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {error && (
            <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
              {error}
            </div>
          )}

          <div className="rounded-xl border border-white/10 bg-[#12161f] p-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-xs text-slate-400">Sua nota (0 a 100)</div>
                <div className={`mt-1 text-base font-bold ${band.textClass}`}>{band.label}</div>
              </div>
              <div className="flex items-center gap-2.5">
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={score}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    if (Number.isFinite(next)) {
                      setScore(Math.max(0, Math.min(100, Math.round(next))));
                    }
                  }}
                  className="h-12 w-20 rounded-xl border border-white/15 bg-[#0a0d12] text-center text-lg font-bold text-white outline-none focus:border-amber-400/60"
                  aria-label="Nota numérica"
                />
                <div
                  className={`flex h-12 w-12 items-center justify-center rounded-xl text-xl font-extrabold shadow-inner ${band.badgeBg} ${band.badgeText}`}
                >
                  {score}
                </div>
              </div>
            </div>

            <div className="mt-4">
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={score}
                onChange={(e) => setScore(Number(e.target.value))}
                className="h-2 w-full cursor-pointer appearance-none rounded-full bg-white/15 accent-emerald-500"
                aria-label="Deslizador de nota"
              />
              <div className="mt-2 flex justify-between text-[11px] text-slate-400">
                <span>0 · Rejeição</span>
                <span>50 · Misto</span>
                <span>75 · Favorável</span>
                <span>100 · Obra-prima</span>
              </div>
            </div>
          </div>

          <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-white/10 bg-[#12161f] p-4 transition hover:border-white/20">
            <input
              type="checkbox"
              checked={ratingOnly}
              onChange={(e) => setRatingOnly(e.target.checked)}
              className="mt-0.5 h-4 w-4 rounded border-white/25 accent-emerald-500"
            />
            <div>
              <div className="text-sm font-semibold text-white">Dar apenas nota</div>
              <div className="text-xs text-slate-400">
                Publique somente sua pontuação de 0 a 100 sem precisar escrever uma crítica. A ficha exibirá que você optou apenas por dar nota.
              </div>
            </div>
          </label>

          {!ratingOnly && (
            <>
              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-300">
                  Título da crítica ({title.length}/140)
                </label>
                <input
                  type="text"
                  maxLength={140}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Ex: Direção impecável e final inesquecível"
                  className="w-full rounded-xl border border-white/12 bg-[#0a0d12] px-3.5 py-2.5 text-sm text-white outline-none transition placeholder:text-slate-500 focus:border-amber-400/60"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-medium text-slate-300">
                  Crítica completa ({body.length}/4000)
                </label>
                <textarea
                  rows={6}
                  maxLength={4000}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  placeholder="Conte o que funcionou, o que poderia ser melhor e sua experiência com a obra..."
                  className="w-full resize-y rounded-xl border border-white/12 bg-[#0a0d12] px-3.5 py-3 text-sm leading-relaxed text-white outline-none transition placeholder:text-slate-500 focus:border-amber-400/60"
                />
              </div>

              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-white/10 bg-[#12161f] p-4 transition hover:border-amber-400/30">
                <input
                  type="checkbox"
                  checked={containsSpoilers}
                  onChange={(e) => setContainsSpoilers(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-white/25 accent-amber-500"
                />
                <div>
                  <div className="inline-flex items-center gap-1.5 text-sm font-semibold text-white">
                    <EyeOff className="h-4 w-4 text-amber-400" />
                    Esta crítica contém spoilers
                  </div>
                  <div className="text-xs text-slate-400">
                    O texto ficará oculto por um aviso de spoiler até que cada membro clique para revelar.
                  </div>
                </div>
              </label>
            </>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-white/10 bg-[#0b0e14] px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-white/12 bg-white/5 px-4 py-2 text-sm text-slate-200 hover:bg-white/10"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-white px-5 py-2 text-sm font-semibold text-[#0d1016] transition hover:bg-slate-200 disabled:opacity-50"
          >
            {saving ? 'Publicando...' : initialReview ? 'Salvar alterações' : 'Publicar avaliação'}
          </button>
        </div>
      </form>
    </div>
  );
};
