'use strict';
/**
 * Gestor de Java: descarga el runtime oficial que Mojang publica para cada
 * versión de Minecraft (java-runtime-alpha/beta/gamma/delta/epsilon, jre-legacy)
 * y devuelve la ruta al ejecutable. Así el jugador no necesita instalar nada.
 */
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { fetchJson, downloadFile, isValidFile, pool, exists } = require('./net');

const RUNTIME_INDEX = 'https://piston-meta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json';
const VERSION_MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';

function platformKey() {
  const { platform, arch } = process;
  if (platform === 'win32') return arch === 'arm64' ? 'windows-arm64' : arch === 'ia32' ? 'windows-x86' : 'windows-x64';
  if (platform === 'darwin') return arch === 'arm64' ? 'mac-os-arm64' : 'mac-os';
  return arch === 'ia32' ? 'linux-i386' : 'linux';
}

function javaExecutable(runtimeDir) {
  if (process.platform === 'win32') return path.join(runtimeDir, 'bin', 'javaw.exe');
  if (process.platform === 'darwin') return path.join(runtimeDir, 'jre.bundle', 'Contents', 'Home', 'bin', 'java');
  return path.join(runtimeDir, 'bin', 'java');
}

/** Obtiene el JSON oficial de una versión (cacheado en disco para modo offline). */
async function getVersionJson(mcVersion, cacheDir) {
  const cacheFile = path.join(cacheDir, 'versions', mcVersion, `${mcVersion}.json`);
  try {
    const manifest = await fetchJson(VERSION_MANIFEST);
    const entry = manifest.versions.find(v => v.id === mcVersion);
    if (!entry) throw new Error(`La versión ${mcVersion} no existe en el manifiesto de Mojang`);
    const json = await fetchJson(entry.url);
    await fsp.mkdir(path.dirname(cacheFile), { recursive: true });
    await fsp.writeFile(cacheFile, JSON.stringify(json));
    return json;
  } catch (err) {
    if (await exists(cacheFile)) return JSON.parse(await fsp.readFile(cacheFile, 'utf8'));
    throw err;
  }
}

/**
 * Garantiza que el runtime indicado esté instalado.
 * @returns {Promise<{ javaPath: string, version: string, component: string }>}
 */
async function ensureRuntime(component, runtimesRoot, onProgress = () => {}) {
  const dir = path.join(runtimesRoot, component);
  const marker = path.join(dir, '.nex-runtime.json');
  const exe = javaExecutable(dir);

  let index;
  try {
    index = await fetchJson(RUNTIME_INDEX);
  } catch (err) {
    // Sin conexión: usar lo instalado si existe.
    if (await exists(exe)) {
      const info = JSON.parse(await fsp.readFile(marker, 'utf8').catch(() => '{}'));
      return { javaPath: exe, version: info.version || 'local', component };
    }
    throw new Error(`No se pudo obtener Java (${err.message})`);
  }

  const candidates = index[platformKey()]?.[component];
  if (!candidates || !candidates.length) throw new Error(`Mojang no publica ${component} para ${platformKey()}`);
  const { manifest: mf, version } = candidates[0];

  const installed = JSON.parse(await fsp.readFile(marker, 'utf8').catch(() => '{}'));
  if (installed.sha1 === mf.sha1 && await exists(exe)) {
    return { javaPath: exe, version: version.name, component };
  }

  const manifest = await fetchJson(mf.url);
  const entries = Object.entries(manifest.files);
  const files = entries.filter(([, f]) => f.type === 'file');
  const total = files.reduce((n, [, f]) => n + f.downloads.raw.size, 0);
  let done = 0;
  const report = delta => { done += delta; onProgress(Math.min(1, done / total), `Java ${version.name}`); };

  for (const [rel, f] of entries) {
    if (f.type === 'directory') await fsp.mkdir(path.join(dir, rel), { recursive: true });
  }

  await pool(files, 16, async ([rel, f]) => {
    const dest = path.join(dir, rel);
    const { url, sha1, size } = f.downloads.raw;
    if (await isValidFile(dest, { sha1, size })) return report(size);
    await downloadFile(url, dest, { sha1, size, onBytes: report });
    if (f.executable && process.platform !== 'win32') await fsp.chmod(dest, 0o755);
  });

  if (process.platform !== 'win32') {
    for (const [rel, f] of entries) {
      if (f.type !== 'link') continue;
      const linkPath = path.join(dir, rel);
      await fsp.rm(linkPath, { force: true });
      await fsp.symlink(f.target, linkPath).catch(() => {});
    }
  }

  await fsp.writeFile(marker, JSON.stringify({ sha1: mf.sha1, version: version.name, installedAt: new Date().toISOString() }));
  return { javaPath: exe, version: version.name, component };
}

/** Resuelve Java para una versión: ruta personalizada del usuario o runtime oficial. */
async function resolveJava({ mcVersion, customPath, dataDir, onProgress }) {
  if (customPath) {
    if (!(await exists(customPath))) throw new Error(`No se encontró Java en ${customPath}`);
    return { javaPath: customPath, version: 'personalizado', component: 'custom' };
  }
  const versionJson = await getVersionJson(mcVersion, path.join(dataDir, 'minecraft'));
  const component = versionJson.javaVersion?.component || 'jre-legacy';
  return ensureRuntime(component, path.join(dataDir, 'runtimes'), onProgress);
}

module.exports = { resolveJava, ensureRuntime, getVersionJson, platformKey, javaExecutable };
