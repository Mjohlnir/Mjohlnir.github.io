import React, { useEffect, useMemo, useState } from 'react';
import { EyeOff, SlidersHorizontal, Sparkles, X } from 'lucide-react';
import type { AtlasReview, ReviewCategory } from '@/src/types/atlas';
import {
  getScoreBandMeta,
  getScoreSliderTrackBackground,
  REVIEW_CATEGORY_LABELS,
} from '@/src/lib/reviews';
import {
  CRITICAL_DIMENSIONS,
  getCriticalMean,
  isSafeHttpUrl,
  normalizeCriticalDimensions,
} from '@/src/lib/mediaHelpers';

export interface ReviewEditorDraft {
  score: number;
  title: string;
  body: string;
  ratingOnly: boolean;
  containsSpoilers: boolean;
  dimensions?: Record<string, number> | null;
  preferredTitle?: string;
}

export interface ReviewMediaPreviewMeta {
  coverUrl?: string | null;
  year?: number | null;
  creator?: string | null;
  subtitle?: string | null;
  synopsis?: string | null;
}

interface ReviewEditorModalProps {
  open: boolean;
  mediaTitle: string;
  category: ReviewCategory;
  mediaPreview?: ReviewMediaPreviewMeta | null;
  initialReview?: AtlasReview | null;
  initialDimensions?: Record<string, number> | null;
  allowPreferredTitleEdit?: boolean;
  initialPreferredTitle?: string;
  onClose: () => void;
  onSave: (draft: ReviewEditorDraft) => Promise<void>;
}

function getThumbAccentClass(score: number): string {
  if (score >= 75) {
    return '[&::-webkit-slider-thumb]:bg-emerald-400 [&::-moz-range-thumb]:bg-emerald-400 [&::-webkit-slider-thumb]:border-emerald-950 [&::-moz-range-thumb]:border-emerald-950';
  }
  if (score >= 50) {
    return '[&::-webkit-slider-thumb]:bg-amber-400 [&::-moz-range-thumb]:bg-amber-400 [&::-webkit-slider-thumb]:border-amber-950 [&::-moz-range-thumb]:border-amber-950';
  }
  return '[&::-webkit-slider-thumb]:bg-rose-400 [&::-moz-range-thumb]:bg-rose-400 [&::-webkit-slider-thumb]:border-rose-950 [&::-moz-range-thumb]:border-rose-950';
}

export const ScoreRangeSlider: React.FC<{
  score: number;
  onChange: (next: number) => void;
  ariaLabel?: string;
}> = ({ score, onChange, ariaLabel = 'Deslizador de nota' }) => {
  const clamped = Math.max(0, Math.min(100, Math.round(Number(score) || 0)));
  const trackStyle = useMemo(
    () => ({ background: getScoreSliderTrackBackground(clamped) }),
    [clamped],
  );
  return (
    <input
      type="range"
      min={0}
      max={100}
      step={1}
      value={clamped}
      onChange={(e) => onChange(Number(e.target.value))}
      style={trackStyle}
      aria-label={ariaLabel}
      className={`h-2.5 w-full cursor-pointer appearance-none rounded-full outline-none transition-colors [&::-webkit-slider-thumb]:h-5 [&::-webkit-slider-thumb]:w-5 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:shadow-md [&::-webkit-slider-thumb]:transition-transform [&::-webkit-slider-thumb]:hover:scale-110 [&::-moz-range-thumb]:h-5 [&::-moz-range-thumb]:w-5 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:shadow-md [&::-moz-range-thumb]:transition-transform [&::-moz-range-thumb]:hover:scale-110 ${getThumbAccentClass(clamped)}`}
    />
  );
};

export const NineDimensionsGrid: React.FC<{
  values: Record<string, string>;
  onChange: (dim: string, value: string) => void;
}> = ({ values, onChange }) => {
  const numericDraft = useMemo(() => {
    const out: Record<string, number> = {};
    for (const dim of CRITICAL_DIMENSIONS) {
      const raw = (values[dim] || '').trim().replace(',', '.');
      if (!raw) continue;
      const n = Number(raw);
      if (Number.isFinite(n) && n >= 0 && n <= 10) out[dim] = n;
    }
    return out;
  }, [values]);
  const mean10 = getCriticalMean(numericDraft);
  const count = Object.keys(numericDraft).length;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
        <span>
          Preencha de 0 a 10 em quantos critérios quiser ({count}/{CRITICAL_DIMENSIONS.length}).
        </span>
        {mean10 !== null && (
          <span className="font-semibold text-emerald-300">
            Média: {mean10.toFixed(1)}/10 → {Math.round(mean10 * 10)}/100
          </span>
        )}
      </div>
      <div className="grid gap-2.5 sm:grid-cols-3">
        {CRITICAL_DIMENSIONS.map((dim) => (
          <label
            key={dim}
            className="flex flex-col gap-1 rounded-xl border border-white/10 bg-[#0a0d12] px-3 py-2"
          >
            <span className="text-[11px] font-medium text-slate-300">{dim}</span>
            <input
              type="number"
              min={0}
              max={10}
              step={0.5}
              value={values[dim] ?? ''}
              onChange={(e) => onChange(dim, e.target.value)}
              placeholder="0–10"
              className="w-full bg-transparent text-sm font-bold text-white outline-none placeholder:font-normal placeholder:text-slate-600"
            />
          </label>
        ))}
      </div>
    </div>
  );
};

export const ReviewEditorModal: React.FC<ReviewEditorModalProps> = ({
  open,
  mediaTitle,
  category,
  mediaPreview,
  initialReview,
  initialDimensions,
  allowPreferredTitleEdit = false,
  initialPreferredTitle = '',
  onClose,
  onSave,
}) => {
  const [ratingMode, setRatingMode] = useState<'simple' | 'dimensions'>('simple');
  const [score, setScore] = useState(80);
  const [dimensionInputs, setDimensionInputs] = useState<Record<string, string>>({});
  const [ratingOnly, setRatingOnly] = useState(false);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [containsSpoilers, setContainsSpoilers] = useState(false);
  const [preferredTitle, setPreferredTitle] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const normDims = normalizeCriticalDimensions(initialDimensions || null);
    const dimStrings: Record<string, string> = {};
    for (const dim of CRITICAL_DIMENSIONS) {
      dimStrings[dim] = normDims[dim] !== undefined ? String(normDims[dim]) : '';
    }
    setDimensionInputs(dimStrings);

    const hasDims = Object.keys(normDims).length > 0;
    const dimMean10 = hasDims ? getCriticalMean(normDims) : null;
    if (initialReview) {
      setScore(Math.max(0, Math.min(100, Math.round(initialReview.score))));
      setRatingMode(hasDims ? 'dimensions' : 'simple');
      setRatingOnly(Boolean(initialReview.ratingOnly));
      setTitle(initialReview.title || '');
      setBody(initialReview.body || '');
      setContainsSpoilers(Boolean(initialReview.containsSpoilers));
    } else {
      setScore(dimMean10 !== null ? Math.round(dimMean10 * 10) : 80);
      setRatingMode(hasDims ? 'dimensions' : 'simple');
      setRatingOnly(false);
      setTitle('');
      setBody('');
      setContainsSpoilers(false);
    }
    setPreferredTitle(initialPreferredTitle || '');
    setError(null);
  }, [open, initialReview, initialDimensions, initialPreferredTitle]);

  const parsedDimensions = useMemo(() => {
    const out: Record<string, number> = {};
    for (const dim of CRITICAL_DIMENSIONS) {
      const raw = (dimensionInputs[dim] || '').trim().replace(',', '.');
      if (!raw) continue;
      const n = Number(raw);
      if (Number.isFinite(n) && n >= 0 && n <= 10) {
        out[dim] = n;
      }
    }
    return out;
  }, [dimensionInputs]);

  const dimMean10 = useMemo(() => getCriticalMean(parsedDimensions), [parsedDimensions]);

  const effectiveScore =
    ratingMode === 'dimensions' && dimMean10 !== null
      ? Math.max(0, Math.min(100, Math.round(dimMean10 * 10)))
      : Math.max(0, Math.min(100, Math.round(score)));

  if (!open) return null;

  const band = getScoreBandMeta(effectiveScore);
  const safeCover =
    mediaPreview?.coverUrl && isSafeHttpUrl(mediaPreview.coverUrl) ? mediaPreview.coverUrl : null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ratingOnly && body.trim().length === 0) {
      setError('Escreva sua crítica ou marque a opção "Dar apenas nota".');
      return;
    }
    if (ratingMode === 'dimensions' && Object.keys(parsedDimensions).length === 0) {
      setError('Preencha ao menos uma das 9 dimensões ou mude para "Nota simples".');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave({
        score: effectiveScore,
        ratingOnly,
        title: ratingOnly ? '' : title.trim().slice(0, 140),
        body: ratingOnly ? '' : body.trim().slice(0, 4000),
        containsSpoilers: ratingOnly ? false : containsSpoilers,
        dimensions: Object.keys(parsedDimensions).length > 0 ? parsedDimensions : null,
        preferredTitle: allowPreferredTitleEdit ? preferredTitle.trim() : undefined,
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
        className="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-white/12 bg-[#0d1016] shadow-2xl"
      >
        <div className="flex items-start justify-between gap-4 border-b border-white/10 px-6 py-5">
          <div className="min-w-0">
            <div className="text-xs font-medium text-amber-300/90">
              {REVIEW_CATEGORY_LABELS[category]} · {mediaTitle}
            </div>
            <h2 className="mt-0.5 text-xl font-bold text-white">
              {initialReview ? 'Editar minha avaliação' : 'Escrever avaliação crítica'}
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

          {mediaPreview && (safeCover || mediaPreview.creator || mediaPreview.synopsis) && (
            <div className="flex flex-col gap-4 rounded-xl border border-white/10 bg-[#12161f] p-4 sm:flex-row">
              {safeCover && (
                <img
                  src={safeCover}
                  alt={mediaTitle}
                  className="h-32 w-22 shrink-0 rounded-lg border border-white/10 object-cover"
                />
              )}
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="text-sm font-bold text-white">
                  {mediaTitle}
                  {mediaPreview.year ? (
                    <span className="ml-2 text-xs font-normal text-slate-400">
                      ({mediaPreview.year})
                    </span>
                  ) : null}
                </div>
                {(mediaPreview.creator || mediaPreview.subtitle) && (
                  <div className="text-xs text-slate-300">
                    {[mediaPreview.creator, mediaPreview.subtitle].filter(Boolean).join(' · ')}
                  </div>
                )}
                {mediaPreview.synopsis && (
                  <p className="line-clamp-3 text-xs leading-relaxed text-slate-400">
                    {mediaPreview.synopsis}
                  </p>
                )}
              </div>
            </div>
          )}

          {allowPreferredTitleEdit && (
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-slate-300">
                Título preferido exibido no Atlas (opcional)
              </label>
              <input
                type="text"
                value={preferredTitle}
                onChange={(e) => setPreferredTitle(e.target.value)}
                placeholder="Deixe vazio para usar o título padrão"
                className="w-full rounded-xl border border-white/12 bg-[#0a0d12] px-3.5 py-2.5 text-sm text-white outline-none transition placeholder:text-slate-500 focus:border-amber-400/60"
              />
            </div>
          )}

          <div className="rounded-xl border border-white/10 bg-[#12161f] p-4">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex rounded-xl border border-white/10 bg-[#0a0d12] p-1">
                <button
                  type="button"
                  onClick={() => setRatingMode('simple')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    ratingMode === 'simple'
                      ? 'bg-white/15 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Sparkles className="h-3.5 w-3.5" />
                  Nota simples
                </button>
                <button
                  type="button"
                  onClick={() => setRatingMode('dimensions')}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    ratingMode === 'dimensions'
                      ? 'bg-amber-500/20 text-amber-200'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" />
                  9 dimensões
                </button>
              </div>

              <div className="flex items-center gap-2.5">
                <div className="text-right">
                  <div className="text-[11px] text-slate-400">Nota final (0 a 100)</div>
                  <div className={`text-sm font-bold ${band.textClass}`}>{band.label}</div>
                </div>
                {ratingMode === 'simple' && (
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
                    className="h-12 w-18 rounded-xl border border-white/15 bg-[#0a0d12] text-center text-lg font-bold text-white outline-none focus:border-amber-400/60"
                    aria-label="Nota numérica"
                  />
                )}
                <div
                  className={`flex h-12 w-12 items-center justify-center rounded-xl text-xl font-extrabold shadow-inner ${band.badgeBg} ${band.badgeText}`}
                >
                  {effectiveScore}
                </div>
              </div>
            </div>

            {ratingMode === 'simple' ? (
              <div>
                <ScoreRangeSlider score={score} onChange={setScore} />
                <div className="mt-2 flex justify-between text-[11px] text-slate-400">
                  <span>0 · Rejeição</span>
                  <span>50 · Misto</span>
                  <span>75 · Favorável</span>
                  <span>100 · Obra-prima</span>
                </div>
              </div>
            ) : (
              <NineDimensionsGrid
                values={dimensionInputs}
                onChange={(dim, val) =>
                  setDimensionInputs((prev) => ({ ...prev, [dim]: val }))
                }
              />
            )}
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
                Publique somente sua pontuação (simples ou pelas 9 dimensões) sem precisar escrever uma crítica.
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
