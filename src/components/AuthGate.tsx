import { useEffect, useState } from 'react';
import { BookMarked, ExternalLink } from 'lucide-react';
import { isSafeHttpUrl } from '@/src/lib/mediaHelpers';
import { getAtlasConfig, getSupabase } from '@/src/lib/supabase';

export const PENDING_INVITE_STORAGE_KEY = 'atlas-pending-invite-v1';

interface AuthGateProps {
  initialError?: string;
}

export function AuthGate({ initialError }: AuthGateProps) {
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState(initialError || '');
  const [externalAuthUrl, setExternalAuthUrl] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [showInviteField, setShowInviteField] = useState(false);

  const isInIframe = typeof window !== 'undefined' && window.self !== window.top;

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const fromUrl = params.get('invite')?.trim().toUpperCase() || '';
      if (/^[A-Z0-9-]{6,32}$/.test(fromUrl)) {
        sessionStorage.setItem(PENDING_INVITE_STORAGE_KEY, fromUrl);
        setInviteCode(fromUrl);
        return;
      }
      const saved = sessionStorage.getItem(PENDING_INVITE_STORAGE_KEY) || '';
      if (saved) setInviteCode(saved);
    } catch {
      // ignore storage errors
    }
  }, []);

  function persistInviteDraft(next: string) {
    const clean = next.trim().toUpperCase();
    setInviteCode(clean);
    try {
      if (clean) sessionStorage.setItem(PENDING_INVITE_STORAGE_KEY, clean);
      else sessionStorage.removeItem(PENDING_INVITE_STORAGE_KEY);
    } catch {
      // ignore
    }
  }

  async function handleGoogleSignIn() {
    setLoading(true);
    setErrorMsg('');
    setExternalAuthUrl('');

    try {
      const db = getSupabase();
      const cfg = getAtlasConfig();
      const redirectTo = window.location.origin
        ? `${window.location.origin}${window.location.pathname}`
        : cfg.siteUrl;

      if (isInIframe) {
        const { data, error } = await db.auth.signInWithOAuth({
          provider: 'google',
          options: {
            redirectTo,
            skipBrowserRedirect: true,
          },
        });
        if (error) throw error;
        if (data?.url && isSafeHttpUrl(data.url)) {
          setExternalAuthUrl(data.url);
        } else {
          throw new Error('Não foi possível iniciar o redirecionamento do Google.');
        }
        return;
      }

      const { error } = await db.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo },
      });
      if (error) throw error;
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Não foi possível iniciar o login com Google.',
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#090d14] px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-[#eab56b]/20 bg-[#111824] p-8 shadow-2xl">
        <div className="mx-auto mb-5 flex h-12 w-12 items-center justify-center rounded-xl border border-[#eab56b]/30 bg-[#1a2232] text-[#eab56b]">
          <BookMarked className="h-6 w-6" aria-hidden="true" />
        </div>

        <h1 className="mt-1 text-center font-display text-3xl font-bold tracking-tight text-white">
          Manga <span className="text-[#eab56b]">Atlas</span>
        </h1>
        <p className="mt-3 text-center text-sm leading-relaxed text-[#9eb0c7]">
          Acompanhe sua coleção de mangás, histórico de animes, avaliações críticas em nove
          dimensões e estatísticas em um só lugar.
        </p>

        <div className="mt-8 space-y-4">
          {inviteCode && (
            <div className="rounded-xl border border-[#43c9bf]/30 bg-[#0d1921] px-4 py-2.5 text-center text-xs text-[#43c9bf]">
              Convite aplicado: <code className="font-mono font-bold text-white">{inviteCode}</code>
            </div>
          )}

          {errorMsg && (
            <p
              role="alert"
              className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs leading-relaxed text-rose-200"
            >
              {errorMsg}
            </p>
          )}

          {externalAuthUrl ? (
            <div className="space-y-3 rounded-xl border border-[#eab56b]/30 bg-[#18202e] p-4 text-center">
              <p className="text-xs leading-relaxed text-[#cbd5e1]">
                O Google não permite exibir a tela de login dentro de um painel incorporado. Abra em
                uma nova aba para concluir o acesso:
              </p>
              <a
                href={externalAuthUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#eab56b] px-5 py-3 text-sm font-bold text-[#140e06] transition hover:brightness-105"
              >
                <span>Continuar com Google em nova aba</span>
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
              </a>
            </div>
          ) : (
            <button
              type="button"
              disabled={loading}
              onClick={handleGoogleSignIn}
              className="flex w-full items-center justify-center gap-3 rounded-xl bg-white px-5 py-3.5 text-sm font-bold text-[#111827] shadow-sm transition hover:bg-[#f1f5f9] disabled:opacity-60"
            >
              <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                />
              </svg>
              <span>{loading ? 'Conectando ao Google…' : 'Entrar com Google'}</span>
            </button>
          )}

          <div className="text-center">
            {showInviteField ? (
              <div className="space-y-2 pt-1 text-left">
                <input
                  type="text"
                  value={inviteCode}
                  onChange={(e) => persistInviteDraft(e.target.value)}
                  placeholder="Código do convite (ex.: ATLAS-XXXX)"
                  className="w-full rounded-lg border border-white/10 bg-[#090d14] px-3 py-2 font-mono text-xs uppercase text-white placeholder:text-[#64748b]"
                />
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setShowInviteField(true)}
                className="text-xs text-[#7c8da5] hover:text-[#eab56b]"
              >
                Tenho um código de convite
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
