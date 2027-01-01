import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Loader2,
  UserRound,
  X,
} from 'lucide-react';
import { fetchAniListStaffDossier } from '@/src/lib/anilist';
import { buildPersonPortfolioSummary, type PersonPortfolioWork } from '@/src/lib/mediaHelpers';
import { fetchTmdbPersonCloud } from '@/src/lib/tmdb';
import type {
  AniListStaffDossier,
  ComicEntry,
  LibraryEntry,
  ManualWatchEntriesMap,
  TmdbMediaType,
  TmdbPersonDossier,
} from '@/src/types/atlas';

export type PersonDossierTarget =
  | {
      kind: 'tmdb';
      id: number;
      name: string;
      role?: string | null;
      photoUrl?: string | null;
    }
  | {
      kind: 'anilist';
      id: number;
      name: string;
      role?: string | null;
      photoUrl?: string | null;
    };

interface PersonDossierModalProps {
  person: PersonDossierTarget | null;
  onClose: () => void;
  animeEntries: LibraryEntry[];
  mangaEntries: LibraryEntry[];
  comicsEntries?: ComicEntry[];
  manualWatchEntries?: ManualWatchEntriesMap;
  tmdbWatchGroupsByKey?: Map<
    string,
    {
      title: string;
      ptTitle?: string | null;
      originalTitle?: string | null;
      englishTitle?: string | null;
      completed: boolean;
      inProgress?: boolean;
      posterUrl?: string | null;
      year?: number | null;
    }
  >;
  aliases?: Record<string, string>;
  onOpenTmdb?: (tmdbId: number, mediaType: TmdbMediaType, fromPerson?: PersonDossierTarget) => void;
  onOpenMediaById?: (
    mediaId: number,
    type: 'ANIME' | 'MANGA',
    fromPerson?: PersonDossierTarget,
  ) => void;
  variant?: 'modal' | 'page';
  backLabel?: string;
}

const CREDITS_PER_PAGE = 12;

const TMDB_DEPT_LABELS: Record<string, string> = {
  acting: 'Atuação',
  directing: 'Direção',
  writing: 'Roteiro',
  production: 'Produção',
  creator: 'Criação',
  sound: 'Música & Som',
  camera: 'Fotografia',
  editing: 'Montagem',
  art: 'Direção de arte',
  'visual effects': 'Efeitos visuais',
  'costume & make-up': 'Figurino & Maquiagem',
};

function resolvePersonEyebrowLabel(
  person: PersonDossierTarget,
  tmdbData: TmdbPersonDossier | null,
  anilistData: AniListStaffDossier | null,
): string {
  const roleHint = (person.role || '').trim();
  const dept = (tmdbData?.knownForDepartment || '').trim().toLowerCase();
  const primaryOcc = anilistData?.primaryOccupations?.[0]?.trim() || '';
  if (person.kind === 'tmdb') {
    const mappedDept = dept ? TMDB_DEPT_LABELS[dept] || tmdbData?.knownForDepartment : '';
    if (roleHint && !/^personagem|^elenco$/i.test(roleHint)) {
      if (/^(atriz|ator|diretor|diretora|criador|criadora|roteirista|produtor|produtora|compositor|compositora)$/i.test(roleHint)) {
        return roleHint;
      }
    }
    if (mappedDept) return mappedDept;
    return roleHint ? 'Elenco / Equipe' : 'Ficha de pessoa';
  }
  if (primaryOcc) return primaryOcc;
  return roleHint || 'Equipe criativa';
}

export default function PersonDossierModal({
  person,
  onClose,
  animeEntries,
  mangaEntries,
  comicsEntries = [],
  manualWatchEntries = {},
  tmdbWatchGroupsByKey,
  aliases = {},
  onOpenTmdb,
  onOpenMediaById,
  variant = 'modal',
  backLabel,
}: PersonDossierModalProps) {
  const [scopeMode, setScopeMode] = useState<'collection' | 'catalog'>('catalog');
  const [tmdbData, setTmdbData] = useState<TmdbPersonDossier | null>(null);
  const [anilistData, setAnilistData] = useState<AniListStaffDossier | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState(0);

  useEffect(() => {
    if (!person) return;
    setScopeMode('catalog');
    setPage(0);
    setError(null);
    setTmdbData(null);
    setAnilistData(null);

    let cancelled = false;
    setLoading(true);

    if (person.kind === 'tmdb') {
      fetchTmdbPersonCloud(person.id)
        .then((res) => {
          if (cancelled) return;
          if (res.person) {
            setTmdbData(res.person);
          } else {
            setError(res.error || 'Biografia detalhada não encontrada no TMDB.');
          }
        })
        .catch(() => {
          if (!cancelled) setError('Não foi possível carregar os dados desta pessoa.');
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    } else {
      fetchAniListStaffDossier(person.id)
        .then((data) => {
          if (cancelled) return;
          if (data) {
            setAnilistData(data);
          } else {
            setError('Biografia detalhada não encontrada no AniList.');
          }
        })
        .catch(() => {
          if (!cancelled) setError('Não foi possível carregar os dados desta pessoa.');
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }

    return () => {
      cancelled = true;
    };
  }, [person]);

  useEffect(() => {
    if (!person) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [person, onClose]);

  const portfolio = useMemo(() => {
    if (!person) {
      return { works: [], catalogCount: 0, completedCount: 0, totalCount: 0, badges: [] };
    }
    const tmdbCredits = tmdbData
      ? [...(tmdbData.crewCredits || []), ...(tmdbData.castCredits || [])]
      : [];
    const anilistCredits = anilistData?.credits || [];

    return buildPersonPortfolioSummary({
      personName: tmdbData?.name || anilistData?.name || person.name,
      roleHint: person.role || tmdbData?.knownForDepartment || anilistData?.primaryOccupations?.[0] || null,
      tmdbCredits,
      anilistCredits,
      animeEntries,
      mangaEntries,
      comicsEntries,
      tmdbWatchGroupsByKey,
      manualWatchEntries,
      aliases,
    });
  }, [
    person,
    tmdbData,
    anilistData,
    animeEntries,
    mangaEntries,
    comicsEntries,
    tmdbWatchGroupsByKey,
    manualWatchEntries,
    aliases,
  ]);

  if (!person) return null;

  const displayName = tmdbData?.name || anilistData?.name || person.name;
  const photoUrl = tmdbData?.profileUrl || anilistData?.imageUrl || person.photoUrl || null;
  const biography =
    tmdbData?.biography?.trim() ||
    anilistData?.description?.trim() ||
    null;
  const externalUrl = tmdbData?.tmdbUrl || anilistData?.siteUrl || null;
  const subtitleParts = [
    person.role || tmdbData?.knownForDepartment || anilistData?.primaryOccupations?.slice(0, 2).join(', '),
    tmdbData?.placeOfBirth || anilistData?.homeTown,
    tmdbData?.birthday ? `Nasc. ${tmdbData.birthday}` : null,
  ].filter(Boolean);

  const scopedWorks =
    scopeMode === 'collection' ? portfolio.works.filter((w) => w.inCatalog) : portfolio.works;
  const totalPages = Math.max(1, Math.ceil(scopedWorks.length / CREDITS_PER_PAGE));
  const safePage = Math.min(page, totalPages - 1);
  const visibleWorks = scopedWorks.slice(
    safePage * CREDITS_PER_PAGE,
    (safePage + 1) * CREDITS_PER_PAGE,
  );

  const handleOpenWork = (work: PersonPortfolioWork) => {
    if (!person) return;
    if (work.tmdbId && work.tmdbMediaType && onOpenTmdb) {
      if (variant !== 'page') onClose();
      onOpenTmdb(work.tmdbId, work.tmdbMediaType, person);
      return;
    }
    if (work.anilistId && (work.kind === 'ANIME' || work.kind === 'MANGA') && onOpenMediaById) {
      if (variant !== 'page') onClose();
      onOpenMediaById(work.anilistId, work.kind, person);
    }
  };

  const innerContent = (
      <div
        className={
          variant === 'page'
            ? 'relative w-full rounded-2xl border border-white/[0.08] bg-[#0d1420] shadow-lg'
            : 'relative max-h-[88vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-white/[0.1] bg-[#0d1420] shadow-2xl'
        }
        onClick={(e) => e.stopPropagation()}
      >
        {variant === 'page' ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] px-4 py-3 sm:px-6 md:px-8">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#111927] px-3 py-1.5 text-xs font-semibold text-white transition hover:border-[#eab56b]/50"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              {backLabel || 'Voltar'}
            </button>
            {externalUrl && (
              <a
                href={externalUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-xs font-medium text-[#9eb0c7] hover:text-white"
              >
                Perfil externo
                <ExternalLink className="h-3 w-3" aria-hidden="true" />
              </a>
            )}
          </div>
        ) : (
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar ficha"
            className="absolute right-4 top-4 z-10 flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-[#111927] text-[#9eb0c7] transition hover:border-white/25 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        )}

        <div className="p-6 md:p-8">
          <div
            data-section="person-hero"
            className={
              variant === 'page'
                ? 'grid grid-cols-1 gap-6 sm:grid-cols-[168px_minmax(0,1fr)] lg:grid-cols-[224px_minmax(0,1fr)] lg:gap-8'
                : 'grid grid-cols-1 gap-5 sm:grid-cols-[144px_minmax(0,1fr)]'
            }
          >
            <div
              data-section="person-portrait"
              className={
                variant === 'page'
                  ? 'mx-auto aspect-[2/3] w-44 shrink-0 overflow-hidden rounded-xl border border-white/10 bg-[#090d14] shadow-xl sm:mx-0 sm:w-full'
                  : 'mx-auto aspect-[2/3] w-32 shrink-0 overflow-hidden rounded-xl border border-white/10 bg-[#090d14] shadow-lg sm:mx-0 sm:w-full'
              }
            >
              {photoUrl ? (
                <img
                  src={photoUrl}
                  alt={displayName}
                  className="h-full w-full object-cover object-top"
                  loading="lazy"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-[#7c8da5]">
                  <UserRound className={variant === 'page' ? 'h-12 w-12' : 'h-9 w-9'} />
                </div>
              )}
            </div>

            <div className={`min-w-0 flex flex-col justify-start ${variant === 'modal' ? 'pr-8' : ''}`}>
              <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#8d9fb6]">
                {resolvePersonEyebrowLabel(person, tmdbData, anilistData)}
              </div>
              <h2
                className={
                  variant === 'page'
                    ? 'mt-1 font-display text-3xl font-bold leading-tight text-white lg:text-4xl'
                    : 'mt-1 font-display text-2xl font-bold leading-tight text-white'
                }
              >
                {displayName}
              </h2>
              {anilistData?.nativeName && (
                <p className="mt-0.5 text-xs text-[#8d9fb6]">{anilistData.nativeName}</p>
              )}
              {subtitleParts.length > 0 && (
                <p className="mt-1.5 text-xs text-[#cbd5e1]">{subtitleParts.join(' · ')}</p>
              )}

              <div className="mt-3 flex flex-wrap items-center gap-2">
                <span className="rounded-md border border-white/10 bg-[#111927] px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.06em] text-[#cbd5e1]">
                  {portfolio.completedCount} concluídos · {portfolio.catalogCount} no catálogo / {portfolio.totalCount} créditos
                </span>
                {portfolio.badges.map((badge) => (
                  <span
                    key={badge}
                    className="rounded-md border border-amber-500/35 bg-amber-500/10 px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.06em] text-amber-300"
                  >
                    {badge}
                  </span>
                ))}
                {variant !== 'page' && externalUrl && (
                  <a
                    href={externalUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 rounded-md border border-white/10 px-2.5 py-0.5 font-mono text-[10px] uppercase tracking-[0.06em] text-[#9eb0c7] transition hover:border-white/25 hover:text-white"
                  >
                    Perfil externo
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>

              <div
                data-section="person-biography"
                className="mt-5 border-t border-white/[0.08] pt-4"
              >
                <h3 className="font-mono text-[10px] font-semibold uppercase tracking-[0.14em] text-[#8d9fb6]">
                  Biografia
                </h3>
                {loading ? (
                  <div className="mt-2 flex items-center gap-2 text-xs text-[#8d9fb6]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Carregando biografia e filmografia…
                  </div>
                ) : biography ? (
                  <p
                    className={
                      variant === 'page'
                        ? 'mt-2 max-h-80 overflow-y-auto whitespace-pre-line pr-1 text-sm leading-relaxed text-[#cbd5e1]'
                        : 'mt-2 max-h-48 overflow-y-auto whitespace-pre-line pr-1 text-sm leading-relaxed text-[#cbd5e1]'
                    }
                  >
                    {biography}
                  </p>
                ) : (
                  <p className="mt-2 text-xs italic text-[#8d9fb6]">
                    {error || 'Biografia não informada na fonte externa.'}
                  </p>
                )}
              </div>
            </div>
          </div>

          <div className="mt-6 border-t border-white/[0.08] pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex rounded-lg border border-white/10 bg-[#111927] p-0.5" role="tablist" aria-label="Escopo da pessoa">
                <button
                  type="button"
                  role="tab"
                  aria-selected={scopeMode === 'collection'}
                  onClick={() => {
                    setScopeMode('collection');
                    setPage(0);
                  }}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                    scopeMode === 'collection' ? 'bg-[#eab56b] text-[#140e06]' : 'text-[#9eb0c7] hover:text-white'
                  }`}
                >
                  Na minha coleção ({portfolio.catalogCount})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={scopeMode === 'catalog'}
                  onClick={() => {
                    setScopeMode('catalog');
                    setPage(0);
                  }}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                    scopeMode === 'catalog' ? 'bg-[#eab56b] text-[#140e06]' : 'text-[#9eb0c7] hover:text-white'
                  }`}
                >
                  Catálogo completo ({portfolio.works.length})
                </button>
              </div>
              {totalPages > 1 && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safePage === 0}
                    onClick={() => setPage((p) => Math.max(0, p - 1))}
                    aria-label="Página anterior"
                    className="flex h-7 w-7 items-center justify-center rounded-md border border-white/10 bg-[#111927] text-white transition hover:border-white/25 disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <span className="font-mono text-[10px] text-[#8d9fb6]">
                    {safePage + 1}/{totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePage >= totalPages - 1}
                    onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
                    aria-label="Próxima página"
                    className="flex h-7 w-7 items-center justify-center rounded-md border border-white/10 bg-[#111927] text-white transition hover:border-white/25 disabled:cursor-not-allowed disabled:opacity-35"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              )}
            </div>

            {visibleWorks.length === 0 ? (
              <p className="mt-3 text-xs text-[#8d9fb6]">
                {loading
                  ? 'Consultando créditos…'
                  : 'Nenhum resultado encontrado para esta pessoa ainda.'}
              </p>
            ) : (
              <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                {visibleWorks.map((work) => {
                  const canOpen = Boolean(
                    (work.tmdbId && work.tmdbMediaType && onOpenTmdb) ||
                      (work.anilistId && (work.kind === 'ANIME' || work.kind === 'MANGA') && onOpenMediaById),
                  );
                  const kindLabel =
                    work.kind === 'MOVIE'
                      ? 'Filme'
                      : work.kind === 'TV'
                        ? 'Série'
                        : work.kind === 'ANIME'
                          ? 'Anime'
                          : work.kind === 'MANGA'
                            ? 'Mangá'
                            : 'Quadrinho';

                  const cardBody = (
                    <>
                      <div className="relative aspect-[2/3] w-full overflow-hidden rounded-lg border border-white/[0.08] bg-[#090d14]">
                        {work.coverUrl ? (
                          <img
                            src={work.coverUrl}
                            alt={work.title}
                            className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                            loading="lazy"
                          />
                        ) : (
                          <div className="flex h-full items-center justify-center px-2 text-center font-mono text-[10px] text-[#7c8da5]">
                            Sem capa
                          </div>
                        )}
                        {work.inCatalog && (
                          <span
                            className={`absolute left-1.5 top-1.5 rounded border px-1.5 py-0.5 font-mono text-[9px] font-semibold uppercase tracking-[0.04em] ${
                              work.completed
                                ? 'border-emerald-500/50 bg-emerald-950/90 text-emerald-200'
                                : 'border-amber-500/45 bg-[#090d14]/85 text-amber-200'
                            }`}
                          >
                            {work.completed ? 'Concluído' : 'No catálogo'}
                          </span>
                        )}
                      </div>
                      <div className="mt-1.5 truncate text-xs font-semibold text-white">
                        {work.title}
                      </div>
                      <div className="truncate font-mono text-[10px] text-[#8d9fb6]">
                        {[kindLabel, work.year, work.role].filter(Boolean).join(' · ')}
                      </div>
                    </>
                  );

                  if (canOpen) {
                    return (
                      <button
                        key={work.key}
                        type="button"
                        onClick={() => handleOpenWork(work)}
                        className="group text-left transition hover:opacity-95"
                      >
                        {cardBody}
                      </button>
                    );
                  }
                  return (
                    <div key={work.key} className="group text-left">
                      {cardBody}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
  );

  if (variant === 'page') {
    return (
      <div className="w-full" data-page="person-dossier" aria-label={`Ficha de ${displayName}`}>
        {innerContent}
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/75 p-2 backdrop-blur-xs sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Ficha de ${displayName}`}
      onClick={onClose}
    >
      {innerContent}
    </div>
  );
}
