import { READING_PACE_PRESETS, type AtlasWrappedReport } from '@/src/lib/analytics';
import { translateGenre } from '@/src/lib/mediaHelpers';

export interface RenderedWrappedCard {
  dataUrl: string;
  blob: Blob;
  filename: string;
}

function formatDurationPtShort(totalMinutes: number): string {
  const safe = Math.max(0, Math.round(totalMinutes));
  if (safe < 60) return `${safe} min`;
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;
  if (mins === 0) return `${hours.toLocaleString('pt-BR')}h`;
  return `${hours.toLocaleString('pt-BR')}h ${String(mins).padStart(2, '0')}m`;
}

function formatDaysShort(totalMinutes: number): string {
  const days = totalMinutes / (60 * 24);
  if (days < 0.1) return `${Math.round(totalMinutes)} min`;
  return `${days.toFixed(1).replace('.', ',')} dias`;
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill: string | CanvasGradient,
  stroke?: string,
  lineWidth = 1.5,
) {
  roundRectPath(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 2,
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return ['—'];
  const lines: string[] = [];
  let current = words[0];

  for (let i = 1; i < words.length; i++) {
    const next = `${current} ${words[i]}`;
    if (ctx.measureText(next).width <= maxWidth) {
      current = next;
    } else {
      lines.push(current);
      current = words[i];
      if (lines.length >= maxLines) break;
    }
  }
  if (lines.length < maxLines) {
    lines.push(current);
  }
  // Truncate last line with ellipsis if overflowing
  const lastIdx = lines.length - 1;
  if (lastIdx >= 0 && ctx.measureText(lines[lastIdx]).width > maxWidth) {
    let trimmed = lines[lastIdx];
    while (trimmed.length > 3 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
      trimmed = trimmed.slice(0, -1);
    }
    lines[lastIdx] = `${trimmed}…`;
  } else if (words.join(' ').length > lines.join(' ').length && lines.length === maxLines) {
    let trimmed = lines[lastIdx];
    while (trimmed.length > 3 && ctx.measureText(`${trimmed}…`).width > maxWidth) {
      trimmed = trimmed.slice(0, -1);
    }
    if (!trimmed.endsWith('…')) lines[lastIdx] = `${trimmed}…`;
  }
  return lines;
}

async function fetchImageViaCors(url: string, cacheMode: RequestCache): Promise<HTMLImageElement | null> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(url, { mode: 'cors', cache: cacheMode, signal: controller.signal }).catch(() => null);
    window.clearTimeout(timer);
    if (res && res.ok) {
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      try {
        const img = await new Promise<HTMLImageElement | null>((resolve) => {
          const el = new Image();
          el.onload = () => resolve(el);
          el.onerror = () => resolve(null);
          el.src = objUrl;
        });
        if (img) return img;
      } finally {
        URL.revokeObjectURL(objUrl);
      }
    }
  } catch {
    window.clearTimeout(timer);
  }
  return null;
}

function findLoadedDomImage(url: string): HTMLImageElement | null {
  if (typeof document === 'undefined' || !document.images) return null;
  for (const el of Array.from(document.images)) {
    if (!el.complete || el.naturalWidth <= 0) continue;
    if (el.currentSrc !== url && el.src !== url) continue;
    if (!el.crossOrigin) continue;
    try {
      const probe = document.createElement('canvas');
      probe.width = 1;
      probe.height = 1;
      const pCtx = probe.getContext('2d');
      if (!pCtx) continue;
      pCtx.drawImage(el, 0, 0, 1, 1);
      pCtx.getImageData(0, 0, 1, 1);
      return el;
    } catch {
      // ignore tainted elements and fall through to CORS fetch
    }
  }
  return null;
}

async function loadCorsSafeImage(url: string): Promise<HTMLImageElement | null> {
  if (!url || typeof window === 'undefined') return null;
  if (url.startsWith('data:') || url.startsWith('blob:')) {
    return new Promise<HTMLImageElement | null>((resolve) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => resolve(null);
      el.src = url;
    });
  }

  const reusedDomImg = findLoadedDomImage(url);
  if (reusedDomImg) return reusedDomImg;

  const viaForceCache = await fetchImageViaCors(url, 'force-cache');
  if (viaForceCache) return viaForceCache;

  const viaDefault = await fetchImageViaCors(url, 'default');
  if (viaDefault) return viaDefault;

  // AniList CDN uses Vary: Origin; if an earlier <img> tag cached a non-CORS response, bypass HTTP cache
  const viaReload = await fetchImageViaCors(url, 'reload');
  if (viaReload) return viaReload;

  const tryDirect = (targetUrl: string) =>
    new Promise<HTMLImageElement | null>((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      const timeout = window.setTimeout(() => resolve(null), 3500);
      img.onload = () => {
        window.clearTimeout(timeout);
        resolve(img);
      };
      img.onerror = () => {
        window.clearTimeout(timeout);
        resolve(null);
      };
      img.src = targetUrl;
    });

  const direct = await tryDirect(url);
  if (direct) return direct;

  if (/anilist\.co/i.test(url)) {
    const sep = url.includes('?') ? '&' : '?';
    return tryDirect(`${url}${sep}_atlas_cors=1`);
  }
  return null;
}

function drawCoverThumb(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement | null,
  title: string,
  rank: number,
  x: number,
  y: number,
  w: number,
  h: number,
) {
  ctx.save();
  roundRectPath(ctx, x, y, w, h, 18);
  ctx.clip();

  if (img) {
    const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
    const dw = img.naturalWidth * scale;
    const dh = img.naturalHeight * scale;
    ctx.drawImage(img, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
  } else {
    const palettes = [
      ['#f59e0b', '#b45309'],
      ['#2dd4bf', '#0f766e'],
      ['#fb7185', '#9f1239'],
    ];
    const [c1, c2] = palettes[(rank - 1) % palettes.length];
    const grad = ctx.createLinearGradient(x, y, x + w, y + h);
    grad.addColorStop(0, c1);
    grad.addColorStop(1, c2);
    ctx.fillStyle = grad;
    ctx.fillRect(x, y, w, h);

    ctx.fillStyle = 'rgba(7, 11, 20, 0.28)';
    ctx.fillRect(x, y, w, h);

    const initials = title
      .split(/\s+/)
      .slice(0, 2)
      .map((s) => s[0]?.toUpperCase() ?? '')
      .join('');
    ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
    ctx.font = '800 38px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(initials || `#${rank}`, x + w / 2, y + h / 2 - 12);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
  }

  // Bottom scrim for rank badge contrast
  const scrim = ctx.createLinearGradient(x, y + h * 0.45, x, y + h);
  scrim.addColorStop(0, 'rgba(7, 11, 20, 0)');
  scrim.addColorStop(1, 'rgba(7, 11, 20, 0.92)');
  ctx.fillStyle = scrim;
  ctx.fillRect(x, y, w, h);

  // Rank tag
  ctx.fillStyle = rank === 1 ? '#eab56b' : rank === 2 ? '#43c9bf' : '#fda4af';
  ctx.font = '800 20px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(`#${rank}`, x + 14, y + h - 40);

  ctx.fillStyle = '#f8fafc';
  ctx.font = '700 17px "Plus Jakarta Sans", system-ui, sans-serif';
  const titleLines = wrapTextLines(ctx, title, w - 28, 1);
  ctx.fillText(titleLines[0] || title, x + 14, y + h - 16);

  ctx.restore();

  roundRectPath(ctx, x, y, w, h, 18);
  ctx.strokeStyle = rank === 1 ? 'rgba(234, 181, 107, 0.55)' : 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = rank === 1 ? 2.5 : 1.5;
  ctx.stroke();
}

export async function renderWrappedCardImage(
  report: AtlasWrappedReport,
  username: string,
): Promise<RenderedWrappedCard> {
  if (typeof document === 'undefined') {
    throw new Error('Geração de imagem disponível apenas no navegador.');
  }

  try {
    await document.fonts?.ready;
  } catch {
    // ignore
  }

  const W = 1080;
  const H = 1350;
  const PAD = 64;
  const INNER_W = W - PAD * 2;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Contexto gráfico indisponível.');

  const animeOnly =
    report.mediaScope === 'anime' ||
    (report.mediaScope === 'all' &&
      report.totalChaptersRead === 0 &&
      report.totalAnimeEpisodesWatched > 0);
  const scopeTitle =
    report.mediaScope === 'anime'
      ? 'ANIMES · '
      : report.mediaScope === 'manga'
        ? 'MANGÁS · '
        : '';
  const periodLabel = report.year === 'all' ? 'TODO O PERÍODO' : String(report.year);

  // 1. Vibrant midnight + Spotify-Wrapped-inspired luminous backdrop
  const baseGrad = ctx.createLinearGradient(0, 0, W, H);
  baseGrad.addColorStop(0, '#070b14');
  baseGrad.addColorStop(0.48, '#0c1528');
  baseGrad.addColorStop(1, '#09101d');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, W, H);

  // Vibrant aurora blobs
  const glow1 = ctx.createRadialGradient(W * 0.88, H * 0.12, 20, W * 0.88, H * 0.12, 520);
  glow1.addColorStop(0, 'rgba(234, 181, 107, 0.34)');
  glow1.addColorStop(0.55, 'rgba(251, 113, 133, 0.14)');
  glow1.addColorStop(1, 'rgba(7, 11, 20, 0)');
  ctx.fillStyle = glow1;
  ctx.fillRect(0, 0, W, H);

  const glow2 = ctx.createRadialGradient(W * 0.12, H * 0.64, 20, W * 0.12, H * 0.64, 560);
  glow2.addColorStop(0, 'rgba(67, 201, 191, 0.26)');
  glow2.addColorStop(0.55, 'rgba(56, 189, 248, 0.10)');
  glow2.addColorStop(1, 'rgba(7, 11, 20, 0)');
  ctx.fillStyle = glow2;
  ctx.fillRect(0, 0, W, H);

  const glow3 = ctx.createRadialGradient(W * 0.82, H * 0.88, 10, W * 0.82, H * 0.88, 430);
  glow3.addColorStop(0, 'rgba(168, 85, 247, 0.22)');
  glow3.addColorStop(1, 'rgba(7, 11, 20, 0)');
  ctx.fillStyle = glow3;
  ctx.fillRect(0, 0, W, H);

  // Subtle architectural grid & Spotify-style concentric wave rings
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.035)';
  ctx.lineWidth = 1;
  for (let gx = PAD; gx <= W - PAD; gx += 76) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, H);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(234, 181, 107, 0.12)';
  for (let r = 140; r <= 420; r += 70) {
    ctx.beginPath();
    ctx.arc(W - 80, 140, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(67, 201, 191, 0.10)';
  for (let r = 120; r <= 360; r += 60) {
    ctx.beginPath();
    ctx.arc(90, H - 180, r, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  // Top Header Strip
  let y = 66;
  ctx.fillStyle = animeOnly ? '#43c9bf' : '#eab56b';
  ctx.font = '800 20px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(`RETROSPECTIVA ATLAS · ${scopeTitle}${periodLabel}`, PAD, y);

  if (username) {
    ctx.textAlign = 'right';
    ctx.fillStyle = '#94a3b8';
    ctx.font = '700 20px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(`@${username}`, W - PAD, y);
    ctx.textAlign = 'left';
  }

  // Hero Archetype Headline
  y += 68;
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 54px "Plus Jakarta Sans", system-ui, sans-serif';
  const heroLines = wrapTextLines(ctx, report.archetype.title, INNER_W, 2);
  for (const line of heroLines) {
    ctx.fillText(line, PAD, y);
    y += 62;
  }

  ctx.fillStyle = '#cbd5e1';
  ctx.font = '500 23px "Plus Jakarta Sans", system-ui, sans-serif';
  const subLines = wrapTextLines(ctx, report.archetype.subtitle, INNER_W, 2);
  for (const line of subLines) {
    ctx.fillText(line, PAD, y);
    y += 32;
  }

  // Gradient divider bar
  y += 12;
  const barGrad = ctx.createLinearGradient(PAD, y, W - PAD, y);
  barGrad.addColorStop(0, '#eab56b');
  barGrad.addColorStop(0.5, '#fb7185');
  barGrad.addColorStop(1, '#43c9bf');
  drawRoundedRect(ctx, PAD, y, INNER_W, 5, 3, barGrad);
  y += 34;

  // Featured Podium Covers (Top 3 Mangas or Top 3 Animes when anime-only)
  const coverItems = !animeOnly
    ? report.topMangas.slice(0, 3).map((m, idx) => ({
        rank: idx + 1,
        title: m.title,
        coverUrl: m.coverUrl,
        metric: `${m.chaptersRead.toLocaleString('pt-BR')} caps.`,
      }))
    : report.topAnimes.slice(0, 3).map((a, idx) => ({
        rank: idx + 1,
        title: a.title,
        coverUrl: a.coverUrl,
        metric: `${a.episodesWatched.toLocaleString('pt-BR')} eps.`,
      }));

  if (coverItems.length > 0) {
    const loadedImgs = await Promise.all(coverItems.map((c) => loadCorsSafeImage(c.coverUrl)));
    const gap = 22;
    const cardW = (INNER_W - gap * 2) / 3;
    const cardH = 264;

    coverItems.forEach((item, idx) => {
      const cx = PAD + idx * (cardW + gap);
      drawCoverThumb(ctx, loadedImgs[idx], item.title, item.rank, cx, y, cardW, cardH);

      // Metric ribbon below cover
      drawRoundedRect(
        ctx,
        cx,
        y + cardH + 10,
        cardW,
        36,
        10,
        'rgba(16, 24, 40, 0.9)',
        'rgba(255, 255, 255, 0.08)',
      );
      ctx.fillStyle = idx === 0 ? '#eab56b' : '#43c9bf';
      ctx.font = '700 17px "Plus Jakarta Sans", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(item.metric, cx + cardW / 2, y + cardH + 34);
      ctx.textAlign = 'left';
    });
    y += cardH + 74;
  }

  // 2x2 Bento KPI Grid
  const kpiGap = 20;
  const tileW = (INNER_W - kpiGap) / 2;
  const tileH = 152;

  const peakSub = report.peakMonth
    ? report.peakMonth.chapters > 0
      ? `${report.peakMonth.chapters.toLocaleString('pt-BR')} caps.`
      : `${report.peakMonth.episodes.toLocaleString('pt-BR')} episódios`
    : '—';

  const kpis = [
    animeOnly
      ? {
          label: 'EPISÓDIOS ASSISTIDOS',
          value: report.totalAnimeEpisodesWatched.toLocaleString('pt-BR'),
          sub: `${formatDurationPtShort(report.totalAnimeWatchMinutes)} assistidos`,
          accent: '#43c9bf',
        }
      : {
          label: 'CAPÍTULOS LIDOS',
          value: report.totalChaptersRead.toLocaleString('pt-BR'),
          sub: `em ${report.totalMangaTitlesActive.toLocaleString('pt-BR')} obras`,
          accent: '#eab56b',
        },
    animeOnly
      ? {
          label: 'DURAÇÃO TOTAL',
          value: formatDurationPtShort(report.totalAnimeWatchMinutes),
          sub: `${formatDaysShort(report.totalAnimeWatchMinutes)} de tela`,
          accent: '#eab56b',
        }
      : {
          label: 'TEMPO DE LEITURA',
          value: formatDurationPtShort(report.estimatedReadingMinutes),
          sub: `${formatDaysShort(report.estimatedReadingMinutes)} (${READING_PACE_PRESETS[report.pace].label})`,
          accent: '#43c9bf',
        },
    {
      label: animeOnly ? 'MÊS MAIS ATIVO' : 'MÊS QUE MAIS LI',
      value: report.peakMonth?.fullLabel || '—',
      sub: peakSub,
      accent: '#fb7185',
    },
    {
      label: 'CONSTÂNCIA',
      value: `${report.activeDaysCount} dias`,
      sub: `sequência máx. ${report.longestStreakDays} dias seguidos`,
      accent: '#34d399',
    },
  ];

  kpis.forEach((kpi, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const tx = PAD + col * (tileW + kpiGap);
    const ty = y + row * (tileH + kpiGap);

    const tileGrad = ctx.createLinearGradient(tx, ty, tx + tileW, ty + tileH);
    tileGrad.addColorStop(0, 'rgba(20, 29, 48, 0.92)');
    tileGrad.addColorStop(1, 'rgba(11, 17, 30, 0.95)');
    drawRoundedRect(ctx, tx, ty, tileW, tileH, 20, tileGrad, 'rgba(255, 255, 255, 0.1)');

    ctx.fillStyle = '#8fa3bd';
    ctx.font = '700 16px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(kpi.label, tx + 26, ty + 38);

    ctx.fillStyle = kpi.accent;
    ctx.font = '800 40px "Plus Jakarta Sans", system-ui, sans-serif';
    const valLines = wrapTextLines(ctx, kpi.value, tileW - 52, 1);
    ctx.fillText(valLines[0], tx + 26, ty + 90);

    ctx.fillStyle = '#cbd5e1';
    ctx.font = '500 19px "Plus Jakarta Sans", system-ui, sans-serif';
    const subTxt = wrapTextLines(ctx, kpi.sub, tileW - 52, 1)[0];
    ctx.fillText(subTxt, tx + 26, ty + 126);
  });

  y += tileH * 2 + kpiGap + 24;

  // Bottom Spotlight Banner (Top Author / Top Genres / Animes)
  const spotH = H - y - 92;
  if (spotH >= 120) {
    const spotGrad = ctx.createLinearGradient(PAD, y, W - PAD, y + spotH);
    spotGrad.addColorStop(0, 'rgba(23, 33, 54, 0.92)');
    spotGrad.addColorStop(1, 'rgba(13, 20, 34, 0.95)');
    drawRoundedRect(ctx, PAD, y, INNER_W, spotH, 22, spotGrad, 'rgba(234, 181, 107, 0.28)');

    const colW = (INNER_W - 72) / 2;
    const leftTitle = report.topAuthors[0]
      ? 'AUTOR FAVORITO'
      : animeOnly
        ? 'ANIME #1'
        : 'ORIGEM DOMINANTE';
    const leftValue = report.topAuthors[0]
      ? report.topAuthors[0].name
      : animeOnly
        ? report.topAnimes[0]?.title || '—'
        : report.origins[0]?.label || '—';
    const leftMeta = report.topAuthors[0]
      ? `${report.topAuthors[0].chaptersRead.toLocaleString('pt-BR')} caps. · ${report.topAuthors[0].topWorkTitle}`
      : animeOnly && report.topAnimes[0]
        ? `${report.topAnimes[0].episodesWatched} episódios assistidos`
        : report.origins[0]
          ? `${report.origins[0].chapters.toLocaleString('pt-BR')} caps.`
          : '—';

    ctx.fillStyle = '#8fa3bd';
    ctx.font = '700 15px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(leftTitle, PAD + 28, y + 38);

    ctx.fillStyle = '#ffffff';
    ctx.font = '800 26px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(wrapTextLines(ctx, leftValue, colW, 1)[0], PAD + 28, y + 74);

    ctx.fillStyle = '#eab56b';
    ctx.font = '600 17px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(wrapTextLines(ctx, leftMeta, colW, 1)[0], PAD + 28, y + 104);

    // Right column: Top Genres
    const rx = PAD + colW + 44;
    ctx.fillStyle = '#8fa3bd';
    ctx.font = '700 15px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText('GÊNEROS QUE DOMINARAM', rx, y + 38);

    const genresList = report.topGenres
      .slice(0, 3)
      .map((g, i) => `#${i + 1} ${translateGenre(g.name)}`)
      .join('   ·   ');
    ctx.fillStyle = '#43c9bf';
    ctx.font = '700 22px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(
      wrapTextLines(ctx, genresList || 'Catálogo variado', colW, 1)[0],
      rx,
      y + 74,
    );

    const extraLine = animeOnly
      ? report.animeSources[0]
        ? `Fonte principal: ${report.animeSources[0].label} (${report.animeSources[0].episodes} eps.)`
        : report.peakHour
          ? `Pico às ${String(report.peakHour.hour).padStart(2, '0')}h (${report.peakHour.periodLabel})`
          : 'Histórico de animes sincronizado no Atlas'
      : report.peakHour
        ? `Pico às ${String(report.peakHour.hour).padStart(2, '0')}h (${report.peakHour.periodLabel})`
        : 'Histórico de leitura sincronizado no Atlas';
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '500 17px "Plus Jakarta Sans", system-ui, sans-serif';
    ctx.fillText(wrapTextLines(ctx, extraLine, colW, 1)[0], rx, y + 104);
  }

  // Footer
  ctx.fillStyle = '#64748b';
  ctx.font = '600 17px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.fillText(
    report.mediaScope === 'anime'
      ? 'ATLAS · RETROSPECTIVA DE ANIMES'
      : report.mediaScope === 'manga'
        ? 'ATLAS · RETROSPECTIVA DE MANGÁS'
        : 'ATLAS · RETROSPECTIVA DE MANGÁS & ANIMES',
    PAD,
    H - 44,
  );

  ctx.textAlign = 'right';
  ctx.fillStyle = '#94a3b8';
  ctx.fillText(
    report.peakWeekday
      ? `${report.peakWeekday.label} · ${report.peakHour ? `${String(report.peakHour.hour).padStart(2, '0')}h` : ''}`
      : 'Acervo Pessoal',
    W - PAD,
    H - 44,
  );
  ctx.textAlign = 'left';

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((b) => {
      if (b) resolve(b);
      else reject(new Error('Falha ao exportar card PNG.'));
    }, 'image/png');
  });
  const dataUrl = canvas.toDataURL('image/png');
  const slugYear = report.year === 'all' ? 'historico-completo' : String(report.year);
  const slugScope =
    report.mediaScope === 'anime' ? 'animes-' : report.mediaScope === 'manga' ? 'mangas-' : '';

  return {
    dataUrl,
    blob,
    filename: `retrospectiva-atlas-${slugScope}${slugYear}.png`,
  };
}
