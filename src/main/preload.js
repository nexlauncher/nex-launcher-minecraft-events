'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const invoke = async (channel, ...args) => {
  const res = await ipcRenderer.invoke(channel, ...args);
  if (!res.ok) throw new Error(res.error);
  return res.data;
};

const on = (channel, cb) => {
  const listener = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('nex', {
  window: {
    minimize: () => ipcRenderer.send('window:minimize'),
    maximize: () => ipcRenderer.send('window:maximize'),
    close: () => ipcRenderer.send('window:close'),
    onState: cb => on('window:state', cb)
  },
  app: { info: () => invoke('app:info') },
  manifest: { load: () => invoke('manifest:load') },
  events: {
    select: id => invoke('event:select', id),
    join: code => invoke('event:join', code),
    leave: code => invoke('event:leave', code),
    onUpdated: cb => on('events:updated', cb)
  },
  server: { ping: id => invoke('server:ping', id) },
  rules: { accept: () => invoke('rules:accept'), status: () => invoke('rules:status') },
  settings: {
    get: () => invoke('settings:get'),
    set: patch => invoke('settings:set', patch),
    pickJava: () => invoke('settings:pickJava')
  },
  accounts: {
    list: () => invoke('accounts:list'),
    addMicrosoft: () => invoke('accounts:addMicrosoft'),
    addOffline: name => invoke('accounts:addOffline', name),
    select: id => invoke('accounts:select', id),
    remove: id => invoke('accounts:remove', id)
  },
  updates: {
    state: () => invoke('update:state'),
    check: () => invoke('update:check'),
    install: () => invoke('update:install'),
    onState: cb => on('update:state', cb)
  },
  skins: {
    profile: () => invoke('skins:profile'),
    lookup: name => invoke('skins:lookup', name),
    validate: dataUrl => invoke('skins:validate', dataUrl),
    pickFile: () => invoke('skins:pickFile'),
    apply: opts => invoke('skins:apply', opts),
    reset: () => invoke('skins:reset'),
    cape: id => invoke('skins:cape', id),
    library: () => invoke('skins:library'),
    save: item => invoke('skins:save', item),
    remove: id => invoke('skins:remove', id)
  },
  game: {
    play: () => invoke('game:play'),
    kill: () => invoke('game:kill'),
    status: () => invoke('game:status'),
    logs: () => invoke('game:logs'),
    repair: () => invoke('game:repair'),
    onState: cb => on('game:state', cb),
    onLog: cb => on('game:log', cb),
    onRunning: cb => on('game:running', cb),
    onExit: cb => on('game:exit', cb)
  },
  shell: {
    openGameDir: () => invoke('shell:openGameDir'),
    openDataDir: () => invoke('shell:openDataDir'),
    openExternal: url => invoke('shell:openExternal', url)
  }
});
