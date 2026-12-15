'use strict';
/**
 * Instalación de mod loaders. Fabric y Quilt publican perfiles JSON compatibles
 * con el formato de versiones de Mojang, que minecraft-launcher-core consume
 * mediante `version.custom`.
 */
const fsp = require('fs').promises;
const path = require('path');
const { fetchJson, exists } = require('./net');

const LOADERS = {
  fabric: { meta: 'https://meta.fabricmc.net/v2', label: 'Fabric' },
  quilt: { meta: 'https://meta.quiltmc.org/v3', label: 'Quilt' }
};

async function resolveLoaderVersion(loader, mcVersion, wanted) {
  if (wanted && wanted !== 'latest') return wanted;
  const list = await fetchJson(`${LOADERS[loader].meta}/versions/loader/${encodeURIComponent(mcVersion)}`);
  if (!Array.isArray(list) || !list.length) throw new Error(`${LOADERS[loader].label} no soporta Minecraft ${mcVersion}`);
  const stable = list.find(e => e.loader.stable !== false && !/beta|pre/i.test(e.loader.version)) || list[0];
  return stable.loader.version;
}

/**
 * @returns {Promise<{ custom: string|null, label: string }>}
 */
async function installLoader({ loader = 'vanilla', loaderVersion = 'latest', mcVersion, root }) {
  if (!loader || loader === 'vanilla') return { custom: null, label: 'Vanilla' };
  const def = LOADERS[loader];
  if (!def) throw new Error(`Loader no soportado: ${loader}`);

  const versionsDir = path.join(root, 'versions');
  try {
    const version = await resolveLoaderVersion(loader, mcVersion, loaderVersion);
    const profile = await fetchJson(`${def.meta}/versions/loader/${encodeURIComponent(mcVersion)}/${encodeURIComponent(version)}/profile/json`);
    const dir = path.join(versionsDir, profile.id);
    await fsp.mkdir(dir, { recursive: true });
    await fsp.writeFile(path.join(dir, `${profile.id}.json`), JSON.stringify(profile, null, 2));
    return { custom: profile.id, label: `${def.label} ${version}` };
  } catch (err) {
    // Modo offline: reutilizar un perfil ya instalado.
    const prefix = `${loader}-loader-`;
    const dirs = await fsp.readdir(versionsDir).catch(() => []);
    const match = dirs.find(d => d.startsWith(prefix) && d.endsWith(`-${mcVersion}`) &&
      (loaderVersion === 'latest' || d.includes(loaderVersion)));
    if (match && await exists(path.join(versionsDir, match, `${match}.json`))) {
      return { custom: match, label: `${def.label} (caché)` };
    }
    throw err;
  }
}

module.exports = { installLoader, LOADERS };
