'use strict';
/**
 * Hub de eventos.
 *
 * El manifiesto raíz (manifestUrl en config/launcher.json) puede ser:
 *   · un único evento  → { id, event, server, game, … }
 *   · un hub           → { hub: { name, announcement }, events: [ evento | { manifestUrl } ] }
 *
 * Además, el jugador puede unirse a eventos privados con un código: el launcher
 * descarga `privateEventUrl` sustituyendo {code}. Todo se cachea para funcionar
 * sin conexión; en último caso se usa config/event.json, que viene empaquetado.
 */
const fsp = require('fs').promises;
const path = require('path');
const { fetchJson, postJson, USER_AGENT } = require('./net');
const { encrypt, decrypt } = require('./accounts');

const CONFIG_DIR = path.join(__dirname, '..', '..', 'config');
const HEX = /^#[0-9a-f]{6}$/i;
const httpsOrNull = u => (typeof u === 'string' && /^https:\/\/[^\s"'<>()\\`]+$/i.test(u) ? u : null);

function normalize(raw, extra = {}) {
  const m = raw || {};
  const event = m.event || {};
  return {
    schema: m.schema || 1,
    id: String(m.id || event.id || 'nex-event').replace(/[^a-z0-9_-]/gi, '-').toLowerCase(),
    revision: m.revision || 1,
    category: m.category || event.category || 'Evento',
    featured: m.featured === true,
    private: extra.private === true,
    code: extra.code || null,
    event: {
      name: event.name || 'Evento Nex',
      edition: event.edition || '',
      tagline: event.tagline || '',
      description: event.description || '',
      startsAt: event.startsAt || null,
      endsAt: event.endsAt || null,
      banner: httpsOrNull(event.banner),
      icon: httpsOrNull(event.icon),
      accent: HEX.test(event.accent || '') ? event.accent : '#9d34ef',
      accent2: HEX.test(event.accent2 || '') ? event.accent2 : '#e05cff',
      organizer: event.organizer || ''
    },
    server: {
      name: m.server?.name || 'Servidor del evento',
      host: m.server?.host || '',
      port: Number(m.server?.port) || 25565,
      autoJoin: m.server?.autoJoin !== false
    },
    game: {
      minecraft: m.game?.minecraft || '1.21.1',
      loader: (m.game?.loader || 'vanilla').toLowerCase(),
      loaderVersion: m.game?.loaderVersion || 'latest',
      recommendedRam: Number(m.game?.recommendedRam) || 4096,
      minRam: Number(m.game?.minRam) || 2048,
      strictMods: m.game?.strictMods !== false,
      jvmArgs: m.game?.jvmArgs || ''
    },
    auth: {
      microsoft: m.auth?.microsoft !== false,
      offline: m.auth?.offline === true
    },
    rules: { required: m.rules?.required !== false, items: m.rules?.items || [] },
    mods: Array.isArray(m.mods) ? m.mods : [],
    files: Array.isArray(m.files) ? m.files : [],
    news: Array.isArray(m.news) ? m.news : [],
    schedule: Array.isArray(m.schedule) ? m.schedule : [],
    prizes: Array.isArray(m.prizes) ? m.prizes : [],
    links: m.links || {},
    maintenance: m.maintenance || null
  };
}

async function readJson(file) {
  return JSON.parse(await fsp.readFile(file, 'utf8'));
}

async function loadLauncherConfig() {
  try { return await readJson(path.join(CONFIG_DIR, 'launcher.json')); } catch { return {}; }
}

/**
 * URL del Nex Server. Por seguridad solo se acepta HTTPS
 * (http únicamente para localhost, al hacer pruebas).
 */
function apiBase(config) {
  const raw = String(process.env.NEX_API_URL || config.apiUrl || '').trim().replace(/\/+$/, '');
  if (!raw) return null;
  let u;
  try { u = new URL(raw); } catch { throw new Error('apiUrl no es una URL válida.'); }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) throw new Error('apiUrl debe usar https://');
  return raw;
}

class EventSource {
  /**
   * @param identify  async (challenge) => identidad del jugador para canjear códigos
   *                  (la aporta main.js: verificación Microsoft o id de dispositivo)
   */
  constructor(userData, store, { identify } = {}) {
    this.cacheFile = path.join(userData, 'event-cache.json');
    this.store = store;
    this.cache = null;
    this.identify = identify;
    this.stream = null;
  }

  /* ───────── Modo servidor (Nex Server) ───────── */
  _tickets() { return this.store.get('privateTickets') || []; }

  async _loadFromApi(api) {
    let root, source = 'remote', warning = null;
    try {
      const r = await this.fetchCached(`${api}/api/v1/hub`);
      root = r.raw;
      if (!r.fresh) { source = 'cache'; warning = r.error.message; }
    } catch (err) {
      root = await readJson(path.join(CONFIG_DIR, 'event.json'));
      source = 'local'; warning = err.message;
    }
    const events = [];
    const seen = new Set();
    const push = ev => { if (!seen.has(ev.id)) { seen.add(ev.id); events.push(ev); } };
    (Array.isArray(root.events) ? root.events : [root]).forEach(raw => push(normalize(raw)));

    // Eventos privados: el servidor comprueba cada ticket (firmado y ligado a esta persona).
    const stored = this._tickets();
    const revoked = [];
    if (stored.length && source === 'remote') {
      try {
        const plain = stored.map(t => decrypt(t.ticket));
        const res = await postJson(`${api}/api/v1/private`, { tickets: plain });
        const valid = new Map(res.events.map(e => [e.ticket, e.event]));
        const keep = [];
        stored.forEach((t, i) => {
          const ev = valid.get(plain[i]);
          if (ev) { keep.push({ ...t, raw: ev }); push(normalize(ev, { private: true, code: t.code })); }
          else {
            const bad = res.invalid.find(x => x.ticket === plain[i]);
            revoked.push({ name: bad?.eventName || t.name || 'Evento privado', reason: bad?.reason || 'gone' });
          }
        });
        this.store.set('privateTickets', keep.map(({ raw, ...t }) => ({ ...t, name: raw.event?.name || t.name, cachedRaw: raw })));
      } catch {
        stored.forEach(t => t.cachedRaw && push(normalize(t.cachedRaw, { private: true, code: t.code })));
      }
    } else {
      // Sin conexión: mostrar la última copia conocida de los privados.
      stored.forEach(t => t.cachedRaw && push(normalize(t.cachedRaw, { private: true, code: t.code })));
    }
    if (!events.length) throw new Error('El servidor no tiene eventos publicados.');
    return {
      events,
      hub: { name: root.hub?.name || 'Nex Launcher', announcement: root.hub?.announcement || '' },
      source, warning, revoked, privateEnabled: true, live: !!this.stream
    };
  }

  async _joinApi(api, code) {
    const clean = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (clean.length !== 12) throw new Error('El código tiene 12 caracteres: XXXX-XXXX-XXXX.');
    const formatted = `${clean.slice(0, 4)}-${clean.slice(4, 8)}-${clean.slice(8)}`;
    const challenge = await postJson(`${api}/api/v1/redeem/challenge`, {});
    const identity = await this.identify(challenge);
    const r = await postJson(`${api}/api/v1/redeem`, { code: formatted, identity });
    const list = this._tickets().filter(t => t.eventId !== r.event.id);
    list.push({ ticket: encrypt(r.ticket), eventId: r.event.id, code: formatted, name: r.event.event?.name, cachedRaw: r.event, joinedAt: Date.now() });
    this.store.set('privateTickets', list);
    return normalize(r.event, { private: true, code: formatted });
  }

  /**
   * Conexión permanente con el servidor (Server-Sent Events): en cuanto el
   * organizador publica algo, se llama a onChange y el launcher se actualiza solo.
   */
  async startLive(onChange) {
    const config = await loadLauncherConfig();
    const api = apiBase(config);
    if (!api || this.stream) return;
    this.stream = { stopped: false };
    let delay = 2000, lastRevision = null;
    const run = async () => {
      while (!this.stream.stopped) {
        try {
          const res = await fetch(`${api}/api/v1/stream`, { headers: { Accept: 'text/event-stream', 'User-Agent': USER_AGENT } });
          if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
          delay = 2000;
          const decoder = new TextDecoder();
          let buf = '';
          for await (const chunk of res.body) {
            buf += decoder.decode(chunk, { stream: true });
            let i;
            while ((i = buf.indexOf('\n\n')) >= 0) {
              const block = buf.slice(0, i); buf = buf.slice(i + 2);
              const data = block.split('\n').find(l => l.startsWith('data:'));
              if (!data) continue;
              let rev;
              try { rev = JSON.parse(data.slice(5)).revision; } catch { continue; }
              // El primer mensaje tras (re)conectar solo informa: se recarga si cambió algo mientras tanto.
              if (lastRevision !== null && rev !== lastRevision) onChange(rev);
              lastRevision = rev;
            }
            if (this.stream.stopped) break;
          }
        } catch { /* reconexión */ }
        if (this.stream.stopped) break;
        await new Promise(r => setTimeout(r, delay));
        delay = Math.min(delay * 2, 30000);
      }
    };
    run();
  }

  stopLive() { if (this.stream) this.stream.stopped = true; this.stream = null; }

  async readCache() {
    if (!this.cache) this.cache = await readJson(this.cacheFile).catch(() => ({ root: null, urls: {} }));
    return this.cache;
  }

  async writeCache() {
    await fsp.writeFile(this.cacheFile, JSON.stringify(this.cache)).catch(() => {});
  }

  /** Descarga una URL con respaldo en caché. */
  async fetchCached(url) {
    const cache = await this.readCache();
    try {
      const raw = await fetchJson(url, { timeout: 10000, headers: { 'Cache-Control': 'no-cache' } });
      cache.urls[url] = raw;
      return { raw, fresh: true };
    } catch (err) {
      if (cache.urls[url]) return { raw: cache.urls[url], fresh: false, error: err };
      throw err;
    }
  }

  async load() {
    const config = await loadLauncherConfig();
    const api = apiBase(config);
    if (api) return this._loadFromApi(api);
    const cache = await this.readCache();
    const rootUrl = process.env.NEX_MANIFEST_URL || config.manifestUrl;
    let root = null, source = 'local', warning = null;

    if (rootUrl) {
      try {
        const r = await this.fetchCached(rootUrl);
        root = r.raw;
        source = r.fresh ? 'remote' : 'cache';
        if (!r.fresh) warning = r.error.message;
      } catch (err) { warning = err.message; }
    }
    if (!root) root = await readJson(path.join(CONFIG_DIR, 'event.json'));

    const entries = Array.isArray(root.events) ? root.events : [root];
    const resolved = await Promise.all(entries.map(async e => {
      if (!e.manifestUrl) return e;
      try { return { ...(await this.fetchCached(e.manifestUrl)).raw, featured: e.featured }; } catch { return null; }
    }));

    const events = [];
    const seen = new Set();
    const push = ev => { if (!seen.has(ev.id)) { seen.add(ev.id); events.push(ev); } };
    resolved.filter(Boolean).forEach(raw => push(normalize(raw)));

    for (const p of this.store.get('privateEvents') || []) {
      try {
        const { raw } = await this.fetchCached(p.url);
        push(normalize(raw, { private: true, code: p.code }));
      } catch { /* evento privado no disponible */ }
    }

    cache.root = root;
    await this.writeCache();
    if (!events.length) throw new Error('El manifiesto no contiene eventos.');

    return {
      events,
      hub: { name: root.hub?.name || 'Nex Launcher', announcement: root.hub?.announcement || '' },
      source,
      warning,
      privateEnabled: Boolean(process.env.NEX_PRIVATE_URL || config.privateEventUrl)
    };
  }

  /** Resuelve un código privado. Devuelve el evento normalizado y lo recuerda. */
  async join(code) {
    const config = await loadLauncherConfig();
    const api = apiBase(config);
    if (api) return this._joinApi(api, code);
    const template = process.env.NEX_PRIVATE_URL || config.privateEventUrl;
    if (!template) throw new Error('Este launcher no tiene eventos privados configurados.');
    const clean = String(code || '').trim().toUpperCase();
    if (!/^[A-Z0-9_-]{3,40}$/.test(clean)) throw new Error('El código solo puede contener letras, números, - y _.');
    const url = template.replace('{code}', encodeURIComponent(clean));
    let raw;
    try {
      raw = await fetchJson(url, { timeout: 10000 });
    } catch (err) {
      throw new Error(/HTTP 40[34]/.test(err.message) ? 'Código no válido o caducado.' : `No se pudo comprobar el código (${err.message}).`);
    }
    const ev = normalize(raw, { private: true, code: clean });
    const cache = await this.readCache();
    cache.urls[url] = raw;
    await this.writeCache();
    const list = (this.store.get('privateEvents') || []).filter(p => p.code !== clean);
    list.push({ code: clean, url, joinedAt: Date.now() });
    this.store.set('privateEvents', list);
    return ev;
  }

  leave(code) {
    this.store.set('privateEvents', (this.store.get('privateEvents') || []).filter(p => p.code !== code));
    this.store.set('privateTickets', this._tickets().filter(t => t.code !== code));
  }
}

module.exports = { EventSource, loadLauncherConfig, normalize };
