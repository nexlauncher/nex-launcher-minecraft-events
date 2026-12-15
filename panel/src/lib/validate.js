'use strict';
/** Validación y limpieza de los eventos que llegan desde el panel. */

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const str = (v, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const bool = v => v === true;
const https = v => {
  const s = str(v, 500);
  if (!s) return null;
  if (!/^https:\/\/[^\s"'<>()\\`]+$/i.test(s)) throw new HttpError(400, `La URL debe empezar por https:// (${s.slice(0, 60)})`);
  return s;
};
const isoOrNull = (v, label) => {
  const s = str(v, 40);
  if (!s) return null;
  const t = Date.parse(s);
  if (Number.isNaN(t)) throw new HttpError(400, `Fecha no válida en ${label}`);
  return new Date(t).toISOString();
};
const hex = (v, fallback) => (/^#[0-9a-f]{6}$/i.test(str(v, 7)) ? str(v, 7).toLowerCase() : fallback);
const list = (v, max = 100) => (Array.isArray(v) ? v.slice(0, max) : []);

const VISIBILITY = ['draft', 'private', 'public'];
const LOADERS = ['vanilla', 'fabric', 'quilt'];

function sanitizeEvent(input, { id: forcedId } = {}) {
  const i = input || {};
  const e = i.event || {};
  const id = forcedId || str(i.id, 48).toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{1,47}$/.test(id)) {
    throw new HttpError(400, 'El identificador solo puede tener minúsculas, números y guiones (2-48 caracteres).');
  }
  const name = str(e.name, 60);
  if (!name) throw new HttpError(400, 'El evento necesita un nombre.');

  const host = str(i.server?.host, 253);
  if (host && !/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/i.test(host)) throw new HttpError(400, 'La dirección del servidor no es válida.');
  const port = Number(i.server?.port) || 25565;
  if (port < 1 || port > 65535) throw new HttpError(400, 'El puerto debe estar entre 1 y 65535.');

  const mc = str(i.game?.minecraft, 32) || '1.21.1';
  if (!/^[\w.-]+$/.test(mc)) throw new HttpError(400, 'Versión de Minecraft no válida.');
  const loader = LOADERS.includes(i.game?.loader) ? i.game.loader : 'vanilla';
  const ram = n => Math.min(65536, Math.max(1024, Math.round(Number(n) || 0)));

  const mods = list(i.mods, 300).map((m, n) => {
    const url = https(m.url);
    if (!url) throw new HttpError(400, `El mod nº ${n + 1} no tiene URL.`);
    const sha1 = str(m.sha1, 40).toLowerCase();
    if (sha1 && !/^[0-9a-f]{40}$/.test(sha1)) throw new HttpError(400, `SHA-1 no válido en «${str(m.name, 60) || url}».`);
    const file = str(m.file, 120);
    if (file && !/^[\w.+() -]+\.(jar|zip)$/i.test(file)) throw new HttpError(400, `Nombre de archivo no válido: ${file}`);
    return {
      name: str(m.name, 80) || file || 'Mod', url, ...(sha1 ? { sha1 } : {}), ...(file ? { file } : {}),
      ...(Number(m.size) > 0 ? { size: Math.round(Number(m.size)) } : {}),
      ...(m.required === false ? { required: false } : {}),
      ...(str(m.source, 40) ? { source: str(m.source, 40) } : {})
    };
  });

  return {
    id,
    visibility: VISIBILITY.includes(i.visibility) ? i.visibility : 'draft',
    revision: Math.max(1, Math.round(Number(i.revision) || 1)),
    category: str(i.category, 24) || 'Evento',
    featured: bool(i.featured),
    event: {
      name,
      edition: str(e.edition, 80),
      tagline: str(e.tagline, 160),
      description: str(e.description, 1200),
      startsAt: isoOrNull(e.startsAt, 'inicio'),
      endsAt: isoOrNull(e.endsAt, 'fin'),
      banner: https(e.banner),
      icon: https(e.icon),
      accent: hex(e.accent, '#9d34ef'),
      accent2: hex(e.accent2, '#e05cff'),
      organizer: str(e.organizer, 60)
    },
    server: { name: str(i.server?.name, 60) || name, host, port, autoJoin: i.server?.autoJoin !== false },
    game: {
      minecraft: mc,
      loader,
      loaderVersion: str(i.game?.loaderVersion, 32) || 'latest',
      recommendedRam: ram(i.game?.recommendedRam || 4096),
      minRam: ram(i.game?.minRam || 2048),
      strictMods: i.game?.strictMods !== false,
      jvmArgs: str(i.game?.jvmArgs, 400)
    },
    auth: { microsoft: i.auth?.microsoft !== false, offline: bool(i.auth?.offline) },
    rules: { required: i.rules?.required !== false, items: list(i.rules?.items, 50).map(r => str(r, 400)).filter(Boolean) },
    mods,
    files: [],
    schedule: list(i.schedule, 60).map(s => ({ time: isoOrNull(s.time, 'cronograma') || '', title: str(s.title, 80), detail: str(s.detail, 200) })).filter(s => s.title),
    prizes: list(i.prizes, 20).map(p => ({ place: str(p.place, 12), title: str(p.title, 60), reward: str(p.reward, 80) })).filter(p => p.place || p.title),
    news: list(i.news, 50).map(n => ({ tag: str(n.tag, 24), title: str(n.title, 120), date: str(n.date, 10), body: str(n.body, 800), image: https(n.image) || undefined })).filter(n => n.title),
    links: Object.fromEntries(['discord', 'web', 'stream'].map(k => [k, https(i.links?.[k])]).filter(([, v]) => v)),
    maintenance: { active: bool(i.maintenance?.active), message: str(i.maintenance?.message, 160) }
  };
}

/** Versión pública (lo que reciben los launchers). */
function publicEvent(ev) {
  const { visibility, createdAt, updatedAt, ...rest } = ev;
  return rest;
}

module.exports = { HttpError, sanitizeEvent, publicEvent, str, https };
