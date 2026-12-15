/**
 * NexHub — Nex Server para Cloudflare (Durable Object con SQLite).
 *
 * Una única instancia ("hub") guarda eventos, códigos y configuración, y
 * mantiene las conexiones en vivo con los launchers. Cloudflare ejecuta cada
 * instancia en un solo hilo: el canje de un código es atómico.
 *
 * Mismo API que la versión Node (server.js): los launchers y el panel no
 * notan la diferencia.
 */
import { DurableObject } from 'cloudflare:workers';
import crypto from 'node:crypto';
import { HttpError, sanitizeEvent, publicEvent, str } from './lib/validate.js';
import { generateCode, normalizeCode, signTicket, verifyTicket, offlineUuid, dashUuid } from './lib/codes.js';
import { hasJoined, resolveMod } from './lib/external.js';
import { hashSecret, verifySecret, verifyTotp, newTotpSecret, otpauthUrl, parseCookies } from './lib/security.js';
import seed from '../seed.json';

const VERSION = '1.0.0';
const COOKIE = 'nex_session';
const IDLE_MS = 2 * 3600e3;
const ABSOLUTE_MS = 12 * 3600e3;
const enc = new TextEncoder();

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()'
};

function json(status, body, headers = {}, req) {
  const h = {
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    ...SECURITY_HEADERS, ...headers
  };
  if (req && new URL(req.url).protocol === 'https:') h['Strict-Transport-Security'] = 'max-age=63072000; includeSubDomains';
  return new Response(body === undefined ? null : JSON.stringify(body), { status, headers: h });
}

async function readBody(req, limit = 1024 * 1024) {
  const text = await req.text();
  if (text.length > limit) throw new HttpError(413, 'Petición demasiado grande.');
  if (!text) return {};
  try { return JSON.parse(text); } catch { throw new HttpError(400, 'JSON no válido.'); }
}

function limiter(max, windowMs) {
  const hits = new Map();
  return {
    check(key) {
      const now = Date.now();
      let h = hits.get(key);
      if (!h || h.reset < now) { h = { count: 0, reset: now + windowMs }; hits.set(key, h); }
      if (hits.size > 50000) for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
      if (h.count >= max) throw new HttpError(429, `Demasiados intentos. Espera ${Math.ceil((h.reset - now) / 1000)} s.`);
      return h;
    },
    hit(key) { this.check(key).count++; }
  };
}

export class NexHub extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.streams = new Map(); // writer → ip
    this.challenges = new Map();
    this.apiLimiter = limiter(600, 60_000);
    this.redeemLimiter = limiter(20, 60_000);
    this.failLimiter = limiter(10, 10 * 60_000);
    this.adminFailLimiter = limiter(10, 10 * 60_000);
    this.routes = this.buildRoutes();
    ctx.blockConcurrencyWhile(() => this.load());
  }

  /* ───────── Datos ───────── */
  async load() {
    const st = this.ctx.storage;
    this.data = (await st.get('db')) || { hub: { name: 'Nex Launcher', announcement: '' }, events: [], audit: [], revision: 1 };
    this.codes = [...(await st.list({ prefix: 'code:' })).values()];
    this.config = (await st.get('config')) || {};
    this.sessions = new Map(Object.entries((await st.get('sessions')) || {}));
    if (!this.config.ticketSecret) {
      this.config.ticketSecret = crypto.randomBytes(32).toString('base64url');
      await st.put('config', this.config);
    }
    if (!this.data.events.length && !this.data.seeded) {
      const now = new Date().toISOString();
      this.data.hub = seed.hub || this.data.hub;
      this.data.events = seed.events.map(e => ({ ...sanitizeEvent(e), createdAt: now, updatedAt: now }));
      this.data.seeded = true;
      this.data.audit.unshift({ at: now, action: 'server.seed', detail: 'Configuración inicial cargada' });
      await st.put('db', this.data);
    }
  }

  async saveDb() { await this.ctx.storage.put('db', this.data); }
  async saveConfig() { await this.ctx.storage.put('config', this.config); }
  async saveCode(c) { await this.ctx.storage.put(`code:${c.code}`, c); }
  async saveSessions() { await this.ctx.storage.put('sessions', Object.fromEntries(this.sessions)); }

  async commit(action, detail = '', { publicChange = true } = {}) {
    if (publicChange) this.data.revision++;
    this.data.audit.unshift({ at: new Date().toISOString(), action, detail });
    if (this.data.audit.length > 400) this.data.audit.length = 400;
    await this.saveDb();
    if (publicChange) this.broadcast(`event: revision\ndata: ${JSON.stringify({ revision: this.data.revision })}\n\n`);
  }

  event(id) { return this.data.events.find(e => e.id === id) || null; }
  code(code) { return this.codes.find(c => c.code === code) || null; }

  /* ───────── Tiempo real ───────── */
  broadcast(msg) {
    const bytes = enc.encode(msg);
    for (const w of this.streams.keys()) w.write(bytes).catch(() => this.dropStream(w));
  }
  dropStream(w) { this.streams.delete(w); try { w.close(); } catch { /* ya cerrado */ } }
  async alarm() {
    // Latido para mantener vivas las conexiones a través de proxies.
    if (this.streams.size) {
      this.broadcast(': ping\n\n');
      await this.ctx.storage.setAlarm(Date.now() + 25_000);
    }
  }

  /* ───────── Seguridad ───────── */
  ip(req) { return req.headers.get('CF-Connecting-IP') || 'local'; }

  async adminHash() {
    const key = typeof this.env.ADMIN_KEY === 'string' ? this.env.ADMIN_KEY.trim() : '';
    if (!key) throw new HttpError(503, 'El panel no encuentra ADMIN_KEY. Créala en Cloudflare → tu Worker → Settings → Variables and Secrets (no en «Build»), con el nombre exacto ADMIN_KEY, y pulsa Deploy.');
    if (key.length < 16) throw new HttpError(503, 'ADMIN_KEY existe pero es demasiado corta: necesita al menos 16 caracteres. Cámbiala en Cloudflare → Settings → Variables and Secrets.');
    // Se guarda solo el hash; se recalcula si cambias la clave en Cloudflare.
    const fp = crypto.createHash('sha256').update(key).digest('base64url');
    if (this.config.adminKeyFp !== fp) {
      this.config.adminKeyHash = await hashSecret(key);
      this.config.adminKeyFp = fp;
      await this.saveConfig();
    }
    return this.config.adminKeyHash;
  }

  checkAdminIp(req) {
    const allowed = String(this.env.ADMIN_IPS || '').split(',').map(s => s.trim()).filter(Boolean);
    if (allowed.length && !allowed.includes(this.ip(req))) throw new HttpError(403, 'Acceso al panel no permitido desde esta IP.');
  }

  session(req) {
    const sid = parseCookies(req.headers.get('Cookie'))[COOKIE];
    const s = sid && this.sessions.get(sid);
    const now = Date.now();
    if (!s || now - s.lastSeen > IDLE_MS || now - s.created > ABSOLUTE_MS) {
      if (s) { this.sessions.delete(sid); this.saveSessions(); }
      return null;
    }
    if (now - s.lastSeen > 5 * 60_000) { s.lastSeen = now; this.saveSessions(); }
    return { sid, s };
  }

  requireAdmin(req) {
    this.checkAdminIp(req);
    const found = this.session(req);
    if (!found) throw new HttpError(401, 'Sesión caducada. Vuelve a iniciar sesión.');
    if (req.method !== 'GET') {
      if (req.headers.get('X-Nex-Panel') !== '1') throw new HttpError(403, 'Petición rechazada.');
      const origin = req.headers.get('Origin');
      if (origin) {
        let host = null;
        try { host = new URL(origin).host; } catch { /* inválido */ }
        if (host !== new URL(req.url).host) throw new HttpError(403, 'Origen no permitido.');
      }
    }
    req.sid = found.sid;
    req.sess = found.s;
    req.actor = `admin@${this.ip(req)}`;
  }

  cookie(req, value, maxAge) {
    const secure = new URL(req.url).protocol === 'https:' ? '; Secure' : '';
    return `${COOKIE}=${value}; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
  }

  audit(req, action, detail, opts) { return this.commit(action, `${detail} · ${req.actor || this.ip(req)}`, opts); }

  stats() {
    const ev = this.data.events, codes = this.codes;
    return {
      events: { total: ev.length, public: ev.filter(e => e.visibility === 'public').length, private: ev.filter(e => e.visibility === 'private').length, draft: ev.filter(e => e.visibility === 'draft').length },
      codes: { total: codes.length, used: codes.filter(c => c.claimedBy).length, free: codes.filter(c => !c.claimedBy && !c.revoked).length, revoked: codes.filter(c => c.revoked).length },
      online: this.streams.size,
      revision: this.data.revision
    };
  }

  /* ───────── Rutas ───────── */
  buildRoutes() {
    const r = [];
    const route = (method, pattern, handler) => r.push({ method, pattern, handler: handler.bind(this) });
    const codeView = c => ({ code: c.code, eventId: c.eventId, label: c.label || '', createdAt: c.createdAt, revoked: !!c.revoked, claimedBy: c.claimedBy || null, claimedAt: c.claimedAt || null });

    // ── Públicas (launchers) ──
    route('GET', /^\/api\/v1\/health$/, () => ({ ok: true, version: VERSION, revision: this.data.revision }));

    route('GET', /^\/api\/v1\/hub$/, req => {
      const etag = `"r${this.data.revision}"`;
      if (req.headers.get('If-None-Match') === etag) return new Response(null, { status: 304, headers: { ETag: etag } });
      const events = this.data.events.filter(e => e.visibility === 'public').map(publicEvent);
      return json(200, { schema: 2, hub: this.data.hub, events, revision: this.data.revision, api: { private: true, stream: true } }, { ETag: etag, 'Cache-Control': 'no-cache' }, req);
    });

    route('GET', /^\/api\/v1\/stream$/, async req => {
      if (this.streams.size >= 5000) throw new HttpError(503, 'Demasiadas conexiones.');
      const ip = this.ip(req);
      let perIp = 0;
      for (const v of this.streams.values()) if (v === ip) perIp++;
      if (perIp >= 8) throw new HttpError(429, 'Demasiadas conexiones desde esta IP.');
      const { readable, writable } = new TransformStream();
      const w = writable.getWriter();
      w.write(enc.encode(`retry: 5000\nevent: hello\ndata: ${JSON.stringify({ revision: this.data.revision })}\n\n`)).catch(() => this.dropStream(w));
      this.streams.set(w, ip);
      w.closed.then(() => this.streams.delete(w), () => this.streams.delete(w));
      if (!(await this.ctx.storage.getAlarm())) await this.ctx.storage.setAlarm(Date.now() + 25_000);
      return new Response(readable, { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' } });
    });

    route('POST', /^\/api\/v1\/redeem\/challenge$/, req => {
      this.redeemLimiter.hit(this.ip(req));
      const now = Date.now();
      if (this.challenges.size > 20000) for (const [k, v] of this.challenges) if (v.expires < now) this.challenges.delete(k);
      const challengeId = crypto.randomUUID();
      const serverId = crypto.randomBytes(20).toString('hex');
      this.challenges.set(challengeId, { serverId, expires: now + 120_000 });
      return { challengeId, serverId };
    });

    route('POST', /^\/api\/v1\/redeem$/, async req => {
      const ip = this.ip(req);
      this.redeemLimiter.hit(ip);
      this.failLimiter.check(ip);
      const body = await readBody(req, 16 * 1024);
      const fail = (status, msg) => { this.failLimiter.hit(ip); return new HttpError(status, msg); };
      const code = normalizeCode(body.code);
      if (!code) throw fail(400, 'El código tiene el formato XXXX-XXXX-XXXX.');
      let c = this.code(code);
      if (!c) throw fail(404, 'Código no válido.');
      if (c.revoked) throw fail(410, 'Este código ha sido desactivado por la organización.');
      let ev = this.event(c.eventId);
      if (!ev || ev.visibility === 'draft') throw fail(410, 'El evento de este código ya no está disponible.');

      const id = body.identity || {};
      let who;
      if (id.type === 'microsoft') {
        const ch = this.challenges.get(String(id.challengeId));
        this.challenges.delete(String(id.challengeId));
        if (!ch || ch.expires < Date.now()) throw new HttpError(400, 'La verificación caducó. Vuelve a intentarlo.');
        if (!/^[A-Za-z0-9_]{2,16}$/.test(String(id.username))) throw new HttpError(400, 'Nombre de jugador no válido.');
        const profile = await hasJoined(id.username, ch.serverId);
        if (!profile) throw fail(401, 'No se pudo verificar tu cuenta de Microsoft. Cierra sesión y vuelve a entrar en el launcher.');
        who = { type: 'microsoft', id: profile.id, name: profile.name };
      } else if (id.type === 'device') {
        if (!ev.auth?.offline) throw new HttpError(403, 'Este evento requiere una cuenta de Microsoft. Inicia sesión con Microsoft en el launcher y vuelve a canjear el código.');
        if (!/^[0-9a-f-]{36}$/i.test(String(id.deviceId))) throw new HttpError(400, 'Identificador de dispositivo no válido.');
        if (!/^[A-Za-z0-9_]{3,16}$/.test(String(id.name))) throw new HttpError(400, 'Nombre de jugador no válido.');
        who = { type: 'device', id: String(id.deviceId).toLowerCase(), name: String(id.name) };
      } else {
        throw new HttpError(400, 'Falta la identidad del jugador.');
      }

      // Tras la espera a Mojang se vuelve a leer el estado: desde aquí el canje es atómico.
      c = this.code(code);
      ev = c && this.event(c.eventId);
      if (!c || c.revoked || !ev || ev.visibility === 'draft') throw fail(410, 'Este código ya no está disponible.');
      if (c.claimedBy && !(c.claimedBy.type === who.type && c.claimedBy.id === who.id)) {
        throw fail(409, 'Este código ya lo ha usado otra persona. Cada código es personal: pide uno nuevo a la organización.');
      }
      if (!c.claimedBy) {
        c.claimedBy = who;
        c.claimedAt = new Date().toISOString();
        await this.saveCode(c);
        await this.commit('code.claim', `${code} → ${who.name} (${who.type === 'microsoft' ? 'Microsoft verificada' : 'offline'}) · ${ev.event.name} · ${ip}`, { publicChange: false });
      }
      const ticket = signTicket(this.config.ticketSecret, { c: code, e: ev.id, t: who.type, i: who.id });
      return { ticket, event: publicEvent(ev), player: who.name };
    });

    route('POST', /^\/api\/v1\/private$/, async req => {
      const body = await readBody(req, 64 * 1024);
      const tickets = Array.isArray(body.tickets) ? body.tickets.slice(0, 50) : [];
      const events = [], invalid = [];
      for (const ticket of tickets) {
        const p = verifyTicket(this.config.ticketSecret, ticket);
        const c = p && this.code(p.c);
        const ev = c && this.event(c.eventId);
        let reason = null;
        if (!p || !c) reason = 'gone';
        else if (c.revoked) reason = 'revoked';
        else if (!c.claimedBy || c.claimedBy.type !== p.t || c.claimedBy.id !== p.i) reason = 'released';
        else if (!ev || ev.visibility === 'draft') reason = 'gone';
        if (reason) invalid.push({ ticket, reason, eventName: ev?.event.name || null });
        else events.push({ ticket, event: publicEvent(ev) });
      }
      return { events, invalid, revision: this.data.revision };
    });

    // ── Sesión del panel ──
    route('POST', /^\/api\/admin\/login$/, async req => {
      this.checkAdminIp(req);
      const ip = this.ip(req);
      this.adminFailLimiter.check(ip);
      if (req.headers.get('X-Nex-Panel') !== '1') throw new HttpError(403, 'Petición rechazada.');
      const { key, otp } = await readBody(req, 4096);
      const hash = await this.adminHash();
      if (!(await verifySecret(String(key || ''), hash))) {
        this.adminFailLimiter.hit(ip);
        await this.commit('auth.fail', `Clave incorrecta desde ${ip}`, { publicChange: false });
        throw new HttpError(401, 'Clave de administración incorrecta.');
      }
      if (this.config.totp?.enabled) {
        if (!otp) return { needOtp: true };
        const counter = verifyTotp(this.config.totp.secret, otp, this.config.totp.lastCounter);
        if (counter === null) {
          this.adminFailLimiter.hit(ip);
          await this.commit('auth.fail', `Código 2FA incorrecto desde ${ip}`, { publicChange: false });
          throw new HttpError(401, 'Código de verificación incorrecto.');
        }
        this.config.totp.lastCounter = counter;
        await this.saveConfig();
      }
      const sid = crypto.randomBytes(32).toString('base64url');
      this.sessions.set(sid, { ip, created: Date.now(), lastSeen: Date.now() });
      for (const [k, s] of this.sessions) if (Date.now() - s.created > ABSOLUTE_MS) this.sessions.delete(k);
      await this.saveSessions();
      await this.commit('auth.login', `Inicio de sesión desde ${ip}${this.config.totp?.enabled ? ' (2FA)' : ''}`, { publicChange: false });
      return json(200, { ok: true, twoFactor: !!this.config.totp?.enabled }, { 'Set-Cookie': this.cookie(req, sid, 12 * 3600) }, req);
    });

    route('POST', /^\/api\/admin\/logout$/, async req => {
      const sid = parseCookies(req.headers.get('Cookie'))[COOKIE];
      if (sid && this.sessions.delete(sid)) await this.saveSessions();
      return json(200, { ok: true }, { 'Set-Cookie': this.cookie(req, '', 0) }, req);
    });

    route('GET', /^\/api\/admin\/me$/, req => {
      this.requireAdmin(req);
      const ips = String(this.env.ADMIN_IPS || '').split(',').filter(s => s.trim()).length;
      return { ok: true, twoFactor: !!this.config.totp?.enabled, ip: this.ip(req), adminIps: ips, https: new URL(req.url).protocol === 'https:', keyFixed: true, keyHint: 'Cloudflare → Workers → tu panel → Settings → Variables and Secrets → ADMIN_KEY', version: VERSION };
    });

    // ── Seguridad ──
    route('POST', /^\/api\/admin\/security\/2fa\/setup$/, async req => {
      this.requireAdmin(req);
      if (this.config.totp?.enabled) throw new HttpError(409, 'La verificación en dos pasos ya está activada.');
      req.sess.pendingTotp = newTotpSecret();
      await this.saveSessions();
      return { secret: req.sess.pendingTotp, otpauth: otpauthUrl(req.sess.pendingTotp, `Nex Panel (${new URL(req.url).host})`) };
    });

    route('POST', /^\/api\/admin\/security\/2fa\/enable$/, async req => {
      this.requireAdmin(req);
      const { otp } = await readBody(req, 1024);
      const secret = req.sess.pendingTotp;
      if (!secret) throw new HttpError(400, 'Primero genera el código QR.');
      const counter = verifyTotp(secret, otp);
      if (counter === null) throw new HttpError(400, 'El código no coincide. Revisa la hora de tu móvil y vuelve a intentarlo.');
      this.config.totp = { enabled: true, secret, lastCounter: counter };
      await this.saveConfig();
      delete req.sess.pendingTotp;
      await this.saveSessions();
      await this.commit('security.2fa', `Verificación en dos pasos activada (${req.actor})`, { publicChange: false });
      return { ok: true };
    });

    route('POST', /^\/api\/admin\/security\/2fa\/disable$/, async req => {
      this.requireAdmin(req);
      const { otp, key } = await readBody(req, 4096);
      if (!(await verifySecret(String(key || ''), await this.adminHash()))) throw new HttpError(401, 'Clave de administración incorrecta.');
      if (this.config.totp?.enabled && verifyTotp(this.config.totp.secret, otp, this.config.totp.lastCounter) === null) throw new HttpError(401, 'Código de verificación incorrecto.');
      this.config.totp = { enabled: false };
      await this.saveConfig();
      await this.commit('security.2fa', `Verificación en dos pasos DESACTIVADA (${req.actor})`, { publicChange: false });
      return { ok: true };
    });

    route('POST', /^\/api\/admin\/security\/key$/, req => {
      this.requireAdmin(req);
      throw new HttpError(409, 'La clave se cambia en Cloudflare: Workers → tu panel → Settings → Variables and Secrets → ADMIN_KEY.');
    });

    route('POST', /^\/api\/admin\/security\/sessions\/revoke$/, async req => {
      this.requireAdmin(req);
      for (const id of [...this.sessions.keys()]) if (id !== req.sid) this.sessions.delete(id);
      await this.saveSessions();
      await this.commit('security.sessions', `Se cerraron todas las demás sesiones (${req.actor})`, { publicChange: false });
      return { ok: true };
    });

    route('POST', /^\/api\/admin\/security\/rotate-tickets$/, async req => {
      this.requireAdmin(req);
      this.config.ticketSecret = crypto.randomBytes(32).toString('base64url');
      await this.saveConfig();
      await this.commit('security.tickets', `Todos los accesos privados invalidados (${req.actor}). Cada jugador debe volver a canjear su propio código.`);
      return { ok: true };
    });

    route('GET', /^\/api\/admin\/backup$/, req => {
      this.requireAdmin(req);
      // Copia de seguridad sin secretos (ni clave, ni 2FA, ni firma de tickets).
      return { exportedAt: new Date().toISOString(), version: VERSION, hub: this.data.hub, events: this.data.events, codes: this.codes, audit: this.data.audit };
    });

    // ── Contenido ──
    route('GET', /^\/api\/admin\/state$/, req => {
      this.requireAdmin(req);
      const used = {};
      for (const c of this.codes) {
        used[c.eventId] = used[c.eventId] || { total: 0, used: 0 };
        used[c.eventId].total++;
        if (c.claimedBy) used[c.eventId].used++;
      }
      return { hub: this.data.hub, events: this.data.events.map(e => ({ ...e, codes: used[e.id] || { total: 0, used: 0 } })), stats: this.stats(), audit: this.data.audit.slice(0, 60), version: VERSION };
    });

    route('PUT', /^\/api\/admin\/hub$/, async req => {
      this.requireAdmin(req);
      const body = await readBody(req);
      this.data.hub = { name: str(body.name, 40) || 'Nex Launcher', announcement: str(body.announcement, 160) };
      await this.audit(req, 'hub.update', this.data.hub.announcement ? `Anuncio: ${this.data.hub.announcement}` : 'Anuncio eliminado');
      return this.data.hub;
    });

    route('POST', /^\/api\/admin\/events$/, async req => {
      this.requireAdmin(req);
      const ev = sanitizeEvent(await readBody(req));
      if (this.event(ev.id)) throw new HttpError(409, `Ya existe un evento con el identificador «${ev.id}».`);
      const now = new Date().toISOString();
      this.data.events.push({ ...ev, createdAt: now, updatedAt: now });
      await this.audit(req, 'event.create', ev.event.name);
      return this.event(ev.id);
    });

    route('PUT', /^\/api\/admin\/events\/([a-z0-9-]+)$/, async (req, [, id]) => {
      this.requireAdmin(req);
      const prev = this.event(id);
      if (!prev) throw new HttpError(404, 'Evento no encontrado.');
      const body = await readBody(req);
      const ev = sanitizeEvent({ ...body, visibility: body.visibility || prev.visibility }, { id });
      ev.revision = JSON.stringify(ev.rules.items) !== JSON.stringify(prev.rules.items) ? prev.revision + 1 : prev.revision;
      if (ev.featured) this.data.events.forEach(e => { if (e.id !== id) e.featured = false; });
      Object.assign(prev, ev, { updatedAt: new Date().toISOString() });
      await this.audit(req, 'event.update', ev.event.name);
      return prev;
    });

    route('POST', /^\/api\/admin\/events\/([a-z0-9-]+)\/visibility$/, async (req, [, id]) => {
      this.requireAdmin(req);
      const ev = this.event(id);
      if (!ev) throw new HttpError(404, 'Evento no encontrado.');
      const { visibility } = await readBody(req);
      if (!['draft', 'private', 'public'].includes(visibility)) throw new HttpError(400, 'Visibilidad no válida.');
      ev.visibility = visibility;
      ev.updatedAt = new Date().toISOString();
      const label = { public: 'publicado para todos', private: 'ahora es privado (solo con código)', draft: 'pasado a borrador (oculto)' }[visibility];
      await this.audit(req, 'event.visibility', `${ev.event.name} ${label}`);
      return { ...ev, online: this.streams.size };
    });

    route('POST', /^\/api\/admin\/events\/([a-z0-9-]+)\/duplicate$/, async (req, [, id]) => {
      this.requireAdmin(req);
      const src = this.event(id);
      if (!src) throw new HttpError(404, 'Evento no encontrado.');
      let newId = `${id}-copia`, n = 2;
      while (this.event(newId)) newId = `${id}-copia-${n++}`;
      const now = new Date().toISOString();
      const copy = { ...structuredClone(src), id: newId, visibility: 'draft', featured: false, revision: 1, createdAt: now, updatedAt: now };
      copy.event.name = `${src.event.name} (copia)`.slice(0, 60);
      this.data.events.push(copy);
      await this.audit(req, 'event.duplicate', `${src.event.name} → ${copy.event.name}`, { publicChange: false });
      return copy;
    });

    route('DELETE', /^\/api\/admin\/events\/([a-z0-9-]+)$/, async (req, [, id]) => {
      this.requireAdmin(req);
      const ev = this.event(id);
      if (!ev) throw new HttpError(404, 'Evento no encontrado.');
      this.data.events = this.data.events.filter(e => e.id !== id);
      const removed = this.codes.filter(c => c.eventId === id);
      this.codes = this.codes.filter(c => c.eventId !== id);
      if (removed.length) await this.ctx.storage.delete(removed.map(c => `code:${c.code}`));
      await this.audit(req, 'event.delete', `${ev.event.name}${removed.length ? ` y sus ${removed.length} códigos` : ''}`);
      return { ok: true };
    });

    route('GET', /^\/api\/admin\/events\/([a-z0-9-]+)\/whitelist$/, (req, [, id]) => {
      this.requireAdmin(req);
      if (!this.event(id)) throw new HttpError(404, 'Evento no encontrado.');
      return this.codes.filter(c => c.eventId === id && c.claimedBy && !c.revoked).map(c => ({
        uuid: c.claimedBy.type === 'microsoft' ? dashUuid(c.claimedBy.id) : offlineUuid(c.claimedBy.name),
        name: c.claimedBy.name
      }));
    });

    route('GET', /^\/api\/admin\/codes$/, req => {
      this.requireAdmin(req);
      const eventId = new URL(req.url).searchParams.get('eventId');
      return this.codes.filter(c => !eventId || c.eventId === eventId).map(codeView);
    });

    route('POST', /^\/api\/admin\/codes$/, async req => {
      this.requireAdmin(req);
      const body = await readBody(req);
      const ev = this.event(String(body.eventId));
      if (!ev) throw new HttpError(404, 'Evento no encontrado.');
      const labels = Array.isArray(body.labels) ? body.labels.map(l => str(l, 40)).filter(Boolean) : [];
      const count = labels.length || Math.round(Number(body.count) || 0);
      if (count < 1 || count > 500) throw new HttpError(400, 'Puedes generar entre 1 y 500 códigos de una vez.');
      const existing = new Set(this.codes.map(c => c.code));
      const created = [];
      const now = new Date().toISOString();
      const batch = {};
      for (let i = 0; i < count; i++) {
        let code;
        do { code = generateCode(); } while (existing.has(code));
        existing.add(code);
        const c = { code, eventId: ev.id, label: labels[i] || '', createdAt: now, revoked: false, claimedBy: null, claimedAt: null };
        this.codes.push(c);
        batch[`code:${code}`] = c;
        created.push(codeView(c));
      }
      // Cloudflare admite hasta 128 claves por escritura.
      const entries = Object.entries(batch);
      for (let i = 0; i < entries.length; i += 128) await this.ctx.storage.put(Object.fromEntries(entries.slice(i, i + 128)));
      await this.audit(req, 'codes.create', `${count} código(s) para ${ev.event.name}`, { publicChange: false });
      return created;
    });

    route('POST', /^\/api\/admin\/codes\/action$/, async req => {
      this.requireAdmin(req);
      const { codes, action } = await readBody(req);
      if (!Array.isArray(codes) || !codes.length) throw new HttpError(400, 'No se indicó ningún código.');
      const set = new Set(codes.map(String));
      const targets = this.codes.filter(c => set.has(c.code));
      if (action === 'delete') {
        this.codes = this.codes.filter(c => !set.has(c.code));
        const keys = targets.map(c => `code:${c.code}`);
        for (let i = 0; i < keys.length; i += 128) await this.ctx.storage.delete(keys.slice(i, i + 128));
      } else {
        if (action === 'revoke') targets.forEach(c => { c.revoked = true; });
        else if (action === 'restore') targets.forEach(c => { c.revoked = false; });
        else if (action === 'release') targets.forEach(c => { c.claimedBy = null; c.claimedAt = null; });
        else throw new HttpError(400, 'Acción no válida.');
        const entries = targets.map(c => [`code:${c.code}`, c]);
        for (let i = 0; i < entries.length; i += 128) await this.ctx.storage.put(Object.fromEntries(entries.slice(i, i + 128)));
      }
      const label = { delete: 'eliminado(s)', revoke: 'desactivado(s)', restore: 'reactivado(s)', release: 'liberado(s)' }[action];
      await this.audit(req, `codes.${action}`, `${targets.length} código(s) ${label}`, { publicChange: action !== 'restore' });
      return { ok: true, count: targets.length };
    });

    route('POST', /^\/api\/admin\/mods\/resolve$/, async req => {
      this.requireAdmin(req);
      const body = await readBody(req);
      return resolveMod(body.input, { minecraft: str(body.minecraft, 32) || '1.21.1', loader: str(body.loader, 16) || 'vanilla' });
    });

    return r;
  }

  async fetch(req) {
    const { pathname } = new URL(req.url);
    try {
      this.apiLimiter.hit(this.ip(req));
      const r = this.routes.find(x => x.method === req.method && x.pattern.test(pathname));
      if (!r) throw new HttpError(404, 'Ruta no encontrada.');
      const out = await r.handler(req, pathname.match(r.pattern));
      if (out instanceof Response) return out;
      return json(200, out, {}, req);
    } catch (err) {
      const status = err.status || 500;
      if (status >= 500 && !err.status) console.error(err);
      return json(status, { error: status >= 500 && !err.status ? 'Error interno del servidor.' : err.message }, {}, req);
    }
  }
}
