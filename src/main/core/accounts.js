'use strict';
/**
 * Cuentas: Microsoft (vía msmc, flujo oficial OAuth en ventana) y offline para
 * eventos LAN. Los tokens de refresco se cifran con safeStorage del sistema.
 */
const crypto = require('crypto');
const { safeStorage } = require('electron');
const { Auth } = require('msmc');

function encrypt(text) {
  if (safeStorage.isEncryptionAvailable()) return 'enc:' + safeStorage.encryptString(text).toString('base64');
  return 'raw:' + Buffer.from(text).toString('base64');
}

function decrypt(blob) {
  if (!blob) return null;
  const [kind, data] = [blob.slice(0, 4), blob.slice(4)];
  if (kind === 'enc:') return safeStorage.decryptString(Buffer.from(data, 'base64'));
  return Buffer.from(data, 'base64').toString('utf8');
}

/** UUID offline idéntico al que genera el servidor vanilla: v3(MD5("OfflinePlayer:" + nombre)). */
function offlineUuid(name) {
  const hash = crypto.createHash('md5').update(`OfflinePlayer:${name}`).digest();
  hash[6] = (hash[6] & 0x0f) | 0x30;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const hex = hash.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function publicAccount(a) {
  return { id: a.id, name: a.name, uuid: a.uuid, type: a.type, addedAt: a.addedAt, lastUsed: a.lastUsed };
}

class Accounts {
  constructor(store) { this.store = store; }

  list() {
    return { accounts: this.store.get('accounts').map(publicAccount), activeId: this.store.get('activeAccountId') };
  }

  _save(accounts, activeId) {
    this.store.set('accounts', accounts);
    if (activeId !== undefined) this.store.set('activeAccountId', activeId);
  }

  async addMicrosoft() {
    const auth = new Auth('select_account');
    const xbox = await auth.launch('electron', {
      width: 520, height: 680, resizable: false, title: 'Nex Launcher · Iniciar sesión con Microsoft',
      backgroundColor: '#ffffff', autoHideMenuBar: true
    });
    const mc = await xbox.getMinecraft();
    if (mc.isDemo() || !mc.profile) throw new Error('Esta cuenta de Microsoft no tiene Minecraft: Java Edition.');
    const accounts = this.store.get('accounts').filter(a => !(a.type === 'microsoft' && a.uuid === mc.profile.id));
    const account = {
      id: crypto.randomUUID(), type: 'microsoft', name: mc.profile.name, uuid: mc.profile.id,
      refresh: encrypt(xbox.save()), addedAt: Date.now(), lastUsed: Date.now()
    };
    accounts.push(account);
    this._save(accounts, account.id);
    return publicAccount(account);
  }

  addOffline(name) {
    const clean = String(name || '').trim();
    if (!/^[A-Za-z0-9_]{3,16}$/.test(clean)) throw new Error('El nombre debe tener entre 3 y 16 caracteres (letras, números o _).');
    const uuid = offlineUuid(clean);
    const accounts = this.store.get('accounts').filter(a => !(a.type === 'offline' && a.name.toLowerCase() === clean.toLowerCase()));
    const account = { id: crypto.randomUUID(), type: 'offline', name: clean, uuid, addedAt: Date.now(), lastUsed: Date.now() };
    accounts.push(account);
    this._save(accounts, account.id);
    return publicAccount(account);
  }

  select(id) {
    if (!this.store.get('accounts').some(a => a.id === id)) throw new Error('Cuenta no encontrada');
    this.store.set('activeAccountId', id);
    return this.list();
  }

  remove(id) {
    const accounts = this.store.get('accounts').filter(a => a.id !== id);
    const active = this.store.get('activeAccountId');
    this._save(accounts, active === id ? (accounts[0]?.id || null) : active);
    return this.list();
  }

  active() {
    const id = this.store.get('activeAccountId');
    return this.store.get('accounts').find(a => a.id === id) || null;
  }

  /**
   * Sesión de Minecraft (msmc) de una cuenta Microsoft, cacheada en memoria
   * mientras el token siga vigente. La usan el lanzamiento y el gestor de skins.
   */
  async minecraft(account) {
    if (account.type !== 'microsoft') throw new Error('Esta función requiere una cuenta de Microsoft.');
    this.sessions = this.sessions || new Map();
    const cached = this.sessions.get(account.id);
    if (cached && cached.validate() && cached.exp - Date.now() > 5 * 60e3) return cached;
    const auth = new Auth('select_account');
    let xbox;
    try {
      xbox = await auth.refresh(decrypt(account.refresh));
    } catch {
      this.sessions.delete(account.id);
      throw new Error('La sesión de Microsoft caducó. Vuelve a iniciar sesión con esta cuenta.');
    }
    const mc = await xbox.getMinecraft();
    const accounts = this.store.get('accounts').map(a => a.id === account.id
      ? { ...a, name: mc.profile?.name || a.name, refresh: encrypt(xbox.save()), lastUsed: Date.now() }
      : a);
    this._save(accounts);
    this.sessions.set(account.id, mc);
    return mc;
  }

  /** Devuelve el objeto `authorization` que espera minecraft-launcher-core. */
  async authorize(account, { allowOffline }) {
    if (account.type === 'offline') {
      if (!allowOffline) throw new Error('Este evento requiere una cuenta de Microsoft.');
      return {
        access_token: crypto.randomBytes(16).toString('hex'), client_token: crypto.randomUUID(),
        uuid: account.uuid.replace(/-/g, ''), name: account.name, user_properties: '{}',
        meta: { type: 'mojang', demo: false }
      };
    }
    const mc = await this.minecraft(account);
    return mc.mclc();
  }
}

module.exports = { Accounts, offlineUuid, encrypt, decrypt };
