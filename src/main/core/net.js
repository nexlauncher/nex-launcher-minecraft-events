'use strict';
/**
 * Utilidades de red y archivos: descargas con reintentos, verificación SHA-1,
 * JSON con timeout y un pool de concurrencia.
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { Readable, Transform } = require('stream');
const { pipeline } = require('stream/promises');

const USER_AGENT = 'NexLauncher/1.0 (+event-launcher)';

async function fetchWithTimeout(url, { timeout = 20000, headers = {} } = {}) {
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, ...headers },
    signal: AbortSignal.timeout(timeout),
    redirect: 'follow'
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} al solicitar ${url}`);
  return res;
}

async function fetchJson(url, opts) {
  const res = await fetchWithTimeout(url, opts);
  return res.json();
}

async function sha1File(file) {
  const hash = crypto.createHash('sha1');
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest('hex');
}

async function exists(file) {
  try { await fsp.access(file); return true; } catch { return false; }
}

/** Devuelve true si el archivo existe y coincide con el hash (o el tamaño si no hay hash). */
async function isValidFile(file, { sha1, size } = {}) {
  try {
    const stat = await fsp.stat(file);
    if (!stat.isFile()) return false;
    if (size != null && stat.size !== size) return false;
    if (sha1) return (await sha1File(file)) === sha1.toLowerCase();
    return true;
  } catch {
    return false;
  }
}

/**
 * Descarga un archivo de forma atómica (.part → rename) verificando SHA-1.
 * onBytes(delta) se invoca con cada bloque recibido para progreso agregado.
 */
async function downloadFile(url, dest, { sha1, size, retries = 3, onBytes, timeout = 60000 } = {}) {
  await fsp.mkdir(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.part`;
  let lastErr;
  for (let attempt = 1; attempt <= retries; attempt++) {
    let received = 0;
    try {
      const res = await fetchWithTimeout(url, { timeout });
      if (!res.body) throw new Error('Respuesta vacía');
      const hash = crypto.createHash('sha1');
      const meter = new Transform({
        transform(chunk, _enc, cb) {
          received += chunk.length;
          hash.update(chunk);
          if (onBytes) onBytes(chunk.length);
          cb(null, chunk);
        }
      });
      await pipeline(Readable.fromWeb(res.body), meter, fs.createWriteStream(tmp));
      const digest = hash.digest('hex');
      if (sha1 && digest !== sha1.toLowerCase()) {
        throw new Error(`Hash inválido para ${path.basename(dest)} (esperado ${sha1}, obtenido ${digest})`);
      }
      if (size != null && received !== size) {
        throw new Error(`Tamaño inválido para ${path.basename(dest)}`);
      }
      await fsp.rename(tmp, dest);
      return dest;
    } catch (err) {
      lastErr = err;
      if (onBytes && received) onBytes(-received); // revertir progreso del intento fallido
      await fsp.rm(tmp, { force: true });
      if (attempt < retries) await new Promise(r => setTimeout(r, 600 * attempt));
    }
  }
  throw lastErr;
}

/** Ejecuta worker(item) sobre items con un límite de concurrencia. */
async function pool(items, limit, worker) {
  const results = new Array(items.length);
  let index = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const i = index++;
      results[i] = await worker(items[i], i);
    }
  });
  await Promise.all(runners);
  return results;
}

/** POST JSON; los errores del servidor ({ error }) se convierten en Error legibles. */
async function postJson(url, body, { timeout = 20000, headers = {} } = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'User-Agent': USER_AGENT, 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout)
  });
  let data = null;
  try { data = await res.json(); } catch { /* sin cuerpo */ }
  if (!res.ok) {
    const err = new Error(data?.error || `El servidor respondió con un error (HTTP ${res.status}).`);
    err.status = res.status;
    throw err;
  }
  return data;
}

module.exports = { USER_AGENT, postJson, fetchWithTimeout, fetchJson, sha1File, exists, isValidFile, downloadFile, pool };
