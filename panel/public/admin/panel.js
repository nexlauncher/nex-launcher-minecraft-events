'use strict';
/* ════════════════════════════════════════════════════════════════
   NEX PANEL — administración de Nex Launcher
   ════════════════════════════════════════════════════════════════ */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = id => `<svg><use href="#${id}"/></svg>`;
const main = $('#main');

let poll;
const S = {
  view: 'overview', me: null, data: null,
  codes: [], codesEvent: null, codesFilter: 'all', codesSearch: '', selected: new Set(), genMode: 'count', generated: null,
  editing: null, isNew: false, editorTab: 'general', dirty: false,
  pendingTotp: null
};

/* ───────── API ───────── */
async function api(method, url, body) {
  const res = await fetch(url, {
    method, credentials: 'same-origin',
    headers: { 'X-Nex-Panel': '1', ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) },
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  let data = null;
  try { data = await res.json(); } catch { /* vacío */ }
  if (res.status === 401 && !url.endsWith('/login') && !url.includes('/security/')) {
    if ($('#login').hidden) showLogin('Tu sesión ha caducado. Vuelve a entrar.');
    throw new Error('Sesión caducada');
  }
  if (!res.ok) throw new Error(data?.error || `Error ${res.status}`);
  return data;
}

/* ───────── UI helpers ───────── */
function toast(title, body = '', kind = 'ok') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.innerHTML = `<div class="ti">${icon(kind === 'err' ? 'i-alert' : 'i-check')}</div><div><b>${esc(title)}</b>${body ? `<span>${esc(body)}</span>` : ''}</div>`;
  $('#toasts').appendChild(el);
  setTimeout(() => el.remove(), kind === 'err' ? 7000 : 4200);
}
const fail = err => { if (err.message !== 'Sesión caducada') toast('Error', err.message, 'err'); };

function modal({ title, text = '', ok = 'Confirmar', danger = false, typed = null, html = '' }) {
  return new Promise(resolve => {
    const root = $('#modal'), box = $('#modal-box');
    box.innerHTML = `<h3>${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ''}${html}
      ${typed ? `<label class="field" style="margin-top:14px"><span>Escribe <b>${esc(typed)}</b> para confirmar</span><input id="m-typed" autocomplete="off"></label>` : ''}
      <div class="row"><button class="btn ghost" id="m-cancel">Cancelar</button><button class="btn ${danger ? 'danger' : 'primary'}" id="m-ok" ${typed ? 'disabled' : ''}>${esc(ok)}</button></div>`;
    root.hidden = false;
    const close = v => { root.hidden = true; resolve(v); };
    $('#m-cancel').onclick = () => close(false);
    $('#m-ok').onclick = () => close(true);
    root.onmousedown = e => { if (e.target === root) close(false); };
    if (typed) $('#m-typed').oninput = e => { $('#m-ok').disabled = e.target.value.trim() !== typed; };
    setTimeout(() => ($('#m-typed') || $('#m-ok')).focus(), 50);
  });
}

const fmtDate = iso => iso ? new Date(iso).toLocaleString('es', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
const toLocalInput = iso => { if (!iso) return ''; const d = new Date(iso); return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
const fromLocalInput = v => (v ? new Date(v).toISOString() : null);
const hexRgba = (hex, a) => { const n = parseInt((hex || '#9d34ef').slice(1), 16); return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`; };
const art = ev => ev.event.banner
  ? `linear-gradient(0deg, rgba(8,6,15,.2), rgba(8,6,15,.2)), url("${encodeURI(ev.event.banner)}") center/cover`
  : `radial-gradient(90% 110% at 90% 0%, ${hexRgba(ev.event.accent2, .75)}, transparent 60%), radial-gradient(80% 90% at 0% 100%, ${hexRgba(ev.event.accent, .55)}, transparent 70%), linear-gradient(140deg, ${hexRgba(ev.event.accent, .9)}, #120d22 75%)`;
const VIS = { public: ['Público', 'public'], private: ['Privado', 'private'], draft: ['Borrador', 'draft'] };
const visChip = v => `<span class="vis ${VIS[v][1]}"><i></i>${VIS[v][0]}</span>`;
function download(name, text, type = 'text/plain') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
async function copy(text, what = 'Copiado') {
  try { await navigator.clipboard.writeText(text); toast(what); } catch { toast('No se pudo copiar', 'Selecciona el texto y cópialo manualmente.', 'err'); }
}

/* ───────── Login ───────── */
function showLogin(msg = '') {
  clearInterval(poll);
  const wasOpen = !$('#login').hidden;
  if (wasOpen && !msg) return; // ya está en el login: no interrumpir al usuario
  $('#app').hidden = true; $('#login').hidden = false;
  $('#step-otp').hidden = true; $('#step-key').hidden = false;
  $('#login-error').textContent = msg;
  $('#login-key').value = ''; $('#login-otp').value = '';
  setTimeout(() => $('#login-key').focus(), 50);
}
$('#login-form').addEventListener('submit', async e => {
  e.preventDefault();
  const btn = $('#login-btn'); btn.disabled = true; $('#login-error').textContent = '';
  try {
    const body = { key: $('#login-key').value };
    if (!$('#step-otp').hidden) body.otp = $('#login-otp').value;
    const r = await api('POST', '/api/admin/login', body);
    if (r.needOtp) {
      $('#step-key').hidden = true; $('#step-otp').hidden = false;
      setTimeout(() => $('#login-otp').focus(), 50);
      return;
    }
    $('#login-key').value = '';
    await boot();
  } catch (err) {
    $('#login-error').textContent = err.message;
    if (!$('#step-otp').hidden) $('#login-otp').value = '';
  } finally { btn.disabled = false; }
});
$('#logout').addEventListener('click', async () => { await api('POST', '/api/admin/logout').catch(() => {}); showLogin('Sesión cerrada.'); });

/* ───────── Navegación ───────── */
async function go(view, opts = {}) {
  if (S.dirty && view !== 'editor' && !(await modal({ title: '¿Salir sin guardar?', text: 'Tienes cambios sin guardar en el evento.', ok: 'Salir', danger: true }))) return;
  S.dirty = false;
  S.view = view;
  $$('#nav a').forEach(a => a.classList.toggle('active', a.dataset.view === (view === 'editor' ? 'events' : view)));
  Object.assign(S, opts);
  render();
  window.scrollTo(0, 0);
}
$$('#nav a').forEach(a => a.addEventListener('click', () => go(a.dataset.view)));
window.addEventListener('beforeunload', e => { if (S.dirty) e.preventDefault(); });

async function loadState() {
  S.data = await api('GET', '/api/admin/state');
  $('#live-count').textContent = S.data.stats.online;
  $('#nav-sec-warn').hidden = !(S.me && (!S.me.twoFactor || !S.me.https));
}

function render() {
  const views = { overview: vOverview, events: vEvents, editor: vEditor, codes: vCodes, hub: vHub, security: vSecurity, audit: vAudit };
  (views[S.view] || vOverview)();
}

/* ───────── Resumen ───────── */
function securityChecks() {
  const m = S.me;
  return [
    [m.twoFactor, 'Verificación en dos pasos', m.twoFactor ? 'Activada' : 'Actívala en Seguridad: protege el panel aunque roben la clave.'],
    [m.https, 'Conexión HTTPS', m.https ? 'Cifrada' : 'El panel no va por HTTPS. En producción usa Caddy o nginx con certificado.'],
    [m.adminIps > 0, 'Acceso restringido por IP', m.adminIps > 0 ? `${m.adminIps} IP permitida(s)` : 'Opcional: define ADMIN_IPS en el servidor para limitar desde dónde se entra.']
  ];
}
const checkList = () => `<div class="checklist">${securityChecks().map(([ok, t, d]) => `<div class="ci ${ok ? 'ok' : 'warn'}"><span class="dot">${icon(ok ? 'i-check' : 'i-alert')}</span><div>${esc(t)}<small>${esc(d)}</small></div></div>`).join('')}</div>`;
const auditRows = rows => rows.map(a => `<div class="audit-row"><time>${esc(fmtDate(a.at))}</time><span class="act ${/fail|DESACT|invalid/i.test(a.action + a.detail) ? 'bad' : ''}">${esc(a.action)}</span><span>${esc(a.detail)}</span></div>`).join('') || '<div class="empty">Sin actividad todavía.</div>';

function vOverview() {
  const st = S.data.stats;
  main.innerHTML = `
    <div class="head"><div><span class="eyebrow">Panel</span><h1>Resumen</h1><p>Estado de tus eventos, códigos y launchers en tiempo real.</p></div>
      <button class="btn ghost" id="refresh">${icon('i-refresh')}Actualizar</button></div>
    <div class="stats">
      <div class="stat"><span>Eventos públicos</span><b>${st.events.public}</b></div>
      <div class="stat"><span>Eventos privados</span><b>${st.events.private}</b></div>
      <div class="stat"><span>Borradores</span><b>${st.events.draft}</b></div>
      <div class="stat"><span>Códigos usados</span><b>${st.codes.used}<small style="font-size:15px;color:var(--dim)"> / ${st.codes.total}</small></b></div>
      <div class="stat"><span>Launchers conectados</span><b>${st.online}</b></div>
    </div>
    <div class="grid2">
      <div class="card"><div class="card-head"><h3>${icon('i-shield')}Seguridad</h3><button class="btn ghost sm" data-go="security">Revisar</button></div>${checkList()}</div>
      <div class="card"><div class="card-head"><h3>${icon('i-list')}Actividad reciente</h3><button class="btn ghost sm" data-go="audit">Ver todo</button></div><div class="audit">${auditRows(S.data.audit.slice(0, 7))}</div></div>
    </div>`;
  $('#refresh').onclick = async () => { await loadState(); vOverview(); };
  $$('[data-go]').forEach(b => b.onclick = () => go(b.dataset.go));
}

/* ───────── Eventos ───────── */
function vEvents() {
  const evs = S.data.events;
  main.innerHTML = `
    <div class="head"><div><span class="eyebrow">Contenido</span><h1>Eventos</h1><p>Publica, oculta o protege con códigos cada evento. Los cambios llegan al instante a los launchers.</p></div>
      <button class="btn primary" id="new-ev">${icon('i-plus')}Nuevo evento</button></div>
    ${evs.length ? `<div class="events">${evs.map(ev => `
      <div class="ev" data-id="${esc(ev.id)}">
        <div class="ev-art" style="--art:${esc(art(ev))}">${visChip(ev.visibility)}<div><small>${esc(ev.category)}${ev.featured ? ' · Destacado' : ''}</small><h3>${esc(ev.event.name)}</h3></div></div>
        <div class="ev-body">
          <div class="ev-meta">
            <span>${icon('i-cube')}${esc(ev.game.minecraft)} · ${esc(ev.game.loader)}</span>
            <span>${icon('i-ticket')}${ev.codes.used}/${ev.codes.total} códigos</span>
            ${ev.maintenance?.active ? '<span style="color:var(--warn)">● Mantenimiento</span>' : ''}
          </div>
          <div class="ev-actions">
            ${ev.visibility !== 'public' ? `<button class="btn success sm" data-act="public">${icon('i-rocket')}Publicar a todos</button>` : `<button class="btn ghost sm" data-act="private">${icon('i-lock')}Hacer privado</button>`}
            ${ev.visibility === 'draft' ? `<button class="btn ghost sm" data-act="private">${icon('i-lock')}Privado</button>` : ''}
            <button class="btn ghost sm" data-act="edit">${icon('i-edit')}Editar</button>
          </div>
          <div class="ev-actions">
            <button class="btn ghost sm" data-act="codes">${icon('i-ticket')}Códigos</button>
            ${ev.visibility !== 'draft' ? `<button class="icon-btn" data-act="draft" title="Ocultar (borrador)">${icon('i-eye-off')}</button>` : ''}
            <button class="icon-btn" data-act="duplicate" title="Duplicar">${icon('i-duplicate')}</button>
            <button class="icon-btn danger" data-act="delete" title="Eliminar">${icon('i-trash')}</button>
          </div>
        </div>
      </div>`).join('')}</div>` : '<div class="empty">Aún no hay eventos. Crea el primero.</div>'}`;

  $('#new-ev').onclick = () => go('editor', { editing: newEvent(), isNew: true, editorTab: 'general' });
  $$('.ev').forEach(card => $$('[data-act]', card).forEach(b => b.onclick = () => eventAction(card.dataset.id, b.dataset.act)));
}

async function eventAction(id, act) {
  const ev = S.data.events.find(e => e.id === id);
  try {
    if (act === 'edit') return go('editor', { editing: structuredClone(ev), isNew: false, editorTab: 'general' });
    if (act === 'codes') return go('codes', { codesEvent: id, selected: new Set(), generated: null });
    if (act === 'public') {
      if (!(await modal({ title: `Publicar «${ev.event.name}» a todos`, text: `Aparecerá al instante en los ${S.data.stats.online} launcher(s) conectado(s) y en todos los que se abran a partir de ahora, sin necesidad de código.`, ok: 'Publicar ahora' }))) return;
      const r = await api('POST', `/api/admin/events/${id}/visibility`, { visibility: 'public' });
      toast('¡Publicado!', `Enviado a ${r.online} launcher(s) conectado(s).`);
    }
    if (act === 'private') {
      if (!(await modal({ title: `Hacer privado «${ev.event.name}»`, text: 'Desaparecerá de la lista pública. Solo lo verán quienes canjeen un código personal.', ok: 'Hacer privado' }))) return;
      await api('POST', `/api/admin/events/${id}/visibility`, { visibility: 'private' });
      toast('Evento privado', 'Genera códigos personales en la sección Códigos.');
    }
    if (act === 'draft') {
      if (!(await modal({ title: `Ocultar «${ev.event.name}»`, text: 'Pasará a borrador: nadie lo verá, ni siquiera con código, hasta que lo vuelvas a publicar.', ok: 'Ocultar' }))) return;
      await api('POST', `/api/admin/events/${id}/visibility`, { visibility: 'draft' });
      toast('Evento oculto');
    }
    if (act === 'duplicate') { const c = await api('POST', `/api/admin/events/${id}/duplicate`); toast('Evento duplicado', c.event.name); }
    if (act === 'delete') {
      if (!(await modal({ title: `Eliminar «${ev.event.name}»`, text: `Se borrará el evento y sus ${ev.codes.total} códigos. No se puede deshacer.`, ok: 'Eliminar', danger: true, typed: ev.id }))) return;
      await api('DELETE', `/api/admin/events/${id}`);
      toast('Evento eliminado');
    }
    await loadState(); vEvents();
  } catch (err) { fail(err); }
}

function newEvent() {
  const d = new Date(Date.now() + 7 * 864e5); d.setMinutes(0, 0, 0);
  return {
    id: '', visibility: 'draft', category: 'Torneo', featured: false, revision: 1,
    event: { name: '', edition: '', tagline: '', description: '', startsAt: d.toISOString(), endsAt: new Date(+d + 3 * 3600e3).toISOString(), banner: null, icon: null, accent: '#9d34ef', accent2: '#e05cff', organizer: '' },
    server: { name: '', host: '', port: 25565, autoJoin: true },
    game: { minecraft: '1.21.1', loader: 'fabric', loaderVersion: 'latest', recommendedRam: 4096, minRam: 2048, strictMods: true, jvmArgs: '' },
    auth: { microsoft: true, offline: false },
    rules: { required: true, items: [] }, mods: [], schedule: [], prizes: [], news: [], links: {}, maintenance: { active: false, message: '' }
  };
}

/* ───────── Editor de eventos ───────── */
const getPath = (o, p) => p.split('.').reduce((a, k) => (a == null ? a : a[k]), o);
function setPath(o, p, v) { const ks = p.split('.'); let t = o; ks.slice(0, -1).forEach(k => { t[k] = t[k] ?? {}; t = t[k]; }); t[ks.at(-1)] = v; }

function f(path, label, { type = 'text', hint = '', ph = '', opts = null, attrs = '' } = {}) {
  const v = getPath(S.editing, path);
  if (type === 'check') return `<label class="check"><input type="checkbox" data-k="${path}" data-t="bool" ${v ? 'checked' : ''} ${attrs}>${esc(label)}</label>`;
  let input;
  if (opts) input = `<select data-k="${path}" ${attrs}>${opts.map(([val, l]) => `<option value="${esc(val)}" ${String(v) === String(val) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`;
  else if (type === 'textarea') input = `<textarea data-k="${path}" placeholder="${esc(ph)}" ${attrs}>${esc(v)}</textarea>`;
  else if (type === 'datetime') input = `<input type="datetime-local" data-k="${path}" data-t="date" value="${esc(toLocalInput(v))}" ${attrs}>`;
  else input = `<input type="${type}" data-k="${path}" ${type === 'number' ? 'data-t="num"' : ''} value="${esc(v ?? '')}" placeholder="${esc(ph)}" ${attrs}>`;
  return `<label class="field"><span>${esc(label)}</span>${input}${hint ? `<small>${esc(hint)}</small>` : ''}</label>`;
}

const LISTS = {
  schedule: { label: 'Cronograma', cols: '200px 1fr 1.4fr 32px', blank: () => ({ time: '', title: '', detail: '' }), fields: [['time', 'datetime'], ['title', 'text', 'Título'], ['detail', 'text', 'Detalle']] },
  prizes: { label: 'Premios', cols: '70px 1fr 1fr 32px', blank: () => ({ place: '', title: '', reward: '' }), fields: [['place', 'text', '1º'], ['title', 'text', 'Título'], ['reward', 'text', 'Premio']] },
  news: { label: 'Noticias', cols: '110px 130px 1fr 32px', blank: () => ({ tag: 'Anuncio', date: new Date().toISOString().slice(0, 10), title: '', body: '' }), fields: [['tag', 'text', 'Etiqueta'], ['date', 'date'], ['title', 'text', 'Título'], ['body', 'textarea', 'Texto de la noticia', true]] },
  'rules.items': { label: 'Reglas', cols: '1fr 32px', blank: () => '', fields: [[null, 'text', 'Escribe una regla']] }
};
function listEditor(key) {
  const def = LISTS[key];
  const items = getPath(S.editing, key) || [];
  return `<div class="list-editor" data-list="${key}">
    ${items.map((it, i) => `<div class="le-row" style="grid-template-columns:${def.cols}">
      ${def.fields.map(([k, t, ph, full]) => {
        const v = k ? it[k] : it;
        const attr = `data-li="${i}" ${k ? `data-lk="${k}"` : ''}`;
        const style = full ? 'style="grid-column:1/-2"' : '';
        if (t === 'datetime') return `<input type="datetime-local" ${attr} data-t="date" value="${esc(toLocalInput(v))}" style="color-scheme:dark">`;
        if (t === 'textarea') return `<textarea ${attr} ${style} placeholder="${esc(ph)}">${esc(v)}</textarea>`;
        return `<input type="${t === 'date' ? 'date' : 'text'}" ${attr} value="${esc(v ?? '')}" placeholder="${esc(ph || '')}" ${t === 'date' ? 'style="color-scheme:dark"' : ''}>`;
      }).join('')}
      <button class="icon-btn danger" data-del="${i}" title="Quitar">${icon('i-x')}</button>
    </div>`).join('')}
    <button class="btn ghost sm" data-add style="align-self:flex-start">${icon('i-plus')}Añadir</button>
  </div>`;
}

function vEditor() {
  const e = S.editing;
  const tabs = [['general', 'General'], ['game', 'Servidor y juego'], ['mods', `Mods (${e.mods.length})`], ['content', 'Contenido'], ['links', 'Enlaces y estado']];
  let body = '';
  if (S.editorTab === 'general') body = `
    <div class="grid2">${f('event.name', 'Nombre del evento', { ph: 'Nex Championship', attrs: 'maxlength="60"' })}
      ${f('id', 'Identificador', { ph: 'nex-championship-2026', hint: S.isNew ? 'Minúsculas, números y guiones. No se puede cambiar después.' : 'No se puede cambiar.', attrs: S.isNew ? 'maxlength="48"' : 'disabled' })}</div>
    <div class="grid3">${f('category', 'Categoría', { ph: 'Torneo, Survival…' })}${f('event.edition', 'Edición / subtítulo', { ph: 'Temporada de invierno' })}${f('event.organizer', 'Organizador')}</div>
    ${f('event.tagline', 'Frase principal', { ph: '64 jugadores. Un solo campeón.' })}
    ${f('event.description', 'Descripción', { type: 'textarea' })}
    <div class="grid2">${f('event.startsAt', 'Empieza', { type: 'datetime', hint: 'Vacío = servidor abierto siempre' })}${f('event.endsAt', 'Termina', { type: 'datetime' })}</div>
    <div class="grid4">${f('event.accent', 'Color principal', { type: 'color' })}${f('event.accent2', 'Color secundario', { type: 'color' })}
      ${f('visibility', 'Visibilidad', { opts: [['draft', 'Borrador (oculto)'], ['private', 'Privado (con código)'], ['public', 'Público (todos)']] })}
      <label class="field"><span>Destacado</span><div style="height:40px;display:flex;align-items:center">${f('featured', 'Seleccionado por defecto', { type: 'check' })}</div></label></div>
    <div class="grid2">${f('event.banner', 'Imagen de fondo (URL https, opcional)', { ph: 'https://…/banner.jpg' })}${f('event.icon', 'Icono (URL https, opcional)', { ph: 'https://…/icono.png' })}</div>`;
  if (S.editorTab === 'game') body = `
    <h3 class="sub">Servidor</h3>
    <div class="grid3">${f('server.name', 'Nombre del servidor')}${f('server.host', 'Dirección (IP o dominio)', { ph: 'play.tuserver.com' })}${f('server.port', 'Puerto', { type: 'number' })}</div>
    ${f('server.autoJoin', 'Entrar directamente al servidor al pulsar Jugar', { type: 'check' })}
    <h3 class="sub">Minecraft</h3>
    <div class="grid3">${f('game.minecraft', 'Versión', { ph: '1.21.1' })}${f('game.loader', 'Loader', { opts: [['vanilla', 'Vanilla'], ['fabric', 'Fabric'], ['quilt', 'Quilt']] })}${f('game.loaderVersion', 'Versión del loader', { ph: 'latest' })}</div>
    <div class="grid3">${f('game.recommendedRam', 'RAM recomendada (MB)', { type: 'number' })}${f('game.minRam', 'RAM mínima (MB)', { type: 'number' })}${f('game.jvmArgs', 'Argumentos JVM extra')}</div>
    ${f('game.strictMods', 'Protección de mods: quitar cualquier mod que no esté en la lista (anti-trampas)', { type: 'check' })}
    <h3 class="sub">Cuentas permitidas</h3>
    <div class="row">${f('auth.microsoft', 'Microsoft (premium)', { type: 'check' })}${f('auth.offline', 'Offline (no premium)', { type: 'check' })}</div>`;
  if (S.editorTab === 'mods') body = `
    <p style="color:var(--muted);margin-bottom:12px">Pega un enlace de Modrinth (o el nombre del proyecto) y se añadirá la versión compatible con Minecraft ${esc(e.game.minecraft)} · ${esc(e.game.loader)}, con su verificación SHA-1. También vale una URL https a un .jar.</p>
    <form class="mods-add" id="mod-add"><input class="input" id="mod-input" placeholder="https://modrinth.com/mod/sodium"><button class="btn primary" id="mod-btn">${icon('i-plus')}Añadir</button></form>
    <div class="stack" style="margin-top:14px;gap:8px">${e.mods.map((m, i) => `
      <div class="mod-row"><span class="mi">${icon('i-cube')}</span><div><b>${esc(m.name)}${m.version ? ` <small style="color:var(--dim)">${esc(m.version)}</small>` : ''}</b><span>${esc(m.file || m.url)} ${m.sha1 ? '· SHA-1 ✓' : '· sin verificación'}${m.size ? ` · ${(m.size / 1048576).toFixed(1)} MB` : ''}</span></div>
      <button class="icon-btn danger" data-mod-del="${i}">${icon('i-trash')}</button></div>`).join('') || '<div class="empty">Sin mods. El evento usará Minecraft sin modificar (más el loader elegido).</div>'}</div>`;
  if (S.editorTab === 'content') body = `
    <h3 class="sub">Reglas</h3>${f('rules.required', 'Obligatorio aceptar antes de jugar (si cambias las reglas, se vuelven a pedir)', { type: 'check' })}<div style="margin-top:10px">${listEditor('rules.items')}</div>
    <h3 class="sub">Cronograma</h3>${listEditor('schedule')}
    <h3 class="sub">Premios</h3>${listEditor('prizes')}
    <h3 class="sub">Noticias</h3>${listEditor('news')}`;
  if (S.editorTab === 'links') body = `
    <div class="grid3">${f('links.discord', 'Discord', { ph: 'https://discord.gg/…' })}${f('links.stream', 'Directo', { ph: 'https://twitch.tv/…' })}${f('links.web', 'Web', { ph: 'https://…' })}</div>
    <h3 class="sub">Mantenimiento</h3>
    ${f('maintenance.active', 'Bloquear el botón Jugar (modo mantenimiento)', { type: 'check' })}
    ${f('maintenance.message', 'Mensaje para los jugadores', { ph: 'Volvemos en 10 minutos' })}`;

  main.innerHTML = `
    <div class="head"><div><span class="eyebrow">${S.isNew ? 'Nuevo evento' : 'Editar evento'}</span><h1>${esc(e.event.name || 'Sin nombre')}</h1></div>
      <button class="btn ghost" id="back">Volver a eventos</button></div>
    <div class="editor">
      <div>
        <div class="tabs">${tabs.map(([k, l]) => `<button data-tab="${k}" class="${S.editorTab === k ? 'active' : ''}">${l}</button>`).join('')}</div>
        <div class="card stack" id="form">${body}</div>
        <div class="save-bar"><span id="save-state">${S.dirty ? 'Cambios sin guardar' : 'Sin cambios'}</span><span class="spacer"></span>
          <button class="btn ghost" id="cancel">Descartar</button><button class="btn primary" id="save">${icon('i-check')}${S.isNew ? 'Crear evento' : 'Guardar y publicar cambios'}</button></div>
      </div>
      <div class="preview"><div class="card"><span class="eyebrow">Vista previa en el launcher</span><div style="height:12px"></div>
        <div class="pv-card" id="pv-card"><small id="pv-cat"></small><b id="pv-name"></b></div>
        <div class="pv-play" id="pv-play">JUGAR</div>
        <p style="color:var(--dim);font-size:12px;margin-top:12px">${visChip(e.visibility)} &nbsp;Visibilidad actual</p></div></div>
    </div>`;
  $$('.sub', main).forEach(h => { h.style.cssText = 'font:700 14px var(--display);margin-top:8px;color:var(--muted)'; });
  paintPreview();

  $('#back').onclick = () => go('events');
  $('#cancel').onclick = async () => { if (!S.dirty || await modal({ title: '¿Descartar cambios?', ok: 'Descartar', danger: true })) { S.dirty = false; go('events'); } };
  $$('[data-tab]').forEach(b => b.onclick = () => { S.editorTab = b.dataset.tab; vEditor(); });
  $('#save').onclick = saveEvent;

  const form = $('#form');
  form.addEventListener('input', e => {
    const t = e.target;
    if (t.dataset.k) {
      let v = t.dataset.t === 'bool' ? t.checked : t.dataset.t === 'num' ? Number(t.value) : t.dataset.t === 'date' ? fromLocalInput(t.value) : t.value;
      if ((t.dataset.k.startsWith('links.') || t.dataset.k === 'event.banner' || t.dataset.k === 'event.icon') && v === '') v = null;
      setPath(S.editing, t.dataset.k, v);
    } else if (t.dataset.li !== undefined) {
      const key = t.closest('[data-list]').dataset.list;
      const arr = getPath(S.editing, key);
      const val = t.dataset.t === 'date' ? fromLocalInput(t.value) || '' : t.value;
      if (t.dataset.lk) arr[t.dataset.li][t.dataset.lk] = val; else arr[t.dataset.li] = val;
    }
    markDirty(); paintPreview();
  });
  form.addEventListener('change', e => { if (e.target.type === 'checkbox' || e.target.tagName === 'SELECT') { markDirty(); paintPreview(); } });
  form.addEventListener('click', e => {
    const list = e.target.closest('[data-list]');
    if (list && e.target.closest('[data-add]')) { getPath(S.editing, list.dataset.list).push(LISTS[list.dataset.list].blank()); markDirty(); vEditor(); }
    const del = e.target.closest('[data-del]');
    if (list && del) { getPath(S.editing, list.dataset.list).splice(Number(del.dataset.del), 1); markDirty(); vEditor(); }
    const md = e.target.closest('[data-mod-del]');
    if (md) { S.editing.mods.splice(Number(md.dataset.modDel), 1); markDirty(); vEditor(); }
  });
  const modForm = $('#mod-add');
  if (modForm) modForm.addEventListener('submit', async ev => {
    ev.preventDefault();
    const btn = $('#mod-btn'); btn.disabled = true; btn.textContent = 'Buscando…';
    try {
      const m = await api('POST', '/api/admin/mods/resolve', { input: $('#mod-input').value, minecraft: S.editing.game.minecraft, loader: S.editing.game.loader });
      if (S.editing.mods.some(x => x.url === m.url)) throw new Error('Ese mod ya está en la lista.');
      S.editing.mods.push(m); markDirty(); vEditor();
      toast('Mod añadido', `${m.name} ${m.version || ''}`);
    } catch (err) { fail(err); btn.disabled = false; btn.innerHTML = `${icon('i-plus')}Añadir`; }
  });
}

function markDirty() { S.dirty = true; const s = $('#save-state'); if (s) s.textContent = 'Cambios sin guardar'; }
function paintPreview() {
  const e = S.editing;
  const card = $('#pv-card'); if (!card) return;
  card.style.setProperty('--art', art(e));
  $('#pv-cat').textContent = e.category || 'Evento';
  $('#pv-name').textContent = e.event.name || 'Nombre del evento';
  $('#pv-play').style.setProperty('--pa', e.event.accent);
  $('#pv-play').style.setProperty('--pb', e.event.accent2);
}

async function saveEvent() {
  const e = S.editing;
  const btn = $('#save'); btn.disabled = true;
  try {
    const saved = S.isNew ? await api('POST', '/api/admin/events', e) : await api('PUT', `/api/admin/events/${encodeURIComponent(e.id)}`, e);
    S.dirty = false;
    await loadState();
    toast(S.isNew ? 'Evento creado' : 'Cambios publicados', S.isNew ? 'Está en borrador: publícalo cuando quieras.' : (saved.visibility === 'draft' ? 'El evento sigue oculto.' : 'Los launchers ya lo tienen actualizado.'));
    S.editing = structuredClone(S.data.events.find(x => x.id === saved.id));
    S.isNew = false;
    vEditor();
  } catch (err) { fail(err); } finally { const b = $('#save'); if (b) b.disabled = false; }
}

/* ───────── Códigos ───────── */
async function vCodes() {
  const evs = S.data.events;
  if (!S.codesEvent || !evs.some(e => e.id === S.codesEvent)) S.codesEvent = (evs.find(e => e.visibility === 'private') || evs[0])?.id || null;
  if (!S.codesEvent) { main.innerHTML = '<div class="head"><div><span class="eyebrow">Acceso</span><h1>Códigos</h1></div></div><div class="empty">Crea un evento primero.</div>'; return; }
  try { S.codes = await api('GET', `/api/admin/codes?eventId=${encodeURIComponent(S.codesEvent)}`); } catch (err) { fail(err); S.codes = []; }
  const ev = evs.find(e => e.id === S.codesEvent);
  const counts = { all: S.codes.length, free: S.codes.filter(c => !c.claimedBy && !c.revoked).length, used: S.codes.filter(c => c.claimedBy && !c.revoked).length, revoked: S.codes.filter(c => c.revoked).length };
  const q = S.codesSearch.toLowerCase();
  const rows = S.codes.filter(c => (S.codesFilter === 'all' || (S.codesFilter === 'free' && !c.claimedBy && !c.revoked) || (S.codesFilter === 'used' && c.claimedBy && !c.revoked) || (S.codesFilter === 'revoked' && c.revoked))
    && (!q || c.code.toLowerCase().includes(q) || c.label.toLowerCase().includes(q) || (c.claimedBy?.name || '').toLowerCase().includes(q)));

  main.innerHTML = `
    <div class="head"><div><span class="eyebrow">Acceso</span><h1>Códigos personales</h1><p>Cada código es único y aleatorio, y solo lo puede usar una persona: al canjearlo queda ligado a su cuenta.</p></div>
      <label class="field" style="min-width:260px"><span>Evento</span><select id="code-ev">${evs.map(e => `<option value="${esc(e.id)}" ${e.id === S.codesEvent ? 'selected' : ''}>${esc(e.event.name)} · ${VIS[e.visibility][0]}</option>`).join('')}</select></label></div>
    ${ev.visibility === 'public' ? `<div class="ci warn" style="margin-bottom:16px"><span class="dot">${icon('i-alert')}</span><div>Este evento es <b>público</b>: todos lo ven sin código. Hazlo privado en Eventos si quieres que solo entren quienes tengan código.</div></div>` : ''}
    ${ev.visibility === 'draft' ? `<div class="ci warn" style="margin-bottom:16px"><span class="dot">${icon('i-alert')}</span><div>Este evento está en <b>borrador</b>: los códigos no funcionarán hasta que lo hagas privado o público.</div></div>` : ''}
    <div class="card">
      <div class="card-head"><h3>${icon('i-plus')}Generar códigos</h3>
        <div class="filters" id="gen-mode"><button data-m="count" class="${S.genMode === 'count' ? 'active' : ''}">Cantidad</button><button data-m="people" class="${S.genMode === 'people' ? 'active' : ''}">Uno por persona</button></div></div>
      <form id="gen-form" class="row" style="align-items:flex-end">
        ${S.genMode === 'count'
          ? `<label class="field" style="width:160px"><span>Cuántos</span><input type="number" id="gen-count" min="1" max="1000" value="10"></label>`
          : `<label class="field" style="flex:1;min-width:280px"><span>Nombres (uno por línea): jugador, equipo o correo, para saber de quién es cada código</span><textarea id="gen-labels" placeholder="Ana\nLuis\nEquipo Rojo"></textarea></label>`}
        <button class="btn primary" id="gen-btn">${icon('i-ticket')}Generar</button>
      </form>
      ${S.generated ? `<div class="gen-out"><div class="row" style="margin-bottom:8px"><b style="color:var(--ok)">${S.generated.length} código(s) nuevos</b><span class="spacer"></span>
        <button class="btn ghost sm" id="gen-copy">${icon('i-copy')}Copiar</button><button class="btn ghost sm" id="gen-dl">${icon('i-download')}Descargar .txt</button></div>
        <pre>${esc(S.generated.map(c => c.label ? `${c.code}  ·  ${c.label}` : c.code).join('\n'))}</pre></div>` : ''}
    </div>
    <div class="card">
      <div class="card-head"><h3>${icon('i-list')}Códigos de «${esc(ev.event.name)}»</h3>
        <div class="row"><div class="filters" id="code-filter">${[['all', 'Todos'], ['free', 'Libres'], ['used', 'Usados'], ['revoked', 'Desactivados']].map(([k, l]) => `<button data-f="${k}" class="${S.codesFilter === k ? 'active' : ''}">${l} ${counts[k]}</button>`).join('')}</div>
        <input class="input" id="code-search" placeholder="Buscar código, nombre o jugador" style="width:240px;height:34px" value="${esc(S.codesSearch)}">
        <button class="btn ghost sm" id="csv">${icon('i-download')}CSV</button><button class="btn ghost sm" id="wl" title="Lista de jugadores que han canjeado, para la whitelist del servidor">${icon('i-users')}whitelist.json</button></div></div>
      ${S.selected.size ? `<div class="bulk"><b>${S.selected.size} seleccionado(s)</b><span class="spacer"></span>
        <button class="btn ghost sm" data-bulk="revoke">Desactivar</button><button class="btn ghost sm" data-bulk="restore">Reactivar</button>
        <button class="btn ghost sm" data-bulk="release">Liberar</button><button class="btn danger sm" data-bulk="delete">Eliminar</button></div>` : ''}
      ${rows.length ? `<table class="table"><thead><tr><th style="width:30px"><input type="checkbox" id="sel-all"></th><th>Código</th><th>Para</th><th>Estado</th><th style="text-align:right">Acciones</th></tr></thead><tbody>
        ${rows.map(c => `<tr data-code="${esc(c.code)}">
          <td><input type="checkbox" data-sel ${S.selected.has(c.code) ? 'checked' : ''}></td>
          <td class="code">${esc(c.code)}</td>
          <td>${esc(c.label) || '<span style="color:var(--dim)">—</span>'}</td>
          <td class="who">${c.revoked ? `<span class="st revoked">${icon('i-x')}Desactivado</span>` : c.claimedBy
            ? `<span class="st used">${icon('i-check')}${esc(c.claimedBy.name)}</span><small>${c.claimedBy.type === 'microsoft' ? 'Cuenta Microsoft verificada' : 'Cuenta offline · este dispositivo'} · ${esc(fmtDate(c.claimedAt))}</small>`
            : `<span class="st free">Libre</span>`}</td>
          <td style="text-align:right;white-space:nowrap">
            <button class="icon-btn" data-a="copy" title="Copiar">${icon('i-copy')}</button>
            ${c.claimedBy ? `<button class="icon-btn" data-a="release" title="Liberar: desvincular de la persona para que otra pueda usarlo">${icon('i-unlock')}</button>` : ''}
            ${c.revoked ? `<button class="icon-btn" data-a="restore" title="Reactivar">${icon('i-refresh')}</button>` : `<button class="icon-btn" data-a="revoke" title="Desactivar (retira el acceso al instante)">${icon('i-eye-off')}</button>`}
            <button class="icon-btn danger" data-a="delete" title="Eliminar">${icon('i-trash')}</button>
          </td></tr>`).join('')}
      </tbody></table>` : '<div class="empty">No hay códigos con este filtro.</div>'}
    </div>`;

  $('#code-ev').onchange = e => { S.codesEvent = e.target.value; S.selected.clear(); S.generated = null; vCodes(); };
  $$('#gen-mode button').forEach(b => b.onclick = () => { S.genMode = b.dataset.m; vCodes(); });
  $$('#code-filter button').forEach(b => b.onclick = () => { S.codesFilter = b.dataset.f; vCodes(); });
  let t; $('#code-search').oninput = e => { clearTimeout(t); t = setTimeout(() => { S.codesSearch = e.target.value; vCodes().then(() => { const i = $('#code-search'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }); }, 250); };
  $('#gen-form').onsubmit = async e => {
    e.preventDefault();
    const body = { eventId: S.codesEvent };
    if (S.genMode === 'count') body.count = Number($('#gen-count').value);
    else body.labels = $('#gen-labels').value.split('\n').map(s => s.trim()).filter(Boolean);
    if (body.labels && !body.labels.length) return toast('Escribe al menos un nombre', '', 'err');
    try { S.generated = await api('POST', '/api/admin/codes', body); toast(`${S.generated.length} código(s) generados`); await loadState(); vCodes(); } catch (err) { fail(err); }
  };
  if (S.generated) {
    const txt = S.generated.map(c => c.label ? `${c.label}: ${c.code}` : c.code).join('\n');
    $('#gen-copy').onclick = () => copy(txt, 'Códigos copiados');
    $('#gen-dl').onclick = () => download(`codigos-${S.codesEvent}.txt`, txt);
  }
  $('#csv').onclick = () => {
    const lines = [['codigo', 'para', 'estado', 'jugador', 'tipo', 'canjeado'].join(',')].concat(S.codes.map(c => [c.code, c.label, c.revoked ? 'desactivado' : c.claimedBy ? 'usado' : 'libre', c.claimedBy?.name || '', c.claimedBy?.type || '', c.claimedAt || ''].map(v => `"${String(v).replace(/"/g, '""')}"`).join(',')));
    download(`codigos-${S.codesEvent}.csv`, lines.join('\n'), 'text/csv');
  };
  $('#wl').onclick = async () => {
    try { const wl = await api('GET', `/api/admin/events/${encodeURIComponent(S.codesEvent)}/whitelist`); download('whitelist.json', JSON.stringify(wl, null, 2), 'application/json'); toast('whitelist.json descargado', `${wl.length} jugador(es). Cópialo a la carpeta del servidor y usa /whitelist reload.`); } catch (err) { fail(err); }
  };
  const all = $('#sel-all');
  if (all) all.onchange = () => { rows.forEach(c => (all.checked ? S.selected.add(c.code) : S.selected.delete(c.code))); vCodes(); };
  $$('[data-sel]').forEach(cb => cb.onchange = () => { const code = cb.closest('tr').dataset.code; cb.checked ? S.selected.add(code) : S.selected.delete(code); vCodes(); });
  $$('[data-a]').forEach(b => b.onclick = () => codeAction([b.closest('tr').dataset.code], b.dataset.a));
  $$('[data-bulk]').forEach(b => b.onclick = () => codeAction([...S.selected], b.dataset.bulk));
}

async function codeAction(codes, action) {
  if (action === 'copy') return copy(codes[0], 'Código copiado');
  const n = codes.length;
  const confirmText = {
    release: ['Liberar código', `${n} código(s) dejarán de estar ligados a su jugador. Quien lo tenía pierde el acceso y el código se podrá volver a usar.`],
    revoke: ['Desactivar código', `Quien lo haya canjeado perderá el acceso al instante. Puedes reactivarlo después.`],
    delete: ['Eliminar código', `Se eliminarán ${n} código(s) y sus jugadores perderán el acceso. No se puede deshacer.`]
  }[action];
  if (confirmText && !(await modal({ title: confirmText[0], text: confirmText[1], ok: confirmText[0].split(' ')[0], danger: action !== 'release' }))) return;
  try {
    const r = await api('POST', '/api/admin/codes/action', { codes, action });
    toast({ revoke: 'Desactivado', restore: 'Reactivado', release: 'Liberado', delete: 'Eliminado' }[action], `${r.count} código(s)`);
    codes.forEach(c => S.selected.delete(c));
    await loadState(); vCodes();
  } catch (err) { fail(err); }
}

/* ───────── Anuncio ───────── */
function vHub() {
  const h = S.data.hub;
  main.innerHTML = `
    <div class="head"><div><span class="eyebrow">Contenido</span><h1>Anuncio</h1><p>La barra que aparece en lo alto del launcher de todos los jugadores.</p></div></div>
    <div class="card stack">
      <label class="field"><span>Nombre del hub</span><input id="hub-name" value="${esc(h.name)}" maxlength="40"></label>
      <label class="field"><span>Texto del anuncio (vacío = sin barra)</span><input id="hub-ann" value="${esc(h.announcement)}" maxlength="160" placeholder="La final empieza a las 21:00 · ¡conéctate ya!"></label>
      <div><span class="eyebrow">Vista previa</span><div style="height:8px"></div><div class="announce-pv" id="hub-pv"><i></i><span></span></div></div>
      <div class="row"><span class="spacer"></span><button class="btn ghost" id="hub-clear">Quitar anuncio</button><button class="btn primary" id="hub-save">${icon('i-megaphone')}Publicar anuncio</button></div>
    </div>`;
  const pv = () => { $('#hub-pv span').textContent = $('#hub-ann').value || '(sin anuncio)'; $('#hub-pv').style.opacity = $('#hub-ann').value ? 1 : .4; };
  $('#hub-ann').oninput = pv; pv();
  const save = async ann => {
    try { await api('PUT', '/api/admin/hub', { name: $('#hub-name').value, announcement: ann }); await loadState(); toast(ann ? 'Anuncio publicado' : 'Anuncio retirado', 'Ya lo ven todos los launchers.'); vHub(); } catch (err) { fail(err); }
  };
  $('#hub-save').onclick = () => save($('#hub-ann').value);
  $('#hub-clear').onclick = () => save('');
}

/* ───────── Seguridad ───────── */
function vSecurity() {
  const m = S.me;
  main.innerHTML = `
    <div class="head"><div><span class="eyebrow">Cuenta</span><h1>Seguridad</h1><p>Protege el panel: quien entra aquí controla todos tus eventos.</p></div></div>
    <div class="grid2" style="align-items:start">
      <div>
        <div class="card"><div class="card-head"><h3>${icon('i-shield')}Estado</h3></div>${checkList()}</div>
        <div class="card"><div class="card-head"><h3>${icon('i-lock')}Verificación en dos pasos</h3>${m.twoFactor ? '<span class="st free">Activada</span>' : '<span class="st revoked">Desactivada</span>'}</div>
          <div id="tfa"></div></div>
      </div>
      <div>
        <div class="card"><div class="card-head"><h3>${icon('i-key')}Cambiar la clave de administración</h3></div>
          ${m.keyFixed ? `<p style="color:var(--muted);font-size:13px">La clave está guardada como secreto en el servidor y se cambia allí:<br><b>${esc(m.keyHint || 'variable ADMIN_KEY')}</b>.<br>Usa al menos 16 caracteres; al guardarla, la nueva clave funciona al momento.</p>` : ''}
          <form class="stack" id="key-form" ${m.keyFixed ? 'hidden' : ''}>
            <label class="field"><span>Clave actual</span><input type="password" id="k-cur" autocomplete="current-password" required></label>
            <label class="field"><span>Nueva clave (mínimo 16 caracteres)</span><input type="password" id="k-new" autocomplete="new-password" minlength="16" required></label>
            <label class="field"><span>Repite la nueva clave</span><input type="password" id="k-rep" autocomplete="new-password" required></label>
            <div class="row"><button type="button" class="btn ghost sm" id="k-gen">${icon('i-refresh')}Generar una clave segura</button><span class="spacer"></span><button class="btn primary">Cambiar clave</button></div>
            <div class="secret" id="k-out" hidden></div>
          </form></div>
        <div class="card"><div class="card-head"><h3>${icon('i-download')}Copia de seguridad</h3></div>
          <p style="color:var(--muted);font-size:13px;margin-bottom:12px">Descarga eventos, códigos y registro en un archivo. No incluye la clave, la verificación en dos pasos ni la firma de los accesos.</p>
          <button class="btn ghost" id="backup">${icon('i-download')}Descargar copia de seguridad</button></div>
        <div class="card"><div class="card-head"><h3>${icon('i-users')}Sesiones</h3></div>
          <p style="color:var(--muted);font-size:13px;margin-bottom:12px">Si has entrado en un ordenador ajeno o crees que alguien tiene tu sesión, ciérralas todas.</p>
          <button class="btn ghost" id="kill-sessions">${icon('i-logout')}Cerrar todas las demás sesiones</button></div>
        <div class="card danger-zone"><div class="card-head"><h3 style="color:#ff8aa3">${icon('i-alert')}Zona de emergencia</h3></div>
          <p style="color:var(--muted);font-size:13px;margin-bottom:12px">Si sospechas una filtración masiva: invalida todos los accesos a eventos privados. Cada jugador tendrá que volver a canjear <b>su propio</b> código (siguen ligados a su cuenta, así que nadie más puede usarlos).</p>
          <button class="btn danger" id="rotate">${icon('i-refresh')}Invalidar todos los accesos privados</button></div>
      </div>
    </div>`;
  renderTfa();

  $('#k-gen').onclick = () => {
    const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
    const arr = crypto.getRandomValues(new Uint32Array(28));
    const k = Array.from(arr, n => abc[n % abc.length]).join('');
    $('#k-new').value = k; $('#k-rep').value = k;
    $('#k-out').hidden = false; $('#k-out').textContent = k;
    toast('Clave generada', 'Guárdala en tu gestor de contraseñas antes de confirmar.');
  };
  $('#key-form').onsubmit = async e => {
    e.preventDefault();
    if ($('#k-new').value !== $('#k-rep').value) return toast('Las claves no coinciden', '', 'err');
    try { await api('POST', '/api/admin/security/key', { current: $('#k-cur').value, next: $('#k-new').value }); toast('Clave cambiada', 'Se cerraron las demás sesiones.'); vSecurity(); } catch (err) { fail(err); }
  };
  $('#backup').onclick = async () => {
    try { const b = await api('GET', '/api/admin/backup'); download(`nex-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(b, null, 2), 'application/json'); toast('Copia descargada', 'Guárdala en un lugar seguro: contiene los códigos.'); } catch (err) { fail(err); }
  };
  $('#kill-sessions').onclick = async () => { try { await api('POST', '/api/admin/security/sessions/revoke'); toast('Sesiones cerradas', 'Solo queda abierta esta.'); } catch (err) { fail(err); } };
  $('#rotate').onclick = async () => {
    if (!(await modal({ title: 'Invalidar todos los accesos privados', text: 'Todos los jugadores perderán el acceso a los eventos privados hasta que vuelvan a canjear su código.', ok: 'Invalidar', danger: true, typed: 'INVALIDAR' }))) return;
    try { await api('POST', '/api/admin/security/rotate-tickets'); toast('Accesos invalidados', 'Los launchers se han actualizado al instante.'); } catch (err) { fail(err); }
  };
}

function renderTfa() {
  const box = $('#tfa');
  if (S.me.twoFactor) {
    box.innerHTML = `<p style="color:var(--muted);font-size:13px;margin-bottom:12px">Para entrar se pide la clave y un código de 6 dígitos de tu app.</p>
      <details><summary style="cursor:pointer;color:var(--muted);font-size:13px">Desactivar (no recomendado)</summary>
      <form class="stack" id="tfa-off" style="margin-top:12px"><label class="field"><span>Clave de administración</span><input type="password" id="off-key" required></label>
      <label class="field"><span>Código actual de la app</span><input id="off-otp" inputmode="numeric" maxlength="6" required></label>
      <button class="btn danger">Desactivar verificación en dos pasos</button></form></details>`;
    $('#tfa-off').onsubmit = async e => {
      e.preventDefault();
      try { await api('POST', '/api/admin/security/2fa/disable', { key: $('#off-key').value, otp: $('#off-otp').value }); S.me.twoFactor = false; toast('2FA desactivada', '', 'err'); await loadState(); vSecurity(); } catch (err) { fail(err); }
    };
    return;
  }
  if (!S.pendingTotp) {
    box.innerHTML = `<p style="color:var(--muted);font-size:13px;margin-bottom:12px">Además de la clave, se pedirá un código de 6 dígitos que cambia cada 30 segundos en tu móvil (Google Authenticator, Microsoft Authenticator, Authy, 1Password…).</p>
      <button class="btn primary" id="tfa-start">${icon('i-shield')}Activar verificación en dos pasos</button>`;
    $('#tfa-start').onclick = async () => { try { S.pendingTotp = await api('POST', '/api/admin/security/2fa/setup'); renderTfa(); } catch (err) { fail(err); } };
    return;
  }
  const qr = qrcode(0, 'M'); qr.addData(S.pendingTotp.otpauth); qr.make();
  box.innerHTML = `<div class="qr"><div class="qr-box"><img src="${qr.createDataURL(6, 0)}" alt="Código QR"></div>
    <div class="stack" style="gap:10px"><b>1. Escanea el QR con tu app</b><span style="color:var(--muted);font-size:12.5px">¿No puedes escanear? Introduce esta clave a mano:</span><div class="secret">${esc(S.pendingTotp.secret.replace(/(.{4})/g, '$1 ').trim())}</div></div></div>
    <form class="row" id="tfa-confirm" style="margin-top:16px;align-items:flex-end"><label class="field" style="flex:1"><span>2. Escribe el código que muestra la app</span><input id="tfa-code" inputmode="numeric" maxlength="6" placeholder="000000" class="otp" style="height:46px!important;font-size:20px!important"></label>
    <button class="btn primary" style="height:46px">Confirmar y activar</button></form>`;
  $('#tfa-code').focus();
  $('#tfa-confirm').onsubmit = async e => {
    e.preventDefault();
    try { await api('POST', '/api/admin/security/2fa/enable', { otp: $('#tfa-code').value }); S.pendingTotp = null; S.me.twoFactor = true; toast('¡Verificación en dos pasos activada!', 'A partir de ahora se pedirá al entrar.'); await loadState(); vSecurity(); } catch (err) { fail(err); }
  };
}

/* ───────── Registro ───────── */
function vAudit() {
  main.innerHTML = `<div class="head"><div><span class="eyebrow">Seguridad</span><h1>Registro de actividad</h1><p>Cada acción del panel, inicio de sesión y canje de código, con su IP.</p></div>
    <button class="btn ghost" id="refresh">${icon('i-refresh')}Actualizar</button></div>
    <div class="card"><div class="audit">${auditRows(S.data.audit)}</div></div>`;
  $('#refresh').onclick = async () => { await loadState(); vAudit(); };
}

/* ───────── Arranque ───────── */
async function boot() {
  S.me = await api('GET', '/api/admin/me');
  await loadState();
  $('#login').hidden = true; $('#app').hidden = false;
  render();
  clearInterval(poll);
  poll = setInterval(async () => {
    try {
      await loadState();
      if (S.view === 'overview') vOverview();
    } catch { /* sesión caducada: ya se muestra el login */ }
  }, 15000);
}

api('GET', '/api/admin/me').then(() => boot()).catch(() => { $('#login').hidden = false; $('#login-key').focus(); });
