'use strict';
/**
 * Gestor de skins.
 *  · Cuentas Microsoft: cambia la skin y la capa de verdad mediante la API
 *    oficial de Minecraft Services (se ve en todos los servidores).
 *  · Búsqueda por nombre: obtiene la skin pública de cualquier jugador premium.
 *  · Biblioteca local: guarda skins para reutilizarlas con un clic.
 * Toda la red pasa por el proceso principal y la interfaz recibe data URLs,
 * así no hay problemas de CORS ni de CSP en el visor 3D.
 */
const fsp = require('fs').promises;
const path = require('path');
const crypto = require('crypto');
const { USER_AGENT } = require('./net');

const PROFILE_API = 'https://api.minecraftservices.com/minecraft/profile';
const MAX_SKIN_BYTES = 256 * 1024;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Valida que un PNG sea una skin de Minecraft (64×64 o 64×32 heredada). */
function validateSkin(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 33) throw new Error('El archivo está vacío o dañado.');
  if (buf.length > MAX_SKIN_BYTES) throw new Error('La skin pesa demasiado (máximo 256 KB).');
  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE) || buf.toString('ascii', 12, 16) !== 'IHDR') {
    throw new Error('El archivo no es una imagen PNG.');
  }
  const width = buf.readUInt32BE(16), height = buf.readUInt32BE(20);
  if (width !== 64 || (height !== 64 && height !== 32)) {
    throw new Error(`Una skin debe medir 64×64 píxeles (o 64×32 en formato antiguo). Esta mide ${width}×${height}.`);
  }
  return { width, height, legacy: height === 32 };
}

const toDataUrl = buf => `data:image/png;base64,${buf.toString('base64')}`;
function fromDataUrl(dataUrl) {
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) throw new Error('Formato de imagen no válido.');
  return Buffer.from(m[1], 'base64');
}

async function request(url, { method = 'GET', token, json, body, timeout = 15000 } = {}) {
  const headers = { 'User-Agent': USER_AGENT };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (json) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
  const res = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(timeout) });
  return res;
}

async function explain(res, action) {
  let detail = '';
  try { const j = await res.json(); detail = j.errorMessage || j.error || j.message || ''; } catch { /* sin cuerpo */ }
  if (res.status === 401) return new Error('La sesión de Microsoft caducó. Vuelve a iniciar sesión.');
  if (res.status === 429) return new Error('Demasiados cambios seguidos. Espera un minuto y vuelve a intentarlo.');
  if (res.status === 400) return new Error(`Minecraft rechazó la skin${detail ? `: ${detail}` : '.'}`);
  return new Error(`No se pudo ${action} (HTTP ${res.status}${detail ? ` · ${detail}` : ''}).`);
}

/** Descarga una textura de textures.minecraft.net y la devuelve como data URL. */
async function fetchTexture(url) {
  const safe = String(url).replace(/^http:\/\//, 'https://');
  if (!/^https:\/\/textures\.minecraft\.net\/texture\/[0-9a-f]+$/i.test(safe)) throw new Error('URL de textura no válida.');
  const res = await request(safe);
  if (!res.ok) throw new Error(`No se pudo descargar la textura (HTTP ${res.status}).`);
  const buf = Buffer.from(await res.arrayBuffer());
  return { dataUrl: toDataUrl(buf), buffer: buf, url: safe };
}

class SkinManager {
  constructor(dataDir, accounts) {
    this.accounts = accounts;
    this.dir = path.join(dataDir, 'skins');
    this.indexFile = path.join(this.dir, 'library.json');
  }

  async _token(account) {
    const mc = await this.accounts.minecraft(account);
    return mc.mcToken;
  }

  _shapeProfile(p) {
    const skin = (p.skins || []).find(s => s.state === 'ACTIVE') || null;
    return {
      id: p.id,
      name: p.name,
      skin: skin ? { url: skin.url, variant: String(skin.variant || 'CLASSIC').toLowerCase() === 'slim' ? 'slim' : 'classic' } : null,
      capes: (p.capes || []).map(c => ({ id: c.id, alias: c.alias || 'Capa', url: c.url, active: c.state === 'ACTIVE' }))
    };
  }

  /** Perfil actual de la cuenta (skin activa + capas) con texturas incrustadas. */
  async profile(account) {
    const token = await this._token(account);
    const res = await request(PROFILE_API, { token });
    if (!res.ok) throw await explain(res, 'leer tu perfil');
    const profile = this._shapeProfile(await res.json());
    if (profile.skin) profile.skin.dataUrl = (await fetchTexture(profile.skin.url).catch(() => ({}))).dataUrl || null;
    await Promise.all(profile.capes.map(async c => { c.dataUrl = (await fetchTexture(c.url).catch(() => ({}))).dataUrl || null; }));
    return profile;
  }

  /** Busca la skin pública de un jugador por su nombre. */
  async lookup(name) {
    const clean = String(name || '').trim();
    if (!/^[A-Za-z0-9_]{2,16}$/.test(clean)) throw new Error('Escribe un nombre de Minecraft válido (2–16 letras, números o _).');

    let res = await request(`https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(clean)}`).catch(() => null);
    if (!res || (!res.ok && res.status !== 404 && res.status !== 204)) {
      res = await request(`https://api.minecraftservices.com/minecraft/profile/lookup/name/${encodeURIComponent(clean)}`);
    }
    if (res.status === 404 || res.status === 204) throw new Error(`No existe ningún jugador premium llamado «${clean}».`);
    if (!res.ok) throw new Error(`No se pudo buscar al jugador (HTTP ${res.status}).`);
    const { id, name: realName } = await res.json();

    const sres = await request(`https://sessionserver.mojang.com/session/minecraft/profile/${id}`);
    if (!sres.ok) throw new Error(`No se pudo obtener la skin de ${realName} (HTTP ${sres.status}).`);
    const session = await sres.json();
    const prop = (session.properties || []).find(p => p.name === 'textures');
    const textures = prop ? JSON.parse(Buffer.from(prop.value, 'base64').toString('utf8')).textures || {} : {};
    if (!textures.SKIN) throw new Error(`${realName} usa la skin por defecto de Minecraft.`);
    const skin = await fetchTexture(textures.SKIN.url);
    const cape = textures.CAPE ? await fetchTexture(textures.CAPE.url).catch(() => null) : null;
    return {
      name: realName,
      uuid: id,
      variant: textures.SKIN.metadata?.model === 'slim' ? 'slim' : 'classic',
      dataUrl: skin.dataUrl,
      capeDataUrl: cape?.dataUrl || null
    };
  }

  /** Lee y valida un archivo de skin del disco. */
  async readFile(file) {
    const buf = await fsp.readFile(file);
    const info = validateSkin(buf);
    return { dataUrl: toDataUrl(buf), name: path.basename(file, path.extname(file)).slice(0, 32), ...info };
  }

  validate(dataUrl) {
    return validateSkin(fromDataUrl(dataUrl));
  }

  /** Sube la skin a la cuenta Microsoft (cambio real y global). */
  async apply(account, { dataUrl, variant }) {
    const buf = fromDataUrl(dataUrl);
    validateSkin(buf);
    const token = await this._token(account);
    const form = new FormData();
    form.append('variant', variant === 'slim' ? 'slim' : 'classic');
    form.append('file', new Blob([buf], { type: 'image/png' }), 'skin.png');
    const res = await request(`${PROFILE_API}/skins`, { method: 'POST', token, body: form, timeout: 30000 });
    if (!res.ok) throw await explain(res, 'cambiar la skin');
    return this._shapeProfile(await res.json().catch(() => ({})));
  }

  /** Vuelve a la skin por defecto (Steve/Alex…). */
  async reset(account) {
    const token = await this._token(account);
    const res = await request(`${PROFILE_API}/skins/active`, { method: 'DELETE', token });
    if (!res.ok) throw await explain(res, 'restablecer la skin');
    return true;
  }

  /** Activa una capa propia o la oculta (capeId = null). */
  async setCape(account, capeId) {
    const token = await this._token(account);
    const res = capeId
      ? await request(`${PROFILE_API}/capes/active`, { method: 'PUT', token, json: { capeId } })
      : await request(`${PROFILE_API}/capes/active`, { method: 'DELETE', token });
    if (!res.ok) throw await explain(res, capeId ? 'cambiar la capa' : 'ocultar la capa');
    return true;
  }

  /* ───────── Biblioteca local ───────── */
  async _readIndex() {
    try { return JSON.parse(await fsp.readFile(this.indexFile, 'utf8')); } catch { return []; }
  }

  async library() {
    const index = await this._readIndex();
    const out = [];
    for (const item of index) {
      try {
        const buf = await fsp.readFile(path.join(this.dir, `${item.id}.png`));
        out.push({ ...item, dataUrl: toDataUrl(buf) });
      } catch { /* archivo perdido */ }
    }
    return out;
  }

  async save({ name, dataUrl, variant, source }) {
    const buf = fromDataUrl(dataUrl);
    validateSkin(buf);
    await fsp.mkdir(this.dir, { recursive: true });
    const hash = crypto.createHash('sha1').update(buf).digest('hex');
    const index = await this._readIndex();
    const existing = index.find(i => i.hash === hash);
    if (existing) return { ...existing, duplicate: true };
    const item = {
      id: crypto.randomUUID(), hash,
      name: String(name || 'Skin').replace(/[^\p{L}\p{N} _.-]/gu, '').slice(0, 32) || 'Skin',
      variant: variant === 'slim' ? 'slim' : 'classic',
      source: source || 'archivo',
      savedAt: Date.now()
    };
    await fsp.writeFile(path.join(this.dir, `${item.id}.png`), buf);
    index.unshift(item);
    await fsp.writeFile(this.indexFile, JSON.stringify(index, null, 2));
    return item;
  }

  async remove(id) {
    const index = await this._readIndex();
    const next = index.filter(i => i.id !== id);
    await fsp.rm(path.join(this.dir, `${String(id).replace(/[^a-z0-9-]/gi, '')}.png`), { force: true });
    await fsp.writeFile(this.indexFile, JSON.stringify(next, null, 2));
    return true;
  }
}

module.exports = { SkinManager, validateSkin };
