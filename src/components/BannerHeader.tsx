import { useState, type ReactNode } from 'react';
import { Pencil, X } from 'lucide-react';
import { isSafeHttpUrl } from '@/src/lib/mediaHelpers';
import type { BannerPreference, BannerScope } from '@/src/types/atlas';

export interface BannerOption {
  id: string;
  title: string;
  image: string;
  score: number;
}

interface BannerHeaderProps {
  scope: BannerScope;
  title: string;
  eyebrow: string;
  subtitle?: string;
  preference: BannerPreference;
  options: BannerOption[];
  fallbackImage?: string;
  tall?: boolean;
  fullBleed?: boolean;
  discreet?: boolean;
  compactEditButton?: boolean;
  avatar?: ReactNode;
  titleBadge?: ReactNode;
  headerActions?: ReactNode;
  readOnly?: boolean;
  onSavePreference: (pref: BannerPreference) => Promise<void>;
  onUploadFile: (file: File) => Promise<void>;
  children?: ReactNode;
}

export function BannerHeader({
  title,
  eyebrow,
  subtitle,
  preference,
  options,
  fallbackImage,
  tall = false,
  fullBleed = false,
  discreet = false,
  compactEditButton = false,
  avatar,
  titleBadge,
  headerActions,
  readOnly = false,
  onSavePreference,
  onUploadFile,
  children,
}: BannerHeaderProps) {
  const [editing, setEditing] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [localPos, setLocalPos] = useState<number | null>(null);

  const selectedOption =
    preference.mode === 'library'
      ? options.find((o) => o.id === String(preference.id)) || options[0]
      : options[0];

  const resolvedImage =
    preference.mode === 'upload'
      ? preference.url || ''
      : selectedOption?.image || fallbackImage || '';

  const safeBg = isSafeHttpUrl(resolvedImage) ? resolvedImage : '';
  const verticalPos = localPos ?? preference.position ?? 50;

  async function handleSave(next: BannerPreference) {
    setStatusText('Salvando…');
    try {
      await onSavePreference(next);
      setStatusText('Capa salva.');
    } catch (err) {
      setStatusText(err instanceof Error ? err.message : 'Erro ao salvar.');
    }
  }

  return (
    <section
      data-section={fullBleed ? 'profile-banner-fullbleed' : undefined}
      className={`relative overflow-hidden bg-[#090d14] ${
        fullBleed
          ? 'w-full rounded-none border-0'
          : 'rounded-2xl border border-white/[0.08]'
      } ${
        tall
          ? fullBleed
            ? 'min-h-[210px] sm:min-h-[250px]'
            : 'min-h-[240px] sm:min-h-[300px]'
          : discreet
            ? 'min-h-[112px] sm:min-h-[132px]'
            : ''
      }`}
    >
      {safeBg && (
        <div
          aria-hidden="true"
          className={`absolute inset-0 bg-cover transition-[background-position] duration-150 ${
            discreet ? 'opacity-55' : ''
          }`}
          style={{
            backgroundImage: `url(${JSON.stringify(safeBg)})`,
            backgroundPosition: `center ${verticalPos}%`,
          }}
        />
      )}
      <div
        aria-hidden="true"
        className={`absolute inset-0 ${
          fullBleed
            ? 'bg-[linear-gradient(to_bottom,rgba(9,13,20,0)_0%,rgba(9,13,20,0)_54%,rgba(9,13,20,0.42)_72%,rgba(9,13,20,0.88)_90%,#090d14_100%)]'
            : discreet
              ? 'bg-[linear-gradient(to_right,rgba(9,13,20,0.9)_0%,rgba(9,13,20,0.62)_52%,rgba(9,13,20,0.42)_100%),linear-gradient(to_bottom,rgba(9,13,20,0.1)_0%,rgba(9,13,20,0.55)_75%,#090d14_100%)]'
              : tall
                ? 'bg-[linear-gradient(to_bottom,rgba(9,13,20,0)_0%,rgba(9,13,20,0)_45%,rgba(9,13,20,0.55)_72%,#090d14_100%)]'
                : 'bg-gradient-to-t from-[#090d14] via-[#090d14]/80 to-[#090d14]/45'
        }`}
      />
      {fullBleed && (
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-[linear-gradient(to_right,rgba(9,13,20,0.72)_0%,rgba(9,13,20,0.2)_24%,rgba(9,13,20,0)_48%,rgba(9,13,20,0)_82%,rgba(9,13,20,0.34)_100%)]"
        />
      )}

      {!readOnly && compactEditButton && (
        <button
          type="button"
          onClick={() => setEditing((v) => !v)}
          aria-label={editing ? 'Fechar edição de capa' : 'Personalizar imagem de capa'}
          title={editing ? 'Fechar' : 'Editar capa'}
          className={`absolute z-20 flex h-8 w-8 items-center justify-center rounded-full border border-white/15 bg-[#090d14]/75 text-[#cbd5e1] backdrop-blur transition hover:border-[#eab56b]/60 hover:text-white ${
            discreet ? 'right-3 top-3' : 'right-4 top-4 sm:right-6 sm:top-5'
          }`}
        >
          {editing ? (
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </button>
      )}

      <div
        className={`relative z-10 flex flex-col justify-end ${
          fullBleed
            ? 'mx-auto min-h-[195px] w-full max-w-[1440px] gap-3 px-3.5 pb-5 pt-9 sm:min-h-[250px] sm:gap-4 sm:px-6 sm:pb-6 sm:pt-10 lg:px-8'
            : discreet
              ? 'min-h-[104px] gap-2.5 px-4 py-3.5 sm:min-h-[132px] sm:gap-3 sm:px-6 sm:py-4'
              : tall
                ? 'min-h-[220px] gap-5 px-4 pb-5 pt-10 sm:min-h-[300px] sm:gap-6 sm:px-8 sm:pb-8 sm:pt-12'
                : 'gap-5 p-4 sm:gap-6 sm:p-8'
        }`}
      >
        <div className="flex flex-wrap items-end justify-between gap-3 sm:gap-4">
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-3 sm:flex-nowrap sm:gap-5">
            {avatar ? <div className="shrink-0">{avatar}</div> : null}
            <div className="min-w-0 max-w-full">
              <p className="text-xs font-semibold tracking-[0.18em] text-[#eab56b]">{eyebrow}</p>
              <div className="mt-1 flex flex-wrap items-center gap-2.5">
                <h1 className="font-display text-2xl font-bold tracking-tight text-white drop-shadow-[0_2px_8px_rgba(0,0,0,0.65)] sm:text-4xl">
                  {title}
                </h1>
                {titleBadge ? (
                  <>
                    <span aria-hidden="true" className="text-lg font-bold text-white/50 sm:text-2xl">
                      •
                    </span>
                    {titleBadge}
                  </>
                ) : null}
              </div>
              {subtitle && (
                <p className="mt-1.5 max-w-2xl text-sm text-[#b2c1d6]">{subtitle}</p>
              )}
            </div>
          </div>

          {(headerActions || (!readOnly && !compactEditButton)) && (
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              {headerActions}
              {!readOnly && !compactEditButton && (
                <button
                  type="button"
                  onClick={() => setEditing((v) => !v)}
                  aria-label="Personalizar imagem de capa"
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-white/15 bg-[#0d131d]/85 px-3 py-1.5 text-xs font-medium text-[#e2e8f0] backdrop-blur transition hover:border-[#eab56b]/60 hover:text-white"
                >
                  {editing ? (
                    <>
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                      Fechar
                    </>
                  ) : (
                    <>
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                      Editar capa
                    </>
                  )}
                </button>
              )}
            </div>
          )}
        </div>

        {editing && (
          <div className="max-w-md space-y-3 rounded-xl border border-white/10 bg-[#0d1420]/95 p-4 backdrop-blur">
            <div>
              <label className="block text-xs font-semibold text-[#cbd5e1]">Imagem de fundo</label>
              <select
                value={preference.mode || 'automatic'}
                onChange={(e) => {
                  const mode = e.target.value as BannerPreference['mode'];
                  if (mode !== 'upload') {
                    void handleSave({
                      mode,
                      id: preference.id || options[0]?.id,
                      position: verticalPos,
                    });
                  } else {
                    void handleSave({ ...preference, mode: 'upload', position: verticalPos });
                  }
                }}
                className="mt-1.5 w-full rounded-lg border border-white/15 bg-[#090d14] px-3 py-2 text-xs text-white"
              >
                <option value="automatic">Automático — obra mais bem avaliada</option>
                <option value="library">Escolher da biblioteca</option>
                <option value="upload">Imagem personalizada</option>
              </select>
            </div>

            {preference.mode === 'library' && (
              <div>
                <label className="block text-xs font-semibold text-[#cbd5e1]">Obra</label>
                <select
                  value={String(preference.id || options[0]?.id || '')}
                  onChange={(e) =>
                    void handleSave({
                      mode: 'library',
                      id: e.target.value,
                      position: verticalPos,
                    })
                  }
                  className="mt-1.5 w-full rounded-lg border border-white/15 bg-[#090d14] px-3 py-2 text-xs text-white"
                >
                  {options.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.title}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {preference.mode === 'upload' && (
              <div>
                <label className="block text-xs font-semibold text-[#cbd5e1]">
                  Enviar imagem (JPG, PNG ou WebP · máx. 5 MB)
                </label>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    setStatusText('Enviando…');
                    try {
                      await onUploadFile(file);
                      setStatusText('Capa enviada e salva.');
                    } catch (err) {
                      setStatusText(err instanceof Error ? err.message : 'Erro no envio.');
                    }
                  }}
                  className="mt-1.5 block w-full text-xs text-[#cbd5e1] file:mr-3 file:rounded-md file:border-0 file:bg-[#eab56b] file:px-3 file:py-1.5 file:text-xs file:font-bold file:text-[#140e06]"
                />
              </div>
            )}

            <div>
              <div className="flex items-center justify-between text-xs text-[#cbd5e1]">
                <span>Enquadramento vertical</span>
                <span className="tabular-nums text-[#9eb0c7]">{verticalPos}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={verticalPos}
                onChange={(e) => setLocalPos(Number(e.target.value))}
                onMouseUp={() => {
                  setLocalPos(null);
                  void handleSave({ ...preference, position: verticalPos });
                }}
                onTouchEnd={() => {
                  setLocalPos(null);
                  void handleSave({ ...preference, position: verticalPos });
                }}
                className="mt-1.5 w-full accent-[#eab56b]"
              />
            </div>

            {statusText && (
              <p role="status" className="text-xs text-[#eab56b]">
                {statusText}
              </p>
            )}
          </div>
        )}

        {children}
      </div>
    </section>
  );
}
