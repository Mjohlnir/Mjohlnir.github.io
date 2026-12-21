// ==UserScript==
// @name         Itamae Atlas - Exportador e Sync Crunchyroll
// @namespace    https://github.com/Mjohlnir/Atlas
// @version      0.4.3-atlas
// @description  Exporta JSON e sincroniza todo histórico disponível no Crunchyroll automaticamente com o Manga Atlas
// @match        https://www.crunchyroll.com/*
// @match        https://crunchyroll.com/*
// @run-at       document-start
// @grant        none
// ==/UserScript==
(() => {
  'use strict';
  const VERSION = '0.4.3-atlas';
  const entries = new Map();
  const historyUrl = /\/content\/v2\/[^/?]+\/watch-history(?:[/?#]|$)/i;
  const protocol = 'atlas-crunchy-v1';

  const eventKey = (item) => {
    const id = item?.id ?? item?.content_id ?? item?.panel?.id ?? item?.episode_id;
    const when = item?.date_played ?? item?.watched_at ?? item?.date ?? item?.updated_at;
    return id && when ? `${String(id)}@${String(when)}` : id ? String(id) : null;
  };

  function isAllowedAtlasOrigin(origin, source) {
    if (!origin) return false;
    const fixed = new Set([
      'https://mjohlnir.github.io',
      'http://localhost:3000',
      'http://127.0.0.1:3000',
      'http://localhost:5500',
      'http://127.0.0.1:5500',
    ]);
    if (fixed.has(origin)) return true;
    if (/^https:\/\/[a-z0-9-]+(?:-[a-z0-9-]+)*\.[a-z0-9-]+\.run\.app$/i.test(origin)) return true;
    return Boolean(source && source === window.opener && /^https:\/\//i.test(origin));
  }

  let loading = false;
  let stopRequested = false;
  let fullyLoaded = false;
  let panel, status, loadBtn, saveBtn, copyBtn, sendBtn;
  let atlasOrigin = null;
  let enabled = false;
  let pending = false;
  let batchCounter = 0;
  const lastSent = new Map();
  let sendTimer = null;
  let autoSyncTriggered = false;
  let autoLoadScheduled = false;
  let autoSyncTimer = null;

  // Direct API pagination state (captured from Crunchyroll SPA requests)
  let capturedAuth = '';
  let capturedWatchHistoryBaseUrl = '';
  let capturedSearchParams = '';
  let capturedLocale = 'pt-BR';
  let expectedApiTotal = null;

  const isHistory = () => /\/history\/?$/i.test(location.pathname);
  const hasAutoSyncHash = () => /atlas-autosync/i.test(location.hash);
  const hasActiveOpener = () => Boolean(atlasOrigin && window.opener && !window.opener.closed);

  function notifyAtlasComplete() {
    if (!hasActiveOpener()) return;
    try {
      window.opener.postMessage(
        { protocol, type: 'sync_complete', count: entries.size, version: VERSION },
        atlasOrigin,
      );
    } catch (_) {}
  }

  const label = () => {
    if (status && loading) {
      const totalSuffix =
        expectedApiTotal && expectedApiTotal > entries.size ? ` / ${expectedApiTotal}` : '';
      status.textContent = `Carregando histórico: ${entries.size}${totalSuffix} registros…`;
    } else if (status && !enabled) {
      if (hasAutoSyncHash() && !hasActiveOpener()) {
        status.textContent = fullyLoaded
          ? `${entries.size} registros prontos (sem vínculo direto — clique em Enviar ao Atlas para copiar JSON)`
          : `${entries.size} registros capturados (sem vínculo com a aba do Atlas)`;
      } else {
        status.textContent = `${entries.size} registros capturados${fullyLoaded ? ' (completo)' : ''}`;
      }
    }
    if (saveBtn) saveBtn.disabled = entries.size === 0;
    if (copyBtn) copyBtn.disabled = entries.size === 0;
    if (sendBtn) sendBtn.disabled = loading;
  };

  function captureAuthFromHeaders(headers) {
    if (!headers) return;
    try {
      if (typeof Headers !== 'undefined' && headers instanceof Headers) {
        const auth = headers.get('authorization') || headers.get('Authorization');
        if (auth && /^Bearer\s+/i.test(auth)) capturedAuth = auth;
        return;
      }
      if (Array.isArray(headers)) {
        for (const pair of headers) {
          if (
            Array.isArray(pair) &&
            String(pair[0]).toLowerCase() === 'authorization' &&
            /^Bearer\s+/i.test(String(pair[1]))
          ) {
            capturedAuth = String(pair[1]);
          }
        }
        return;
      }
      if (typeof headers === 'object') {
        for (const [k, v] of Object.entries(headers)) {
          if (k.toLowerCase() === 'authorization' && /^Bearer\s+/i.test(String(v))) {
            capturedAuth = String(v);
          }
        }
      }
    } catch (_) {}
  }

  function captureWatchHistoryUrlMeta(rawUrl) {
    try {
      const u = new URL(String(rawUrl), location.origin);
      if (!historyUrl.test(u.pathname)) return;
      capturedWatchHistoryBaseUrl = `${u.origin}${u.pathname}`;
      capturedSearchParams = u.searchParams.toString();
      const loc = u.searchParams.get('locale');
      if (loc) capturedLocale = loc;
    } catch (_) {}
  }

  function scheduleInitialAutoSync() {
    if (autoLoadScheduled || !hasAutoSyncHash() || !isHistory()) return;
    autoLoadScheduled = true;
    clearTimeout(autoSyncTimer);
    if (status && !enabled) {
      status.textContent = atlasOrigin
        ? 'Conectado ao Manga Atlas. Preparando coleta completa…'
        : 'Modo automático: iniciando coleta do histórico…';
    }
    autoSyncTimer = setTimeout(() => {
      if (!isHistory()) return;
      if (atlasOrigin && window.opener && !window.opener.closed) {
        void startSend();
      } else if (!loading && !fullyLoaded) {
        void autoLoad();
      }
    }, 1700);
  }

  function maybeStartAutoSync() {
    if (autoSyncTriggered || !atlasOrigin || !isHistory()) return;
    autoSyncTriggered = true;
    if (status) status.textContent = 'Conectado ao Manga Atlas. Preparando coleta completa…';
    if (fullyLoaded && !loading) {
      enabled = true;
      scheduleSend();
      return;
    }
    if (!loading) {
      void startSend();
    }
  }

  window.addEventListener('message', (event) => {
    if (
      event.source !== window.opener ||
      !isAllowedAtlasOrigin(event.origin, event.source) ||
      event.data?.protocol !== protocol
    ) {
      return;
    }
    if (event.data.type === 'hello') {
      atlasOrigin = event.origin;
      label();
      try {
        window.opener?.postMessage(
          { protocol, type: 'itamae_ready', count: entries.size, version: VERSION },
          atlasOrigin,
        );
      } catch (_) {}
      if (event.data.autoSync || hasAutoSyncHash()) {
        maybeStartAutoSync();
      }
    } else if (event.data.type === 'ack') {
      if (status) status.textContent = `Atlas confirmou ${event.data.count ?? 0} registros.`;
    } else if (event.data.type === 'error') {
      enabled = false;
      if (status) {
        status.textContent = `Atlas recusou lote: ${String(event.data.message || '').slice(0, 120)}`;
      }
    }
  });

  function scheduleSend() {
    if (!enabled || loading || pending || !atlasOrigin) return;
    clearTimeout(sendTimer);
    sendTimer = setTimeout(sendToAtlas, 650);
  }

  function sendToAtlas() {
    if (!enabled || loading || pending || !hasActiveOpener()) return;
    const rows = [];
    for (const [k, item] of entries) {
      const signature = JSON.stringify(item);
      if (lastSent.get(k) !== signature) {
        rows.push(item);
        if (rows.length === 400) break;
      }
    }
    if (!rows.length) {
      if (status) status.textContent = `Sincronizado com o Atlas (${entries.size} registros).`;
      notifyAtlasComplete();
      return;
    }
    pending = true;
    const batch = ++batchCounter;

    const onAck = (event) => {
      if (
        event.source !== window.opener ||
        event.origin !== atlasOrigin ||
        event.data?.protocol !== protocol ||
        event.data?.batch !== batch
      ) {
        return;
      }
      window.removeEventListener('message', onAck);
      clearTimeout(timeout);
      if (event.data.type === 'ack') {
        for (const item of rows) {
          const k = eventKey(item);
          if (k) lastSent.set(k, JSON.stringify(item));
        }
        pending = false;
        scheduleSend();
      } else {
        pending = false;
        enabled = false;
      }
    };
    window.addEventListener('message', onAck);

    const timeout = setTimeout(() => {
      window.removeEventListener('message', onAck);
      pending = false;
      enabled = false;
      if (status) status.textContent = 'Sem confirmação do Atlas. Clique em Enviar ao Atlas novamente.';
    }, 30000);

    window.opener.postMessage({ protocol, type: 'history', batch, rows }, atlasOrigin);
  }

  function ingest(url, data) {
    if (!historyUrl.test(String(url))) return 0;
    try {
      const rows = Array.isArray(data?.data)
        ? data.data
        : Array.isArray(data?.data?.items)
          ? data.data.items
          : Array.isArray(data?.items)
            ? data.items
            : [];
      const totalCandidate = Number(data?.total ?? data?.meta?.total_before_filter ?? data?.meta?.total);
      if (
        Number.isFinite(totalCandidate) &&
        totalCandidate > rows.length &&
        totalCandidate > (expectedApiTotal || 0)
      ) {
        expectedApiTotal = totalCandidate;
      }
      for (const item of rows) {
        const key = eventKey(item) || JSON.stringify(item);
        entries.set(key, item);
      }
      label();
      scheduleSend();
      return rows.length;
    } catch (e) {
      console.warn('[Itamae Atlas] Erro ao ler histórico', e);
      return 0;
    }
  }

  const nativeFetch = window.fetch;
  if (typeof nativeFetch === 'function') {
    window.fetch = function (...args) {
      const req = args[0];
      const init = args[1];
      const url = typeof req === 'string' ? req : req?.url;
      if (url && /crunchyroll\.com/i.test(String(new URL(String(url), location.origin).hostname))) {
        captureAuthFromHeaders(init?.headers);
        if (typeof Request !== 'undefined' && req instanceof Request) {
          captureAuthFromHeaders(req.headers);
        }
        captureWatchHistoryUrlMeta(url);
      }
      return nativeFetch.apply(this, args).then((response) => {
        if (historyUrl.test(String(url))) {
          response
            .clone()
            .json()
            .then((data) => ingest(url, data))
            .catch(() => {});
        }
        return response;
      });
    };
  }

  const nativeOpen = XMLHttpRequest.prototype.open;
  const nativeSetHeader = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.setRequestHeader = function (name, value) {
    if (String(name).toLowerCase() === 'authorization' && /^Bearer\s+/i.test(String(value))) {
      capturedAuth = String(value);
    }
    return nativeSetHeader.call(this, name, value);
  };
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__itamaeHistoryUrl = String(url);
    captureWatchHistoryUrlMeta(this.__itamaeHistoryUrl);
    this.addEventListener('load', function () {
      if (!historyUrl.test(this.__itamaeHistoryUrl)) return;
      try {
        ingest(this.__itamaeHistoryUrl, JSON.parse(this.responseText));
      } catch (_) {}
    });
    return nativeOpen.call(this, method, url, ...rest);
  };

  function button(text, click, bg = '#f47521') {
    const el = document.createElement('button');
    el.textContent = text;
    Object.assign(el.style, {
      background: bg,
      color: '#fff',
      border: '0',
      borderRadius: '6px',
      padding: '8px 10px',
      cursor: 'pointer',
      fontWeight: 'bold',
      fontSize: '12px',
    });
    el.addEventListener('click', click);
    return el;
  }

  function download() {
    if (!entries.size) {
      return alert('Nenhum registro capturado. Clique em "Carregar tudo" antes de salvar.');
    }
    const blob = new Blob([JSON.stringify([...entries.values()], null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'crunchyroll-watch-history.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }

  async function copyJson(customMsg) {
    if (!entries.size) return false;
    try {
      await navigator.clipboard.writeText(JSON.stringify([...entries.values()]));
      if (status) {
        status.textContent =
          customMsg || `${entries.size} registros copiados! Cole no Atlas em Importar.`;
      }
      return true;
    } catch (_) {
      download();
      return false;
    }
  }

  async function fetchAllPagesFromApi() {
    if (!capturedWatchHistoryBaseUrl || !capturedAuth || typeof nativeFetch !== 'function') {
      return false;
    }
    const initialSize = entries.size;
    let totalNewAdded = 0;
    try {
      const pageSize = 100;
      for (let page = 1; page <= 120 && !stopRequested; page++) {
        const params = new URLSearchParams(capturedSearchParams || '');
        params.set('page', String(page));
        params.set('page_size', String(pageSize));
        if (!params.has('locale') && capturedLocale) {
          params.set('locale', capturedLocale);
        }
        const apiUrl = `${capturedWatchHistoryBaseUrl}?${params.toString()}`;
        const res = await nativeFetch.call(window, apiUrl, {
          credentials: 'include',
          headers: {
            Authorization: capturedAuth,
            Accept: 'application/json',
          },
        });
        if (!res.ok) {
          return false;
        }
        const json = await res.json();
        const beforePage = entries.size;
        const count = ingest(apiUrl, json);
        const added = entries.size - beforePage;
        totalNewAdded += added;
        label();

        if (expectedApiTotal && expectedApiTotal > 100 && entries.size >= expectedApiTotal) {
          return true;
        }
        // Only treat count === 0 as clean API end if we actually fetched beyond the first page
        if (count === 0) {
          return page > 1 && totalNewAdded > 0 && entries.size > initialSize;
        }
        // Stop early if Crunchyroll returns an already-seen page repeatedly without adding rows
        if (page >= 2 && added === 0 && (!expectedApiTotal || entries.size <= initialSize)) {
          return false;
        }
        await new Promise((resolve) => setTimeout(resolve, 350));
      }
      return Boolean(expectedApiTotal && entries.size >= expectedApiTotal && entries.size > initialSize);
    } catch (_) {
      return false;
    }
  }

  function triggerScrollStep() {
    const scroller = document.scrollingElement || document.documentElement;
    window.scrollTo(0, scroller.scrollHeight);
    window.dispatchEvent(new Event('scroll'));
    try {
      const containers = document.querySelectorAll('main, [role="main"]');
      for (const el of containers) {
        if (el.scrollHeight > el.clientHeight + 40) {
          el.scrollTop = el.scrollHeight;
        }
      }
    } catch (_) {}
    return scroller.scrollHeight;
  }

  async function autoLoad() {
    if (loading) {
      stopRequested = true;
      return false;
    }
    const resumeSync = enabled || autoSyncTriggered;
    enabled = false;
    fullyLoaded = false;
    loading = true;
    stopRequested = false;
    if (loadBtn) loadBtn.textContent = 'Parar';
    if (sendBtn) sendBtn.disabled = true;
    label();

    let completed = false;
    try {
      for (let w = 0; w < 6 && !capturedWatchHistoryBaseUrl && !stopRequested; w++) {
        await new Promise((resolve) => setTimeout(resolve, 300));
      }

      const apiSucceeded = await fetchAllPagesFromApi();
      if (apiSucceeded && !stopRequested && entries.size > 0) {
        completed = true;
      } else {
        let stable = 0;
        let previousCount = -1;
        let previousHeight = -1;
        for (let n = 0; n < 260 && !stopRequested; n++) {
          triggerScrollStep();
          label();
          await new Promise((resolve) => setTimeout(resolve, 1450));
          if (stopRequested) break;
          const scroller = document.scrollingElement || document.documentElement;
          const height = scroller.scrollHeight;
          if (entries.size === previousCount && height === previousHeight) stable++;
          else stable = 0;
          previousCount = entries.size;
          previousHeight = height;
          label();
          if (stable >= 5) {
            completed = true;
            break;
          }
        }
      }
    } finally {
      loading = false;
      if (loadBtn) loadBtn.textContent = 'Carregar tudo';
      if (sendBtn) sendBtn.disabled = false;
      window.scrollTo(0, 0);
    }

    if (stopRequested || !completed || !entries.size) {
      label();
      return false;
    }
    fullyLoaded = true;
    label();
    if (resumeSync && hasActiveOpener()) {
      enabled = true;
      scheduleSend();
    }
    return true;
  }

  async function startSend() {
    if (!hasActiveOpener()) {
      console.info('[Itamae Atlas] Vínculo direto indisponível — usando fallback de cópia JSON.', {
        version: VERSION,
        hasOpener: Boolean(window.opener),
        openerClosed: Boolean(window.opener?.closed),
        atlasOrigin,
      });
      if (!entries.size) {
        const ok = await autoLoad();
        if (!ok) return;
      }
      await copyJson(
        `O navegador isolou a aba do Atlas. ${entries.size} registros copiados! Volte ao Atlas e use "Ou colar JSON copiado".`,
      );
      return;
    }
    if (loading) return;
    if (enabled) {
      scheduleSend();
      return;
    }
    if (!fullyLoaded) {
      const ok = await autoLoad();
      if (!ok) return;
    }
    enabled = true;
    if (status) status.textContent = `Enviando ${entries.size} registros ao Atlas…`;
    scheduleSend();
  }

  function render() {
    if (!document.body) return;
    if (!isHistory()) {
      panel?.remove();
      panel = null;
      return;
    }
    if (panel?.isConnected) return;
    panel = document.createElement('div');
    panel.id = 'itamae-fixed-toolbar';
    Object.assign(panel.style, {
      position: 'fixed',
      bottom: '18px',
      right: '18px',
      zIndex: '2147483647',
      background: '#181c24',
      border: '1px solid #f47521',
      borderRadius: '10px',
      padding: '12px',
      display: 'flex',
      flexWrap: 'wrap',
      gap: '8px',
      alignItems: 'center',
      maxWidth: '92vw',
      boxShadow: '0 6px 24px #000b',
      font: '13px Arial,sans-serif',
      color: '#fff',
    });
    const heading = document.createElement('strong');
    heading.textContent = `Itamae v${VERSION.split('-')[0]}`;
    status = document.createElement('span');
    loadBtn = button('Carregar tudo', autoLoad);
    saveBtn = button('Salvar JSON', download, '#2a3342');
    copyBtn = button('Copiar JSON', () => void copyJson(), '#2a3342');
    sendBtn = button('Enviar ao Atlas', startSend, '#0e9f94');
    panel.append(heading, status, loadBtn, saveBtn, copyBtn, sendBtn);
    document.body.appendChild(panel);
    label();
    scheduleInitialAutoSync();
  }

  function init() {
    render();
    let lastPath = location.pathname;
    setInterval(() => {
      if (lastPath !== location.pathname || (isHistory() && !panel?.isConnected)) {
        lastPath = location.pathname;
        render();
      }
    }, 750);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
