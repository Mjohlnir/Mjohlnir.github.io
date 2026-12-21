import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import type { IncomingMessage, ServerResponse } from 'http';
import {defineConfig, type Plugin} from 'vite';

function readComicVineKey(): string {
  const fromEnv = (process.env.COMICVINE_API_KEY || '').trim();
  if (fromEnv) return fromEnv;
  for (const file of ['.env.local', '.env']) {
    try {
      const p = path.resolve(import.meta.dirname, file);
      if (!fs.existsSync(p)) continue;
      const lines = fs.readFileSync(p, 'utf8').split(/\r?\n/);
      for (const line of lines) {
        const match = line.match(/^\s*COMICVINE_API_KEY\s*=\s*(.*)\s*$/);
        if (match) {
          return match[1].replace(/^["']|["']$/g, '').trim();
        }
      }
    } catch {
      // ignore read errors
    }
  }
  return '';
}

function stripHtmlText(raw: unknown): string | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  const cleaned = s
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
  return cleaned ? cleaned.slice(0, 1200) : null;
}

function safeUrl(raw: unknown): string | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
}

function parseYear(raw: unknown): number | null {
  const m = String(raw || '').match(/(19|20)\d{2}/);
  return m ? Number(m[0]) : null;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

function comicVineDevProxy(): Plugin {
  return {
    name: 'comicvine-dev-proxy',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (req: IncomingMessage, res: ServerResponse, next) => {
        const reqUrl = new URL(req.url || '/', 'http://localhost');
        if (!reqUrl.pathname.startsWith('/api/comics/')) {
          return next();
        }
        const key = readComicVineKey();
        if (reqUrl.pathname === '/api/comics/status') {
          return sendJson(res, 200, {
            ok: true,
            configured: Boolean(key),
            provider: key ? 'comicvine' : null,
            runtime: 'dev-preview',
          });
        }
        if (!key) {
          return sendJson(res, 503, {
            ok: false,
            configured: false,
            provider: null,
            error: 'COMICVINE_API_KEY não configurada neste ambiente.',
            results: [],
          });
        }
        if (reqUrl.pathname === '/api/comics/search') {
          const query = (reqUrl.searchParams.get('q') || '').trim().slice(0, 120);
          if (query.length < 2) {
            return sendJson(res, 200, { ok: true, configured: true, provider: 'comicvine', results: [] });
          }
          try {
            const upstreamUrl = new URL('https://comicvine.gamespot.com/api/search/');
            upstreamUrl.searchParams.set('api_key', key);
            upstreamUrl.searchParams.set('format', 'json');
            upstreamUrl.searchParams.set('resources', 'volume');
            upstreamUrl.searchParams.set('query', query);
            upstreamUrl.searchParams.set('limit', '15');
            upstreamUrl.searchParams.set(
              'field_list',
              'id,name,start_year,count_of_issues,publisher,image,deck,description,site_detail_url',
            );
            const upstream = await fetch(upstreamUrl.toString(), {
              headers: {
                'User-Agent': 'MangaAtlas/1.0 (+https://mjohlnir.github.io)',
                Accept: 'application/json',
              },
            });
            if (!upstream.ok) {
              return sendJson(res, 502, {
                ok: false,
                configured: true,
                error: `Comic Vine respondeu com erro (${upstream.status}).`,
                results: [],
              });
            }
            const data = (await upstream.json().catch(() => ({}))) as {
              status_code?: number;
              error?: string;
              results?: Array<Record<string, unknown>>;
            };
            if (data.status_code && data.status_code !== 1) {
              return sendJson(res, 502, {
                ok: false,
                configured: true,
                error: data.error || 'Erro ao buscar no Comic Vine.',
                results: [],
              });
            }
            const results = (Array.isArray(data.results) ? data.results : [])
              .map((item) => {
                const id = String(item.id || '').trim();
                const name = String(item.name || '').trim();
                if (!id || !name) return null;
                const img = (item.image || {}) as Record<string, unknown>;
                const pub = (item.publisher || {}) as Record<string, unknown>;
                const total = Number(item.count_of_issues);
                return {
                  externalId: id,
                  source: 'comicvine',
                  title: name,
                  publisher: String(pub.name || '').trim() || 'Independente',
                  year: parseYear(item.start_year),
                  totalIssues: Number.isFinite(total) && total > 0 ? Math.round(total) : null,
                  coverUrl: safeUrl(img.super_url || img.medium_url || img.small_url || img.thumb_url),
                  description: stripHtmlText(item.deck) || stripHtmlText(item.description),
                  siteUrl: safeUrl(item.site_detail_url),
                };
              })
              .filter(Boolean);
            return sendJson(res, 200, { ok: true, configured: true, provider: 'comicvine', results });
          } catch (err) {
            return sendJson(res, 502, {
              ok: false,
              configured: true,
              error: err instanceof Error ? err.message : 'Falha de rede ao consultar o Comic Vine.',
              results: [],
            });
          }
        }
        if (reqUrl.pathname === '/api/comics/detail') {
          const id = (reqUrl.searchParams.get('id') || '').trim();
          if (!/^\d{1,12}$/.test(id)) {
            return sendJson(res, 400, { ok: false, configured: true, error: 'ID inválido.' });
          }
          try {
            const volUrl = new URL(`https://comicvine.gamespot.com/api/volume/4050-${id}/`);
            volUrl.searchParams.set('api_key', key);
            volUrl.searchParams.set('format', 'json');
            volUrl.searchParams.set(
              'field_list',
              'id,name,start_year,count_of_issues,publisher,image,deck,description,people,first_issue,site_detail_url',
            );
            const upstream = await fetch(volUrl.toString(), {
              headers: {
                'User-Agent': 'MangaAtlas/1.0 (+https://mjohlnir.github.io)',
                Accept: 'application/json',
              },
            });
            if (!upstream.ok) {
              return sendJson(res, 502, {
                ok: false,
                configured: true,
                error: `Comic Vine respondeu com erro (${upstream.status}).`,
              });
            }
            const data = (await upstream.json().catch(() => ({}))) as {
              status_code?: number;
              error?: string;
              results?: Record<string, unknown>;
            };
            if (data.status_code && data.status_code !== 1) {
              return sendJson(res, 502, {
                ok: false,
                configured: true,
                error: data.error || 'Volume não encontrado.',
              });
            }
            const item = data.results || {};
            const img = (item.image || {}) as Record<string, unknown>;
            const pub = (item.publisher || {}) as Record<string, unknown>;
            const firstIssue = (item.first_issue || {}) as Record<string, unknown>;
            const total = Number(item.count_of_issues);
            const writers: string[] = [];
            const artists: string[] = [];
            let releaseDate: string | null = null;
            const firstIssueId = String(firstIssue.id || '').trim();
            if (/^\d{1,12}$/.test(firstIssueId)) {
              try {
                const issUrl = new URL(`https://comicvine.gamespot.com/api/issue/4000-${firstIssueId}/`);
                issUrl.searchParams.set('api_key', key);
                issUrl.searchParams.set('format', 'json');
                issUrl.searchParams.set('field_list', 'cover_date,person_credits');
                const issRes = await fetch(issUrl.toString(), {
                  headers: {
                    'User-Agent': 'MangaAtlas/1.0 (+https://mjohlnir.github.io)',
                    Accept: 'application/json',
                  },
                });
                if (issRes.ok) {
                  const issData = (await issRes.json().catch(() => ({}))) as {
                    results?: {
                      cover_date?: string;
                      person_credits?: Array<{ name?: string; role?: string }>;
                    };
                  };
                  const cd = String(issData.results?.cover_date || '').trim();
                  if (cd) releaseDate = cd;
                  for (const person of issData.results?.person_credits || []) {
                    const pName = String(person.name || '').trim();
                    const role = String(person.role || '').toLowerCase();
                    if (!pName) continue;
                    if (role.includes('writer') && !writers.includes(pName)) writers.push(pName);
                    if (
                      (role.includes('penciler') ||
                        role.includes('artist') ||
                        role.includes('inker') ||
                        role.includes('illustrator')) &&
                      !artists.includes(pName)
                    ) {
                      artists.push(pName);
                    }
                  }
                }
              } catch {
                // ignore issue enrichment failure
              }
            }
            if (writers.length === 0 && Array.isArray(item.people)) {
              for (const p of (item.people as Array<Record<string, unknown>>).slice(0, 6)) {
                const pName = String(p.name || '').trim();
                if (pName && !writers.includes(pName)) writers.push(pName);
              }
            }
            return sendJson(res, 200, {
              ok: true,
              configured: true,
              provider: 'comicvine',
              detail: {
                externalId: id,
                source: 'comicvine',
                title: String(item.name || '').trim() || `Volume ${id}`,
                publisher: String(pub.name || '').trim() || 'Independente',
                year: parseYear(releaseDate) || parseYear(item.start_year),
                releaseDate:
                  releaseDate || (parseYear(item.start_year) ? String(parseYear(item.start_year)) : null),
                totalIssues: Number.isFinite(total) && total > 0 ? Math.round(total) : null,
                coverUrl: safeUrl(img.super_url || img.medium_url || img.small_url || img.thumb_url),
                description: stripHtmlText(item.deck) || stripHtmlText(item.description),
                writers: writers.slice(0, 8),
                artists: artists.slice(0, 8),
                siteUrl: safeUrl(item.site_detail_url),
              },
            });
          } catch (err) {
            return sendJson(res, 502, {
              ok: false,
              configured: true,
              error: err instanceof Error ? err.message : 'Falha ao carregar detalhes da HQ.',
            });
          }
        }
        return sendJson(res, 404, { ok: false, error: 'Endpoint não encontrado.' });
      });
    },
  };
}

export default defineConfig(() => {
  return {
    base: './',
    plugins: [
      react(),
      tailwindcss(),
      comicVineDevProxy(),
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
