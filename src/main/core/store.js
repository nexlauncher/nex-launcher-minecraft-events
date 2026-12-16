'use strict';
/** Persistencia sencilla y atómica de ajustes en JSON dentro de userData. */
const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  settings: {
    ramMax: 4096,
    ramMin: 1024,
    javaPath: '',
    jvmArgs: '',
    width: 1280,
    height: 720,
    fullscreen: false,
    autoJoin: true,
    afterLaunch: 'hide', // hide | close | keep
    showConsoleOnCrash: true,
    reduceMotion: false,
    theme: 'dark' // dark | light | auto
  },
  accounts: [],
  activeAccountId: null,
  acceptedRules: {},
  selectedEventId: null,
  privateEvents: [] // [{ code, url, joinedAt }]
};

class Store {
  constructor(dir) {
    this.file = path.join(dir, 'nex-settings.json');
    this.data = structuredClone(DEFAULTS);
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.data = { ...this.data, ...saved, settings: { ...DEFAULTS.settings, ...(saved.settings || {}) } };
    } catch { /* primer arranque */ }
  }

  get(key) { return this.data[key]; }

  set(key, value) {
    this.data[key] = value;
    this.save();
    return value;
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
  }
}

module.exports = { Store, DEFAULTS };
