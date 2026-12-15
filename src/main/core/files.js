'use strict';
/**
 * Sincronización de archivos del evento (mods, configs, resource packs…).
 * Verifica cada archivo por SHA-1 y, en modo estricto, pone en cuarentena
 * los mods que no estén en el manifiesto (anti-trampas básico para eventos).
 */
const fsp = require('fs').promises;
const path = require('path');
const { downloadFile, isValidFile, pool } = require('./net');

function safeJoin(base, rel) {
  const target = path.resolve(base, rel);
  if (target !== base && !target.startsWith(base + path.sep)) {
    throw new Error(`Ruta no permitida en el manifiesto: ${rel}`);
  }
  return target;
}

/** Normaliza `mods` y `files` del manifiesto a una lista única de destinos. */
function collectEntries(manifest) {
  const entries = [];
  for (const m of manifest.mods || []) {
    const file = m.file || decodeURIComponent(new URL(m.url).pathname.split('/').pop());
    entries.push({ ...m, path: `mods/${file}`, label: m.name || file });
  }
  for (const f of manifest.files || []) entries.push({ ...f, label: f.name || f.path });
  return entries.filter(e => e.url && e.path);
}

async function syncFiles({ manifest, gameDir, strict = false, onProgress = () => {}, log = () => {} }) {
  const base = path.resolve(gameDir);
  const entries = collectEntries(manifest);
  await fsp.mkdir(path.join(base, 'mods'), { recursive: true });

  let completed = 0;
  const failures = [];
  await pool(entries, 6, async entry => {
    const dest = safeJoin(base, entry.path);
    try {
      if (await isValidFile(dest, { sha1: entry.sha1, size: entry.size })) {
        log(`✓ ${entry.label} verificado`);
      } else {
        log(`↓ Descargando ${entry.label}`);
        await downloadFile(entry.url, dest, { sha1: entry.sha1, size: entry.size });
      }
    } catch (err) {
      if (entry.required === false) log(`⚠ Opcional omitido: ${entry.label} — ${err.message}`);
      else failures.push(`${entry.label}: ${err.message}`);
    } finally {
      completed++;
      onProgress(completed / Math.max(entries.length, 1), entry.label);
    }
  });
  if (failures.length) throw new Error(`No se pudieron preparar ${failures.length} archivo(s):\n${failures.join('\n')}`);

  let quarantined = [];
  if (strict) {
    const allowed = new Set(entries.filter(e => e.path.startsWith('mods/')).map(e => path.basename(e.path).toLowerCase()));
    const modsDir = path.join(base, 'mods');
    const present = await fsp.readdir(modsDir).catch(() => []);
    quarantined = present.filter(f => /\.(jar|zip|disabled)$/i.test(f) && !allowed.has(f.toLowerCase()));
    if (quarantined.length) {
      const qDir = path.join(base, '.nex-quarantine', new Date().toISOString().replace(/[:.]/g, '-'));
      await fsp.mkdir(qDir, { recursive: true });
      for (const f of quarantined) {
        await fsp.rename(path.join(modsDir, f), path.join(qDir, f));
        log(`⛔ Mod no autorizado movido a cuarentena: ${f}`);
      }
    }
  }
  return { total: entries.length, quarantined };
}

module.exports = { syncFiles, collectEntries };
