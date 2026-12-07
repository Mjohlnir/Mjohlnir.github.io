import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  ExternalLink,
  RefreshCw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { validateAccountBackup } from '@/src/lib/backup';
import type { BackupPreview, MediaType } from '@/src/types/atlas';

interface ImportViewProps {
  savedUsername: string;
  onSyncAniList: (username: string, mediaType: MediaType) => Promise<void>;
  onImportAniListFile: (file: File) => Promise<void>;
  onImportCrunchyrollFile: (file: File) => Promise<void>;
  onImportCrunchyrollRows: (rows: Record<string, unknown>[]) => Promise<number>;
  onExportFullBackup: () => Promise<void>;
  onRestoreBackup: (preview: BackupPreview) => Promise<{
    library: number;
    watch: number;
    ratings: number;
    preferences: number;
  }>;
}

const CRUNCHY_ORIGINS = new Set(['https://www.crunchyroll.com', 'https://crunchyroll.com']);
const PROTOCOL = 'atlas-crunchy-v1';

export function ImportView({
  savedUsername,
  onSyncAniList,
  onImportAniListFile,
  onImportCrunchyrollFile,
  onImportCrunchyrollRows,
  onExportFullBackup,
  onRestoreBackup,
}: ImportViewProps) {
  const [username, setUsername] = useState(savedUsername);
  const [busy, setBusy] = useState<string | null>(null);
  const [anilistFile, setAnilistFile] = useState<File | null>(null);
  const [crunchyFile, setCrunchyFile] = useState<File | null>(null);
  const [statusMessage, setStatusMessage] = useState<{ text: string; tone: 'info' | 'error' | 'success' } | null>(null);

  // Itamae direct sync state
  const popupRef = useRef<Window | null>(null);
  const helloTimerRef = useRef<number | null>(null);
  const [itamaeStatus, setItamaeStatus] = useState<string>(
    'Pronto para conectar uma aba do Crunchyroll com o userscript Itamae.',
  );
  const [itamaeSyncedTotal, setItamaeSyncedTotal] = useState(0);

  // Validated backup restore preview
  const [backupPreview, setBackupPreview] = useState<BackupPreview | null>(null);
  const [backupFileName, setBackupFileName] = useState('');

  useEffect(() => {
    setUsername(savedUsername);
  }, [savedUsername]);

  useEffect(() => {
    const onMessage = async (event: MessageEvent) => {
      if (!CRUNCHY_ORIGINS.has(event.origin)) return;
      const data = event.data as {
        protocol?: string;
        type?: string;
        batch?: number;
        rows?: Record<string, unknown>[];
      } | null;
      if (!data || data.protocol !== PROTOCOL || data.type !== 'history' || !Array.isArray(data.rows)) {
        return;
      }

      const batch = data.batch ?? 0;
      try {
        setItamaeStatus(`Recebendo lote #${batch} (${data.rows.length} registros)…`);
        const count = await onImportCrunchyrollRows(data.rows);
        setItamaeSyncedTotal((prev) => prev + count);
        setItamaeStatus(`Lote #${batch} confirmado no Supabase (${count} registros).`);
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
    const popup = window.open('https://www.crunchyroll.com/history', 'atlas-itamae-cr');
    if (!popup) {
      setItamaeStatus('O navegador bloqueou a abertura da aba. Permita popups ou use a importação por arquivo JSON.');
      return;
    }
    popupRef.current = popup;
    setItamaeStatus('Aba Crunchyroll aberta. Na barra do Itamae, clique em "Enviar ao Atlas".');

    if (helloTimerRef.current) window.clearInterval(helloTimerRef.current);
    let ticks = 0;
    helloTimerRef.current = window.setInterval(() => {
      ticks++;
      if (!popupRef.current || popupRef.current.closed || ticks > 90) {
        if (helloTimerRef.current) window.clearInterval(helloTimerRef.current);
        helloTimerRef.current = null;
        return;
      }
      try {
        popupRef.current.postMessage({ protocol: PROTOCOL, type: 'hello' }, 'https://www.crunchyroll.com');
      } catch {
        // ignore cross-origin transient state while loading
      }
    }, 1500);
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
          Conecte seu usuário AniList, sincronize seu histórico Crunchyroll diretamente pelo Itamae ou
          restaure backups completos validados sem perda de avaliações críticas.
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
        {/* AniList Sync Card */}
        <section className="rounded-2xl border border-white/[0.08] bg-[#111824] p-6">
          <h2 className="font-display text-lg font-semibold text-white">
            Sincronizar direto do AniList
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-[#9eb0c7]">
            Atualiza sua biblioteca preservando avaliações críticas em 9 dimensões, aliases e referências
            de capítulos salvas no Supabase.
          </p>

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
        </section>

        {/* Itamae Direct Sync Card */}
        <section className="flex flex-col justify-between rounded-2xl border border-[#43c9bf]/25 bg-[#111824] p-6">
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-lg font-semibold text-white">
                Sync direto Crunchyroll (Itamae)
              </h2>
              <a
                href="./integracoes/itamae-crunchyroll.user.js"
                download="itamae-crunchyroll.user.js"
                className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#0c121c] px-2.5 py-1 text-[11px] font-medium text-[#cbd5e1] hover:border-[#43c9bf]/50 hover:text-white"
              >
                <Download className="h-3 w-3 text-[#43c9bf]" aria-hidden="true" />
                Baixar script Itamae
              </a>
            </div>
            <p className="text-xs leading-relaxed text-[#9eb0c7]">
              Com o userscript Itamae instalado no navegador, abra o histórico do Crunchyroll por aqui e
              clique em <strong className="text-white">Enviar ao Atlas</strong> para transmitir os
              registros sem precisar baixar JSON.
            </p>
            <p role="status" className="rounded-lg border border-white/[0.06] bg-[#0c121c] px-3 py-2 text-xs text-[#cbd5e1]">
              {itamaeStatus}
              {itamaeSyncedTotal > 0 ? ` Total na sessão: ${itamaeSyncedTotal}.` : ''}
            </p>
          </div>

          <div className="mt-4 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={openCrunchyrollItamae}
              className="inline-flex items-center gap-2 rounded-xl bg-[#43c9bf] px-4 py-2.5 text-xs font-bold text-[#081314] transition hover:brightness-105"
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              Conectar aba Crunchyroll
            </button>
          </div>
        </section>
      </div>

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
          <label className="block text-xs font-semibold text-[#cbd5e1]">
            Histórico Crunchyroll / Itamae (.json)
          </label>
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
        </div>
      </section>

      {/* Full Backup Export & Validated Restore */}
      <section className="space-y-5 rounded-2xl border border-white/[0.08] bg-[#111824] p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.07] pb-5">
          <div>
            <h2 className="font-display text-base font-semibold text-white">
              Backup completo e restauração validada
            </h2>
            <p className="mt-1 text-xs text-[#9eb0c7]">
              Exporte toda a sua biblioteca, reproduções, avaliações críticas e preferências em um JSON
              ou faça pré-visualização segura antes de restaurar na nuvem.
            </p>
          </div>

          <button
            type="button"
            disabled={busy !== null}
            onClick={() => runTask('backup', onExportFullBackup)}
            className="inline-flex items-center gap-2 rounded-xl border border-white/15 bg-[#172030] px-4 py-2.5 text-xs font-semibold text-white transition hover:border-[#eab56b]/60"
          >
            <Download className="h-3.5 w-3.5 text-[#eab56b]" aria-hidden="true" />
            Baixar backup completo (.json)
          </button>
        </div>

        <div className="space-y-3">
          <label className="block text-xs font-semibold text-[#cbd5e1]">
            Restaurar a partir de backup (.json) com validação prévia
            <input
              type="file"
              accept="application/json"
              onChange={(e) => {
                void handleSelectBackupFile(e.target.files?.[0] ?? null);
                e.target.value = '';
              }}
              className="mt-2 block w-full rounded-xl border border-white/10 bg-[#090d14] px-3 py-2 text-xs text-[#cbd5e1] file:mr-3 file:rounded-md file:border-0 file:bg-white/10 file:px-3 file:py-1 file:text-xs file:text-white"
            />
          </label>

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
    </div>
  );
}
