import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  Cloud,
  Download,
  ExternalLink,
  Film,
  Loader2,
  Mail,
  RefreshCw,
  Server,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { validateAccountBackup } from '@/src/lib/backup';
import {
  buildBackupFileName,
  downloadGoogleDriveBackup,
  GoogleWorkspaceAuthError,
  listGoogleDriveBackups,
  requestGoogleWorkspaceAccess,
  sendBackupEmailViaGmail,
  uploadBackupToGoogleDrive,
  type GoogleDriveBackupFile,
} from '@/src/lib/googleBackup';
import {
  authenticateJellyfin,
  clearJellyfinSession,
  fetchJellyfinLibraries,
  fetchJellyfinPlayedItems,
  JellyfinNetworkError,
  loadSavedJellyfinSession,
  mapJellyfinItemToWatchRow,
  parseJellyfinCsvToWatchRows,
  type JellyfinLibraryView,
  type JellyfinSession,
} from '@/src/lib/jellyfin';
import {
  authenticatePlex,
  clearPlexSession,
  fetchPlexLibraries,
  fetchPlexPlayedItems,
  loadSavedPlexSession,
  mapPlexItemToWatchRow,
  parsePlexFileToWatchRows,
  parsePlexXmlUrl,
  PlexNetworkError,
  type PlexLibraryView,
  type PlexSession,
} from '@/src/lib/plex';
import { isSafeHttpUrl } from '@/src/lib/mediaHelpers';
import {
  parseLetterboxdCsvFiles,
  type LetterboxdImportPreview,
} from '@/src/lib/letterboxd';
import {
  convertStreamingRecordsToWatchRows,
  MAX_STREAMING_IMPORT_BYTES,
  parseStreamingHistoryFile,
  STREAMING_PLATFORMS,
  type StreamingImportPreview,
  type StreamingPlatformId,
} from '@/src/lib/streamingImport';
import {
  applyEnrichedMetadataToBook,
  enqueueBookEnrichmentBatch,
} from '@/src/lib/bookEnrichment';
import {
  dedupeBooks,
  hydrateBooksStore,
  mergeImportedBooks,
  mergeImportedHighlights,
  parseCalibreOrGoodreadsCsv,
  parseKindleClippings,
  parseSkoobJson,
  readBooksStore,
  writeBooksStore,
  type BookEntry,
  type BookStatus,
} from '@/src/lib/books';
import type { BackupPreview, MediaType } from '@/src/types/atlas';

interface ImportViewProps {
  userId?: string | null;
  savedUsername: string;
  googleEmail?: string;
  googleProviderToken?: string | null;
  existingCrunchyrollCount?: number;
  existingJellyfinCount?: number;
  existingPlexCount?: number;
  existingBooksCount?: number;
  existingStreamingCounts?: Partial<Record<StreamingPlatformId, number>>;
  onOpenBooks?: () => void;
  onSyncAniList: (username: string, mediaType: MediaType) => Promise<void>;
  onSyncMyAnimeList?: (username: string, mediaType: MediaType) => Promise<void>;
  onImportAniListFile: (file: File) => Promise<void>;
  onImportCrunchyrollFile: (file: File) => Promise<void>;
  onImportCrunchyrollRows: (rows: Record<string, unknown>[]) => Promise<number>;
  onImportJellyfinRows?: (rows: Record<string, unknown>[]) => Promise<number>;
  onImportPlexRows?: (rows: Record<string, unknown>[]) => Promise<number>;
  onImportStreamingRows?: (
    platform: StreamingPlatformId,
    rows: Record<string, unknown>[],
  ) => Promise<number>;
  onImportLetterboxdFiles?: (
    files: Array<{ name: string; content: string }>,
  ) => Promise<{ watched: number; reviews: number }>;
  onExportFullBackup: () => Promise<void>;
  onGetFullBackupData?: () => Promise<Record<string, unknown>>;
  onRestoreBackup: (preview: BackupPreview) => Promise<{
    library: number;
    watch: number;
    ratings: number;
    preferences: number;
  }>;
}

const CRUNCHY_ORIGINS = new Set(['https://www.crunchyroll.com', 'https://crunchyroll.com']);
const PROTOCOL = 'atlas-crunchy-v1';

const STREAMING_EXPORT_GUIDES: Record<
  StreamingPlatformId,
  {
    title: string;
    format: string;
    steps: string[];
    links: Array<{ label: string; url: string }>;
  }
> = {
  netflix: {
    title: 'Como exportar seu histórico da Netflix',
    format: 'CSV (imediato)',
    steps: [
      'Acesse a página Atividade de visualização no navegador logado na sua conta.',
      'Role até o final da lista e clique em "Baixar tudo" para gerar o arquivo NetflixViewingHistory.csv.',
      'Selecione esse arquivo .csv no campo abaixo (se quiser todos os perfis/datas completas, peça também o ZIP de dados da conta e envie o ViewingActivity.csv).',
    ],
    links: [
      { label: 'Atividade de visualização', url: 'https://www.netflix.com/viewingactivity' },
      { label: 'Baixar dados completos', url: 'https://www.netflix.com/account/getmyinfo' },
    ],
  },
  primevideo: {
    title: 'Como exportar seu histórico do Prime Video',
    format: 'CSV ou JSON (solicitação de dados)',
    steps: [
      'Abra a Central de Privacidade da Amazon logado na sua conta.',
      'Em "Solicitar meus dados", selecione a opção "Prime Video" e confirme o pedido pelo link enviado ao seu e-mail.',
      'Quando o arquivo .zip chegar, extraia-o e envie o CSV ou JSON de histórico de visualização (ex.: PrimeVideo.ViewingHistory) no campo abaixo.',
    ],
    links: [
      {
        label: 'Central de Privacidade Amazon',
        url: 'https://www.amazon.com.br/gp/privacycentral/dsar/preview.html',
      },
    ],
  },
  disneyplus: {
    title: 'Como exportar seu histórico do Disney+',
    format: 'CSV ou JSON (solicitação de dados)',
    steps: [
      'Acesse as Configurações de Privacidade / Perfil da sua conta Disney+ pelo navegador.',
      'Solicite uma cópia dos seus dados pessoais (LGPD / "Access your data") e confirme o pedido no seu e-mail.',
      'Após receber o link de download, extraia o pacote e envie o arquivo de histórico (.csv ou .json) no campo abaixo.',
    ],
    links: [
      {
        label: 'Portal de Privacidade Disney',
        url: 'https://privacy.thewaltdisneycompany.com/pt-br/direitos-de-privacidade-no-brasil/',
      },
    ],
  },
  max: {
    title: 'Como exportar seu histórico da Max / HBO',
    format: 'CSV ou JSON (solicitação de dados)',
    steps: [
      'Abra o Portal de Direitos Individuais (OneTrust) da Warner Bros. Discovery / Max abaixo.',
      'Selecione "Acesso", preencha nome, sobrenome, e-mail da conta e país (Brasil), marque "Não sou um robô", envie o formulário e confirme o link enviado no seu e-mail para iniciar a solicitação.',
      'Se precisar acionar por outro meio, envie um e-mail para wbdprivacy@wbd.com citando a LGPD (Lei nº 13.709/2018). Quando o arquivo chegar, extraia o .zip e envie o CSV ou JSON aqui.',
    ],
    links: [
      {
        label: 'Solicitar acesso (OneTrust WBD)',
        url: 'https://privacyportal.onetrust.com/webform/1b21e05d-c206-4e0b-970e-2d73a23e42e8/992b47a7-70c3-47f0-81b1-99bd5802be76',
      },
      {
        label: 'Portal de Privacidade Max',
        url: 'https://www.max.com/privacy',
      },
      {
        label: 'Política de Privacidade WBD',
        url: 'https://www.wbdprivacy.com/policycenter/',
      },
    ],
  },
};

export function ImportView({
  userId,
  savedUsername,
  googleEmail = '',
  googleProviderToken = null,
  existingCrunchyrollCount = 0,
  existingJellyfinCount = 0,
  existingPlexCount = 0,
  existingBooksCount = 0,
  existingStreamingCounts = {},
  onOpenBooks,
  onSyncAniList,
  onSyncMyAnimeList,
  onImportAniListFile,
  onImportCrunchyrollFile,
  onImportCrunchyrollRows,
  onImportJellyfinRows,
  onImportPlexRows,
  onImportStreamingRows,
  onImportLetterboxdFiles,
  onExportFullBackup,
  onGetFullBackupData,
  onRestoreBackup,
}: ImportViewProps) {
  const [listProvider, setListProvider] = useState<'anilist' | 'mal'>('anilist');
  const [username, setUsername] = useState(savedUsername);
  const [malUsername, setMalUsername] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [anilistFile, setAnilistFile] = useState<File | null>(null);
  const [crunchyFile, setCrunchyFile] = useState<File | null>(null);
  const [statusMessage, setStatusMessage] = useState<{ text: string; tone: 'info' | 'error' | 'success' } | null>(null);

  // Itamae direct sync state
  const popupRef = useRef<Window | null>(null);
  const helloTimerRef = useRef<number | null>(null);
  const itamaeConnectedRef = useRef(false);
  const [itamaeConnected, setItamaeConnected] = useState(false);
  const [itamaeMissingHint, setItamaeMissingHint] = useState(false);
  const [showSetupGuide, setShowSetupGuide] = useState(false);
  const [itamaeStatus, setItamaeStatus] = useState<string>(
    'Clique abaixo para abrir o Crunchyroll e importar seu histórico automaticamente.',
  );
  const [itamaeSyncedTotal, setItamaeSyncedTotal] = useState(0);

  const [crunchyPasteOpen, setCrunchyPasteOpen] = useState(false);
  const [crunchyPasteText, setCrunchyPasteText] = useState('');

  // Jellyfin direct sync + CSV state
  const [jellySession, setJellySession] = useState<JellyfinSession | null>(() => loadSavedJellyfinSession());
  const [jellyServerUrl, setJellyServerUrl] = useState<string>(
    () => loadSavedJellyfinSession()?.serverUrl || 'https://jellyfin.porthunt.xyz',
  );
  const [jellyUsername, setJellyUsername] = useState<string>(
    () => loadSavedJellyfinSession()?.username || '',
  );
  const [jellyPassword, setJellyPassword] = useState('');
  const [jellyLibraries, setJellyLibraries] = useState<JellyfinLibraryView[]>([]);
  const [jellySelectedLibIds, setJellySelectedLibIds] = useState<string[]>([]);
  const [jellyStatus, setJellyStatus] = useState<{ text: string; tone: 'info' | 'error' | 'success' } | null>(null);
  const [jellyCsvFile, setJellyCsvFile] = useState<File | null>(null);
  const [showJellyCsv, setShowJellyCsv] = useState(false);

  // Plex direct sync + CSV/JSON/XML state
  const [plexSession, setPlexSession] = useState<PlexSession | null>(() => loadSavedPlexSession());
  const [plexServerUrl, setPlexServerUrl] = useState<string>(
    () => loadSavedPlexSession()?.serverUrl || '',
  );
  const [plexToken, setPlexToken] = useState('');
  const [plexXmlInput, setPlexXmlInput] = useState('');
  const [showPlexManualFields, setShowPlexManualFields] = useState(false);
  const [plexLibraries, setPlexLibraries] = useState<PlexLibraryView[]>([]);
  const [plexSelectedLibIds, setPlexSelectedLibIds] = useState<string[]>([]);
  const [plexStatus, setPlexStatus] = useState<{ text: string; tone: 'info' | 'error' | 'success' } | null>(null);
  const [plexFile, setPlexFile] = useState<File | null>(null);
  const [showPlexFile, setShowPlexFile] = useState(false);

  // Generic streaming CSV/JSON importer (Netflix, Prime Video, Disney+, Max/HBO)
  const streamingFileInputRef = useRef<HTMLInputElement | null>(null);
  const [streamingPreview, setStreamingPreview] = useState<StreamingImportPreview | null>(null);
  const [streamingPlatform, setStreamingPlatform] = useState<StreamingPlatformId>('netflix');
  const [guidePlatform, setGuidePlatform] = useState<StreamingPlatformId | null>(null);
  const [streamingSelectedProfiles, setStreamingSelectedProfiles] = useState<string[]>([]);
  const [streamingStatus, setStreamingStatus] = useState<{
    text: string;
    tone: 'info' | 'error' | 'success';
  } | null>(null);

  // Letterboxd multi-CSV migration
  const [letterboxdFiles, setLetterboxdFiles] = useState<Array<{ name: string; content: string }>>([]);
  const [letterboxdPreview, setLetterboxdPreview] = useState<LetterboxdImportPreview | null>(null);
  const [letterboxdStatus, setLetterboxdStatus] = useState<{
    text: string;
    tone: 'info' | 'error' | 'success';
  } | null>(null);

  // Validated backup restore preview
  const [backupPreview, setBackupPreview] = useState<BackupPreview | null>(null);
  const [backupFileName, setBackupFileName] = useState('');

  // Google Drive & Gmail backup state
  const [backupNotice, setBackupNotice] = useState<{
    text: string;
    tone: 'info' | 'error' | 'success';
    needsReconnect?: boolean;
    driveLink?: string;
    externalAuthUrl?: string;
  } | null>(null);
  const [driveFiles, setDriveFiles] = useState<GoogleDriveBackupFile[] | null>(null);
  const [emailModalOpen, setEmailModalOpen] = useState(false);
  const [emailRecipient, setEmailRecipient] = useState(googleEmail);

  // Unified Books import (CSV Skoob/Calibre/Goodreads/Livrim, Skoob JSON, Kindle My Clippings.txt)
  const booksCsvRef = useRef<HTMLInputElement | null>(null);
  const booksJsonRef = useRef<HTMLInputElement | null>(null);
  const booksKindleRef = useRef<HTMLInputElement | null>(null);
  const booksEnrichAbortRef = useRef<AbortController | null>(null);
  const [booksStatus, setBooksStatus] = useState<{
    text: string;
    tone: 'info' | 'error' | 'success';
  } | null>(null);
  const [booksBreakdown, setBooksBreakdown] = useState<Record<BookStatus, number> | null>(null);
  const [booksEnrichProgress, setBooksEnrichProgress] = useState<{
    done: number;
    total: number;
    currentTitle?: string;
  } | null>(null);
  const [booksEnrichError, setBooksEnrichError] = useState('');

  useEffect(() => {
    return () => {
      booksEnrichAbortRef.current?.abort();
    };
  }, []);

  function summarizeBookStatuses(books: BookEntry[]): Record<BookStatus, number> {
    const counts: Record<BookStatus, number> = {
      READING: 0,
      COMPLETED: 0,
      PLANNING: 0,
      DROPPED: 0,
    };
    for (const b of books) counts[b.status] = (counts[b.status] || 0) + 1;
    return counts;
  }

  function startBooksEnrichment(incoming: BookEntry[]) {
    booksEnrichAbortRef.current?.abort();
    const controller = new AbortController();
    booksEnrichAbortRef.current = controller;
    setBooksEnrichError('');
    const targets = dedupeBooks(incoming);
    if (!targets.length) return;
    setBooksEnrichProgress({
      done: 0,
      total: Math.min(targets.length, 50),
      currentTitle: targets[0]?.title,
    });
    enqueueBookEnrichmentBatch(
      targets,
      (bookId, meta) => {
        const current = readBooksStore(userId);
        writeBooksStore(
          {
            ...current,
            books: current.books.map((b) =>
              b.id === bookId ? applyEnrichedMetadataToBook(b, meta) : b,
            ),
          },
          userId,
        );
      },
      {
        delayMs: 220,
        maxItems: 50,
        force: true,
        signal: controller.signal,
        onProgress: (done, total, currentTitle) =>
          setBooksEnrichProgress({ done, total, currentTitle }),
        onErrorOnce: (msg) => setBooksEnrichError(msg),
        onComplete: (enrichedCount, failedCount, details) => {
          if (booksEnrichAbortRef.current === controller) {
            booksEnrichAbortRef.current = null;
          }
          setBooksEnrichProgress(null);
          if (details?.cancelled) {
            setBooksStatus({
              text: `Enriquecimento cancelado (${enrichedCount} atualizado(s) antes de parar).`,
              tone: 'info',
            });
            return;
          }
          if (details?.lastError && enrichedCount === 0) {
            setBooksEnrichError(details.lastError);
          }
          setBooksStatus({
            text:
              enrichedCount > 0
                ? `${enrichedCount} livro(s) enriquecido(s) via ISBN / PT-BR${
                    failedCount > 0 ? ` · ${failedCount} sem correspondência` : ''
                  }.`
                : 'Importação concluída. Nenhum metadado adicional em português foi retornado pelas APIs.',
            tone: enrichedCount > 0 ? 'success' : 'info',
          });
        },
      },
    );
  }

  async function handleBooksCsvImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBooksEnrichError('');
    try {
      const text = await file.text();
      const parsed = parseCalibreOrGoodreadsCsv(text);
      if (!parsed.books.length) {
        setBooksBreakdown(null);
        setBooksStatus({
          text: 'Nenhum livro encontrado no CSV. Verifique colunas como Title/Author ou Título/Autor.',
          tone: 'error',
        });
        return;
      }
      const existing = await hydrateBooksStore(userId);
      const dedupedIncoming = dedupeBooks(parsed.books);
      const merged = mergeImportedBooks(existing.books, dedupedIncoming);
      writeBooksStore({ ...existing, books: merged.books }, userId);
      setBooksBreakdown(summarizeBookStatuses(dedupedIncoming));
      setBooksStatus({
        text: `CSV (${parsed.format}) importado: ${merged.added} novos, ${merged.updated} atualizados.`,
        tone: 'success',
      });
      startBooksEnrichment(dedupedIncoming);
    } catch {
      setBooksStatus({ text: 'Falha ao ler o arquivo CSV de livros.', tone: 'error' });
    }
  }

  async function handleBooksJsonImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBooksEnrichError('');
    try {
      const text = await file.text();
      const parsed = parseSkoobJson(text);
      if (!parsed.books.length) {
        setBooksBreakdown(null);
        setBooksStatus({
          text: 'Nenhum livro válido encontrado no JSON do Skoob (title/author/rating/status).',
          tone: 'error',
        });
        return;
      }
      const existing = await hydrateBooksStore(userId);
      const dedupedIncoming = dedupeBooks(parsed.books);
      const merged = mergeImportedBooks(existing.books, dedupedIncoming);
      writeBooksStore({ ...existing, books: merged.books }, userId);
      setBooksBreakdown(summarizeBookStatuses(dedupedIncoming));
      setBooksStatus({
        text: `JSON do Skoob importado: ${merged.added} novos, ${merged.updated} atualizados.`,
        tone: 'success',
      });
      startBooksEnrichment(dedupedIncoming);
    } catch {
      setBooksStatus({ text: 'Falha ao ler o arquivo JSON do Skoob.', tone: 'error' });
    }
  }

  async function handleBooksKindleImport(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBooksEnrichError('');
    try {
      const text = await file.text();
      const parsed = parseKindleClippings(text);
      if (!parsed.highlights.length && !parsed.books.length) {
        setBooksBreakdown(null);
        setBooksStatus({
          text: 'Nenhum destaque válido encontrado no arquivo My Clippings.txt.',
          tone: 'error',
        });
        return;
      }
      const existing = await hydrateBooksStore(userId);
      const dedupedIncoming = dedupeBooks(parsed.books);
      const mergedBooks = mergeImportedBooks(existing.books, dedupedIncoming);
      const mergedHighlights = mergeImportedHighlights(existing.highlights, parsed.highlights);
      writeBooksStore(
        {
          ...existing,
          books: mergedBooks.books,
          highlights: mergedHighlights.highlights,
        },
        userId,
      );
      setBooksBreakdown(summarizeBookStatuses(dedupedIncoming));
      setBooksStatus({
        text: `Kindle importado: ${mergedBooks.added} livros novos e ${mergedHighlights.added} destaques adicionados.`,
        tone: 'success',
      });
      startBooksEnrichment(dedupedIncoming);
    } catch {
      setBooksStatus({ text: 'Falha ao ler o arquivo My Clippings.txt.', tone: 'error' });
    }
  }

  useEffect(() => {
    setUsername(savedUsername);
  }, [savedUsername]);

  useEffect(() => {
    if (googleEmail && !emailRecipient) {
      setEmailRecipient(googleEmail);
    }
  }, [googleEmail, emailRecipient]);

  // Preload Jellyfin libraries automatically if user already has a saved session token
  useEffect(() => {
    if (!jellySession) return;
    let cancelled = false;
    void fetchJellyfinLibraries(jellySession)
      .then((libs) => {
        if (cancelled) return;
        setJellyLibraries(libs);
        setJellySelectedLibIds((prev) => {
          if (prev.length) return prev;
          const animeLibs = libs.filter((l) => /anime/i.test(l.name)).map((l) => l.id);
          return animeLibs;
        });
      })
      .catch(() => {
        // Ignore silent background check until user triggers action
      });
    return () => {
      cancelled = true;
    };
  }, [jellySession]);

  // Preload Plex libraries automatically if user already has a saved session token
  useEffect(() => {
    if (!plexSession) return;
    let cancelled = false;
    void fetchPlexLibraries(plexSession)
      .then((libs) => {
        if (cancelled) return;
        setPlexLibraries(libs);
        setPlexSelectedLibIds((prev) => {
          if (prev.length) return prev;
          return libs.filter((l) => /anime/i.test(l.name)).map((l) => l.id);
        });
      })
      .catch(() => {
        // Ignore silent background check until user triggers action
      });
    return () => {
      cancelled = true;
    };
  }, [plexSession]);

  useEffect(() => {
    const onMessage = async (event: MessageEvent) => {
      if (!CRUNCHY_ORIGINS.has(event.origin)) return;
      const data = event.data as {
        protocol?: string;
        type?: string;
        batch?: number;
        count?: number;
        version?: string;
        rows?: Record<string, unknown>[];
      } | null;
      if (!data || data.protocol !== PROTOCOL) return;

      if (data.type === 'itamae_ready') {
        itamaeConnectedRef.current = true;
        setItamaeConnected(true);
        setItamaeMissingHint(false);
        if (helloTimerRef.current) {
          window.clearInterval(helloTimerRef.current);
          helloTimerRef.current = null;
        }
        setItamaeStatus(
          data.count && data.count > 0
            ? `Conector v${data.version || '0.3'} ativo no Crunchyroll (${data.count} registros iniciais). Coletando restante automaticamente…`
            : `Conector v${data.version || '0.3'} ativo! Coletando histórico completo do Crunchyroll…`,
        );
        return;
      }

      if (data.type === 'sync_complete') {
        setItamaeStatus(
          `Sincronização Crunchyroll concluída! ${data.count ?? 0} registros salvos.`,
        );
        return;
      }

      if (data.type !== 'history' || !Array.isArray(data.rows)) {
        return;
      }

      itamaeConnectedRef.current = true;
      setItamaeConnected(true);
      setItamaeMissingHint(false);
      const batch = data.batch ?? 0;
      try {
        setItamaeStatus(`Recebendo lote #${batch} (${data.rows.length} registros)…`);
        const count = await onImportCrunchyrollRows(data.rows);
        setItamaeSyncedTotal((prev) => prev + count);
        setItamaeStatus(`Lote #${batch} salvo (${count} registros). Aguardando confirmação final…`);
        (event.source as Window | null)?.postMessage(
          { protocol: PROTOCOL, type: 'ack', batch, count },
          event.origin,
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Falha ao importar lote Itamae.';
        setItamaeStatus(`Erro no lote #${batch}: ${message}`);
        (event.source as Window | null)?.postMessage(
          { protocol: PROTOCOL, type: 'error', batch, message },
          event.origin,
        );
      }
    };

    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      if (helloTimerRef.current) window.clearInterval(helloTimerRef.current);
    };
  }, [onImportCrunchyrollRows]);

  function openCrunchyrollItamae() {
    const popup = window.open(
      'https://www.crunchyroll.com/history#atlas-autosync',
      'atlas-itamae-cr',
    );
    if (!popup) {
      setItamaeStatus('O navegador bloqueou a abertura da aba. Permita popups neste site ou use a importação por arquivo JSON abaixo.');
      return;
    }
    popupRef.current = popup;
    itamaeConnectedRef.current = false;
    setItamaeConnected(false);
    setItamaeMissingHint(false);
    setItamaeStatus('Aba do Crunchyroll aberta! Aguardando conexão automática com o Itamae…');

    if (helloTimerRef.current) window.clearInterval(helloTimerRef.current);
    let ticks = 0;
    helloTimerRef.current = window.setInterval(() => {
      ticks++;
      if (!popupRef.current || popupRef.current.closed || ticks > 90) {
        if (helloTimerRef.current) window.clearInterval(helloTimerRef.current);
        helloTimerRef.current = null;
        if (!itamaeConnectedRef.current) {
          setItamaeMissingHint(true);
          setShowSetupGuide(true);
          setCrunchyPasteOpen(true);
          setItamaeStatus(
            'A conexão direta com a aba do Crunchyroll foi isolada ou fechada antes do retorno (comum no Brave, Vivaldi ou com Itamae antigo). Na aba do Crunchyroll, clique em "Copiar JSON" (ou "Salvar JSON") e cole logo abaixo.',
          );
        }
        return;
      }
      if (ticks === 5 && !itamaeConnectedRef.current) {
        setItamaeMissingHint(true);
        setShowSetupGuide(true);
      }
      for (const targetOrigin of CRUNCHY_ORIGINS) {
        try {
          popupRef.current.postMessage(
            { protocol: PROTOCOL, type: 'hello', autoSync: true },
            targetOrigin,
          );
        } catch {
          // ignore cross-origin transient state while loading
        }
      }
    }, 1400);
  }

  async function runTask(key: string, fn: () => Promise<void>, successText?: string) {
    setBusy(key);
    setStatusMessage(null);
    try {
      await fn();
      if (successText) setStatusMessage({ text: successText, tone: 'success' });
    } catch (err) {
      setStatusMessage({
        text: err instanceof Error ? err.message : 'Falha na operação.',
        tone: 'error',
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleSelectBackupFile(file: File | null) {
    setStatusMessage(null);
    setBackupPreview(null);
    if (!file) return;
    setBackupFileName(file.name);
    try {
      if (file.size > 60 * 1024 * 1024) {
        throw new Error('Arquivo de backup acima do limite de 60 MB.');
      }
      const parsed = JSON.parse(await file.text());
      const preview = validateAccountBackup(parsed);
      setBackupPreview(preview);
    } catch (err) {
      setStatusMessage({
        text: err instanceof Error ? err.message : 'Não foi possível ler o JSON de backup.',
        tone: 'error',
      });
    }
  }

  const importJellyRows = onImportJellyfinRows ?? onImportCrunchyrollRows;

  async function handleConnectJellyfin() {
    setBusy('jelly-connect');
    setJellyStatus(null);
    try {
      const session = await authenticateJellyfin(jellyServerUrl, jellyUsername, jellyPassword);
      setJellyPassword('');
      setJellySession(session);
      const libs = await fetchJellyfinLibraries(session).catch(() => []);
      setJellyLibraries(libs);
      const animeLibs = libs.filter((l) => /anime/i.test(l.name)).map((l) => l.id);
      setJellySelectedLibIds(animeLibs);
      setJellyStatus({
        text: animeLibs.length
          ? `Conectado como ${session.username}! Biblioteca de animes pré-selecionada.`
          : `Conectado como ${session.username}! Pronto para sincronizar seu histórico.`,
        tone: 'success',
      });
    } catch (err) {
      if (err instanceof JellyfinNetworkError) {
        setShowJellyCsv(true);
      }
      setJellyStatus({
        text: err instanceof Error ? err.message : 'Não foi possível conectar ao Jellyfin.',
        tone: 'error',
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleSyncJellyfin() {
    if (!jellySession) return;
    setBusy('jelly-sync');
    setJellyStatus({ text: 'Consultando episódios e filmes assistidos no Jellyfin…', tone: 'info' });
    try {
      const libs = jellyLibraries.length
        ? jellyLibraries
        : await fetchJellyfinLibraries(jellySession).catch(() => []);
      if (!jellyLibraries.length && libs.length) setJellyLibraries(libs);
      const items = await fetchJellyfinPlayedItems(jellySession, jellySelectedLibIds, libs);
      if (!items.length) {
        setJellyStatus({
          text: 'Nenhum episódio ou filme marcado como assistido foi encontrado nas bibliotecas selecionadas.',
          tone: 'info',
        });
        return;
      }
      const rows = items.map((item) => mapJellyfinItemToWatchRow(item, jellySession.serverUrl));
      const saved = await importJellyRows(rows);
      setJellyStatus({
        text: `${saved} reproduções do Jellyfin salvas (animes, séries e filmes são separados automaticamente; duplicados são mesclados).`,
        tone: 'success',
      });
    } catch (err) {
      if (err instanceof JellyfinNetworkError) {
        setShowJellyCsv(true);
      } else if (err instanceof Error && /expirada/i.test(err.message)) {
        clearJellyfinSession();
        setJellySession(null);
      }
      setJellyStatus({
        text: err instanceof Error ? err.message : 'Falha ao sincronizar histórico Jellyfin.',
        tone: 'error',
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleImportJellyfinCsv() {
    if (!jellyCsvFile) return;
    setBusy('jelly-csv');
    setJellyStatus(null);
    try {
      if (jellyCsvFile.size > 30 * 1024 * 1024) {
        throw new Error('Arquivo CSV acima do limite de 30 MB.');
      }
      const rows = parseJellyfinCsvToWatchRows(await jellyCsvFile.text());
      const saved = await importJellyRows(rows);
      setJellyStatus({
        text: `${saved} registros importados do CSV do Jellyfin.`,
        tone: 'success',
      });
      setJellyCsvFile(null);
    } catch (err) {
      setJellyStatus({
        text: err instanceof Error ? err.message : 'Falha ao ler CSV do Jellyfin.',
        tone: 'error',
      });
    } finally {
      setBusy(null);
    }
  }

  function handleDisconnectJellyfin() {
    clearJellyfinSession();
    setJellySession(null);
    setJellyLibraries([]);
    setJellySelectedLibIds([]);
    setJellyStatus({ text: 'Conexão Jellyfin desconectada deste navegador.', tone: 'info' });
  }

  function toggleJellyLibrary(libId: string) {
    setJellySelectedLibIds((prev) =>
      prev.includes(libId) ? prev.filter((id) => id !== libId) : [...prev, libId],
    );
  }

  const importPlexRows = onImportPlexRows ?? onImportCrunchyrollRows;

  async function handleConnectPlex() {
    setBusy('plex-connect');
    setPlexStatus(null);
    try {
      const parsedXml = parsePlexXmlUrl(plexXmlInput);
      const effectiveUrl = plexServerUrl.trim() || (parsedXml && !parsedXml.isPlexWebPortal ? parsedXml.serverUrl : '');
      const effectiveToken = plexToken.trim() || parsedXml?.token || '';
      const session = await authenticatePlex(effectiveUrl, effectiveToken);
      setPlexToken('');
      setPlexXmlInput('');
      setPlexSession(session);
      const libs = await fetchPlexLibraries(session).catch(() => []);
      setPlexLibraries(libs);
      const animeLibs = libs.filter((l) => /anime/i.test(l.name)).map((l) => l.id);
      setPlexSelectedLibIds(animeLibs);
      setPlexStatus({
        text: animeLibs.length
          ? `Conectado a ${session.serverName}! Biblioteca de animes pré-selecionada.`
          : `Conectado a ${session.serverName}! Pronto para sincronizar seu histórico.`,
        tone: 'success',
      });
    } catch (err) {
      if (err instanceof PlexNetworkError) {
        setShowPlexFile(true);
      }
      setPlexStatus({
        text: err instanceof Error ? err.message : 'Não foi possível conectar ao Plex.',
        tone: 'error',
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleSyncPlex() {
    if (!plexSession) return;
    setBusy('plex-sync');
    setPlexStatus({ text: 'Consultando episódios e filmes assistidos no Plex…', tone: 'info' });
    try {
      const libs = plexLibraries.length
        ? plexLibraries
        : await fetchPlexLibraries(plexSession).catch(() => []);
      if (!plexLibraries.length && libs.length) setPlexLibraries(libs);
      const items = await fetchPlexPlayedItems(plexSession, plexSelectedLibIds, libs);
      if (!items.length) {
        setPlexStatus({
          text: 'Nenhum episódio ou filme marcado como assistido foi encontrado nas bibliotecas selecionadas.',
          tone: 'info',
        });
        return;
      }
      const rows = items.map((item) =>
        mapPlexItemToWatchRow(item, plexSession.serverUrl, null, plexSession.machineIdentifier),
      );
      const saved = await importPlexRows(rows);
      setPlexStatus({
        text: `${saved} reproduções do Plex salvas (animes, séries e filmes são separados automaticamente; duplicados são mesclados).`,
        tone: 'success',
      });
    } catch (err) {
      if (err instanceof PlexNetworkError) {
        setShowPlexFile(true);
      } else if (err instanceof Error && /expirad|inválid/i.test(err.message)) {
        clearPlexSession();
        setPlexSession(null);
      }
      setPlexStatus({
        text: err instanceof Error ? err.message : 'Falha ao sincronizar histórico Plex.',
        tone: 'error',
      });
    } finally {
      setBusy(null);
    }
  }

  async function handleImportPlexFile() {
    if (!plexFile) return;
    setBusy('plex-file');
    setPlexStatus(null);
    try {
      if (plexFile.size > 30 * 1024 * 1024) {
        throw new Error('Arquivo acima do limite de 30 MB.');
      }
      const rows = parsePlexFileToWatchRows(
        await plexFile.text(),
        plexSession?.serverUrl || plexServerUrl,
        plexSession?.machineIdentifier,
      );
      const saved = await importPlexRows(rows);
      setPlexStatus({
        text: `${saved} registros importados do arquivo do Plex.`,
        tone: 'success',
      });
      setPlexFile(null);
    } catch (err) {
      setPlexStatus({
        text: err instanceof Error ? err.message : 'Falha ao ler arquivo do Plex.',
        tone: 'error',
      });
    } finally {
      setBusy(null);
    }
  }

  function handleDisconnectPlex() {
    clearPlexSession();
    setPlexSession(null);
    setPlexLibraries([]);
    setPlexSelectedLibIds([]);
    setPlexStatus({ text: 'Conexão Plex desconectada deste navegador.', tone: 'info' });
  }

  function togglePlexLibrary(libId: string) {
    setPlexSelectedLibIds((prev) =>
      prev.includes(libId) ? prev.filter((id) => id !== libId) : [...prev, libId],
    );
  }

  async function handleSelectStreamingFile(file: File | null) {
    setStreamingStatus(null);
    setStreamingPreview(null);
    setStreamingSelectedProfiles([]);
    if (!file) return;
    try {
      if (file.size > MAX_STREAMING_IMPORT_BYTES) {
        throw new Error('Arquivo acima do limite de 35 MB.');
      }
      const text = await file.text();
      const preview = parseStreamingHistoryFile(file.name, text);
      setStreamingPreview(preview);
      setStreamingPlatform(
        preview.detectedPlatform === 'generic' ? 'netflix' : preview.detectedPlatform,
      );
      setStreamingSelectedProfiles(preview.profiles.length === 1 ? preview.profiles : []);
    } catch (err) {
      setStreamingStatus({
        text: err instanceof Error ? err.message : 'Não foi possível ler o arquivo selecionado.',
        tone: 'error',
      });
    }
  }

  function toggleStreamingProfile(profile: string) {
    setStreamingSelectedProfiles((prev) =>
      prev.includes(profile) ? prev.filter((p) => p !== profile) : [...prev, profile],
    );
  }

  async function handleConfirmStreamingImport() {
    if (!streamingPreview) return;
    setBusy('streaming-import');
    setStreamingStatus(null);
    try {
      const rows = convertStreamingRecordsToWatchRows(
        streamingPreview.records,
        streamingPlatform,
        streamingPreview.profiles.length > 1 && streamingSelectedProfiles.length > 0
          ? streamingSelectedProfiles
          : null,
      );
      if (!rows.length) {
        throw new Error('Nenhum registro restante com os filtros selecionados.');
      }
      const saved = onImportStreamingRows
        ? await onImportStreamingRows(streamingPlatform, rows)
        : await importJellyRows(rows);
      const label = STREAMING_PLATFORMS[streamingPlatform].label;
      setStreamingStatus({
        text: `${saved} reproduções da ${label} processadas (séries e filmes separados automaticamente no Atlas).`,
        tone: 'success',
      });
      setStreamingPreview(null);
      setStreamingSelectedProfiles([]);
      if (streamingFileInputRef.current) streamingFileInputRef.current.value = '';
    } catch (err) {
      setStreamingStatus({
        text: err instanceof Error ? err.message : 'Falha ao importar histórico de streaming.',
        tone: 'error',
      });
    } finally {
      setBusy(null);
    }
  }

  const totalExistingStreaming =
    (existingStreamingCounts.netflix || 0) +
    (existingStreamingCounts.primevideo || 0) +
    (existingStreamingCounts.disneyplus || 0) +
    (existingStreamingCounts.max || 0);

  return (
    <div className="space-y-8">
      <div>
        <p className="text-xs font-semibold tracking-[0.18em] text-[#eab56b]">
          SINCRONIZAÇÃO & PRESERVAÇÃO
        </p>
        <h1 className="mt-1 font-display text-2xl font-bold text-white sm:text-3xl">
          Importar e preservar dados
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-[#9eb0c7]">
          Conecte seu usuário AniList, sincronize seu histórico Crunchyroll automaticamente ou
          restaure backups completos com suas avaliações críticas.
        </p>
      </div>

      {statusMessage && (
        <p
          role="status"
          className={`rounded-xl border px-4 py-3 text-xs ${
            statusMessage.tone === 'error'
              ? 'border-rose-500/30 bg-rose-500/10 text-rose-200'
              : statusMessage.tone === 'success'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                : 'border-[#eab56b]/30 bg-[#eab56b]/10 text-[#f3d49e]'
          }`}
        >
          {statusMessage.text}
        </p>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* AniList / MyAnimeList Sync Card */}
        <section className="rounded-2xl border border-white/[0.08] bg-[#111824] p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-display text-lg font-semibold text-white">
              {listProvider === 'anilist'
                ? 'Sincronizar com AniList'
                : 'Sincronizar com MyAnimeList'}
            </h2>
            <div
              role="group"
              aria-label="Selecionar plataforma de lista"
              className="inline-flex rounded-lg border border-white/10 bg-[#090d14] p-0.5"
            >
              <button
                type="button"
                aria-pressed={listProvider === 'anilist'}
                onClick={() => setListProvider('anilist')}
                className={`rounded-md px-3 py-1 text-xs font-semibold transition ${
                  listProvider === 'anilist'
                    ? 'bg-[#eab56b] text-[#140e06]'
                    : 'text-[#8d9fb6] hover:text-white'
                }`}
              >
                AniList
              </button>
              <button
                type="button"
                aria-pressed={listProvider === 'mal'}
                onClick={() => setListProvider('mal')}
                className={`rounded-md px-3 py-1 text-xs font-semibold transition ${
                  listProvider === 'mal'
                    ? 'bg-[#43c9bf] text-[#081314]'
                    : 'text-[#8d9fb6] hover:text-white'
                }`}
              >
                MyAnimeList
              </button>
            </div>
          </div>

          <p className="mt-1.5 text-xs leading-relaxed text-[#9eb0c7]">
            {listProvider === 'anilist'
              ? 'Atualiza sua biblioteca preservando avaliações críticas em 9 dimensões, aliases e referências de capítulos salvas na nuvem.'
              : 'Importa sua lista pública de mangás e animes do MyAnimeList, preservando avaliações críticas e preferências já salvas no Atlas.'}
          </p>

          {listProvider === 'anilist' ? (
            <>
              <label className="mt-5 block text-xs font-semibold text-[#cbd5e1]">
                Nome de usuário AniList
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="ex.: Mjohlnir"
                  className="mt-1.5 w-full rounded-xl border border-white/15 bg-[#090d14] px-3.5 py-2.5 text-sm text-white outline-none focus:border-[#eab56b]"
                />
              </label>

              <div className="mt-4 flex flex-wrap gap-3">
                <button
                  type="button"
                  disabled={busy !== null || !username.trim()}
                  onClick={() => runTask('sync-manga', () => onSyncAniList(username, 'MANGA'))}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#eab56b] px-4 py-2.5 text-xs font-bold text-[#140e06] transition hover:brightness-105 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${busy === 'sync-manga' ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  {busy === 'sync-manga' ? 'Sincronizando mangás…' : 'Sincronizar Mangás'}
                </button>

                <button
                  type="button"
                  disabled={busy !== null || !username.trim()}
                  onClick={() => runTask('sync-anime', () => onSyncAniList(username, 'ANIME'))}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#43c9bf] px-4 py-2.5 text-xs font-bold text-[#081314] transition hover:brightness-105 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${busy === 'sync-anime' ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  {busy === 'sync-anime' ? 'Sincronizando animes…' : 'Sincronizar Animes'}
                </button>
              </div>
            </>
          ) : (
            <>
              <label className="mt-5 block text-xs font-semibold text-[#cbd5e1]">
                Nome de usuário MyAnimeList
                <input
                  type="text"
                  value={malUsername}
                  onChange={(e) => setMalUsername(e.target.value)}
                  placeholder="ex.: seu_usuario_mal"
                  className="mt-1.5 w-full rounded-xl border border-white/15 bg-[#090d14] px-3.5 py-2.5 text-sm text-white outline-none focus:border-[#43c9bf]"
                />
              </label>

              <div className="mt-4 flex flex-wrap gap-3">
                <button
                  type="button"
                  disabled={busy !== null || !malUsername.trim() || !onSyncMyAnimeList}
                  onClick={() =>
                    onSyncMyAnimeList &&
                    runTask('sync-mal-manga', () => onSyncMyAnimeList(malUsername, 'MANGA'))
                  }
                  className="inline-flex items-center gap-2 rounded-xl bg-[#eab56b] px-4 py-2.5 text-xs font-bold text-[#140e06] transition hover:brightness-105 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${busy === 'sync-mal-manga' ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  {busy === 'sync-mal-manga' ? 'Sincronizando mangás…' : 'Sincronizar Mangás'}
                </button>

                <button
                  type="button"
                  disabled={busy !== null || !malUsername.trim() || !onSyncMyAnimeList}
                  onClick={() =>
                    onSyncMyAnimeList &&
                    runTask('sync-mal-anime', () => onSyncMyAnimeList(malUsername, 'ANIME'))
                  }
                  className="inline-flex items-center gap-2 rounded-xl bg-[#43c9bf] px-4 py-2.5 text-xs font-bold text-[#081314] transition hover:brightness-105 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${busy === 'sync-mal-anime' ? 'animate-spin' : ''}`}
                    aria-hidden="true"
                  />
                  {busy === 'sync-mal-anime' ? 'Sincronizando animes…' : 'Sincronizar Animes'}
                </button>
              </div>
              <p className="mt-3 text-[11px] text-[#7c8da5]">
                Deixe sua lista definida como pública nas configurações de privacidade do MyAnimeList.
              </p>
            </>
          )}
        </section>

        {/* Itamae Direct Sync Card */}
        <section className="flex flex-col justify-between gap-4 rounded-2xl border border-[#43c9bf]/25 bg-[#111824] p-6">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-lg font-semibold text-white">
                Sincronizar automaticamente com o Crunchyroll
              </h2>
              <button
                type="button"
                onClick={() => setShowSetupGuide((v) => !v)}
                className="text-xs font-medium text-[#43c9bf] hover:underline"
              >
                {showSetupGuide ? 'Ocultar guia rápido' : 'Primeira vez? Configurar em 2 passos'}
              </button>
            </div>
            <p className="text-xs leading-relaxed text-[#9eb0c7]">
              Ao clicar no botão abaixo, o Atlas abre seu histórico do Crunchyroll, rola os episódios e importa tudo sozinho em segundo plano — sem baixar arquivos.
            </p>
            {existingCrunchyrollCount > 0 && (
              <p className="tabular-nums text-[11px] font-medium text-[#43c9bf]">
                Já salvos no Atlas: {existingCrunchyrollCount.toLocaleString('pt-BR')} reproduções Crunchyroll (novas importações apenas acrescentam episódios novos).
              </p>
            )}

            {showSetupGuide && (
              <div className="space-y-2.5 rounded-xl border border-[#43c9bf]/20 bg-[#0b1019] p-3.5 text-xs text-[#cbd5e1]">
                <p className="font-semibold text-white">Configuração única (Tampermonkey ou Violentmonkey):</p>
                <ol className="list-decimal space-y-1.5 pl-4 text-[11px] leading-relaxed text-[#9eb0c7]">
                  <li>
                    Instale a extensão gratuita <strong className="text-white">Tampermonkey</strong> ou{' '}
                    <strong className="text-white">Violentmonkey</strong>:{' '}
                    <a
                      href="https://chromewebstore.google.com/detail/tampermonkey/dhdgffkkebhmkfjojejmpbldmpobfkfo"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#43c9bf] underline"
                    >
                      Chrome / Brave / Edge
                    </a>{' '}
                    ou{' '}
                    <a
                      href="https://addons.mozilla.org/firefox/addon/tampermonkey/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#43c9bf] underline"
                    >
                      Firefox
                    </a>
                    .
                  </li>
                  <li>
                    Clique em <strong className="text-white">Instalar / atualizar conector (v0.4.3)</strong> abaixo e confirme na janela da extensão.
                  </li>
                  <li>
                    <strong className="text-amber-200">Usando Brave, Vivaldi, Chrome ou Edge?</strong> Se o diálogo falhar ou mostrar contagem incorreta, atualize o conector para <span className="font-mono text-white">v0.4.3</span>. No Tampermonkey, confira nas configurações de extensões do navegador se <strong className="text-white">Permitir scripts de usuário</strong> está ligado. Se o navegador isolar a aba, use <strong className="text-white">Copiar JSON</strong> na barra do Crunchyroll e cole em <strong className="text-white">Ou colar JSON copiado</strong> abaixo.
                  </li>
                </ol>
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <a
                    href="./integracoes/itamae-crunchyroll.user.js"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#43c9bf]/15 border border-[#43c9bf]/40 px-3 py-1.5 text-[11px] font-semibold text-[#43c9bf] hover:bg-[#43c9bf]/25"
                  >
                    <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    Instalar / atualizar conector (v0.4.3)
                  </a>
                  <a
                    href="./integracoes/itamae-crunchyroll.user.js"
                    download="itamae-crunchyroll.user.js"
                    className="inline-flex items-center gap-1 rounded-lg border border-white/10 px-2.5 py-1.5 text-[11px] text-[#8d9fb6] hover:text-white"
                  >
                    <Download className="h-3 w-3" aria-hidden="true" />
                    Baixar .js
                  </a>
                </div>
                <p className="text-[11px] leading-relaxed text-[#7c8da5]">
                  Observação: o Crunchyroll só expõe na página de histórico os episódios mantidos pela sua lista recente — episódios mais antigos marcados como &quot;Assistido&quot; na página do anime podem não ser retornados pela API deles.
                </p>
              </div>
            )}

            <p
              role="status"
              className={`rounded-lg border px-3 py-2 text-xs ${
                itamaeConnected
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                  : itamaeMissingHint
                    ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                    : 'border-white/[0.06] bg-[#0c121c] text-[#cbd5e1]'
              }`}
            >
              {itamaeMissingHint && !itamaeConnected && !/isolada|fechada/i.test(itamaeStatus)
                ? 'O conector Itamae não respondeu na aba do Crunchyroll. Verifique se o Tampermonkey/Violentmonkey + Itamae v0.4.3 estão ativos ou clique em Copiar JSON no Crunchyroll e cole abaixo.'
                : itamaeStatus}
              {itamaeSyncedTotal > 0 ? ` Total na sessão: ${itamaeSyncedTotal}.` : ''}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={openCrunchyrollItamae}
              className="inline-flex items-center gap-2 rounded-xl bg-[#43c9bf] px-4 py-2.5 text-xs font-bold text-[#081314] transition hover:brightness-105"
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              Sincronizar Crunchyroll automaticamente
            </button>

            {!showSetupGuide && (
              <a
                href="./integracoes/itamae-crunchyroll.user.js"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#0c121c] px-3 py-2.5 text-xs font-medium text-[#cbd5e1] transition hover:border-[#43c9bf]/50 hover:text-white"
              >
                Instalar / atualizar conector (v0.4.3)
              </a>
            )}
          </div>
        </section>
      </div>

      {/* Jellyfin Direct Sync + Jelly.sh CSV Card */}
      <section className="space-y-4 rounded-2xl border border-violet-400/25 bg-[#111824] p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Server className="h-4 w-4 text-violet-300" aria-hidden="true" />
              <h2 className="font-display text-lg font-semibold text-white">
                Sincronizar com o Jellyfin
              </h2>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-[#9eb0c7]">
              Conecte-se ao seu servidor Jellyfin para buscar animes, séries e filmes já assistidos — cada categoria vai automaticamente para sua seção no Atlas (animes e filmes de anime permanecem em Animes; demais séries em Séries; demais filmes em Filmes). Sua senha nunca é salva; guardamos apenas o token neste navegador.
            </p>
            {existingJellyfinCount > 0 && (
              <p className="mt-1 tabular-nums text-[11px] font-medium text-violet-300">
                Já salvos no Atlas: {existingJellyfinCount.toLocaleString('pt-BR')} reproduções do Jellyfin.
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowJellyCsv((v) => !v)}
            className="text-xs font-medium text-violet-300 hover:underline"
          >
            {showJellyCsv ? 'Ocultar importação via CSV' : 'Prefere importar arquivo .csv?'}
          </button>
        </div>

        {jellyStatus && (
          <p
            role="status"
            className={`rounded-xl border px-3.5 py-2.5 text-xs ${
              jellyStatus.tone === 'error'
                ? 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                : jellyStatus.tone === 'success'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                  : 'border-violet-400/25 bg-violet-500/10 text-violet-200'
            }`}
          >
            {jellyStatus.text}
          </p>
        )}

        {jellySession ? (
          <div className="space-y-4 rounded-xl border border-white/[0.08] bg-[#0c121c] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs">
                <p className="font-semibold text-white">
                  Conectado como <span className="text-violet-300">{jellySession.username}</span>
                </p>
                <p className="text-[11px] text-[#8d9fb6]">{jellySession.serverUrl}</p>
              </div>
              <button
                type="button"
                onClick={handleDisconnectJellyfin}
                className="rounded-lg border border-white/10 px-2.5 py-1.5 text-[11px] font-medium text-[#cbd5e1] hover:border-rose-400/40 hover:text-rose-200"
              >
                Desconectar
              </button>
            </div>

            {jellyLibraries.length > 0 && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-start gap-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#8d9fb6]">
                    Bibliotecas para importar
                    {jellySelectedLibIds.length > 0
                      ? ` (${jellySelectedLibIds.length}/${jellyLibraries.length})`
                      : ' (todas se nenhuma marcada)'}
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      setJellySelectedLibIds(
                        jellySelectedLibIds.length === jellyLibraries.length
                          ? []
                          : jellyLibraries.map((lib) => lib.id),
                      )
                    }
                    className="rounded-md border border-violet-400/35 bg-violet-500/10 px-2 py-0.5 text-[11px] font-semibold text-violet-200 transition hover:bg-violet-500/20"
                  >
                    {jellySelectedLibIds.length === jellyLibraries.length
                      ? 'Limpar seleção'
                      : 'Selecionar todas'}
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {jellyLibraries.map((lib) => {
                    const active = jellySelectedLibIds.includes(lib.id);
                    return (
                      <button
                        key={lib.id}
                        type="button"
                        onClick={() => toggleJellyLibrary(lib.id)}
                        className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                          active
                            ? 'bg-violet-400 text-[#120b24] font-semibold'
                            : 'border border-white/10 bg-[#121a2a] text-[#cbd5e1] hover:border-violet-400/40'
                        }`}
                      >
                        {lib.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={busy !== null}
                onClick={handleSyncJellyfin}
                className="inline-flex items-center gap-2 rounded-xl bg-violet-400 px-4 py-2.5 text-xs font-bold text-[#120b24] transition hover:brightness-105 disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${busy === 'jelly-sync' ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>{busy === 'jelly-sync' ? 'Sincronizando Jellyfin…' : 'Sincronizar histórico Jellyfin'}</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="block text-xs font-semibold text-[#cbd5e1]">
              URL do servidor
              <input
                type="url"
                value={jellyServerUrl}
                onChange={(e) => setJellyServerUrl(e.target.value)}
                placeholder="https://jellyfin.porthunt.xyz"
                className="mt-1.5 w-full rounded-xl border border-white/15 bg-[#090d14] px-3 py-2 text-xs text-white outline-none focus:border-violet-400"
              />
            </label>
            <label className="block text-xs font-semibold text-[#cbd5e1]">
              Usuário
              <input
                type="text"
                value={jellyUsername}
                onChange={(e) => setJellyUsername(e.target.value)}
                placeholder="Seu usuário Jellyfin"
                className="mt-1.5 w-full rounded-xl border border-white/15 bg-[#090d14] px-3 py-2 text-xs text-white outline-none focus:border-violet-400"
              />
            </label>
            <label className="block text-xs font-semibold text-[#cbd5e1]">
              Senha
              <input
                type="password"
                value={jellyPassword}
                onChange={(e) => setJellyPassword(e.target.value)}
                placeholder="Sua senha (não é salva)"
                className="mt-1.5 w-full rounded-xl border border-white/15 bg-[#090d14] px-3 py-2 text-xs text-white outline-none focus:border-violet-400"
              />
            </label>
            <div className="sm:col-span-3">
              <button
                type="button"
                disabled={busy !== null || !jellyServerUrl.trim() || !jellyUsername.trim()}
                onClick={handleConnectJellyfin}
                className="inline-flex items-center gap-2 rounded-xl bg-violet-400 px-4 py-2.5 text-xs font-bold text-[#120b24] transition hover:brightness-105 disabled:opacity-50"
              >
                <Server className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{busy === 'jelly-connect' ? 'Conectando…' : 'Conectar ao Jellyfin'}</span>
              </button>
            </div>
          </div>
        )}

        {showJellyCsv && (
          <div className="space-y-2 rounded-xl border border-white/[0.08] bg-[#0b1019] p-4">
            <label className="block text-xs font-semibold text-[#cbd5e1]">
              Importar CSV gerado pelo Jelly.sh (colunas: Serie, Episodio, Data)
            </label>
            <div className="flex flex-col gap-2 pt-1 sm:flex-row">
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => setJellyCsvFile(e.target.files?.[0] ?? null)}
                className="flex-1 rounded-xl border border-white/10 bg-[#090d14] px-3 py-2 text-xs text-[#cbd5e1] file:mr-3 file:rounded-md file:border-0 file:bg-white/10 file:px-3 file:py-1 file:text-xs file:text-white"
              />
              <button
                type="button"
                disabled={busy !== null || !jellyCsvFile}
                onClick={handleImportJellyfinCsv}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-violet-400/40 bg-violet-500/15 px-4 py-2 text-xs font-semibold text-violet-200 disabled:opacity-40"
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{busy === 'jelly-csv' ? 'Importando CSV…' : 'Importar CSV Jellyfin'}</span>
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Plex Direct Sync + CSV/JSON/XML Card */}
      <section className="space-y-4 rounded-2xl border border-[#e5a00d]/25 bg-[#111824] p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Server className="h-4 w-4 text-[#f0b429]" aria-hidden="true" />
              <h2 className="font-display text-lg font-semibold text-white">
                Sincronizar com o Plex
              </h2>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-[#9eb0c7]">
              Cole apenas o link da aba <strong>Ver XML</strong> do Plex — o Atlas identifica o servidor e o token automaticamente para importar animes, séries e filmes assistidos. Seu token fica salvo apenas neste navegador e nunca é gravado em links ou no banco de dados.
            </p>
            {existingPlexCount > 0 && (
              <p className="mt-1 tabular-nums text-[11px] font-medium text-[#f0b429]">
                Já salvos no Atlas: {existingPlexCount.toLocaleString('pt-BR')} reproduções do Plex.
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowPlexFile((v) => !v)}
            className="text-xs font-medium text-[#f0b429] hover:underline"
          >
            {showPlexFile ? 'Ocultar importação via arquivo' : 'Prefere importar arquivo .csv, .json ou .xml?'}
          </button>
        </div>

        {plexStatus && (
          <p
            role="status"
            className={`rounded-xl border px-3.5 py-2.5 text-xs ${
              plexStatus.tone === 'error'
                ? 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                : plexStatus.tone === 'success'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                  : 'border-[#e5a00d]/25 bg-[#e5a00d]/10 text-[#f7c95c]'
            }`}
          >
            {plexStatus.text}
          </p>
        )}

        {plexSession ? (
          <div className="space-y-4 rounded-xl border border-white/[0.08] bg-[#0c121c] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs">
                <p className="font-semibold text-white">
                  Conectado a <span className="text-[#f0b429]">{plexSession.serverName}</span>
                  {plexSession.username && plexSession.username !== plexSession.serverName
                    ? ` (${plexSession.username})`
                    : ''}
                </p>
                <p className="text-[11px] text-[#8d9fb6]">{plexSession.serverUrl}</p>
              </div>
              <button
                type="button"
                onClick={handleDisconnectPlex}
                className="rounded-lg border border-white/10 px-2.5 py-1.5 text-[11px] font-medium text-[#cbd5e1] hover:border-rose-400/40 hover:text-rose-200"
              >
                Desconectar
              </button>
            </div>

            {plexLibraries.length > 0 && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-start gap-3">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-[#8d9fb6]">
                    Bibliotecas para importar
                    {plexSelectedLibIds.length > 0
                      ? ` (${plexSelectedLibIds.length}/${plexLibraries.length})`
                      : ' (todas se nenhuma marcada)'}
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      setPlexSelectedLibIds(
                        plexSelectedLibIds.length === plexLibraries.length
                          ? []
                          : plexLibraries.map((lib) => lib.id),
                      )
                    }
                    className="rounded-md border border-[#e5a00d]/35 bg-[#e5a00d]/10 px-2 py-0.5 text-[11px] font-semibold text-[#f7c95c] transition hover:bg-[#e5a00d]/20"
                  >
                    {plexSelectedLibIds.length === plexLibraries.length
                      ? 'Limpar seleção'
                      : 'Selecionar todas'}
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {plexLibraries.map((lib) => {
                    const active = plexSelectedLibIds.includes(lib.id);
                    return (
                      <button
                        key={lib.id}
                        type="button"
                        onClick={() => togglePlexLibrary(lib.id)}
                        className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                          active
                            ? 'bg-[#e5a00d] font-semibold text-[#1a1202]'
                            : 'border border-white/10 bg-[#121a2a] text-[#cbd5e1] hover:border-[#e5a00d]/40'
                        }`}
                      >
                        {lib.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                disabled={busy !== null}
                onClick={handleSyncPlex}
                className="inline-flex items-center gap-2 rounded-xl bg-[#e5a00d] px-4 py-2.5 text-xs font-bold text-[#1a1202] transition hover:brightness-105 disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${busy === 'plex-sync' ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                <span>{busy === 'plex-sync' ? 'Sincronizando Plex…' : 'Sincronizar histórico Plex'}</span>
              </button>
            </div>
          </div>
        ) : (() => {
          const parsedXml = parsePlexXmlUrl(plexXmlInput);
          const xmlHasBoth = Boolean(parsedXml && !parsedXml.isPlexWebPortal && parsedXml.serverUrl && parsedXml.token);
          const xmlIsPortal = Boolean(parsedXml?.isPlexWebPortal);
          const xmlMissingToken = Boolean(parsedXml && !parsedXml.isPlexWebPortal && parsedXml.serverUrl && !parsedXml.token);
          return (
            <div className="space-y-3">
              <label className="block text-xs font-semibold text-[#cbd5e1]">
                Link do Ver XML do Plex
                <input
                  type="text"
                  value={plexXmlInput}
                  onChange={(e) => {
                    const val = e.target.value;
                    setPlexXmlInput(val);
                    const parsed = parsePlexXmlUrl(val);
                    if (parsed && !parsed.isPlexWebPortal) {
                      setPlexServerUrl(parsed.serverUrl);
                      if (parsed.token) setPlexToken(parsed.token);
                    }
                  }}
                  placeholder="Cole aqui o link completo aberto em Ver XML (ex.: https://...plex.direct:32400/library/...?X-Plex-Token=...)"
                  className="mt-1.5 w-full rounded-xl border border-white/15 bg-[#090d14] px-3 py-2.5 text-xs text-white outline-none focus:border-[#e5a00d]"
                />
              </label>

              {xmlHasBoth && (
                <div className="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-400/25 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-200">
                  <span>
                    Servidor detectado: <strong className="text-white">{parsedXml!.serverUrl}</strong> · Token preenchido automaticamente.
                  </span>
                </div>
              )}

              {xmlIsPortal && (
                <p className="rounded-lg border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                  Esse é o endereço do portal Plex Web (<code className="font-mono">app.plex.tv</code>). Abra qualquer filme ou episódio → <strong>⋯ → Obter informações → Ver XML</strong> e cole o link da nova aba que abrir.
                </p>
              )}

              {xmlMissingToken && (
                <p className="rounded-lg border border-amber-400/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                  Servidor encontrado (<code className="font-mono">{parsedXml!.serverUrl}</code>), mas o link não inclui <code className="font-mono">X-Plex-Token=…</code>. Copie a URL inteira da aba <strong>Ver XML</strong> ou preencha o token manualmente abaixo.
                </p>
              )}

              <div className="rounded-xl border border-white/[0.06] bg-[#0b1019]/80 px-3.5 py-2.5 text-[11px] leading-relaxed text-[#9eb0c7]">
                <p className="font-semibold text-[#e2e8f0]">Como pegar o link (leva 10 segundos):</p>
                <ol className="mt-1 list-inside list-decimal space-y-0.5">
                  <li>No Plex Web, abra qualquer filme, série ou episódio.</li>
                  <li>Clique em <strong>⋯ → Obter informações → Ver XML</strong>.</li>
                  <li>Copie a <strong>URL inteira</strong> da nova aba que abrir e cole no campo acima — servidor e token são preenchidos sozinhos.</li>
                </ol>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={busy !== null || !plexServerUrl.trim() || !plexToken.trim()}
                  onClick={handleConnectPlex}
                  className="inline-flex items-center gap-2 rounded-xl bg-[#e5a00d] px-4 py-2.5 text-xs font-bold text-[#1a1202] transition hover:brightness-105 disabled:opacity-50"
                >
                  <Server className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{busy === 'plex-connect' ? 'Conectando…' : 'Conectar ao Plex'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowPlexManualFields((v) => !v)}
                  className="text-[11px] font-medium text-[#8d9fb6] hover:text-[#e2e8f0] hover:underline"
                >
                  {showPlexManualFields
                    ? 'Ocultar campos manuais'
                    : 'Prefere informar URL e token manualmente?'}
                </button>
              </div>

              {showPlexManualFields && (
                <div className="grid grid-cols-1 gap-3 rounded-xl border border-white/[0.07] bg-[#0b1019]/70 p-3 sm:grid-cols-2">
                  <label className="block text-xs font-semibold text-[#cbd5e1]">
                    URL do servidor Plex
                    <input
                      type="url"
                      value={plexServerUrl}
                      onChange={(e) => setPlexServerUrl(e.target.value)}
                      placeholder="https://xxx.plex.direct:32400"
                      className="mt-1.5 w-full rounded-xl border border-white/15 bg-[#090d14] px-3 py-2 text-xs text-white outline-none focus:border-[#e5a00d]"
                    />
                  </label>
                  <label className="block text-xs font-semibold text-[#cbd5e1]">
                    X-Plex-Token
                    <input
                      type="password"
                      value={plexToken}
                      onChange={(e) => setPlexToken(e.target.value)}
                      placeholder="Cole seu X-Plex-Token"
                      className="mt-1.5 w-full rounded-xl border border-white/15 bg-[#090d14] px-3 py-2 text-xs text-white outline-none focus:border-[#e5a00d]"
                    />
                  </label>
                </div>
              )}
            </div>
          );
        })()}

        {showPlexFile && (
          <div className="space-y-2 rounded-xl border border-white/[0.08] bg-[#0b1019] p-4">
            <label className="block text-xs font-semibold text-[#cbd5e1]">
              Importar arquivo exportado do Plex ou Tautulli (CSV, JSON ou XML)
            </label>
            <p className="text-[11px] text-[#8d9fb6]">
              Aceita CSV do Tautulli, CSV simples (<code className="font-mono">Serie, Episodio, Data</code>), JSON da API do Plex ou XML salvo via <em>Ver XML</em>.
            </p>
            <div className="flex flex-col gap-2 pt-1 sm:flex-row">
              <input
                type="file"
                accept=".csv,.json,.xml,text/csv,application/json,text/xml,application/xml"
                onChange={(e) => setPlexFile(e.target.files?.[0] ?? null)}
                className="flex-1 rounded-xl border border-white/10 bg-[#090d14] px-3 py-2 text-xs text-[#cbd5e1] file:mr-3 file:rounded-md file:border-0 file:bg-white/10 file:px-3 file:py-1 file:text-xs file:text-white"
              />
              <button
                type="button"
                disabled={busy !== null || !plexFile}
                onClick={handleImportPlexFile}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#e5a00d]/40 bg-[#e5a00d]/15 px-4 py-2 text-xs font-semibold text-[#f7c95c] disabled:opacity-40"
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{busy === 'plex-file' ? 'Importando…' : 'Importar arquivo Plex'}</span>
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Generic Streaming CSV/JSON Importer Card */}
      <section className="space-y-4 rounded-2xl border border-sky-400/25 bg-[#111824] p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Film className="h-4 w-4 text-sky-300" aria-hidden="true" />
              <h2 className="font-display text-lg font-semibold text-white">
                Importar histórico de outros streamings (CSV ou JSON)
              </h2>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-[#9eb0c7]">
              Reconhece automaticamente exportações da{' '}
              <strong className="text-white">Netflix</strong>,{' '}
              <strong className="text-white">Prime Video</strong>,{' '}
              <strong className="text-white">Disney+</strong> e{' '}
              <strong className="text-white">Max / HBO</strong>, filtra trailers e separa séries e
              filmes automaticamente nas seções do Atlas.
            </p>
            {totalExistingStreaming > 0 && (
              <p className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 tabular-nums text-[11px] font-medium text-sky-300">
                {(Object.keys(STREAMING_PLATFORMS) as StreamingPlatformId[]).map((pid) => {
                  const count = existingStreamingCounts[pid] || 0;
                  if (!count) return null;
                  return (
                    <span key={pid}>
                      {STREAMING_PLATFORMS[pid].shortLabel}: {count.toLocaleString('pt-BR')}
                    </span>
                  );
                })}
              </p>
            )}
          </div>
          <div
            role="group"
            aria-label="Selecionar plataforma para ver como exportar"
            className="flex flex-wrap gap-1.5 text-[11px] font-semibold"
          >
            {(Object.keys(STREAMING_PLATFORMS) as StreamingPlatformId[]).map((pid) => {
              const active = guidePlatform === pid;
              return (
                <button
                  key={pid}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setGuidePlatform((prev) => (prev === pid ? null : pid))}
                  className={`rounded-md border px-2.5 py-1 transition ${
                    active
                      ? 'border-sky-400 bg-sky-400/20 text-sky-100'
                      : 'border-white/10 bg-[#0b1019] text-[#cbd5e1] hover:border-sky-400/50 hover:text-white'
                  }`}
                >
                  {STREAMING_PLATFORMS[pid].shortLabel}
                </button>
              );
            })}
          </div>
        </div>

        {guidePlatform && (() => {
          const guide = STREAMING_EXPORT_GUIDES[guidePlatform];
          return (
            <div className="space-y-3 rounded-xl border border-sky-400/25 bg-[#0b1019] p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-xs font-semibold text-white">{guide.title}</h3>
                  <p className="mt-0.5 text-[11px] text-sky-300">Formato: {guide.format}</p>
                </div>
                <button
                  type="button"
                  aria-label="Fechar passo a passo"
                  onClick={() => setGuidePlatform(null)}
                  className="rounded-md p-1 text-[#8d9fb6] transition hover:bg-white/10 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
              <ol className="list-decimal space-y-1.5 pl-4 text-xs leading-relaxed text-[#cbd5e1]">
                {guide.steps.map((step, i) => (
                  <li key={`${guidePlatform}-step-${i}`}>{step}</li>
                ))}
              </ol>
              <div className="flex flex-wrap gap-2 pt-1">
                {guide.links
                  .filter((l) => isSafeHttpUrl(l.url))
                  .map((link) => (
                    <a
                      key={link.url}
                      href={link.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-sky-400/35 bg-sky-400/10 px-2.5 py-1.5 text-[11px] font-semibold text-sky-200 transition hover:bg-sky-400/20"
                    >
                      {link.label}
                      <ExternalLink className="h-3 w-3" aria-hidden="true" />
                    </a>
                  ))}
              </div>
            </div>
          );
        })()}

        {streamingStatus && (
          <p
            role="status"
            className={`rounded-xl border px-3.5 py-2.5 text-xs ${
              streamingStatus.tone === 'error'
                ? 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                : streamingStatus.tone === 'success'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                  : 'border-sky-400/25 bg-sky-500/10 text-sky-200'
            }`}
          >
            {streamingStatus.text}
          </p>
        )}

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <input
            ref={streamingFileInputRef}
            type="file"
            accept=".csv,.tsv,.json,text/csv,application/json"
            onChange={(e) => void handleSelectStreamingFile(e.target.files?.[0] ?? null)}
            className="flex-1 rounded-xl border border-white/15 bg-[#090d14] px-3 py-2 text-xs text-[#cbd5e1] file:mr-3 file:rounded-md file:border-0 file:bg-sky-400/15 file:px-3 file:py-1 file:text-xs file:font-semibold file:text-sky-200"
          />
          {streamingPreview && (
            <button
              type="button"
              onClick={() => {
                setStreamingPreview(null);
                setStreamingSelectedProfiles([]);
                if (streamingFileInputRef.current) streamingFileInputRef.current.value = '';
              }}
              className="rounded-xl border border-white/10 px-3 py-2 text-xs font-medium text-[#9eb0c7] hover:text-white"
            >
              Limpar arquivo
            </button>
          )}
        </div>

        {streamingPreview && (() => {
          const activeRecords =
            streamingPreview.profiles.length > 1 && streamingSelectedProfiles.length > 0
              ? streamingPreview.records.filter(
                  (r) => !r.profileName || streamingSelectedProfiles.includes(r.profileName),
                )
              : streamingPreview.records;
          const activeSeriesSet = new Set<string>();
          let activeEpisodes = 0;
          let activeMovies = 0;
          for (const rec of activeRecords) {
            if (rec.kind === 'movie') activeMovies++;
            else {
              activeEpisodes++;
              activeSeriesSet.add(rec.seriesTitle.toLowerCase());
            }
          }
          const previewSamples = activeRecords.slice(0, 6);

          return (
            <div className="space-y-4 rounded-xl border border-white/[0.08] bg-[#0b1019] p-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5 text-xs">
                  <p className="font-semibold text-white">
                    Arquivo: <span className="font-mono text-sky-300">{streamingPreview.fileName}</span>{' '}
                    ({streamingPreview.format.toUpperCase()})
                  </p>
                  <p className="text-[11px] text-[#8d9fb6]">
                    {streamingPreview.detectedPlatform === 'generic'
                      ? 'Formato genérico detectado — selecione a plataforma ao lado:'
                      : `Detectado automaticamente como ${STREAMING_PLATFORMS[streamingPreview.detectedPlatform].label}.`}
                  </p>
                </div>

                <label className="flex items-center gap-2 text-xs font-semibold text-[#cbd5e1]">
                  Plataforma:
                  <select
                    value={streamingPlatform}
                    onChange={(e) => setStreamingPlatform(e.target.value as StreamingPlatformId)}
                    className="rounded-lg border border-white/15 bg-[#090d14] px-2.5 py-1.5 text-xs text-white outline-none focus:border-sky-400"
                  >
                    {(Object.keys(STREAMING_PLATFORMS) as StreamingPlatformId[]).map((pid) => (
                      <option key={pid} value={pid}>
                        {STREAMING_PLATFORMS[pid].label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {streamingPreview.warnings.map((w, idx) => (
                <p
                  key={idx}
                  className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200"
                >
                  {w}
                </p>
              ))}

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-lg border border-white/[0.06] bg-[#111824] p-3">
                  <span className="block text-[10px] uppercase tracking-wider text-[#8d9fb6]">
                    Séries detectadas
                  </span>
                  <strong className="mt-0.5 block tabular-nums text-base text-white">
                    {activeSeriesSet.size.toLocaleString('pt-BR')}
                  </strong>
                </div>
                <div className="rounded-lg border border-white/[0.06] bg-[#111824] p-3">
                  <span className="block text-[10px] uppercase tracking-wider text-[#8d9fb6]">
                    Episódios
                  </span>
                  <strong className="mt-0.5 block tabular-nums text-base text-sky-300">
                    {activeEpisodes.toLocaleString('pt-BR')}
                  </strong>
                </div>
                <div className="rounded-lg border border-white/[0.06] bg-[#111824] p-3">
                  <span className="block text-[10px] uppercase tracking-wider text-[#8d9fb6]">
                    Filmes
                  </span>
                  <strong className="mt-0.5 block tabular-nums text-base text-[#eab56b]">
                    {activeMovies.toLocaleString('pt-BR')}
                  </strong>
                </div>
                <div className="rounded-lg border border-white/[0.06] bg-[#111824] p-3">
                  <span className="block text-[10px] uppercase tracking-wider text-[#8d9fb6]">
                    Trailers ignorados
                  </span>
                  <strong className="mt-0.5 block tabular-nums text-base text-[#9eb0c7]">
                    {streamingPreview.skippedExtrasCount.toLocaleString('pt-BR')}
                  </strong>
                </div>
              </div>

              {streamingPreview.profiles.length > 1 && (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[#8d9fb6]">
                      Perfis encontrados ({streamingSelectedProfiles.length > 0 ? `${streamingSelectedProfiles.length}/${streamingPreview.profiles.length}` : 'todos'})
                    </p>
                    {streamingSelectedProfiles.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setStreamingSelectedProfiles([])}
                        className="text-[11px] text-sky-300 hover:underline"
                      >
                        Incluir todos
                      </button>
                    )}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {streamingPreview.profiles.map((prof) => {
                      const active = streamingSelectedProfiles.includes(prof);
                      return (
                        <button
                          key={prof}
                          type="button"
                          onClick={() => toggleStreamingProfile(prof)}
                          className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                            active
                              ? 'bg-sky-400 font-semibold text-[#06131f]'
                              : 'border border-white/10 bg-[#121a2a] text-[#cbd5e1] hover:border-sky-400/40'
                          }`}
                        >
                          {prof}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {previewSamples.length > 0 && (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold text-[#8d9fb6]">
                    Prévia dos primeiros registros:
                  </p>
                  <div className="divide-y divide-white/[0.05] rounded-lg border border-white/[0.06] bg-[#090d14]">
                    {previewSamples.map((rec, idx) => (
                      <div
                        key={idx}
                        className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 text-[11px]"
                      >
                        <div className="min-w-0 truncate text-[#e2e8f0]">
                          <strong className="font-semibold text-white">{rec.seriesTitle}</strong>
                          {rec.kind === 'series' && (
                            <span className="text-[#8d9fb6]">
                              {' '}
                              ·{' '}
                              {rec.season != null && rec.episode != null
                                ? `T${rec.season}E${rec.episode}`
                                : rec.season != null
                                  ? `T${rec.season}`
                                  : 'Série'}{' '}
                              — {rec.episodeTitle}
                            </span>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <span className="text-[10px] font-semibold uppercase tracking-wide text-sky-300">
                            {rec.kind === 'movie' ? 'Filme' : 'Série'}
                          </span>
                          <span className="tabular-nums text-[#7c8da5]">
                            {rec.date ? new Date(rec.date).toLocaleDateString('pt-BR') : 'sem data'}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <p className="text-[11px] text-[#7c8da5]">
                  Títulos já existentes são atualizados sem duplicar episódios. Animes reconhecidos no seu catálogo permanecem em Animes.
                </p>
                <button
                  type="button"
                  disabled={busy !== null || activeRecords.length === 0}
                  onClick={handleConfirmStreamingImport}
                  className="inline-flex items-center gap-2 rounded-xl bg-sky-400 px-4 py-2.5 text-xs font-bold text-[#06131f] transition hover:brightness-105 disabled:opacity-50"
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  {busy === 'streaming-import'
                    ? 'Importando…'
                    : `Confirmar importação (${activeRecords.length.toLocaleString('pt-BR')})`}
                </button>
              </div>
            </div>
          );
        })()}
      </section>

      {/* Letterboxd Migration Card */}
      {onImportLetterboxdFiles && (
        <section className="space-y-4 rounded-2xl border border-emerald-400/20 bg-[#111824] p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-white">
                Migrar do Letterboxd (.csv)
              </h2>
              <p className="mt-1 text-xs text-[#9eb0c7]">
                Selecione um ou vários arquivos exportados do Letterboxd (<span className="font-mono text-white">watched.csv</span>,{' '}
                <span className="font-mono text-white">ratings.csv</span>,{' '}
                <span className="font-mono text-white">diary.csv</span>,{' '}
                <span className="font-mono text-white">reviews.csv</span>). Suas notas e análises são migradas automaticamente para o histórico e para a aba Críticas.
              </p>
            </div>
            <a
              href="https://letterboxd.com/settings/data/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20"
            >
              Exportar dados no Letterboxd
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <input
              type="file"
              accept=".csv,text/csv"
              multiple
              onChange={async (e) => {
                const selected = Array.from(e.target.files || []);
                if (!selected.length) return;
                setLetterboxdStatus(null);
                try {
                  const loaded = await Promise.all(
                    selected.map(async (f) => {
                      const buf = await f.arrayBuffer();
                      const bytes = new Uint8Array(buf);
                      let encoding = 'utf-8';
                      if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
                        encoding = 'utf-16le';
                      } else if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
                        encoding = 'utf-16be';
                      }
                      const content = new TextDecoder(encoding).decode(buf);
                      return { name: f.name, content };
                    }),
                  );
                  const preview = parseLetterboxdCsvFiles(loaded);
                  setLetterboxdFiles(loaded);
                  setLetterboxdPreview(preview);
                } catch (err) {
                  setLetterboxdStatus({
                    text:
                      err instanceof Error
                        ? err.message
                        : 'Não foi possível ler os arquivos CSV do Letterboxd.',
                    tone: 'error',
                  });
                }
              }}
              className="flex-1 rounded-xl border border-white/10 bg-[#090d14] px-3 py-2 text-xs text-[#cbd5e1] file:mr-3 file:rounded-md file:border-0 file:bg-emerald-500/20 file:px-3 file:py-1 file:text-xs file:font-medium file:text-emerald-200"
            />
            <button
              type="button"
              disabled={busy !== null || !letterboxdPreview || letterboxdPreview.records.length === 0}
              onClick={async () => {
                if (!letterboxdFiles.length) return;
                setBusy('letterboxd');
                setLetterboxdStatus(null);
                try {
                  const result = await onImportLetterboxdFiles(letterboxdFiles);
                  setLetterboxdStatus({
                    text: `Migração concluída: ${result.watched} títulos salvos no histórico e ${result.reviews} notas/críticas publicadas na comunidade.`,
                    tone: 'success',
                  });
                } catch (err) {
                  setLetterboxdStatus({
                    text:
                      err instanceof Error
                        ? err.message
                        : 'Falha ao importar arquivos do Letterboxd.',
                    tone: 'error',
                  });
                } finally {
                  setBusy(null);
                }
              }}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-[#051a14] transition hover:bg-emerald-400 disabled:opacity-40"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              {busy === 'letterboxd' ? 'Migrando…' : 'Migrar para o Atlas'}
            </button>
          </div>

          {letterboxdPreview && (
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="rounded-lg border border-white/[0.06] bg-[#0b1019] px-3 py-2">
                <p className="text-[11px] text-[#8d9fb6]">Títulos</p>
                <p className="tabular-nums text-base font-bold text-white">
                  {letterboxdPreview.watchedCount}
                </p>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-[#0b1019] px-3 py-2">
                <p className="text-[11px] text-[#8d9fb6]">Com nota</p>
                <p className="tabular-nums text-base font-bold text-emerald-300">
                  {letterboxdPreview.ratedCount}
                </p>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-[#0b1019] px-3 py-2">
                <p className="text-[11px] text-[#8d9fb6]">Críticas escritas</p>
                <p className="tabular-nums text-base font-bold text-amber-300">
                  {letterboxdPreview.reviewTextCount}
                </p>
              </div>
              <div className="rounded-lg border border-white/[0.06] bg-[#0b1019] px-3 py-2">
                <p className="text-[11px] text-[#8d9fb6]">Arquivos lidos</p>
                <p className="tabular-nums text-base font-bold text-white">
                  {letterboxdPreview.filesProcessed.length}
                </p>
              </div>
            </div>
          )}

          {letterboxdPreview && letterboxdPreview.reviewTextCount > 0 && (
            <div className="rounded-xl border border-emerald-400/20 bg-[#0b1019] px-3.5 py-2.5 text-xs text-[#cbd5e1]">
              <p className="font-semibold text-emerald-300">
                Prévia de críticas com texto ({letterboxdPreview.reviewTextCount}):
              </p>
              <ul className="mt-1.5 space-y-1">
                {letterboxdPreview.records
                  .filter((r) => r.reviewBody.length > 0)
                  .slice(0, 3)
                  .map((r, i) => (
                    <li key={`${r.title}-${i}`} className="truncate text-[#9eb0c7]">
                      <strong className="text-white">{r.title}</strong>
                      {r.year ? ` (${r.year})` : ''}: “{r.reviewBody.slice(0, 120)}
                      {r.reviewBody.length > 120 ? '…' : ''}”
                    </li>
                  ))}
              </ul>
            </div>
          )}

          {letterboxdPreview && letterboxdPreview.warnings.length > 0 && (
            <ul className="space-y-1 text-xs text-amber-200">
              {letterboxdPreview.warnings.map((w, idx) => (
                <li key={idx}>• {w}</li>
              ))}
            </ul>
          )}

          {letterboxdStatus && (
            <div
              role="status"
              className={`rounded-xl border px-4 py-2.5 text-xs ${
                letterboxdStatus.tone === 'error'
                  ? 'border-rose-500/35 bg-rose-500/10 text-rose-200'
                  : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
              }`}
            >
              {letterboxdStatus.text}
            </div>
          )}
        </section>
      )}

      {/* JSON Importers Card */}
      <section className="grid grid-cols-1 gap-6 rounded-2xl border border-white/[0.08] bg-[#111824] p-6 lg:grid-cols-2">
        <div className="space-y-2">
          <label className="block text-xs font-semibold text-[#cbd5e1]">
            Exportação AniList (.json)
          </label>
          <p className="text-[11px] text-[#8d9fb6]">
            Alternativa offline usando sua exportação JSON completa do AniList.
          </p>
          <div className="flex flex-col gap-2 pt-1 sm:flex-row">
            <input
              type="file"
              accept="application/json"
              onChange={(e) => setAnilistFile(e.target.files?.[0] ?? null)}
              className="flex-1 rounded-xl border border-white/10 bg-[#090d14] px-3 py-2 text-xs text-[#cbd5e1] file:mr-3 file:rounded-md file:border-0 file:bg-white/10 file:px-3 file:py-1 file:text-xs file:text-white"
            />
            <button
              type="button"
              disabled={busy !== null || !anilistFile}
              onClick={() =>
                anilistFile && runTask('file-ani', () => onImportAniListFile(anilistFile))
              }
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#eab56b]/40 bg-[#eab56b]/15 px-4 py-2 text-xs font-semibold text-[#eab56b] disabled:opacity-40"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              Importar AniList
            </button>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="block text-xs font-semibold text-[#cbd5e1]">
              Histórico Crunchyroll / Itamae (.json)
            </label>
            <button
              type="button"
              onClick={() => setCrunchyPasteOpen((v) => !v)}
              className="text-[11px] font-medium text-[#43c9bf] hover:underline"
            >
              {crunchyPasteOpen ? 'Ocultar colagem rápida' : 'Ou colar JSON copiado'}
            </button>
          </div>
          <p className="text-[11px] text-[#8d9fb6]">
            Reimportações atualizam pelas chaves originais sem duplicar episódios.
          </p>
          <div className="flex flex-col gap-2 pt-1 sm:flex-row">
            <input
              type="file"
              accept="application/json"
              onChange={(e) => setCrunchyFile(e.target.files?.[0] ?? null)}
              className="flex-1 rounded-xl border border-white/10 bg-[#090d14] px-3 py-2 text-xs text-[#cbd5e1] file:mr-3 file:rounded-md file:border-0 file:bg-white/10 file:px-3 file:py-1 file:text-xs file:text-white"
            />
            <button
              type="button"
              disabled={busy !== null || !crunchyFile}
              onClick={() =>
                crunchyFile && runTask('file-cr', () => onImportCrunchyrollFile(crunchyFile))
              }
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#43c9bf]/40 bg-[#43c9bf]/15 px-4 py-2 text-xs font-semibold text-[#43c9bf] disabled:opacity-40"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              Importar Crunchyroll
            </button>
          </div>

          {crunchyPasteOpen && (
            <div className="space-y-2 rounded-xl border border-white/10 bg-[#090d14] p-3">
              <textarea
                rows={4}
                value={crunchyPasteText}
                onChange={(e) => setCrunchyPasteText(e.target.value)}
                placeholder="Cole aqui o JSON gerado pelo botão Copiar JSON do Itamae…"
                className="w-full rounded-lg border border-white/10 bg-[#0b1019] p-2.5 font-mono text-[11px] text-white outline-none focus:border-[#43c9bf]"
              />
              <button
                type="button"
                disabled={busy !== null || !crunchyPasteText.trim()}
                onClick={() =>
                  runTask('paste-cr', async () => {
                    const parsed = JSON.parse(crunchyPasteText);
                    const rows = Array.isArray(parsed)
                      ? parsed
                      : Array.isArray(parsed?.data)
                        ? parsed.data
                        : Array.isArray(parsed?.items)
                          ? parsed.items
                          : null;
                    if (!Array.isArray(rows) || !rows.length) {
                      throw new Error('O texto colado não contém registros válidos do Crunchyroll.');
                    }
                    const saved = await onImportCrunchyrollRows(rows);
                    setCrunchyPasteText('');
                    setCrunchyPasteOpen(false);
                    setStatusMessage({
                      text: `${saved} reproduções importadas via JSON colado.`,
                      tone: 'success',
                    });
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#43c9bf] px-3 py-1.5 text-xs font-bold text-[#081314] disabled:opacity-40"
              >
                Importar texto JSON
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Books Unified Import Card (Skoob / Calibre / Goodreads / Livrim / Kindle) */}
      <section
        data-section="import-books"
        className="space-y-4 rounded-2xl border border-white/[0.08] bg-[#111824] p-6"
      >
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/[0.07] pb-4">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-[#eab56b]/30 bg-[#eab56b]/10">
              <BookOpen className="h-5 w-5 text-[#eab56b]" aria-hidden="true" />
            </div>
            <div>
              <h2 className="font-display text-base font-semibold text-white">
                Livros (Skoob, Calibre, Goodreads, Livrim e Kindle)
              </h2>
              <p className="mt-1 text-xs text-[#9eb0c7]">
                Importação local com preservação de status (Status Atlas, Exclusive Shelf, Shelves,
                Bookshelves), decodificação de escapes e enriquecimento ISBN-first em PT-BR.
                {existingBooksCount > 0 ? ` (${existingBooksCount} na estante)` : ''}
              </p>
            </div>
          </div>

          {onOpenBooks && (
            <button
              type="button"
              onClick={onOpenBooks}
              className="rounded-lg border border-white/15 bg-[#0b1019] px-3 py-1.5 text-xs font-medium text-[#cbd5e1] transition hover:border-[#eab56b]/55 hover:text-white"
            >
              Abrir estante →
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <input
            ref={booksCsvRef}
            type="file"
            accept=".csv,text/csv"
            className="sr-only"
            onChange={(e) => void handleBooksCsvImport(e)}
          />
          <button
            type="button"
            onClick={() => booksCsvRef.current?.click()}
            className="flex items-center justify-between rounded-xl border border-white/12 bg-[#0b1019] px-3.5 py-2.5 text-left text-xs text-white transition hover:border-sky-400/55"
          >
            <span className="font-semibold">CSV (Skoob / Calibre / Goodreads / Livrim)</span>
            <span className="ml-2 shrink-0 text-[11px] text-[#8d9fb6]">.csv</span>
          </button>

          <input
            ref={booksJsonRef}
            type="file"
            accept=".json,application/json"
            className="sr-only"
            onChange={(e) => void handleBooksJsonImport(e)}
          />
          <button
            type="button"
            onClick={() => booksJsonRef.current?.click()}
            className="flex items-center justify-between rounded-xl border border-white/12 bg-[#0b1019] px-3.5 py-2.5 text-left text-xs text-white transition hover:border-violet-400/55"
          >
            <span className="font-semibold">JSON do Skoob</span>
            <span className="ml-2 shrink-0 text-[11px] text-[#8d9fb6]">.json</span>
          </button>

          <input
            ref={booksKindleRef}
            type="file"
            accept=".txt,text/plain"
            className="sr-only"
            onChange={(e) => void handleBooksKindleImport(e)}
          />
          <button
            type="button"
            onClick={() => booksKindleRef.current?.click()}
            className="flex items-center justify-between rounded-xl border border-white/12 bg-[#0b1019] px-3.5 py-2.5 text-left text-xs text-white transition hover:border-amber-400/55"
          >
            <span className="font-semibold">My Clippings.txt (Kindle)</span>
            <span className="ml-2 shrink-0 text-[11px] text-[#8d9fb6]">.txt</span>
          </button>
        </div>

        {booksEnrichProgress && (
          <div className="space-y-1.5 rounded-xl border border-sky-400/25 bg-sky-500/10 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-sky-100">
              <span className="inline-flex items-center gap-2 font-semibold">
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                Enriquecendo {booksEnrichProgress.done}/{booksEnrichProgress.total}
                {booksEnrichProgress.currentTitle ? ` · ${booksEnrichProgress.currentTitle}` : ''}
              </span>
              <button
                type="button"
                onClick={() => {
                  booksEnrichAbortRef.current?.abort();
                  booksEnrichAbortRef.current = null;
                }}
                className="rounded-md border border-rose-400/40 bg-rose-500/15 px-2.5 py-1 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/25"
              >
                Cancelar
              </button>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full rounded-full bg-sky-400 transition-all"
                style={{
                  width: `${Math.min(
                    100,
                    Math.round(
                      (booksEnrichProgress.done / Math.max(1, booksEnrichProgress.total)) * 100,
                    ),
                  )}%`,
                }}
              />
            </div>
          </div>
        )}

        {booksBreakdown && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {[
              ['Lendo', booksBreakdown.READING, 'text-sky-200'],
              ['Concluídos', booksBreakdown.COMPLETED, 'text-emerald-200'],
              ['Planejados', booksBreakdown.PLANNING, 'text-amber-200'],
              ['Abandonados', booksBreakdown.DROPPED, 'text-rose-200'],
            ].map(([label, count, color]) => (
              <div
                key={String(label)}
                className="rounded-lg border border-white/[0.06] bg-[#0b1019] px-3 py-2"
              >
                <p className="text-[11px] text-[#8d9fb6]">{label}</p>
                <p className={`tabular-nums text-base font-bold ${String(color)}`}>{count}</p>
              </div>
            ))}
          </div>
        )}

        {booksEnrichError && (
          <p className="rounded-lg border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200" role="alert">
            {booksEnrichError}
          </p>
        )}

        {booksStatus && (
          <p
            className={`rounded-lg border px-3 py-2 text-xs ${
              booksStatus.tone === 'error'
                ? 'border-rose-400/30 bg-rose-500/10 text-rose-200'
                : booksStatus.tone === 'success'
                  ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-200'
                  : 'border-sky-400/30 bg-sky-500/10 text-sky-200'
            }`}
          >
            <Sparkles className="mr-1.5 inline h-3.5 w-3.5" aria-hidden="true" />
            {booksStatus.text}
          </p>
        )}
      </section>

      {/* Full Backup Export & Validated Restore */}
      <section className="space-y-5 rounded-2xl border border-white/[0.08] bg-[#111824] p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.07] pb-5">
          <div>
            <h2 className="font-display text-base font-semibold text-white">
              Backup completo e restauração
            </h2>
            <p className="mt-1 text-xs text-[#9eb0c7]">
              Exporte sua biblioteca, reproduções, avaliações e preferências para arquivo local,
              Google Drive ou envie uma cópia por e-mail.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => runTask('backup', onExportFullBackup)}
              className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-[#172030] px-4 py-2.5 text-xs font-semibold text-white transition hover:border-[#eab56b]/60 disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5 text-[#eab56b]" aria-hidden="true" />
              Baixar backup (.json)
            </button>

            <button
              type="button"
              disabled={busy !== null || !onGetFullBackupData}
              onClick={async () => {
                if (!onGetFullBackupData) return;
                setBackupNotice(null);
                if (!googleProviderToken) {
                  setBackupNotice({
                    text: 'Conecte sua conta Google com permissão para salvar e importar backups no Google Drive.',
                    tone: 'info',
                    needsReconnect: true,
                  });
                  return;
                }
                setBusy('backup-drive');
                try {
                  const data = await onGetFullBackupData();
                  const file = await uploadBackupToGoogleDrive(googleProviderToken, data);
                  setBackupNotice({
                    text: `Backup salvo no Google Drive: ${file.name}.`,
                    tone: 'success',
                    driveLink: file.webViewLink && isSafeHttpUrl(file.webViewLink) ? file.webViewLink : undefined,
                  });
                } catch (err) {
                  setBackupNotice({
                    text: err instanceof Error ? err.message : 'Falha ao salvar no Google Drive.',
                    tone: 'error',
                    needsReconnect: err instanceof GoogleWorkspaceAuthError,
                  });
                } finally {
                  setBusy(null);
                }
              }}
              className="inline-flex items-center gap-2 rounded-xl border border-[#43c9bf]/40 bg-[#43c9bf]/10 px-4 py-2.5 text-xs font-semibold text-[#43c9bf] transition hover:bg-[#43c9bf]/20 disabled:opacity-50"
            >
              <Cloud className="h-3.5 w-3.5" aria-hidden="true" />
              {busy === 'backup-drive' ? 'Salvando no Drive…' : 'Salvar no Google Drive'}
            </button>

            <button
              type="button"
              disabled={busy !== null || !onGetFullBackupData}
              onClick={() => {
                setEmailRecipient((prev) => prev || googleEmail);
                setBackupNotice(null);
                setEmailModalOpen(true);
              }}
              className="inline-flex items-center gap-2 rounded-xl border border-[#eab56b]/40 bg-[#eab56b]/10 px-4 py-2.5 text-xs font-semibold text-[#eab56b] transition hover:bg-[#eab56b]/20 disabled:opacity-50"
            >
              <Mail className="h-3.5 w-3.5" aria-hidden="true" />
              Enviar cópia por e-mail
            </button>
          </div>
        </div>

        {backupNotice && (
          <div
            role="status"
            className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
              backupNotice.tone === 'error'
                ? 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                : backupNotice.tone === 'success'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                  : 'border-[#43c9bf]/30 bg-[#43c9bf]/10 text-[#cbd5e1]'
            }`}
          >
            <div className="space-y-1">
              <p>{backupNotice.text}</p>
              {backupNotice.driveLink && (
                <a
                  href={backupNotice.driveLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-[#43c9bf] underline"
                >
                  Abrir arquivo no Google Drive
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              )}
              {backupNotice.externalAuthUrl && isSafeHttpUrl(backupNotice.externalAuthUrl) && (
                <a
                  href={backupNotice.externalAuthUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-[#eab56b] underline"
                >
                  Autorizar Google Drive e Gmail em nova aba
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              )}
            </div>

            {backupNotice.needsReconnect && (
              <button
                type="button"
                disabled={busy !== null}
                onClick={async () => {
                  setBusy('google-reconnect');
                  try {
                    const res = await requestGoogleWorkspaceAccess();
                    if (res.externalAuthUrl) {
                      setBackupNotice({
                        text: 'Abra o link ao lado para liberar acesso ao Google Drive e Gmail na sua conta Google.',
                        tone: 'info',
                        externalAuthUrl: res.externalAuthUrl,
                      });
                    }
                  } catch (err) {
                    setBackupNotice({
                      text:
                        err instanceof Error
                          ? err.message
                          : 'Não foi possível iniciar a autorização do Google.',
                      tone: 'error',
                    });
                  } finally {
                    setBusy(null);
                  }
                }}
                className="shrink-0 rounded-lg bg-white px-3 py-1.5 text-xs font-bold text-[#111827] hover:bg-[#e2e8f0]"
              >
                Conectar Google Drive e Gmail
              </button>
            )}
          </div>
        )}

        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-[#cbd5e1]">
              Restaurar a partir de backup (.json) ou importar do Google Drive
            </p>
            <button
              type="button"
              disabled={busy !== null}
              onClick={async () => {
                setBackupNotice(null);
                if (!googleProviderToken) {
                  setBackupNotice({
                    text: 'Conecte sua conta Google com permissão para listar e importar seus backups do Google Drive.',
                    tone: 'info',
                    needsReconnect: true,
                  });
                  return;
                }
                setBusy('drive-list');
                try {
                  const files = await listGoogleDriveBackups(googleProviderToken);
                  setDriveFiles(files);
                  if (!files.length) {
                    setBackupNotice({
                      text: 'Nenhum arquivo de backup do Atlas encontrado no seu Google Drive.',
                      tone: 'info',
                    });
                  }
                } catch (err) {
                  setBackupNotice({
                    text:
                      err instanceof Error ? err.message : 'Falha ao listar arquivos do Google Drive.',
                    tone: 'error',
                    needsReconnect: err instanceof GoogleWorkspaceAuthError,
                  });
                } finally {
                  setBusy(null);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#43c9bf]/35 bg-[#43c9bf]/10 px-3 py-1.5 text-[11px] font-semibold text-[#43c9bf] transition hover:bg-[#43c9bf]/20 disabled:opacity-50"
            >
              <Cloud className="h-3.5 w-3.5" aria-hidden="true" />
              {busy === 'drive-list' ? 'Buscando no Drive…' : 'Importar do Google Drive'}
            </button>
          </div>

          <input
            type="file"
            aria-label="Selecionar arquivo de backup JSON"
            accept="application/json"
            onChange={(e) => {
              void handleSelectBackupFile(e.target.files?.[0] ?? null);
              e.target.value = '';
            }}
            className="block w-full rounded-xl border border-white/10 bg-[#090d14] px-3 py-2 text-xs text-[#cbd5e1] file:mr-3 file:rounded-md file:border-0 file:bg-white/10 file:px-3 file:py-1 file:text-xs file:text-white"
          />

          {driveFiles && driveFiles.length > 0 && (
            <div className="space-y-2 rounded-xl border border-[#43c9bf]/25 bg-[#0c121c] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-white">
                  Backups encontrados no Google Drive ({driveFiles.length})
                </p>
                <button
                  type="button"
                  onClick={() => setDriveFiles(null)}
                  className="text-[11px] text-[#8d9fb6] hover:text-white"
                >
                  Fechar
                </button>
              </div>
              <div className="divide-y divide-white/[0.06]">
                {driveFiles.map((file) => (
                  <div
                    key={file.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium text-white">{file.name}</p>
                      <p className="tabular-nums text-[11px] text-[#8d9fb6]">
                        {file.modifiedTime
                          ? new Date(file.modifiedTime).toLocaleString('pt-BR')
                          : 'Data indisponível'}
                        {file.size
                          ? ` · ${(Number(file.size) / (1024 * 1024)).toFixed(2)} MB`
                          : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={async () => {
                        if (!googleProviderToken) return;
                        setBusy('drive-download');
                        setBackupNotice(null);
                        try {
                          const parsed = await downloadGoogleDriveBackup(
                            googleProviderToken,
                            file.id,
                          );
                          const preview = validateAccountBackup(parsed);
                          setBackupFileName(file.name);
                          setBackupPreview(preview);
                          setDriveFiles(null);
                        } catch (err) {
                          setBackupNotice({
                            text:
                              err instanceof Error
                                ? err.message
                                : 'Não foi possível ler o backup do Google Drive.',
                            tone: 'error',
                            needsReconnect: err instanceof GoogleWorkspaceAuthError,
                          });
                        } finally {
                          setBusy(null);
                        }
                      }}
                      className="shrink-0 rounded-lg bg-[#43c9bf] px-3 py-1.5 text-[11px] font-bold text-[#081314] hover:brightness-105 disabled:opacity-50"
                    >
                      {busy === 'drive-download' ? 'Carregando…' : 'Carregar prévia'}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {backupPreview && (
            <div className="space-y-3 rounded-xl border border-white/10 bg-[#0c121c] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  {backupPreview.valid ? (
                    <ShieldCheck className="h-4 w-4 text-emerald-400" aria-hidden="true" />
                  ) : (
                    <AlertTriangle className="h-4 w-4 text-rose-400" aria-hidden="true" />
                  )}
                  <span className="text-xs font-semibold text-white">
                    Pré-visualização: {backupFileName} (versão {String(backupPreview.version)})
                  </span>
                </div>
                {backupPreview.exportedAt && (
                  <span className="tabular-nums text-[11px] text-[#8d9fb6]">
                    Exportado em {new Date(backupPreview.exportedAt).toLocaleString('pt-BR')}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                {[
                  ['Mangás', backupPreview.mangaCount],
                  ['Animes', backupPreview.animeCount],
                  ['Reproduções', backupPreview.watchEventCount],
                  ['Avaliações', backupPreview.criticalRatingCount],
                  ['Preferências', backupPreview.preferenceCount],
                ].map(([label, val]) => (
                  <div
                    key={String(label)}
                    className="rounded-lg border border-white/[0.06] bg-[#111824] px-3 py-2"
                  >
                    <p className="text-[11px] text-[#8d9fb6]">{label}</p>
                    <p className="tabular-nums text-base font-bold text-white">{val}</p>
                  </div>
                ))}
              </div>

              {backupPreview.warnings.length > 0 && (
                <ul className="space-y-1 text-xs text-amber-200">
                  {backupPreview.warnings.map((w, idx) => (
                    <li key={idx}>• {w}</li>
                  ))}
                </ul>
              )}

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  disabled={!backupPreview.valid || busy !== null}
                  onClick={() =>
                    runTask('restore', async () => {
                      const res = await onRestoreBackup(backupPreview);
                      setBackupPreview(null);
                      setStatusMessage({
                        text: `Restauração concluída: ${res.library} obras, ${res.watch} reproduções, ${res.ratings} avaliações e ${res.preferences} preferências.`,
                        tone: 'success',
                      });
                    })
                  }
                  className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-[#051a14] transition hover:brightness-105 disabled:opacity-40"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  {busy === 'restore' ? 'Restaurando na nuvem…' : 'Confirmar restauração na nuvem'}
                </button>
                <button
                  type="button"
                  onClick={() => setBackupPreview(null)}
                  className="rounded-xl border border-white/10 px-4 py-2 text-xs font-medium text-[#cbd5e1] hover:bg-white/[0.05]"
                >
                  Cancelar
                </button>
              </div>
            </div>
          )}
        </div>
      </section>

      {emailModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Confirmar envio de backup por e-mail"
          onClick={() => setEmailModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md space-y-4 rounded-2xl border border-white/15 bg-[#101622] p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-display text-lg font-bold text-white">Enviar backup por e-mail</h3>
              <button
                type="button"
                aria-label="Fechar"
                onClick={() => setEmailModalOpen(false)}
                className="rounded-lg p-1.5 text-[#9eb0c7] hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <p className="text-xs leading-relaxed text-[#9eb0c7]">
              Uma cópia completa do seu backup (<span className="font-mono text-white">{buildBackupFileName()}</span>)
              será enviada pela sua conta Google (Gmail) para o endereço abaixo.
            </p>

            <label className="block text-xs font-semibold text-[#cbd5e1]">
              E-mail de destino
              <input
                type="email"
                value={emailRecipient}
                onChange={(e) => setEmailRecipient(e.target.value)}
                placeholder="voce@gmail.com"
                className="mt-1.5 w-full rounded-xl border border-white/15 bg-[#090d14] px-3.5 py-2.5 text-sm text-white outline-none focus:border-[#eab56b]"
              />
            </label>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEmailModalOpen(false)}
                className="rounded-xl border border-white/10 px-4 py-2 text-xs font-medium text-[#cbd5e1] hover:bg-white/[0.05]"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={busy !== null || !emailRecipient.trim()}
                onClick={async () => {
                  if (!onGetFullBackupData) return;
                  if (!googleProviderToken) {
                    setEmailModalOpen(false);
                    setBackupNotice({
                      text: 'Conecte sua conta Google com permissão para enviar a cópia de backup pelo Gmail.',
                      tone: 'info',
                      needsReconnect: true,
                    });
                    return;
                  }
                  setBusy('backup-email');
                  try {
                    const data = await onGetFullBackupData();
                    await sendBackupEmailViaGmail(
                      googleProviderToken,
                      emailRecipient,
                      data,
                    );
                    setEmailModalOpen(false);
                    setBackupNotice({
                      text: `Cópia de backup enviada para ${emailRecipient.trim()}.`,
                      tone: 'success',
                    });
                  } catch (err) {
                    setEmailModalOpen(false);
                    setBackupNotice({
                      text:
                        err instanceof Error
                          ? err.message
                          : 'Não foi possível enviar o backup por e-mail.',
                      tone: 'error',
                      needsReconnect: err instanceof GoogleWorkspaceAuthError,
                    });
                  } finally {
                    setBusy(null);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#eab56b] px-4 py-2 text-xs font-bold text-[#140e06] transition hover:brightness-105 disabled:opacity-50"
              >
                <Mail className="h-3.5 w-3.5" aria-hidden="true" />
                {busy === 'backup-email' ? 'Enviando…' : 'Confirmar e enviar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
