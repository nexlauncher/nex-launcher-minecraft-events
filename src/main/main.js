'use strict';
const { app, BrowserWindow, ipcMain, shell, dialog, nativeTheme } = require('electron');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { USER_AGENT } = require('./core/net');
const fs = require('fs');
const { Store } = require('./core/store');
const { Accounts } = require('./core/accounts');
const { GameManager } = require('./core/game');
const { EventSource } = require('./core/manifest');
const { ping } = require('./core/ping');
const { SkinManager } = require('./core/skins');
const { createUpdater } = require('./core/updater');
const { loadLauncherConfig } = require('./core/manifest');

app.setName('Nex Launcher');
if (process.platform === 'win32') app.setAppUserModelId('com.nex.launcher');
nativeTheme.themeSource = 'dark';
const THEME_SOURCE = { dark: 'dark', light: 'light', auto: 'system' };
/** Ajusta el tema nativo (barras de desplazamiento, menús, diálogos y 'auto' del sistema). */
function applyNativeTheme(theme) { nativeTheme.themeSource = THEME_SOURCE[theme] || 'dark'; }

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

const DATA_DIR = path.join(app.getPath('appData'), '.nexlauncher');
let win = null;
let store, accounts, game, source, skins, updater;
let events = [];
let currentManifest = null;
const logBuffer = [];

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1360,
    height: 840,
    minWidth: 1180,
    minHeight: 740,
    frame: false,
    show: false,
    backgroundColor: (store.get('settings').theme === 'light' || (store.get('settings').theme === 'auto' && !nativeTheme.shouldUseDarkColors)) ? '#f5f1fc' : '#08060f',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'hidden',
    trafficLightPosition: { x: 18, y: 22 },
    icon: path.join(__dirname, '..', '..', 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      devTools: !app.isPackaged || process.argv.includes('--dev')
    }
  });

  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());
  win.on('maximize', () => send('window:state', { maximized: true }));
  win.on('unmaximize', () => send('window:state', { maximized: false }));

  // Toda navegación externa se abre en el navegador del sistema.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', e => e.preventDefault());
}

function wireGame() {
  game.on('state', s => send('game:state', s));
  game.on('log', l => {
    logBuffer.push(l);
    if (logBuffer.length > 5000) logBuffer.splice(0, logBuffer.length - 5000);
    send('game:log', l);
  });
  game.on('running', () => {
    send('game:running');
    const mode = store.get('settings').afterLaunch;
    if (mode === 'hide' && win) win.hide();
    if (mode === 'close') setTimeout(() => app.quit(), 1500);
  });
  game.on('exit', info => {
    if (win) {
      if (!win.isVisible()) win.show();
      win.focus();
    }
    send('game:exit', info);
  });
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (_e, ...args) => {
    try {
      return { ok: true, data: await fn(...args) };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });
}

/**
 * Identidad para canjear un código personal.
 *  · Microsoft: el launcher hace "join" directamente contra Mojang con su token y el
 *    servidor del evento lo comprueba con "hasJoined". El token NUNCA sale hacia el
 *    servidor del evento (es el mismo método que usan los servidores de Minecraft).
 *  · Offline: un identificador aleatorio de este dispositivo.
 */
async function identify(challenge) {
  const acc = accounts.active();
  if (!acc) throw new Error('Añade una cuenta antes de canjear un código.');
  if (acc.type === 'microsoft') {
    const mc = await accounts.minecraft(acc);
    const res = await fetch('https://sessionserver.mojang.com/session/minecraft/join', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': USER_AGENT },
      body: JSON.stringify({ accessToken: mc.mcToken, selectedProfile: mc.profile.id, serverId: challenge.serverId }),
      signal: AbortSignal.timeout(15000)
    });
    if (!res.ok) throw new Error('No se pudo verificar tu cuenta con Microsoft. Cierra sesión y vuelve a entrar.');
    return { type: 'microsoft', challengeId: challenge.challengeId, username: mc.profile.name };
  }
  let deviceId = store.get('deviceId');
  if (!deviceId) { deviceId = crypto.randomUUID(); store.set('deviceId', deviceId); }
  return { type: 'device', deviceId, name: acc.name };
}

/** Recarga los eventos cuando el servidor avisa de un cambio (publicar, ocultar, revocar…). */
let liveTimer = null;
function onLiveChange() {
  clearTimeout(liveTimer);
  liveTimer = setTimeout(async () => {
    try { send('events:updated', await reloadEvents()); } catch { /* se reintentará en el próximo aviso */ }
  }, 400);
}
let reloadEvents = async () => { throw new Error('no listo'); };

function registerIpc() {
  // Ventana
  ipcMain.on('window:minimize', () => win?.minimize());
  ipcMain.on('window:maximize', () => (win?.isMaximized() ? win.unmaximize() : win?.maximize()));
  ipcMain.on('window:close', () => win?.close());

  handle('app:info', () => ({
    version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    electron: process.versions.electron,
    totalMemoryMb: Math.floor(os.totalmem() / 1024 / 1024),
    dataDir: DATA_DIR
  }));

  // Eventos
  const selectEvent = id => {
    currentManifest = events.find(e => e.id === id) || events.find(e => e.featured) || events[0];
    store.set('selectedEventId', currentManifest.id);
    return currentManifest.id;
  };
  const reload = async () => {
    const res = await source.load();
    events = res.events;
    // Mientras el juego corre no se cambia el evento activo.
    const keep = (game.busy || game.running) && currentManifest && events.some(e => e.id === currentManifest.id);
    selectEvent(keep ? currentManifest.id : store.get('selectedEventId'));
    return { ...res, selectedId: currentManifest.id };
  };
  const assertIdle = () => {
    if (game.busy || game.running) throw new Error('No puedes cambiar de evento mientras el juego está en marcha.');
  };
  reloadEvents = reload;
  handle('manifest:load', async () => {
    const res = await reload();
    source.startLive(onLiveChange);
    return res;
  });
  handle('event:select', id => { assertIdle(); return selectEvent(id); });
  handle('event:join', async code => {
    assertIdle();
    const ev = await source.join(code);
    const res = await reload();
    selectEvent(ev.id);
    return { ...res, selectedId: ev.id, joined: ev.event.name };
  });
  handle('event:leave', async code => {
    assertIdle();
    source.leave(code);
    return reload();
  });
  handle('server:ping', async id => {
    const ev = id ? events.find(e => e.id === id) : currentManifest;
    const s = ev?.server;
    if (!s?.host) return { online: false, error: 'Sin servidor configurado' };
    try { return await ping(s.host, s.port); } catch (err) { return { online: false, error: err.message }; }
  });
  handle('rules:accept', () => {
    const acc = { ...store.get('acceptedRules'), [currentManifest.id]: currentManifest.revision };
    store.set('acceptedRules', acc);
    return acc;
  });
  handle('rules:status', () => store.get('acceptedRules')[currentManifest?.id] === currentManifest?.revision);

  // Ajustes
  handle('settings:get', () => store.get('settings'));
  handle('settings:set', patch => {
    if (patch && 'theme' in patch) {
      if (!THEME_SOURCE[patch.theme]) throw new Error('Tema no válido.');
      applyNativeTheme(patch.theme);
    }
    return store.set('settings', { ...store.get('settings'), ...patch });
  });
  handle('settings:pickJava', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Selecciona el ejecutable de Java',
      properties: ['openFile'],
      filters: process.platform === 'win32' ? [{ name: 'Java', extensions: ['exe'] }] : []
    });
    return r.canceled ? null : r.filePaths[0];
  });

  // Cuentas
  handle('accounts:list', () => accounts.list());
  handle('accounts:addMicrosoft', () => accounts.addMicrosoft());
  handle('accounts:addOffline', name => {
    if (!currentManifest?.auth.offline) throw new Error('Este evento no permite cuentas offline.');
    return accounts.addOffline(name);
  });
  handle('accounts:select', id => accounts.select(id));
  handle('accounts:remove', id => accounts.remove(id));

  // Actualizaciones del launcher
  handle('update:state', () => (updater ? updater.state() : { status: 'idle' }));
  handle('update:check', () => (updater ? updater.check() : { status: 'idle' }));
  handle('update:install', () => (updater ? updater.install() : false));

  // Skins
  const activeMicrosoft = () => {
    const acc = accounts.active();
    if (!acc) throw new Error('Añade una cuenta antes de cambiar la skin.');
    if (acc.type !== 'microsoft') throw new Error('Solo las cuentas de Microsoft pueden cambiar su skin oficial.');
    return acc;
  };
  handle('skins:profile', async () => {
    const acc = accounts.active();
    if (!acc) return { none: true };
    if (acc.type !== 'microsoft') return { offline: true, name: acc.name };
    return skins.profile(acc);
  });
  handle('skins:lookup', name => skins.lookup(name));
  handle('skins:validate', dataUrl => skins.validate(dataUrl));
  handle('skins:pickFile', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Selecciona tu skin', properties: ['openFile'],
      filters: [{ name: 'Skin de Minecraft (PNG)', extensions: ['png'] }]
    });
    return r.canceled ? null : skins.readFile(r.filePaths[0]);
  });
  handle('skins:apply', opts => skins.apply(activeMicrosoft(), opts));
  handle('skins:reset', () => skins.reset(activeMicrosoft()));
  handle('skins:cape', id => skins.setCape(activeMicrosoft(), id));
  handle('skins:library', () => skins.library());
  handle('skins:save', item => skins.save(item));
  handle('skins:remove', id => skins.remove(id));

  // Juego
  handle('game:play', async () => {
    if (!currentManifest) throw new Error('El evento aún no se ha cargado.');
    if (currentManifest.maintenance?.active) throw new Error(currentManifest.maintenance.message || 'El evento está en mantenimiento.');
    if (currentManifest.rules.required && currentManifest.rules.items.length &&
        store.get('acceptedRules')[currentManifest.id] !== currentManifest.revision) {
      throw new Error('RULES_REQUIRED');
    }
    return game.play({ manifest: currentManifest, settings: store.get('settings') });
  });
  handle('game:kill', () => game.kill());
  handle('game:status', () => game.status());
  handle('game:logs', () => logBuffer.slice(-2000));

  // Sistema
  handle('shell:openGameDir', async () => {
    const dir = path.join(DATA_DIR, 'instances', currentManifest?.id || '');
    fs.mkdirSync(dir, { recursive: true });
    return shell.openPath(dir);
  });
  handle('shell:openDataDir', async () => { fs.mkdirSync(DATA_DIR, { recursive: true }); return shell.openPath(DATA_DIR); });
  handle('shell:openExternal', url => {
    if (!/^https:\/\//i.test(url)) throw new Error('Solo se permiten enlaces https');
    return shell.openExternal(url);
  });
  handle('game:repair', async () => {
    // Elimina el marcador de versión y los .part para forzar la verificación completa.
    const versions = path.join(DATA_DIR, 'minecraft', 'versions');
    fs.rmSync(path.join(versions, currentManifest.game.minecraft), { recursive: true, force: true });
    return true;
  });
}

app.whenReady().then(() => {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  store = new Store(DATA_DIR);
  applyNativeTheme(store.get('settings').theme);
  accounts = new Accounts(store);
  game = new GameManager({ dataDir: DATA_DIR, accounts });
  source = new EventSource(DATA_DIR, store, { identify });
  skins = new SkinManager(DATA_DIR, accounts);
  wireGame();
  registerIpc();
  createWindow();
  loadLauncherConfig().then(config => {
    updater = createUpdater({
      config, send,
      log: line => game.log(line, 'nex'),
      isGameRunning: () => game.running || game.busy
    });
  });
});

app.on('second-instance', () => {
  if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
});

app.on('window-all-closed', () => {
  if (game?.running) return; // mantener vivo mientras el juego corre
  app.quit();
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
