import React, { useEffect, useMemo, useState } from 'react';
import { Check, Copy, ExternalLink, Globe, Lock, Share2, X } from 'lucide-react';
import type { AtlasShareProfileSettings, ShareableSection } from '@/src/types/atlas';
import {
  DEFAULT_SHARED_SECTIONS,
  normalizeShareSlug,
  SHAREABLE_SECTIONS,
} from '@/src/lib/reviews';
import { getShareProfileSettings, saveShareProfileSettings } from '@/src/lib/cloud';

interface ShareProfileModalProps {
  open: boolean;
  onClose: () => void;
  defaultDisplayName?: string | null;
  onNotify?: (text: string, tone?: 'info' | 'error' | 'success') => void;
}

export const ShareProfileModal: React.FC<ShareProfileModalProps> = ({
  open,
  onClose,
  defaultDisplayName,
  onNotify,
}) => {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [savedEnabled, setSavedEnabled] = useState(false);
  const [savedSlug, setSavedSlug] = useState('');
  const [slug, setSlug] = useState('');
  const [sections, setSections] = useState<ShareableSection[]>(DEFAULT_SHARED_SECTIONS);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    setError(null);
    setCopied(false);
    getShareProfileSettings()
      .then((settings: AtlasShareProfileSettings) => {
        if (!active) return;
        const isPub = Boolean(settings.enabled);
        setEnabled(isPub);
        setSavedEnabled(isPub);
        const fallbackSlug = normalizeShareSlug(defaultDisplayName || '');
        const resolvedSlug = settings.slug || fallbackSlug || 'meu-atlas';
        setSlug(resolvedSlug);
        setSavedSlug(settings.slug || '');
        setSections(
          Array.isArray(settings.sections) && settings.sections.length
            ? settings.sections
            : DEFAULT_SHARED_SECTIONS,
        );
        setSavedAt(settings.updatedAt || null);
      })
      .catch((err) => {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Não foi possível carregar as configurações de compartilhamento.',
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, defaultDisplayName]);

  const normalizedSlug = useMemo(() => normalizeShareSlug(slug), [slug]);

  const shareUrl = useMemo(() => {
    if (typeof window === 'undefined') return `?share=${normalizedSlug || 'meu-atlas'}`;
    const url = new URL(window.location.origin + window.location.pathname);
    url.searchParams.set('share', normalizedSlug || 'meu-atlas');
    return url.toString();
  }, [normalizedSlug]);

  if (!open) return null;

  const toggleSection = (id: ShareableSection) => {
    setSections((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const handleSelectAll = () => {
    setSections(SHAREABLE_SECTIONS.map((s) => s.id));
  };

  const handleClearAll = () => {
    setSections([]);
  };

  const hasUnsavedEnable = enabled && (!savedEnabled || savedSlug !== normalizedSlug);

  const handleCopy = async () => {
    if (!savedEnabled || hasUnsavedEnable) {
      onNotify?.(
        'Atenção: ative o link público e clique em "Salvar compartilhamento" antes de enviar este endereço.',
        'info',
      );
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      onNotify?.(
        savedEnabled && !hasUnsavedEnable
          ? 'Link de compartilhamento copiado!'
          : 'Link copiado, mas ainda precisa ser ativado e salvo para funcionar.',
        savedEnabled && !hasUnsavedEnable ? 'success' : 'info',
      );
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      onNotify?.('Selecione e copie o link manualmente.', 'info');
    }
  };

  const handleSave = async () => {
    if (enabled && normalizedSlug.length < 4) {
      setError('Escolha um identificador com pelo menos 4 letras, números ou hífen.');
      return;
    }
    if (enabled && sections.length === 0) {
      setError('Selecione pelo menos uma tela para compartilhar.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const saved = await saveShareProfileSettings({
        enabled,
        slug: normalizedSlug || normalizeShareSlug(defaultDisplayName || 'meu-atlas') || 'meu-atlas',
        sections,
      });
      setSlug(saved.slug);
      setSavedSlug(saved.slug);
      setEnabled(saved.enabled);
      setSavedEnabled(saved.enabled);
      setSections(saved.sections);
      setSavedAt(saved.updatedAt);
      onNotify?.(
        saved.enabled
          ? 'Link público salvo! Qualquer pessoa com o endereço pode explorar as telas escolhidas em modo somente leitura.'
          : 'Compartilhamento desativado.',
        'success',
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Não foi possível salvar o compartilhamento.';
      setError(msg);
      onNotify?.(msg, 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Compartilhar perfil"
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-white/12 bg-[#0d1016] shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-white/10 px-6 py-5">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-amber-400/25 bg-amber-500/12 text-amber-300">
              <Share2 className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-semibold text-white">Compartilhar perfil</h2>
              <p className="text-xs text-slate-400">
                Escolha exatamente quais telas ficarão abertas em modo somente leitura, com filtros, links e dossiês completos.
              </p>
            </div>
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
          {loading ? (
            <div className="py-10 text-center text-sm text-slate-400">
              Carregando configurações de compartilhamento...
            </div>
          ) : (
            <>
              {error && (
                <div className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-sm text-rose-200">
                  {error}
                </div>
              )}

              <div className="flex items-center justify-between gap-4 rounded-xl border border-white/10 bg-[#12161f] p-4">
                <div className="flex items-start gap-3">
                  <div
                    className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
                      enabled
                        ? 'border-emerald-400/30 bg-emerald-500/15 text-emerald-300'
                        : 'border-white/10 bg-white/5 text-slate-400'
                    }`}
                  >
                    {enabled ? <Globe className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
                  </div>
                  <div>
                    <div className="text-sm font-medium text-white">
                      {enabled ? 'Link público ativado' : 'Perfil privado'}
                    </div>
                    <div className="text-xs text-slate-400">
                      Visitantes não podem editar, excluir ou sincronizar nada da sua conta, nem veem seu e-mail ou tokens.
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setEnabled((v) => !v)}
                  className={`relative h-7 w-12 shrink-0 rounded-full border transition ${
                    enabled
                      ? 'border-emerald-400/40 bg-emerald-500'
                      : 'border-white/15 bg-white/10'
                  }`}
                  aria-pressed={enabled}
                  aria-label="Ativar ou desativar compartilhamento"
                >
                  <span
                    className={`block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                      enabled ? 'translate-x-6' : 'translate-x-0.5'
                    }`}
                  />
                </button>
              </div>

              {!enabled && (
                <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-amber-100">
                  <strong>Seu perfil ainda está privado.</strong> Enquanto a chave acima estiver desligada, quem abrir o link verá <em>&ldquo;Perfil indisponível&rdquo;</em>. Ative a chave e clique em <strong>Salvar compartilhamento</strong> antes de compartilhar o endereço.
                </div>
              )}

              {hasUnsavedEnable && (
                <div className="rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-4 py-3 text-xs leading-relaxed text-emerald-100">
                  Falta clicar em <strong>Salvar compartilhamento</strong> abaixo para ativar este endereço público.
                </div>
              )}

              <div className="space-y-2">
                <label className="block text-xs font-medium uppercase tracking-wider text-slate-400">
                  Endereço personalizado
                </label>
                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="text"
                    value={slug}
                    onChange={(e) => setSlug(e.target.value)}
                    placeholder="ex: rodrigo-tomasi"
                    className="flex-1 rounded-xl border border-white/12 bg-[#12161f] px-3.5 py-2.5 text-sm text-white outline-none transition placeholder:text-slate-500 focus:border-amber-400/60"
                  />
                  <button
                    type="button"
                    onClick={handleCopy}
                    disabled={!normalizedSlug}
                    className="inline-flex items-center justify-center gap-2 rounded-xl border border-white/12 bg-white/5 px-4 py-2.5 text-sm font-medium text-slate-100 transition hover:bg-white/10 disabled:opacity-40"
                  >
                    {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />}
                    {copied ? 'Copiado' : 'Copiar link'}
                  </button>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                  <span className="truncate font-mono text-slate-300">{shareUrl}</span>
                  {savedEnabled && !hasUnsavedEnable && savedAt && (
                    <a
                      href={shareUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-amber-300 hover:text-amber-200"
                    >
                      Abrir visualização
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                </div>
              </div>

              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-medium uppercase tracking-wider text-slate-400">
                      Telas compartilhadas ({sections.length}/{SHAREABLE_SECTIONS.length})
                    </div>
                    <p className="text-xs text-slate-500">
                      A navegação da pessoa terá apenas as caixas marcadas abaixo, com busca, tags, filtros e dossiês.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleSelectAll}
                      className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-xs text-slate-200 hover:bg-white/10"
                    >
                      Marcar todas
                    </button>
                    <button
                      type="button"
                      onClick={handleClearAll}
                      className="rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-xs text-slate-300 hover:bg-white/10"
                    >
                      Limpar
                    </button>
                  </div>
                </div>

                <div className="grid gap-2 sm:grid-cols-2">
                  {SHAREABLE_SECTIONS.map((item) => {
                    const checked = sections.includes(item.id);
                    return (
                      <label
                        key={item.id}
                        className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition ${
                          checked
                            ? 'border-amber-400/40 bg-amber-500/10'
                            : 'border-white/10 bg-[#12161f] hover:border-white/20'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleSection(item.id)}
                          className="mt-0.5 h-4 w-4 rounded border-white/20 accent-amber-500"
                        />
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-white">{item.label}</div>
                          <div className="text-xs text-slate-400">{item.description}</div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 bg-[#0b0e14] px-6 py-4">
          <span className="text-xs text-slate-500">
            {savedAt
              ? `Última atualização: ${new Date(savedAt).toLocaleString('pt-BR')}`
              : 'As alterações entram em vigor ao salvar.'}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-white/12 bg-white/5 px-4 py-2 text-sm text-slate-200 hover:bg-white/10"
            >
              Fechar
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={loading || saving}
              className="rounded-xl bg-amber-500 px-5 py-2 text-sm font-semibold text-[#140e06] transition hover:bg-amber-400 disabled:opacity-50"
            >
              {saving ? 'Salvando...' : 'Salvar compartilhamento'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
