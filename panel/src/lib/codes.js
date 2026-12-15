'use strict';
/**
 * Códigos de acceso aleatorios y tickets firmados.
 *
 * Código: 12 caracteres de un alfabeto sin ambigüedades (sin 0/O ni 1/I),
 * agrupados XXXX-XXXX-XXXX → 32^12 ≈ 1,15·10^18 combinaciones (60 bits),
 * generados con crypto.randomInt (sin sesgo). Imposibles de adivinar por fuerza bruta.
 *
 * Ticket: lo recibe el launcher al canjear. Va firmado (HMAC-SHA256) y ligado
 * a la persona que canjeó el código; no sirve en otra cuenta.
 */
const crypto = require('crypto');

/** 32 símbolos: A-Z sin I ni O (24) + 2-9 (8). Sin 0/O ni 1/I para evitar confusiones. */
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateCode() {
  let raw = '';
  for (let i = 0; i < 12; i++) raw += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8)}`;
}

/** Normaliza lo que escribe el jugador: mayúsculas, sin espacios, con guiones. */
function normalizeCode(input) {
  const raw = String(input || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (raw.length !== 12) return null;
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8)}`;
}

const b64u = buf => Buffer.from(buf).toString('base64url');

function signTicket(secret, payload) {
  const body = b64u(JSON.stringify(payload));
  const sig = crypto.createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyTicket(secret, ticket) {
  const [body, sig] = String(ticket || '').split('.');
  if (!body || !sig) return null;
  const expected = crypto.createHmac('sha256', secret).update(body).digest();
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  try { return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { return null; }
}

/** UUID offline (igual que el servidor vanilla) para la whitelist de cuentas offline. */
function offlineUuid(name) {
  const h = crypto.createHash('md5').update(`OfflinePlayer:${name}`).digest();
  h[6] = (h[6] & 0x0f) | 0x30; h[8] = (h[8] & 0x3f) | 0x80;
  const x = h.toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}`;
}

const dashUuid = id => String(id).replace(/^(\w{8})(\w{4})(\w{4})(\w{4})(\w{12})$/, '$1-$2-$3-$4-$5');

module.exports = { generateCode, normalizeCode, signTicket, verifyTicket, offlineUuid, dashUuid, ALPHABET };
