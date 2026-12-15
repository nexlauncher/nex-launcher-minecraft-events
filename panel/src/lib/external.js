'use strict';
/**
 * Servicios externos:
 *  · Mojang "hasJoined": verifica la identidad de un jugador premium sin que su
 *    token salga de su ordenador (el mismo método que usan los servidores de Minecraft).
 *  · Modrinth: convierte un enlace de mod en { nombre, url, sha1, tamaño } para la
 *    versión de Minecraft y el loader del evento.
 */
const crypto = require('crypto');
const { HttpError } = require('./validate');

const UA = 'NexServer/1.0 (event launcher admin panel)';
const get = (url, timeout = 15000) => fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(timeout) });

async function hasJoined(username, serverId) {
  const url = `https://sessionserver.mojang.com/session/minecraft/hasJoined?username=${encodeURIComponent(username)}&serverId=${encodeURIComponent(serverId)}`;
  const res = await get(url);
  if (res.status === 204) return null;
  if (!res.ok) throw new HttpError(502, `Mojang no respondió (HTTP ${res.status}). Inténtalo de nuevo.`);
  const p = await res.json();
  return p && p.id ? { id: p.id, name: p.name } : null;
}

const MODRINTH = 'https://api.modrinth.com/v2';

function fileInfo(project, version) {
  const f = (version.files || []).find(x => x.primary) || (version.files || [])[0];
  if (!f) throw new HttpError(404, 'Esa versión no tiene archivos descargables.');
  return {
    name: project?.title || version.name,
    url: f.url,
    file: f.filename,
    sha1: f.hashes?.sha1,
    size: f.size,
    source: 'modrinth',
    version: version.version_number
  };
}

/**
 * Acepta:
 *  · https://modrinth.com/mod/sodium                      → última versión compatible
 *  · https://modrinth.com/mod/sodium/version/mc1.21.1-…  → esa versión exacta
 *  · sodium                                               → slug directo
 *  · https://…/archivo.jar                                → se descarga y se calcula el SHA-1
 */
async function resolveMod(input, { minecraft, loader }) {
  const raw = String(input || '').trim();
  if (!raw) throw new HttpError(400, 'Pega un enlace de Modrinth o de un archivo .jar.');

  const m = raw.match(/^(?:https?:\/\/)?(?:www\.)?modrinth\.com\/(?:mod|plugin|datapack|resourcepack|shader|modpack)\/([\w.-]+)(?:\/version\/([\w.+-]+))?/i)
    || (/^[\w.-]{2,64}$/.test(raw) ? [raw, raw, null] : null);

  if (m) {
    const slug = m[1], version = m[2];
    const pres = await get(`${MODRINTH}/project/${encodeURIComponent(slug)}`);
    if (pres.status === 404) throw new HttpError(404, `No existe el proyecto «${slug}» en Modrinth.`);
    if (!pres.ok) throw new HttpError(502, `Modrinth no respondió (HTTP ${pres.status}).`);
    const project = await pres.json();
    if (version) {
      const vres = await get(`${MODRINTH}/project/${encodeURIComponent(slug)}/version/${encodeURIComponent(version)}`);
      if (!vres.ok) throw new HttpError(404, `No se encontró la versión «${version}».`);
      return fileInfo(project, await vres.json());
    }
    const q = new URLSearchParams({ game_versions: JSON.stringify([minecraft]) });
    if (loader && loader !== 'vanilla') q.set('loaders', JSON.stringify([loader]));
    const lres = await get(`${MODRINTH}/project/${encodeURIComponent(slug)}/version?${q}`);
    if (!lres.ok) throw new HttpError(502, `Modrinth no respondió (HTTP ${lres.status}).`);
    const versions = await lres.json();
    const pick = versions.find(v => v.version_type === 'release') || versions[0];
    if (!pick) throw new HttpError(404, `«${project.title}» no tiene versión para Minecraft ${minecraft}${loader !== 'vanilla' ? ` con ${loader}` : ''}.`);
    return fileInfo(project, pick);
  }

  if (!/^https:\/\/\S+\.(jar|zip)(\?\S*)?$/i.test(raw)) {
    throw new HttpError(400, 'Usa un enlace de Modrinth o una URL https que termine en .jar.');
  }
  const res = await get(raw, 120000);
  if (!res.ok) throw new HttpError(502, `No se pudo descargar el archivo (HTTP ${res.status}).`);
  const hash = crypto.createHash('sha1');
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > 200 * 1024 * 1024) throw new HttpError(413, 'El archivo supera los 200 MB.');
    hash.update(chunk);
  }
  const file = decodeURIComponent(new URL(raw).pathname.split('/').pop());
  return { name: file.replace(/\.(jar|zip)$/i, ''), url: raw, file, sha1: hash.digest('hex'), size, source: 'url' };
}

module.exports = { hasJoined, resolveMod };
