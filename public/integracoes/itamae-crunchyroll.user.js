// ==UserScript==
// @name         Itamae Atlas - Exportador e Sync Crunchyroll
// @namespace    https://github.com/Mjohlnir/Atlas
// @version      0.3.0-atlas
// @description  Exporta JSON e sincroniza histórico Crunchyroll automaticamente com o Manga Atlas via postMessage
// @match        https://www.crunchyroll.com/*
// @match        https://crunchyroll.com/*
// @run-at       document-start
// @grant        none
// ==/UserScript==
(() => {
  'use strict';
  const entries = new Map();
  const historyUrl = /\/content\/v2\/[^/?]+\/watch-history(?:[/?#]|$)/i;
  const protocol = 'atlas-crunchy-v1';

  const eventKey = (item) => {
    const id = item?.id ?? item?.content_id ?? item?.panel?.id ?? item?.episode_id;
    const when = item?.date_played ?? item?.watched_at ?? item?.date ?? item?.updated_at;
    return id && when ? `${String(id)}@${String(when)}` : id ? String(id) : null;
  };

  function isAllowedAtlasOrigin(origin) {
    if (!origin) return false;
    const fixed = new Set([
      'https://mjohlnir.github.io',
      'http://localhost:3000',
      'http://127.0.0.1:3000',
      'http://localhost:5500',
      'http://127.0.0.1:5500',
    ]);
    if (fixed.has(origin)) return true;
    return /^https:\/\/[a-z0-9-]+(?:-[a-z0-9-]+)*\.[a-z0-9-]+\.run\.app$/i.test(origin);
  }

  let loading = false;
  let stopRequested = false;
  let fullyLoaded = false;
  let panel, status, loadBtn, saveBtn, sendBtn;
  let atlasOrigin = null;
  let enabled = false;
  let pending = false;
  let batchCounter = 0;
  const lastSent = new Map();
  let sendTimer = null;
  let autoSyncTriggered = false;
  let autoSyncTimer = null;

  const isHistory = () => /\/history\/?$/.test(location.pathname);

  const label = () => {
    if (status && loading) {
      status.textContent = `Carregando histórico: ${entries.size} registros…`;
    } else if (status && !enabled) {
      status.textContent = `${entries.size} registros capturados${fullyLoaded ? ' (completo)' : ''}`;
    }
    if (saveBtn) saveBtn.disabled = entries.size === 0;
    if (sendBtn) sendBtn.disabled = !atlasOrigin;
  };

  function maybeStartAutoSync() {
    if (autoSyncTriggered || !atlasOrigin || !isHistory()) return;
    autoSyncTriggered = true;
    clearTimeout(autoSyncTimer);
    autoSyncTimer = setTimeout(() => {
      if (!enabled && !loading && atlasOrigin && isHistory()) {
        if (status) status.textContent = 'Sincronização automática iniciada pelo Atlas…';
        void startSend();
      }
    }, 1800);
  }

  window.addEventListener('message', (event) => {
    if (
      event.source !== window.opener ||
      !isAllowedAtlasOrigin(event.origin) ||
      event.data?.protocol !== protocol
    ) {
      return;
    }
    if (event.data.type === 'hello') {
      atlasOrigin = event.origin;
      if (sendBtn) sendBtn.disabled = false;
      try {
        window.opener?.postMessage(
          { protocol, type: 'itamae_ready', count: entries.size },
          atlasOrigin,
        );
      } catch (_) {}
      if (event.data.autoSync || location.hash.includes('atlas-autosync')) {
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
    sendTimer = setTimeout(sendToAtlas, 900);
  }

  function sendToAtlas() {
    if (!enabled || loading || pending || !atlasOrigin || !window.opener || window.opener.closed) return;
    const rows = [];
    for (const [k, item] of entries) {
      const signature = JSON.stringify(item);
      if (lastSent.get(k) !== signature) {
        rows.push(item);
        if (rows.length === 400) break;
      }
    }
    if (!rows.length) {
      if (status) status.textContent = `Sincronização concluída (${entries.size} registros).`;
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
    if (!historyUrl.test(String(url))) return;
    try {
      const rows = Array.isArray(data?.data)
        ? data.data
        : Array.isArray(data?.data?.items)
          ? data.data.items
          : Array.isArray(data?.items)
            ? data.items
            : [];
      for (const item of rows) {
        const key = eventKey(item) || JSON.stringify(item);
        entries.set(key, item);
      }
      label();
      scheduleSend();
    } catch (e) {
      console.warn('[Itamae Atlas] Erro ao ler histórico', e);
    }
  }

  const nativeFetch = window.fetch;
  if (typeof nativeFetch === 'function') {
    window.fetch = function (...args) {
      const url = typeof args[0] === 'string' ? args[0] : args[0]?.url;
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
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__itamaeHistoryUrl = String(url);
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
    });
    el.addEventListener('click', click);
    return el;
  }

  function download() {
    if (!entries.size) {
      return alert('Nenhum registro capturado. Recarregue o histórico e role até o final antes de salvar.');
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

  async function autoLoad() {
    if (loading) {
      stopRequested = true;
      return false;
    }
    const resumeSync = enabled;
    enabled = false;
    fullyLoaded = false;
    loading = true;
    stopRequested = false;
    loadBtn.textContent = 'Parar';
    if (sendBtn) sendBtn.disabled = true;

    let stable = 0;
    let previousCount = -1;
    let previousHeight = -1;
    let completed = false;
    try {
      for (let n = 0; n < 300 && !stopRequested; n++) {
        window.scrollTo(0, document.documentElement.scrollHeight);
        await new Promise((resolve) => setTimeout(resolve, 1800));
        if (stopRequested) break;
        const height = document.documentElement.scrollHeight;
        if (entries.size === previousCount && height === previousHeight) stable++;
        else stable = 0;
        previousCount = entries.size;
        previousHeight = height;
        if (stable >= 4) {
          completed = true;
          break;
        }
      }
    } finally {
      loading = false;
      loadBtn.textContent = 'Carregar tudo';
      if (sendBtn) sendBtn.disabled = !atlasOrigin;
      window.scrollTo(0, 0);
    }

    if (stopRequested || !completed || !entries.size) {
      label();
      return false;
    }
    fullyLoaded = true;
    label();
    if (resumeSync) {
      enabled = true;
      scheduleSend();
    }
    return true;
  }

  async function startSend() {
    if (!atlasOrigin || !window.opener || window.opener.closed) {
      return alert('Abra o Crunchyroll pelo botão "Sincronizar Crunchyroll automaticamente" dentro do Manga Atlas.');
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
      gap: '8px',
      alignItems: 'center',
      boxShadow: '0 6px 24px #000b',
      font: '13px Arial,sans-serif',
      color: '#fff',
    });
    const heading = document.createElement('strong');
    heading.textContent = 'Itamae';
    status = document.createElement('span');
    loadBtn = button('Carregar tudo', autoLoad);
    saveBtn = button('Salvar JSON', download, '#2a3342');
    sendBtn = button('Enviar ao Atlas', startSend, '#0e9f94');
    sendBtn.disabled = !atlasOrigin;
    panel.append(heading, status, loadBtn, saveBtn, sendBtn);
    document.body.appendChild(panel);
    label();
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
