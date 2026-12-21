import React, { useEffect, useMemo, useState } from 'react';
import { MessageSquareQuote, Plus, Search, X } from 'lucide-react';
import type {
  AtlasCommunityMember,
  AtlasReview,
  AtlasUserRole,
  ReviewCategory,
} from '@/src/types/atlas';
import { getScoreBandMeta, REVIEW_CATEGORY_LABELS } from '@/src/lib/reviews';
import {
  listCommunityMembers,
  listReviewsCloud,
  upsertReviewCloud,
} from '@/src/lib/cloud';
import { CommunityReviewCard } from '@/src/components/CommunityReviewsPanel';

interface ReviewsHubViewProps {
  currentUserId?: string;
  currentUserRole?: AtlasUserRole;
  readOnly?: boolean;
  preloadedReviews?: AtlasReview[];
  ownerDisplayName?: string;
  onNotify?: (text: string, tone?: 'info' | 'error' | 'success') => void;
}

const CATEGORY_TABS: Array<{ id: ReviewCategory | 'all'; label: string }> = [
  { id: 'all', label: 'Todas' },
  { id: 'anime', label: 'Animes' },
  { id: 'manga', label: 'Mangás' },
  { id: 'series', label: 'Séries' },
  { id: 'movie', label: 'Filmes' },
  { id: 'comic', label: 'Quadrinhos' },
];

type SortMode = 'recent' | 'score_desc' | 'score_asc' | 'comments';

function slugifyKey(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 72);
}

export const ReviewsHubView: React.FC<ReviewsHubViewProps> = ({
  currentUserId,
  currentUserRole,
  readOnly = false,
  preloadedReviews,
  ownerDisplayName,
  onNotify,
}) => {
  const [reviews, setReviews] = useState<AtlasReview[]>(preloadedReviews || []);
  const [members, setMembers] = useState<AtlasCommunityMember[]>([]);
  const [loading, setLoading] = useState(!readOnly);
  const [category, setCategory] = useState<ReviewCategory | 'all'>('all');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortMode>('recent');
  const [newOpen, setNewOpen] = useState(false);
  const [editingReview, setEditingReview] = useState<AtlasReview | null>(null);

  // Composer state for New/Edit Review modal
  const [draftCategory, setDraftCategory] = useState<ReviewCategory>('anime');
  const [draftMediaTitle, setDraftMediaTitle] = useState('');
  const [draftMediaYear, setDraftMediaYear] = useState('');
  const [draftScore, setDraftScore] = useState(85);
  const [draftRatingOnly, setDraftRatingOnly] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftBody, setDraftBody] = useState('');
  const [draftSpoilers, setDraftSpoilers] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (readOnly) {
      setReviews(preloadedReviews || []);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    Promise.all([
      listReviewsCloud(),
      listCommunityMembers().catch(() => [] as AtlasCommunityMember[]),
    ])
      .then(([revRows, memberRows]) => {
        if (!active) return;
        setReviews(revRows);
        setMembers(memberRows);
      })
      .catch((err) => {
        if (active) {
          onNotify?.(
            err instanceof Error ? err.message : 'Não foi possível carregar as críticas.',
            'error',
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [readOnly, preloadedReviews]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = reviews.filter((r) => {
      if (category !== 'all' && r.category !== category) return false;
      if (!q) return true;
      return (
        r.mediaTitle.toLowerCase().includes(q) ||
        r.authorName.toLowerCase().includes(q) ||
        r.title.toLowerCase().includes(q) ||
        r.body.toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      if (sort === 'score_desc') return b.score - a.score;
      if (sort === 'score_asc') return a.score - b.score;
      if (sort === 'comments') return b.comments.length - a.comments.length;
      return String(b.updatedAt || b.createdAt).localeCompare(
        String(a.updatedAt || a.createdAt),
      );
    });
  }, [reviews, category, query, sort]);

  const counts = useMemo(() => {
    const map: Record<string, number> = { all: reviews.length };
    for (const r of reviews) map[r.category] = (map[r.category] || 0) + 1;
    return map;
  }, [reviews]);

  const openNewModal = () => {
    setEditingReview(null);
    setDraftCategory(category === 'all' ? 'movie' : category);
    setDraftMediaTitle('');
    setDraftMediaYear('');
    setDraftScore(85);
    setDraftRatingOnly(false);
    setDraftTitle('');
    setDraftBody('');
    setDraftSpoilers(false);
    setFormError(null);
    setNewOpen(true);
  };

  const openEditModal = (review: AtlasReview) => {
    setEditingReview(review);
    setDraftCategory(review.category);
    setDraftMediaTitle(review.mediaTitle);
    setDraftMediaYear(review.mediaYear ? String(review.mediaYear) : '');
    setDraftScore(Math.round(review.score));
    setDraftRatingOnly(review.ratingOnly);
    setDraftTitle(review.title);
    setDraftBody(review.body);
    setDraftSpoilers(review.containsSpoilers);
    setFormError(null);
    setNewOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const titleTrim = draftMediaTitle.trim();
    if (!titleTrim) {
      setFormError('Informe o nome da obra.');
      return;
    }
    if (!draftRatingOnly && !draftBody.trim()) {
      setFormError('Escreva sua crítica ou marque "Dar apenas nota".');
      return;
    }
    const yearNum = Number(draftMediaYear);
    const mediaYear =
      draftMediaYear.trim() && Number.isInteger(yearNum) && yearNum >= 1888 && yearNum <= 2100
        ? yearNum
        : null;
    const mediaKey =
      editingReview?.mediaKey ||
      `${draftCategory}:manual:${slugifyKey(titleTrim) || 'obra'}${mediaYear ? `-${mediaYear}` : ''}`;

    setSaving(true);
    setFormError(null);
    try {
      const saved = await upsertReviewCloud({
        mediaKey,
        category: draftCategory,
        mediaTitle: titleTrim,
        mediaCoverUrl: editingReview?.mediaCoverUrl ?? null,
        mediaYear,
        score: Math.max(0, Math.min(100, Math.round(draftScore))),
        title: draftRatingOnly ? '' : draftTitle.trim().slice(0, 140),
        body: draftRatingOnly ? '' : draftBody.trim().slice(0, 4000),
        ratingOnly: draftRatingOnly,
        containsSpoilers: draftRatingOnly ? false : draftSpoilers,
        source: editingReview?.source || 'atlas',
        sourceUrl: editingReview?.sourceUrl ?? null,
      });
      setReviews((prev) => [saved, ...prev.filter((item) => item.id !== saved.id)]);
      setNewOpen(false);
      onNotify?.('Crítica salva com sucesso!', 'success');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Não foi possível salvar a crítica.');
    } finally {
      setSaving(false);
    }
  };

  const band = getScoreBandMeta(draftScore);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.18em] text-amber-300/90">
            <MessageSquareQuote className="h-4 w-4" />
            {readOnly && ownerDisplayName
              ? `Críticas de ${ownerDisplayName}`
              : 'Comunidade & Críticas'}
          </div>
          <h2 className="mt-1 text-2xl font-bold text-white">Críticas e notas</h2>
          <p className="mt-1 text-sm text-slate-400">
            {readOnly
              ? 'Análises e notas publicadas neste perfil, incluindo críticas migradas do Letterboxd.'
              : 'Veja as análises de outros usuários em animes, mangás, séries, filmes e quadrinhos, com comentários e menções @usuario.'}
          </p>
        </div>

        {!readOnly && currentUserId && (
          <button
            type="button"
            onClick={openNewModal}
            className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-[#140e06] transition hover:bg-amber-400"
          >
            <Plus className="h-4 w-4" />
            Nova crítica
          </button>
        )}
      </div>

      <div className="flex flex-col gap-3 rounded-2xl border border-white/10 bg-[#0f131b] p-4">
        <div className="flex flex-wrap items-center gap-2">
          {CATEGORY_TABS.map((tab) => {
            const active = category === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategory(tab.id)}
                className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                  active
                    ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
                    : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                }`}
              >
                {tab.label} ({counts[tab.id] || 0})
              </button>
            );
          })}
        </div>

        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filtrar por obra, autor ou trecho da crítica..."
              className="w-full rounded-xl border border-white/10 bg-[#0a0d12] py-2 pl-9 pr-3 text-sm text-white outline-none placeholder:text-slate-500 focus:border-amber-400/50"
            />
          </div>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as SortMode)}
            className="rounded-xl border border-white/10 bg-[#0a0d12] px-3 py-2 text-sm text-slate-200 outline-none focus:border-amber-400/50"
          >
            <option value="recent">Mais recentes</option>
            <option value="score_desc">Maior nota</option>
            <option value="score_asc">Menor nota</option>
            <option value="comments">Mais comentadas</option>
          </select>
        </div>
      </div>

      {loading ? (
        <div className="rounded-2xl border border-white/10 bg-[#0f131b] p-8 text-center text-sm text-slate-400">
          Carregando críticas...
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/12 bg-[#0d1118] p-10 text-center">
          <p className="text-sm font-medium text-slate-200">
            Nenhuma crítica encontrada para os filtros atuais.
          </p>
          <p className="mt-1 text-xs text-slate-400">
            Você pode avaliar qualquer obra direto no dossiê, importar seu CSV do Letterboxd ou clicar em "Nova crítica".
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((review) => (
            <CommunityReviewCard
              key={review.id}
              review={review}
              currentUserId={currentUserId}
              currentUserRole={currentUserRole}
              members={members}
              readOnly={readOnly}
              showMediaHeader
              onEdit={openEditModal}
              onUpdated={(updated) =>
                setReviews((prev) => prev.map((r) => (r.id === updated.id ? updated : r)))
              }
              onDeleted={(reviewId) =>
                setReviews((prev) => prev.filter((r) => r.id !== reviewId))
              }
              onNotify={onNotify}
            />
          ))}
        </div>
      )}

      {!readOnly && newOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Nova crítica"
        >
          <form
            onSubmit={handleSave}
            className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/12 bg-[#0d1016] shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-white/10 px-6 py-5">
              <h3 className="text-lg font-bold text-white">
                {editingReview ? 'Editar crítica' : 'Publicar nova crítica'}
              </h3>
              <button
                type="button"
                onClick={() => setNewOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
              {formError && (
                <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
                  {formError}
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-[160px_1fr_100px]">
                <select
                  value={draftCategory}
                  onChange={(e) => setDraftCategory(e.target.value as ReviewCategory)}
                  disabled={Boolean(editingReview)}
                  className="rounded-xl border border-white/12 bg-[#0a0d12] px-3 py-2.5 text-sm text-white outline-none focus:border-amber-400/50 disabled:opacity-60"
                >
                  {(Object.keys(REVIEW_CATEGORY_LABELS) as ReviewCategory[]).map((cat) => (
                    <option key={cat} value={cat}>
                      {REVIEW_CATEGORY_LABELS[cat]}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={draftMediaTitle}
                  onChange={(e) => setDraftMediaTitle(e.target.value)}
                  disabled={Boolean(editingReview)}
                  placeholder="Nome da obra"
                  className="rounded-xl border border-white/12 bg-[#0a0d12] px-3.5 py-2.5 text-sm text-white outline-none placeholder:text-slate-500 focus:border-amber-400/50 disabled:opacity-60"
                />
                <input
                  type="number"
                  value={draftMediaYear}
                  onChange={(e) => setDraftMediaYear(e.target.value)}
                  placeholder="Ano"
                  className="rounded-xl border border-white/12 bg-[#0a0d12] px-3 py-2.5 text-sm text-white outline-none placeholder:text-slate-500 focus:border-amber-400/50"
                />
              </div>

              <div className="rounded-xl border border-white/10 bg-[#12161f] p-4">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <div className="text-xs text-slate-400">Sua nota (0 a 100)</div>
                    <div className={`text-base font-bold ${band.textClass}`}>{band.label}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={draftScore}
                      onChange={(e) =>
                        setDraftScore(Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0))))
                      }
                      className="h-11 w-16 rounded-xl border border-white/12 bg-[#0a0d12] text-center text-base font-bold text-white"
                    />
                    <div
                      className={`flex h-11 w-11 items-center justify-center rounded-xl text-lg font-extrabold ${band.badgeBg} ${band.badgeText}`}
                    >
                      {draftScore}
                    </div>
                  </div>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={draftScore}
                  onChange={(e) => setDraftScore(Number(e.target.value))}
                  className="mt-3 h-2 w-full cursor-pointer accent-emerald-500"
                />
              </div>

              <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-white/10 bg-[#12161f] px-4 py-3 text-sm text-white">
                <input
                  type="checkbox"
                  checked={draftRatingOnly}
                  onChange={(e) => setDraftRatingOnly(e.target.checked)}
                  className="h-4 w-4 accent-emerald-500"
                />
                Dar apenas nota (sem texto de crítica)
              </label>

              {!draftRatingOnly && (
                <>
                  <input
                    type="text"
                    maxLength={140}
                    value={draftTitle}
                    onChange={(e) => setDraftTitle(e.target.value)}
                    placeholder="Título da crítica (opcional)"
                    className="w-full rounded-xl border border-white/12 bg-[#0a0d12] px-3.5 py-2.5 text-sm text-white outline-none placeholder:text-slate-500 focus:border-amber-400/50"
                  />
                  <textarea
                    rows={5}
                    maxLength={4000}
                    value={draftBody}
                    onChange={(e) => setDraftBody(e.target.value)}
                    placeholder="Escreva sua análise completa..."
                    className="w-full rounded-xl border border-white/12 bg-[#0a0d12] px-3.5 py-3 text-sm text-white outline-none placeholder:text-slate-500 focus:border-amber-400/50"
                  />
                  <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-white/10 bg-[#12161f] px-4 py-3 text-sm text-white">
                    <input
                      type="checkbox"
                      checked={draftSpoilers}
                      onChange={(e) => setDraftSpoilers(e.target.checked)}
                      className="h-4 w-4 accent-amber-500"
                    />
                    Esta crítica contém spoilers
                  </label>
                </>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-white/10 bg-[#0b0e14] px-6 py-4">
              <button
                type="button"
                onClick={() => setNewOpen(false)}
                className="rounded-xl border border-white/12 bg-white/5 px-4 py-2 text-sm text-slate-200 hover:bg-white/10"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-xl bg-white px-5 py-2 text-sm font-semibold text-[#0d1016] hover:bg-slate-200 disabled:opacity-50"
              >
                {saving ? 'Salvando...' : 'Publicar'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
