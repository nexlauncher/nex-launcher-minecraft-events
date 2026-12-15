'use strict';
/**
 * Actualizaciones automáticas (electron-updater).
 *
 * Origen de las actualizaciones, por orden:
 *   1. "updates" en config/launcher.json → { "provider": "github", "owner": "…", "repo": "…" }
 *                                          o { "provider": "generic", "url": "https://…" }
 *   2. La configuración de publicación incluida al compilar (GitHub Actions la añade sola).
 *
 * La actualización se descarga en segundo plano, se verifica (SHA-512) y se instala
 * al cerrar el launcher, o al momento si el jugador pulsa «Reiniciar y actualizar».
 * Nunca se instala mientras Minecraft está abierto.
 */
const { app } = require('electron');

const FOUR_HOURS = 4 * 60 * 60 * 1000;

function createUpdater({ config, send, log, isGameRunning }) {
  const state = { status: 'idle', version: null, percent: 0, error: null, current: app.getVersion() };
  const emit = patch => { Object.assign(state, patch); send('update:state', { ...state }); };

  if (!app.isPackaged) {
    state.status = 'dev';
    return { state: () => ({ ...state }), check: async () => state, install: () => false };
  }

  const { autoUpdater } = require('electron-updater');
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.allowPrerelease = false;
  autoUpdater.logger = { info: m => log(`[Actualizador] ${m}`), warn: m => log(`[Actualizador] ${m}`), error: m => log(`[Actualizador] ${m}`), debug: () => {} };

  const u = config.updates;
  if (u && u.provider === 'github' && u.owner && u.repo) {
    autoUpdater.setFeedURL({ provider: 'github', owner: u.owner, repo: u.repo });
  } else if (u && u.provider === 'generic' && /^https:\/\//.test(u.url || '')) {
    autoUpdater.setFeedURL({ provider: 'generic', url: u.url });
  }

  autoUpdater.on('checking-for-update', () => emit({ status: 'checking', error: null }));
  autoUpdater.on('update-not-available', () => emit({ status: 'latest' }));
  autoUpdater.on('update-available', info => emit({ status: 'downloading', version: info.version, percent: 0 }));
  autoUpdater.on('download-progress', p => emit({ status: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', info => emit({ status: 'ready', version: info.version, percent: 100 }));
  const onError = err => {
    const msg = String(err?.message || err);
    // Sin canal de actualizaciones configurado: no es un error para el jugador.
    if (/app-update\.yml|ENOENT|No published versions|latest\.yml/i.test(msg)) emit({ status: 'disabled', error: null });
    else emit({ status: 'error', error: msg.split('\n')[0].slice(0, 200) });
  };
  autoUpdater.on('error', onError);

  const check = async () => {
    try {
      const r = await autoUpdater.checkForUpdates();
      if (!r && state.status === 'checking') emit({ status: 'disabled' });
    } catch (err) { onError(err); }
    return { ...state };
  };
  setTimeout(check, 8000);
  setInterval(check, FOUR_HOURS).unref();

  return {
    state: () => ({ ...state }),
    check,
    install: () => {
      if (state.status !== 'ready') return false;
      if (isGameRunning()) throw new Error('Cierra Minecraft antes de actualizar el launcher.');
      setImmediate(() => autoUpdater.quitAndInstall(false, true));
      return true;
    }
  };
}

module.exports = { createUpdater };
