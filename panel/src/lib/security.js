'use strict';
/**
 * Seguridad del panel:
 *  · Clave de administración guardada solo como hash scrypt (nunca en texto plano).
 *  · Sesiones con cookie HttpOnly + SameSite=Strict, caducidad por inactividad y absoluta.
 *  · Verificación en dos pasos TOTP (RFC 6238, compatible con Google Authenticator,
 *    Microsoft Authenticator, Authy, 1Password…) con protección contra reutilización.
 */
const crypto = require('crypto');
const { promisify } = require('util');
const scrypt = promisify(crypto.scrypt);

const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

async function hashSecret(secret, salt = crypto.randomBytes(16)) {
  const hash = await scrypt(String(secret), salt, 64, SCRYPT);
  return { salt: salt.toString('base64'), hash: hash.toString('base64') };
}

async function verifySecret(secret, stored) {
  if (!stored?.salt || !stored?.hash) return false;
  const hash = await scrypt(String(secret), Buffer.from(stored.salt, 'base64'), 64, SCRYPT);
  const expected = Buffer.from(stored.hash, 'base64');
  return hash.length === expected.length && crypto.timingSafeEqual(hash, expected);
}

/* ───────── TOTP ───────── */
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32Encode(buf) {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
function base32Decode(str) {
  let bits = 0, value = 0;
  const out = [];
  for (const ch of String(str).toUpperCase().replace(/[^A-Z2-7]/g, '')) {
    value = (value << 5) | B32.indexOf(ch); bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
function totpAt(secretB32, counter) {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', base32Decode(secretB32)).update(buf).digest();
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1e6).padStart(6, '0');
}
/** Devuelve el contador usado si el código es válido (±30 s) y no se ha usado antes. */
function verifyTotp(secretB32, code, lastCounter = -1, now = Date.now()) {
  const c = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return null;
  const base = Math.floor(now / 30000);
  for (const w of [0, -1, 1]) {
    const counter = base + w;
    const expected = totpAt(secretB32, counter);
    if (counter > lastCounter && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(c))) return counter;
  }
  return null;
}
const newTotpSecret = () => base32Encode(crypto.randomBytes(20));
const otpauthUrl = (secret, label = 'Nex Panel') =>
  `otpauth://totp/${encodeURIComponent(label)}?secret=${secret}&issuer=${encodeURIComponent('Nex Launcher')}&algorithm=SHA1&digits=6&period=30`;

/* ───────── Sesiones ───────── */
const IDLE_MS = 2 * 60 * 60 * 1000;      // 2 h sin actividad
const ABSOLUTE_MS = 12 * 60 * 60 * 1000; // 12 h como máximo

class Sessions {
  constructor() {
    this.map = new Map();
    setInterval(() => { const now = Date.now(); for (const [k, s] of this.map) if (!this.alive(s, now)) this.map.delete(k); }, 10 * 60_000).unref();
  }
  alive(s, now = Date.now()) { return s && now - s.lastSeen < IDLE_MS && now - s.created < ABSOLUTE_MS; }
  create(meta) {
    const id = crypto.randomBytes(32).toString('base64url');
    this.map.set(id, { ...meta, created: Date.now(), lastSeen: Date.now() });
    return id;
  }
  get(id) {
    const s = id && this.map.get(id);
    if (!this.alive(s)) { if (id) this.map.delete(id); return null; }
    s.lastSeen = Date.now();
    return s;
  }
  destroy(id) { this.map.delete(id); }
  destroyAll() { this.map.clear(); }
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

module.exports = { hashSecret, verifySecret, verifyTotp, totpAt, newTotpSecret, otpauthUrl, Sessions, parseCookies, base32Encode, base32Decode };
