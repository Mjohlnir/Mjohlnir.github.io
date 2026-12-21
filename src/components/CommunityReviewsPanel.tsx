import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ExternalLink,
  Eye,
  EyeOff,
  MessageSquare,
  Pencil,
  Send,
  Star,
  ThumbsDown,
  ThumbsUp,
  Trash2,
} from 'lucide-react';
import type {
  AtlasCommunityMember,
  AtlasReview,
  AtlasUserRole,
  ReviewCategory,
} from '@/src/types/atlas';
import {
  doesReviewMatchMedia,
  getScoreBandMeta,
  REVIEW_CATEGORY_LABELS,
  summarizeReviews,
  tokenizeCommentWithMentions,
} from '@/src/lib/reviews';
import {
  addReviewCommentCloud,
  deleteReviewCloud,
  deleteReviewCommentCloud,
  listCommunityMembers,
  listReviewsCloud,
  toggleReviewReactionCloud,
  upsertReviewCloud,
} from '@/src/lib/cloud';
import { isSafeHttpUrl } from '@/src/lib/mediaHelpers';
import {
  ReviewEditorModal,
  type ReviewEditorDraft,
  type ReviewMediaPreviewMeta,
} from '@/src/components/ReviewEditorModal';

function formatPtDate(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '';
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' });
}

function getInitials(name: string): string {
  const parts = String(name || '?').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export const FormattedMentionText: React.FC<{ text: string }> = ({ text }) => {
  const tokens = tokenizeCommentWithMentions(text);
  return (
    <>
      {tokens.map((token, idx) =>
        token.type === 'mention' ? (
          <span
            key={`${idx}-${token.value}`}
            className="rounded bg-amber-500/15 px-1 py-0.5 font-semibold text-amber-300"
          >
            {token.value}
          </span>
        ) : (
          <React.Fragment key={idx}>{token.value}</React.Fragment>
        ),
      )}
    </>
  );
};

interface ReviewCardProps {
  review: AtlasReview;
  currentUserId?: string;
  currentUserRole?: AtlasUserRole;
  members: AtlasCommunityMember[];
  readOnly?: boolean;
  showMediaHeader?: boolean;
  onEdit?: (review: AtlasReview) => void;
  onOpenMedia?: (review: AtlasReview) => void;
  onUpdated: (updated: AtlasReview) => void;
  onDeleted: (reviewId: string) => void;
  onNotify?: (text: string, tone?: 'info' | 'error' | 'success') => void;
}

export const CommunityReviewCard: React.FC<ReviewCardProps> = ({
  review,
  currentUserId,
  currentUserRole,
  members,
  readOnly = false,
  showMediaHeader = false,
  onEdit,
  onOpenMedia,
  onUpdated,
  onDeleted,
  onNotify,
}) => {
  const [revealSpoiler, setRevealSpoiler] = useState(false);
  const [revealedCommentIds, setRevealedCommentIds] = useState<string[]>([]);
  const [commentText, setCommentText] = useState('');
  const [commentSpoiler, setCommentSpoiler] = useState(false);
  const [sendingComment, setSendingComment] = useState(false);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [showComments, setShowComments] = useState(review.comments.length > 0);
  const [busyReaction, setBusyReaction] = useState(false);

  const band = getScoreBandMeta(review.score);
  const isOwner = Boolean(currentUserId && review.authorUserId === currentUserId);
  const isAdmin = currentUserRole === 'admin';
  const canEdit = !readOnly && isOwner;
  const canDelete = !readOnly && (isOwner || isAdmin);
  const liked = Boolean(currentUserId && review.likes.includes(currentUserId));
  const disliked = Boolean(currentUserId && review.dislikes.includes(currentUserId));

  const mentionSuggestions = useMemo(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.toLowerCase();
    return members
      .filter((m) => !q || m.handle.toLowerCase().includes(q) || m.displayName.toLowerCase().includes(q))
      .slice(0, 6);
  }, [mentionQuery, members]);

  const handleCommentChange = (value: string) => {
    setCommentText(value);
    const match = value.match(/(?:^|\s)@([a-zA-Z0-9._-]{0,24})$/);
    setMentionQuery(match ? match[1] : null);
  };

  const insertMention = (member: AtlasCommunityMember) => {
    setCommentText((prev) =>
      prev.replace(/(^|\s)@[a-zA-Z0-9._-]{0,24}$/, `$1@${member.handle} `),
    );
    setMentionQuery(null);
  };

  const handleReaction = async (reaction: 'like' | 'dislike') => {
    if (readOnly || !currentUserId || busyReaction) return;
    setBusyReaction(true);
    try {
      const updated = await toggleReviewReactionCloud(review.id, reaction);
      onUpdated(updated);
    } catch (err) {
      onNotify?.(
        err instanceof Error ? err.message : 'Não foi possível registrar reação.',
        'error',
      );
    } finally {
      setBusyReaction(false);
    }
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly || !currentUserId || !commentText.trim() || sendingComment) return;
    setSendingComment(true);
    try {
      const updated = await addReviewCommentCloud(
        review.id,
        commentText.trim(),
        commentSpoiler,
      );
      onUpdated(updated);
      setCommentText('');
      setCommentSpoiler(false);
      setMentionQuery(null);
      setShowComments(true);
    } catch (err) {
      onNotify?.(
        err instanceof Error ? err.message : 'Não foi possível enviar comentário.',
        'error',
      );
    } finally {
      setSendingComment(false);
    }
  };

  const handleDeleteReview = async () => {
    if (!canDelete) return;
    try {
      await deleteReviewCloud(review.id);
      onDeleted(review.id);
      onNotify?.('Crítica removida.', 'info');
    } catch (err) {
      onNotify?.(
        err instanceof Error ? err.message : 'Não foi possível excluir a crítica.',
        'error',
      );
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    if (readOnly) return;
    try {
      const updated = await deleteReviewCommentCloud(review.id, commentId);
      onUpdated(updated);
    } catch (err) {
      onNotify?.(
        err instanceof Error ? err.message : 'Não foi possível remover comentário.',
        'error',
      );
    }
  };

  const safeSourceUrl = review.sourceUrl && isSafeHttpUrl(review.sourceUrl) ? review.sourceUrl : null;

  return (
    <article className="rounded-2xl border border-white/10 bg-[#10141c] p-5 transition hover:border-white/15">
      {showMediaHeader && (
        <div className="mb-4 flex items-center gap-3 border-b border-white/8 pb-3">
          {onOpenMedia ? (
            <button
              type="button"
              onClick={() => onOpenMedia(review)}
              className="group flex min-w-0 flex-1 items-center gap-3 text-left transition hover:opacity-95"
              title="Abrir dossiê desta obra"
            >
              {review.mediaCoverUrl && isSafeHttpUrl(review.mediaCoverUrl) ? (
                <img
                  src={review.mediaCoverUrl}
                  alt={review.mediaTitle}
                  className="h-14 w-10 shrink-0 rounded-lg border border-white/10 object-cover transition group-hover:border-amber-400/50"
                  loading="lazy"
                />
              ) : (
                <div className="flex h-14 w-10 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-xs font-bold text-slate-400 transition group-hover:border-amber-400/50">
                  {REVIEW_CATEGORY_LABELS[review.category].slice(0, 2).toUpperCase()}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate text-base font-semibold text-white group-hover:text-amber-200 group-hover:underline">
                    {review.mediaTitle}
                  </span>
                  {review.mediaYear && (
                    <span className="text-xs text-slate-400">({review.mediaYear})</span>
                  )}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-400">
                  <span className="rounded border border-white/12 bg-white/5 px-1.5 py-0.5 text-[11px] font-medium text-slate-200">
                    {REVIEW_CATEGORY_LABELS[review.category]}
                  </span>
                  {review.source === 'letterboxd' && (
                    <span className="rounded border border-emerald-400/25 bg-emerald-500/10 px-1.5 py-0.5 text-[11px] font-medium text-emerald-300">
                      Migrado do Letterboxd
                    </span>
                  )}
                  <span className="text-[11px] font-medium text-amber-300/80 group-hover:text-amber-200">
                    Abrir dossiê →
                  </span>
                </div>
              </div>
            </button>
          ) : (
            <>
              {review.mediaCoverUrl && isSafeHttpUrl(review.mediaCoverUrl) ? (
                <img
                  src={review.mediaCoverUrl}
                  alt={review.mediaTitle}
                  className="h-14 w-10 shrink-0 rounded-lg border border-white/10 object-cover"
                  loading="lazy"
                />
              ) : (
                <div className="flex h-14 w-10 shrink-0 items-center justify-center rounded-lg border border-white/10 bg-white/5 text-xs font-bold text-slate-400">
                  {REVIEW_CATEGORY_LABELS[review.category].slice(0, 2).toUpperCase()}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="truncate text-base font-semibold text-white">
                    {review.mediaTitle}
                  </span>
                  {review.mediaYear && (
                    <span className="text-xs text-slate-400">({review.mediaYear})</span>
                  )}
                </div>
                <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-400">
                  <span className="rounded border border-white/12 bg-white/5 px-1.5 py-0.5 text-[11px] font-medium text-slate-200">
                    {REVIEW_CATEGORY_LABELS[review.category]}
                  </span>
                  {review.source === 'letterboxd' && (
                    <span className="rounded border border-emerald-400/25 bg-emerald-500/10 px-1.5 py-0.5 text-[11px] font-medium text-emerald-300">
                      Migrado do Letterboxd
                    </span>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-white/12 bg-gradient-to-br from-slate-700 to-slate-900 text-xs font-bold text-white">
            {getInitials(review.authorName)}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-white">{review.authorName}</span>
              <span className="rounded border border-emerald-400/25 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-300">
                {review.authorRole === 'admin' ? 'Admin' : 'Membro'}
              </span>
              {!showMediaHeader && review.source === 'letterboxd' && (
                <span className="rounded border border-emerald-400/25 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                  Letterboxd
                </span>
              )}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-400">
              <span>{formatPtDate(review.updatedAt || review.createdAt)}</span>
              {safeSourceUrl && (
                <a
                  href={safeSourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-emerald-300 hover:text-emerald-200"
                >
                  Ver original
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <span className={`text-xs font-semibold ${band.textClass}`}>{band.shortLabel}</span>
          <div
            className={`flex h-10 w-10 items-center justify-center rounded-lg text-base font-extrabold ${band.badgeBg} ${band.badgeText}`}
          >
            {Math.round(review.score)}
          </div>
          {canEdit && onEdit && (
            <button
              type="button"
              onClick={() => onEdit(review)}
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white"
              title="Editar crítica"
              aria-label="Editar crítica"
            >
              <Pencil className="h-4 w-4" />
            </button>
          )}
          {canDelete && (
            <button
              type="button"
              onClick={handleDeleteReview}
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-500/15 hover:text-rose-300"
              title="Excluir crítica"
              aria-label="Excluir crítica"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      <div className="mt-4">
        {review.ratingOnly && !(review.body && review.body.trim().length > 0) ? (
          <div className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-[#0b0e14] px-3.5 py-2.5 text-sm text-slate-300">
            <Star className="h-4 w-4 text-emerald-400" />
            <span>
              <strong className="text-white">{review.authorName}</strong> optou apenas por dar nota à obra.
            </span>
          </div>
        ) : review.containsSpoilers && !revealSpoiler ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400/25 bg-amber-500/8 px-4 py-3">
            <div className="inline-flex items-center gap-2 text-sm text-amber-200">
              <EyeOff className="h-4 w-4 shrink-0" />
              Esta crítica contém spoilers.
            </div>
            <button
              type="button"
              onClick={() => setRevealSpoiler(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/35 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-100 hover:bg-amber-500/25"
            >
              <Eye className="h-3.5 w-3.5" />
              Revelar crítica
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            {review.title && (
              <h4 className="text-base font-bold text-white">{review.title}</h4>
            )}
            <p className="whitespace-pre-line text-sm leading-relaxed text-slate-200">
              {review.body}
            </p>
            {review.containsSpoilers && (
              <button
                type="button"
                onClick={() => setRevealSpoiler(false)}
                className="text-xs text-amber-300 hover:text-amber-200"
              >
                Ocultar spoilers novamente
              </button>
            )}
          </div>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-4 border-t border-white/8 pt-3 text-xs text-slate-400">
        <button
          type="button"
          disabled={readOnly || !currentUserId}
          onClick={() => handleReaction('like')}
          className={`inline-flex items-center gap-1.5 transition ${
            liked ? 'text-emerald-300' : 'hover:text-white'
          } disabled:cursor-default disabled:opacity-70`}
        >
          <ThumbsUp className="h-3.5 w-3.5" />
          <span>{review.likes.length}</span>
        </button>

        <button
          type="button"
          disabled={readOnly || !currentUserId}
          onClick={() => handleReaction('dislike')}
          className={`inline-flex items-center gap-1.5 transition ${
            disliked ? 'text-rose-300' : 'hover:text-white'
          } disabled:cursor-default disabled:opacity-70`}
        >
          <ThumbsDown className="h-3.5 w-3.5" />
          <span>{review.dislikes.length}</span>
        </button>

        <button
          type="button"
          onClick={() => setShowComments((v) => !v)}
          className="inline-flex items-center gap-1.5 transition hover:text-white"
        >
          <MessageSquare className="h-3.5 w-3.5" />
          <span>
            {review.comments.length > 0
              ? `Comentar (${review.comments.length})`
              : 'Comentar'}
          </span>
        </button>
      </div>

      {showComments && review.comments.length > 0 && (
        <div className="mt-3 space-y-2 border-t border-white/6 pt-3">
          {review.comments.map((comment) => {
            const commentIsMine = Boolean(currentUserId && comment.authorUserId === currentUserId);
            const canDeleteComment = !readOnly && (commentIsMine || isAdmin);
            const revealed = revealedCommentIds.includes(comment.id);
            return (
              <div
                key={comment.id}
                className="rounded-xl border border-white/8 bg-[#0b0e14] px-3.5 py-2.5 text-sm"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-white">{comment.authorName}</span>
                    {comment.authorRole === 'admin' && (
                      <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber-300">
                        Admin
                      </span>
                    )}
                    <span className="text-slate-500">{formatPtDate(comment.createdAt)}</span>
                  </div>
                  {canDeleteComment && (
                    <button
                      type="button"
                      onClick={() => handleDeleteComment(comment.id)}
                      className="rounded p-1 text-slate-500 hover:bg-rose-500/15 hover:text-rose-300"
                      title="Excluir comentário"
                      aria-label="Excluir comentário"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {comment.containsSpoilers && !revealed ? (
                  <button
                    type="button"
                    onClick={() => setRevealedCommentIds((prev) => [...prev, comment.id])}
                    className="mt-1.5 inline-flex items-center gap-1.5 rounded-lg border border-amber-400/25 bg-amber-500/10 px-2.5 py-1 text-xs text-amber-200 hover:bg-amber-500/20"
                  >
                    <Eye className="h-3 w-3" />
                    Comentário com spoiler · Clique para ver
                  </button>
                ) : (
                  <p className="mt-1.5 whitespace-pre-line text-sm leading-relaxed text-slate-200">
                    <FormattedMentionText text={comment.body} />
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}

      {!readOnly && currentUserId && (
        <form onSubmit={handleAddComment} className="relative mt-3">
          {mentionSuggestions.length > 0 && (
            <div className="absolute bottom-full left-0 z-20 mb-2 w-72 overflow-hidden rounded-xl border border-white/15 bg-[#0c0f15] shadow-xl">
              <div className="border-b border-white/8 px-3 py-1.5 text-[11px] font-medium text-slate-400">
                Mencionar usuário
              </div>
              {mentionSuggestions.map((m) => (
                <button
                  key={m.userId}
                  type="button"
                  onClick={() => insertMention(m)}
                  className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition hover:bg-white/10"
                >
                  <span className="truncate font-medium text-white">{m.displayName}</span>
                  <span className="shrink-0 font-mono text-amber-300">@{m.handle}</span>
                </button>
              ))}
            </div>
          )}

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <input
              type="text"
              maxLength={1000}
              value={commentText}
              onChange={(e) => handleCommentChange(e.target.value)}
              placeholder="Escreva um comentário... (digite @ para mencionar)"
              className="flex-1 rounded-xl border border-white/10 bg-[#0b0e14] px-3.5 py-2 text-xs text-white outline-none transition placeholder:text-slate-500 focus:border-amber-400/50"
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setCommentSpoiler((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-xl border px-3 py-2 text-xs font-medium transition ${
                  commentSpoiler
                    ? 'border-amber-400/40 bg-amber-500/15 text-amber-200'
                    : 'border-white/10 bg-[#0b0e14] text-slate-300 hover:bg-white/5'
                }`}
                aria-pressed={commentSpoiler}
              >
                <EyeOff className="h-3.5 w-3.5" />
                Spoiler
              </button>
              <button
                type="submit"
                disabled={sendingComment || !commentText.trim()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-slate-100 px-3.5 py-2 text-xs font-semibold text-[#0d1016] transition hover:bg-white disabled:opacity-40"
              >
                <Send className="h-3.5 w-3.5" />
                Enviar
              </button>
            </div>
          </div>
        </form>
      )}
    </article>
  );
};

interface CommunityReviewsPanelProps {
  mediaKey: string;
  category: ReviewCategory;
  mediaTitle: string;
  mediaCoverUrl?: string | null;
  mediaYear?: number | null;
  mediaPreview?: ReviewMediaPreviewMeta | null;
  initialDimensions?: Record<string, number> | null;
  onSaveDimensions?: (dims: Record<string, number>) => Promise<void>;
  allowPreferredTitleEdit?: boolean;
  initialPreferredTitle?: string;
  onSavePreferredTitle?: (nextTitle: string) => Promise<void>;
  matchTitles?: Array<string | null | undefined>;
  openEditorSignal?: number;
  currentUserId?: string;
  currentUserRole?: AtlasUserRole;
  readOnly?: boolean;
  preloadedReviews?: AtlasReview[];
  onNotify?: (text: string, tone?: 'info' | 'error' | 'success') => void;
}

export const CommunityReviewsPanel: React.FC<CommunityReviewsPanelProps> = ({
  mediaKey,
  category,
  mediaTitle,
  mediaCoverUrl,
  mediaYear,
  mediaPreview,
  initialDimensions,
  onSaveDimensions,
  allowPreferredTitleEdit = false,
  initialPreferredTitle,
  onSavePreferredTitle,
  matchTitles,
  openEditorSignal = 0,
  currentUserId,
  currentUserRole,
  readOnly = false,
  preloadedReviews,
  onNotify,
}) => {
  const matchTargetKey = (matchTitles || []).filter(Boolean).join('|');
  const [reviews, setReviews] = useState<AtlasReview[]>(() =>
    preloadedReviews
      ? preloadedReviews.filter((r) =>
          doesReviewMatchMedia(r, {
            mediaKey,
            category,
            title: mediaTitle,
            altTitles: matchTitles,
            year: mediaYear,
          }),
        )
      : [],
  );
  const [members, setMembers] = useState<AtlasCommunityMember[]>([]);
  const [loading, setLoading] = useState(!readOnly);
  const [editorOpen, setEditorOpen] = useState(false);
  const reviewsAnchorRef = useRef<HTMLDivElement | null>(null);
  const lastSignalRef = useRef(0);

  useEffect(() => {
    if (!readOnly && openEditorSignal > 0 && openEditorSignal !== lastSignalRef.current) {
      lastSignalRef.current = openEditorSignal;
      setEditorOpen(true);
    }
  }, [openEditorSignal, readOnly]);

  useEffect(() => {
    const matchTarget = {
      mediaKey,
      category,
      title: mediaTitle,
      altTitles: matchTitles,
      year: mediaYear,
    };
    if (readOnly) {
      setReviews(
        preloadedReviews
          ? preloadedReviews.filter((r) => doesReviewMatchMedia(r, matchTarget))
          : [],
      );
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    const hasTitleAliases = Boolean(matchTargetKey);
    Promise.all([
      hasTitleAliases ? listReviewsCloud() : listReviewsCloud({ mediaKey }),
      listCommunityMembers().catch(() => [] as AtlasCommunityMember[]),
    ])
      .then(([revRows, memberRows]) => {
        if (!active) return;
        const matched = hasTitleAliases
          ? revRows.filter((r) => doesReviewMatchMedia(r, matchTarget))
          : revRows;
        setReviews(matched);
        setMembers(memberRows);
      })
      .catch(() => {
        if (active) setReviews([]);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [mediaKey, category, mediaTitle, mediaYear, matchTargetKey, readOnly, preloadedReviews]);

  const summary = useMemo(() => summarizeReviews(reviews), [reviews]);
  const averageBand = summary.mean !== null ? getScoreBandMeta(summary.mean) : null;
  const myReview = useMemo(
    () => (currentUserId ? reviews.find((r) => r.authorUserId === currentUserId) || null : null),
    [reviews, currentUserId],
  );

  const positivePct = summary.count ? (summary.positive / summary.count) * 100 : 0;
  const mixedPct = summary.count ? (summary.mixed / summary.count) * 100 : 0;
  const negativePct = summary.count ? (summary.negative / summary.count) * 100 : 0;

  const handleSave = async (draft: ReviewEditorDraft) => {
    if (draft.dimensions && Object.keys(draft.dimensions).length > 0 && onSaveDimensions) {
      await onSaveDimensions(draft.dimensions);
    }
    if (allowPreferredTitleEdit && draft.preferredTitle !== undefined && onSavePreferredTitle) {
      await onSavePreferredTitle(draft.preferredTitle);
    }
    const saved = await upsertReviewCloud({
      mediaKey,
      category,
      mediaTitle,
      mediaCoverUrl: mediaCoverUrl ?? null,
      mediaYear: mediaYear ?? null,
      score: draft.score,
      title: draft.title,
      body: draft.body,
      ratingOnly: draft.ratingOnly,
      containsSpoilers: draft.containsSpoilers,
      source: 'atlas',
    });
    setReviews((prev) => {
      const rest = prev.filter((item) => item.id !== saved.id);
      return [saved, ...rest];
    });
    onNotify?.('Sua avaliação foi publicada!', 'success');
    window.setTimeout(() => {
      reviewsAnchorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 120);
  };

  return (
    <section ref={reviewsAnchorRef} id="atlas-community-reviews" className="scroll-mt-24 space-y-4">
      <div className="rounded-2xl border border-white/10 bg-[#10141c] p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div
              className={`flex h-16 w-16 shrink-0 items-center justify-center rounded-xl text-2xl font-extrabold shadow-inner ${
                averageBand
                  ? `${averageBand.badgeBg} ${averageBand.badgeText}`
                  : 'border border-white/12 bg-white/5 text-slate-400'
              }`}
            >
              {summary.mean !== null ? summary.mean : '—'}
            </div>
            <div>
              <div
                className={`text-lg font-bold ${
                  averageBand ? averageBand.textClass : 'text-slate-200'
                }`}
              >
                {averageBand ? averageBand.label : 'Sem avaliações ainda'}
              </div>
              <div className="text-xs text-slate-400">
                {summary.count === 0
                  ? 'Seja o primeiro a publicar uma nota ou crítica desta obra.'
                  : `Baseado em ${summary.count} ${
                      summary.count === 1 ? 'crítica da comunidade' : 'críticas da comunidade'
                    }`}
              </div>
            </div>
          </div>

          {!readOnly && currentUserId && (
            <button
              type="button"
              onClick={() => setEditorOpen(true)}
              className="rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-[#0d1016] transition hover:bg-slate-200"
            >
              {myReview ? 'Editar minha avaliação' : 'Avaliar esta obra'}
            </button>
          )}
        </div>

        <div className="mt-4">
          <div className="flex h-2 w-full overflow-hidden rounded-full bg-white/10">
            {positivePct > 0 && (
              <div className="bg-emerald-500 transition-all" style={{ width: `${positivePct}%` }} />
            )}
            {mixedPct > 0 && (
              <div className="bg-amber-400 transition-all" style={{ width: `${mixedPct}%` }} />
            )}
            {negativePct > 0 && (
              <div className="bg-rose-500 transition-all" style={{ width: `${negativePct}%` }} />
            )}
          </div>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
            <span>
              Positivas (75–100): <strong className="text-white">{summary.positive}</strong> ·
              Mistas (50–74): <strong className="text-white">{summary.mixed}</strong> ·
              Desfavoráveis (0–49): <strong className="text-white">{summary.negative}</strong>
            </span>
            {summary.min !== null && summary.max !== null && (
              <span>
                Faixa: <strong className="text-white">{summary.min}–{summary.max}</strong>
              </span>
            )}
          </div>
        </div>
      </div>

      <div className="space-y-3">
        <div>
          <h3 className="text-base font-bold text-white">Críticas da comunidade</h3>
          <p className="text-xs text-slate-400">
            Cada avaliação compõe diretamente a média do grupo e abre espaço para debate com menções @usuario.
          </p>
        </div>

        {loading ? (
          <div className="rounded-xl border border-white/10 bg-[#10141c] p-5 text-sm text-slate-400">
            Carregando críticas...
          </div>
        ) : reviews.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/12 bg-[#0d1118] p-6 text-center text-sm text-slate-400">
            Nenhuma crítica publicada ainda para esta obra.
          </div>
        ) : (
          <div className="space-y-3">
            {reviews.map((review) => (
              <CommunityReviewCard
                key={review.id}
                review={review}
                currentUserId={currentUserId}
                currentUserRole={currentUserRole}
                members={members}
                readOnly={readOnly}
                onEdit={() => setEditorOpen(true)}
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
      </div>

      {!readOnly && (
        <ReviewEditorModal
          open={editorOpen}
          mediaTitle={mediaTitle}
          category={category}
          mediaPreview={
            mediaPreview || {
              coverUrl: mediaCoverUrl ?? null,
              year: mediaYear ?? null,
            }
          }
          initialReview={myReview}
          initialDimensions={initialDimensions}
          allowPreferredTitleEdit={allowPreferredTitleEdit}
          initialPreferredTitle={initialPreferredTitle}
          onClose={() => setEditorOpen(false)}
          onSave={handleSave}
        />
      )}
    </section>
  );
};
