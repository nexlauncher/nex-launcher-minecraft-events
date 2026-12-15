'use strict';
/**
 * Orquestador del lanzamiento. Etapas:
 *   auth → java → loader → files → game (assets/librerías) → launch → running
 * Emite: 'state' {step, progress, label, detail}, 'log' {level, line}, 'running', 'exit' {code, crashed}
 */
const path = require('path');
const os = require('os');
const EventEmitter = require('events');
const { Client } = require('minecraft-launcher-core');
const { resolveJava } = require('./java');
const { installLoader } = require('./loader');
const { syncFiles } = require('./files');

const STEPS = ['auth', 'java', 'loader', 'files', 'game', 'launch'];

function classify(line, previous) {
  if (/^\s+(at |\.\.\. \d+ more)/.test(line)) return previous === 'warn' ? 'warn' : 'error'; // trazas de pila
  if (/\b(FATAL|ERROR|Exception|Caused by)\b/.test(line)) return 'error';
  if (/\bWARN\b/.test(line)) return 'warn';
  return 'info';
}

class GameManager extends EventEmitter {
  constructor({ dataDir, accounts }) {
    super();
    this.dataDir = dataDir;
    this.accounts = accounts;
    this.child = null;
    this.busy = false;
    this.running = false;
  }

  paths(manifest) {
    return {
      root: path.join(this.dataDir, 'minecraft'),
      gameDir: path.join(this.dataDir, 'instances', manifest.id)
    };
  }

  state(step, progress, label, detail = '') {
    this.emit('state', { step, index: STEPS.indexOf(step), total: STEPS.length, progress, label, detail });
  }

  log(line, level) {
    for (const l of String(line).split(/\r?\n/)) {
      if (!l.trim()) continue;
      const lvl = level || classify(l, this.lastLevel);
      this.lastLevel = lvl;
      this.emit('log', { level: lvl, line: l, t: Date.now() });
    }
  }

  async play({ manifest, settings }) {
    if (this.busy || this.running) throw new Error('El juego ya se está preparando o ejecutando.');
    this.busy = true;
    const { root, gameDir } = this.paths(manifest);
    const g = manifest.game;
    try {
      // 1 · Autenticación
      this.state('auth', 0, 'Verificando cuenta');
      const account = this.accounts.active();
      if (!account) throw new Error('Selecciona o añade una cuenta antes de jugar.');
      const authorization = await this.accounts.authorize(account, { allowOffline: manifest.auth.offline });
      this.log(`[Nex] Sesión iniciada como ${authorization.name} (${account.type})`, 'nex');
      this.state('auth', 1, 'Cuenta verificada');

      // 2 · Java
      this.state('java', 0, 'Preparando Java');
      const java = await resolveJava({
        mcVersion: g.minecraft, customPath: settings.javaPath, dataDir: this.dataDir,
        onProgress: (p, d) => this.state('java', p, 'Descargando Java', d)
      });
      this.log(`[Nex] Java ${java.version} (${java.component}) → ${java.javaPath}`, 'nex');
      this.state('java', 1, 'Java listo', java.version);

      // 3 · Loader
      this.state('loader', 0, 'Instalando loader');
      const loader = await installLoader({ loader: g.loader, loaderVersion: g.loaderVersion, mcVersion: g.minecraft, root });
      this.log(`[Nex] Minecraft ${g.minecraft} · ${loader.label}`, 'nex');
      this.state('loader', 1, loader.label);

      // 4 · Archivos del evento
      this.state('files', 0, 'Sincronizando archivos del evento');
      const sync = await syncFiles({
        manifest, gameDir, strict: g.strictMods,
        onProgress: (p, d) => this.state('files', p, 'Sincronizando archivos del evento', d),
        log: l => this.log(`[Nex] ${l}`, 'nex')
      });
      this.state('files', 1, `${sync.total} archivo(s) verificados`);

      // 5 · Minecraft (assets, librerías, natives) + 6 · lanzamiento
      this.state('game', 0, 'Descargando Minecraft');
      const client = new Client();
      const ramMax = Math.max(settings.ramMax, g.minRam);
      const jvm = `${g.jvmArgs} ${settings.jvmArgs}`.trim().split(/\s+/).filter(Boolean);
      const quickPlay = settings.autoJoin && manifest.server.autoJoin && manifest.server.host
        ? { type: 'multiplayer', identifier: `${manifest.server.host}:${manifest.server.port}` }
        : undefined;

      const opts = {
        root,
        authorization,
        javaPath: java.javaPath,
        version: { number: g.minecraft, type: 'Nex Launcher', ...(loader.custom ? { custom: loader.custom } : {}) },
        memory: { max: `${ramMax}M`, min: `${Math.min(settings.ramMin, ramMax)}M` },
        window: settings.fullscreen ? { fullscreen: true } : { width: settings.width, height: settings.height },
        customArgs: [
          '-XX:+UseG1GC', '-XX:+ParallelRefProcEnabled', '-XX:MaxGCPauseMillis=200',
          '-XX:+UnlockExperimentalVMOptions', '-XX:+DisableExplicitGC', '-XX:G1NewSizePercent=30',
          '-XX:G1MaxNewSizePercent=40', '-XX:G1HeapRegionSize=8M', '-XX:G1ReservePercent=20',
          ...jvm
        ],
        quickPlay,
        overrides: {
          gameDirectory: gameDir, maxSockets: 16, detached: false,
          url: { meta: 'https://piston-meta.mojang.com' }
        }
      };

      const labels = { assets: 'Recursos', 'assets-copy': 'Recursos', natives: 'Nativos', classes: 'Librerías', 'classes-custom': 'Librerías del loader', 'classes-maven-custom': 'Librerías del loader' };
      client.on('progress', e => {
        if (!e.total) return;
        this.state('game', e.task / e.total, 'Descargando Minecraft', labels[e.type] || e.type);
      });
      client.on('debug', d => this.log(d, 'debug'));
      client.on('data', d => {
        this.log(d);
        if (!this.running && /Setting user:|Backend library:|LWJGL Version|Loading Minecraft/i.test(d)) {
          this.running = true;
          this.state('launch', 1, 'Minecraft en ejecución');
          this.emit('running');
        }
      });
      client.on('arguments', () => this.state('launch', 0.4, 'Iniciando Minecraft'));

      const started = Date.now();
      let launched = false;
      client.on('close', code => {
        if (!launched) return; // fallo previo al arranque: lo reporta la excepción
        const wasRunning = this.running;
        this.child = null; this.running = false; this.busy = false;
        const crashed = code !== 0 && code !== null && code !== 143 && !this.killed;
        this.killed = false;
        this.log(`[Nex] Minecraft se cerró (código ${code}) tras ${Math.round((Date.now() - started) / 1000)} s`, crashed ? 'error' : 'nex');
        this.emit('exit', { code, crashed, wasRunning });
      });

      this.child = await client.launch(opts);
      launched = !!this.child;
      if (!this.child) throw new Error('Minecraft no pudo iniciarse. Revisa la consola para más detalles.');
      this.state('launch', 0.7, 'Iniciando Minecraft');
      return { ok: true };
    } catch (err) {
      this.busy = false;
      this.log(`[Nex] ${err.message}`, 'error');
      throw err;
    }
  }

  kill() {
    if (this.child) { this.killed = true; this.child.kill(); }
  }

  status() {
    return { busy: this.busy, running: this.running, platform: `${os.platform()} ${os.arch()}` };
  }
}

module.exports = { GameManager, STEPS };
