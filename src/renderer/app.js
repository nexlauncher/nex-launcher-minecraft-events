'use strict';
/* ════════════════════════════════════════════════════════════════
   NEX LAUNCHER — Renderer v2 (hub de eventos)
   ════════════════════════════════════════════════════════════════ */

const api = window.nex;
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (id, cls = '') => `<svg class="${cls}"><use href="#${id}"/></svg>`;

const STEP_LABELS = ['Cuenta', 'Java', 'Loader', 'Archivos', 'Minecraft', 'Inicio'];
const LOADER_NAMES = { vanilla: 'Vanilla', fabric: 'Fabric', quilt: 'Quilt' };
const PHASE_LABEL = { upcoming: 'Próximamente', live: 'En directo', ended: 'Finalizado', open: 'Abierto' };

const state = {
  info: null,
  events: [],
  manifest: null,          // evento seleccionado
  hub: null,
  source: null,
  privateEnabled: false,
  settings: null,
  accounts: { accounts: [], activeId: null },
  rulesAccepted: false,
  phase: 'idle',           // idle | busy | running
  pings: {},
  heads: {},             // cabezas renderizadas desde la skin real (cuentas Microsoft)
  eventFilter: 'all',
  logs: [],
  logFilter: 'all',
  logSearch: '',
  unseenErrors: 0,
  page: 'home'
};

const fmtDate = new Intl.DateTimeFormat('es', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const fmtTime = new Intl.DateTimeFormat('es', { hour: '2-digit', minute: '2-digit' });
const fmtDay = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short' });
const fmtNews = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'long', year: 'numeric' });
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

/* ───────────────────────── Theme ───────────────────────── */
const hexRgb = hex => { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const rgba = (hex, a) => `rgba(${hexRgb(hex).join(',')},${a})`;

function applyTheme(ev) {
  const root = document.documentElement.style;
  root.setProperty('--accent', ev.accent);
  root.setProperty('--accent-2', ev.accent2);
  root.setProperty('--accent-rgb', hexRgb(ev.accent).join(', '));
  root.setProperty('--accent-2-rgb', hexRgb(ev.accent2).join(', '));
  const hero = $('#hero'), bg = $('#bg-banner');
  hero.classList.remove('has-banner'); bg.classList.remove('on');
  if (ev.banner) {
    const img = new Image();
    img.onload = () => {
      if (state.manifest?.event.banner !== ev.banner) return;
      hero.style.setProperty('--banner', `url("${ev.banner}")`); hero.classList.add('has-banner');
      bg.style.backgroundImage = `url("${ev.banner}")`; bg.classList.add('on');
    };
    img.src = ev.banner;
  }
  Background.setColors(ev.accent, ev.accent2);
}

/* ───────────────────────── Toasts & dialogs ───────────────────────── */
function toast(title, body = '', kind = 'info', ms = 4200) {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  const ic = kind === 'ok' ? 'i-check' : kind === 'err' ? 'i-alert' : 'i-info';
  el.innerHTML = `<div class="t-icon">${icon(ic)}</div><div><b>${esc(title)}</b>${body ? `<span>${esc(body)}</span>` : ''}</div>`;
  $('#toasts').appendChild(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 320); }, ms);
}
const openModal = id => { $(id).hidden = false; };
const closeModal = id => { $(id).hidden = true; };
$$('.modal-root').forEach(root => {
  root.addEventListener('mousedown', e => { if (e.target === root) root.hidden = true; });
  $$('[data-close]', root).forEach(b => b.addEventListener('click', () => { root.hidden = true; }));
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') $$('.modal-root').forEach(m => { m.hidden = true; }); });
function showError(title, message) {
  $('#error-title').textContent = title;
  $('#error-body').textContent = message;
  openModal('#modal-error');
}
$('#error-console').addEventListener('click', () => { closeModal('#modal-error'); navigate('console'); });

/* ───────────────────────── Navigation ───────────────────────── */
function navigate(page) {
  state.page = page;
  $$('.tab').forEach(b => b.classList.toggle('active', b.dataset.page === page));
  $$('[data-page-btn]').forEach(b => b.classList.toggle('active', b.dataset.pageBtn === page));
  $$('.page').forEach(p => p.classList.toggle('active', p.id === `page-${page}`));
  moveIndicator();
  if (page === 'skins') Skins.open(); else Skins.close();
  if (page === 'console') {
    state.unseenErrors = 0; updateBadge();
    const c = $('#console'); c.scrollTop = c.scrollHeight;
  }
}
function moveIndicator() {
  const tab = $(`.tab[data-page="${state.page}"]`);
  const tabs = $('#tabs');
  tabs.classList.toggle('none', !tab);
  if (!tab) return;
  const ind = $('#tabs-indicator');
  ind.style.width = `${tab.offsetWidth}px`;
  ind.style.transform = `translateX(${tab.offsetLeft}px)`;
}
$$('.tab').forEach(b => b.addEventListener('click', () => navigate(b.dataset.page)));
$$('[data-page-btn]').forEach(b => b.addEventListener('click', () => navigate(state.page === b.dataset.pageBtn ? 'home' : b.dataset.pageBtn)));
$$('[data-goto]').forEach(b => b.addEventListener('click', () => navigate(b.dataset.goto)));
window.addEventListener('resize', moveIndicator);

$$('[data-win]').forEach(b => b.addEventListener('click', () => api.window[b.dataset.win]()));
api.window.onState(({ maximized }) => document.body.classList.toggle('maximized', maximized));

/* ───────────────────────── Event state helpers ───────────────────────── */
function eventPhase(ev, now = Date.now()) {
  const start = ev.event.startsAt ? Date.parse(ev.event.startsAt) : null;
  const end = ev.event.endsAt ? Date.parse(ev.event.endsAt) : null;
  if (!start && !end) return { phase: 'open', target: null };
  if (start && now < start) return { phase: 'upcoming', target: start };
  if (end && now < end) return { phase: 'live', target: end };
  if (!end) return { phase: 'live', target: null };
  return { phase: 'ended', target: null };
}
const statusChip = ev => {
  const { phase } = eventPhase(ev);
  return `<span class="status-chip ${phase}"><i></i><span>${PHASE_LABEL[phase]}</span></span>`;
};

/* ───────────────────────── Selected event ───────────────────────── */
function renderEvent() {
  const m = state.manifest;
  const ev = m.event;
  document.title = `${ev.name} · Nex Launcher`;
  $('#hero-title').textContent = ev.name;
  $('#hero-edition').textContent = ev.edition;
  $('#hero-tagline').textContent = ev.tagline;
  $('#hero-category').textContent = m.category;
  $('#hero-private').hidden = !m.private;

  // Página de evento
  $('#event-h2').textContent = ev.name;
  $('#event-desc').textContent = ev.description || ev.tagline;
  $('#ev-category').textContent = m.category;
  $('#ev-private').hidden = !m.private;
  $('#ev-code').textContent = m.code || '';
  $('#leave-event').hidden = !m.private;

  // Enlaces
  const linkDefs = [['discord', 'Discord', 'i-chat'], ['stream', 'Ver directo', 'i-live'], ['web', 'Web', 'i-globe']];
  $('#hero-links').innerHTML = linkDefs.filter(([k]) => m.links[k])
    .map(([k, label, ic]) => `<button class="link-btn" data-url="${esc(m.links[k])}">${icon(ic)}${label}${icon('i-external', 'ext')}</button>`).join('')
    + (m.schedule.length || m.rules.items.length || m.prizes.length ? `<button class="link-btn" data-goto-event>${icon('i-calendar')}Cronograma y reglas</button>` : '');
  $$('#hero-links [data-url]').forEach(b => b.addEventListener('click', () => api.shell.openExternal(b.dataset.url).catch(() => {})));
  $('#hero-links [data-goto-event]')?.addEventListener('click', () => navigate('event'));

  // Servidor
  $('#server-name').textContent = m.server.name;
  $('#server-host').textContent = m.server.host ? `${m.server.host}${m.server.port !== 25565 ? ':' + m.server.port : ''}` : 'Sin servidor';
  $('#server-icon').innerHTML = `<img src="${esc(ev.icon || 'assets/logo.png')}" alt="">`;
  paintServer(state.pings[m.id]);

  // Lanzamiento
  const g = m.game;
  $('#tag-version').textContent = `Minecraft ${g.minecraft}`;
  $('#tag-loader').textContent = LOADER_NAMES[g.loader] || g.loader;
  $('#tag-loader').hidden = g.loader === 'vanilla';
  $('#news-eyebrow').textContent = ev.name;

  lastCd = {};
  renderTimeline(); renderPrizes(); renderRules(); renderNews(); renderSpec();
  tickCountdown();
  updateReadiness();
}

let lastCd = {};
function tickCountdown() {
  if (!state.manifest) return;
  const m = state.manifest;
  const { phase, target } = eventPhase(m);
  const st = $('#hero-status');
  st.className = `status-chip ${phase}`;
  st.querySelector('span').textContent = PHASE_LABEL[phase];

  $('#cd-wrap').classList.toggle('hidden', !target);
  $('#cd-label').textContent = phase === 'live' ? 'Termina en' : 'Empieza en';
  const ev = m.event;
  $('#hero-date').textContent = phase === 'upcoming' ? `${cap(fmtDate.format(new Date(ev.startsAt)))} · hora local`
    : phase === 'live' && ev.endsAt ? `Hasta el ${fmtDate.format(new Date(ev.endsAt))}` : '';

  if (target) {
    const diff = Math.max(0, Math.floor((target - Date.now()) / 1000));
    const parts = { d: Math.floor(diff / 86400), h: Math.floor(diff % 86400 / 3600), m: Math.floor(diff % 3600 / 60), s: diff % 60 };
    for (const [k, v] of Object.entries(parts)) {
      const el = $(`[data-cd="${k}"]`);
      const txt = String(v).padStart(2, '0');
      if (lastCd[k] !== txt) { el.textContent = txt; el.classList.remove('tick'); void el.offsetWidth; el.classList.add('tick'); lastCd[k] = txt; }
    }
  }
  renderNextUp();
}

function renderTimeline() {
  const items = state.manifest.schedule;
  const now = Date.now();
  const times = items.map(i => Date.parse(i.time));
  $('#tz-label').textContent = Intl.DateTimeFormat().resolvedOptions().timeZone.replace('_', ' ');
  $('#timeline').innerHTML = items.length ? items.map((it, i) => {
    const t = times[i], next = times[i + 1];
    const cls = !isNaN(t) && now >= t ? (next ? (now < next ? 'now' : 'done') : (now - t < 3600e3 ? 'now' : 'done')) : '';
    const when = isNaN(t) ? esc(it.time) : `${cap(fmtDay.format(new Date(t)))} · ${fmtTime.format(new Date(t))}`;
    return `<li class="${cls}"><div class="tl-time">${when}${cls === 'now' ? '<span class="now-badge">AHORA</span>' : ''}</div>
      <div class="tl-title">${esc(it.title)}</div>${it.detail ? `<div class="tl-detail">${esc(it.detail)}</div>` : ''}</li>`;
  }).join('') : '<li><div class="tl-detail">El cronograma se publicará pronto.</div></li>';
}

function renderNextUp() {
  const now = Date.now();
  const next = state.manifest.schedule.map(i => ({ ...i, t: Date.parse(i.time) })).filter(i => i.t > now).sort((a, b) => a.t - b.t)[0];
  $('#next-card').hidden = !next;
  if (!next) return;
  const mins = Math.round((next.t - now) / 60000);
  $('#next-time').textContent = mins < 1440 ? fmtTime.format(new Date(next.t)) : cap(fmtDay.format(new Date(next.t)));
  $('#next-rel').textContent = mins < 60 ? `en ${mins} min` : mins < 1440 ? `en ${Math.round(mins / 60)} h` : `en ${Math.round(mins / 1440)} días`;
  $('#next-title').textContent = next.title;
  $('#next-detail').textContent = next.detail || '';
}

function renderPrizes() {
  const p = state.manifest.prizes;
  $('#prizes-card').hidden = !p.length;
  $('#prizes').innerHTML = p.map(x => `<div class="prize"><b>${esc(x.place)}</b><span>${esc(x.title)}</span><em>${esc(x.reward)}</em></div>`).join('');
}

function renderRules() {
  const items = state.manifest.rules.items;
  const html = items.map(r => `<li>${esc(r)}</li>`).join('');
  $('#rules').innerHTML = html;
  $('#rules-modal-list').innerHTML = html;
  $('#rules-modal-title').textContent = `Reglamento · ${state.manifest.event.name}`;
  $('#rules-card').hidden = !items.length;
  const st = $('#rules-state');
  st.textContent = state.rulesAccepted ? 'Aceptado' : 'Pendiente';
  st.classList.toggle('ok', state.rulesAccepted);
  $('#rules-accept-inline').hidden = state.rulesAccepted;
}

function renderNews() {
  const news = state.manifest.news;
  const cover = n => (n.image && /^https:\/\//.test(n.image) ? `style="background-image:url('${esc(n.image)}')"` : '');
  $('#news-grid').innerHTML = news.length ? news.map(n => `
    <article class="glass news-card">
      <div class="news-cover" ${cover(n)}>${n.image ? '' : '<div class="cover-art"></div><img src="assets/logo.png" alt="">'}</div>
      <div class="news-body">
        <div class="news-meta"><span class="nm-tag">${esc(n.tag || 'Noticia')}</span>${n.date ? `<time>${esc(fmtNews.format(new Date(n.date)))}</time>` : ''}</div>
        <h3>${esc(n.title)}</h3><p>${esc(n.body)}</p>
      </div>
    </article>`).join('') : '<p class="page-sub">No hay noticias todavía.</p>';

  $('#news-mini').innerHTML = news.length ? news.slice(0, 2).map(n => `
    <button class="news-item">
      <span class="news-thumb" ${cover(n)}>${n.image ? '' : icon('i-news')}</span>
      <div><span class="nm-tag">${esc(n.tag || 'Noticia')}</span><h4>${esc(n.title)}</h4>${n.date ? `<time>${esc(fmtNews.format(new Date(n.date)))}</time>` : ''}</div>
    </button>`).join('') : '<p class="page-sub">Sin novedades.</p>';
  $$('#news-mini .news-item').forEach(b => b.addEventListener('click', () => navigate('news')));
}

function renderSpec() {
  const m = state.manifest; const g = m.game;
  const rows = [
    ['Minecraft', g.minecraft],
    ['Loader', g.loader === 'vanilla' ? 'Vanilla' : `${LOADER_NAMES[g.loader] || g.loader} ${g.loaderVersion === 'latest' ? '(última estable)' : g.loaderVersion}`],
    ['Mods del evento', String(m.mods.length)],
    ['Protección de mods', g.strictMods ? 'Estricta' : 'Desactivada'],
    ['RAM recomendada', `${(g.recommendedRam / 1024).toFixed(1)} GB`],
    ['Cuentas', [m.auth.microsoft && 'Microsoft', m.auth.offline && 'Offline'].filter(Boolean).join(' · ')],
    ['Origen', `${m.private ? 'Privado' : { remote: 'Remoto (en vivo)', cache: 'Caché sin conexión', local: 'Local' }[state.source]} · rev. ${m.revision}`]
  ];
  $('#instance-spec').innerHTML = rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('');
}

/* ───────────────────────── Event cards ───────────────────────── */
function cardArt(ev) {
  const { accent: a, accent2: b, banner } = ev.event;
  if (banner) return `linear-gradient(0deg, rgba(8,6,15,.2), rgba(8,6,15,.2)), url("${banner}") center/cover`;
  return `radial-gradient(90% 110% at 90% 0%, ${rgba(b, .75)}, transparent 60%), radial-gradient(80% 90% at 0% 100%, ${rgba(a, .55)}, transparent 70%), linear-gradient(140deg, ${rgba(a, .9)}, #120d22 75%)`;
}

function renderEventCards() {
  const row = $('#event-row');
  const filtered = state.events.filter(ev => {
    const f = state.eventFilter;
    if (f === 'all') return true;
    if (f === 'private') return ev.private;
    const p = eventPhase(ev).phase;
    return f === 'live' ? (p === 'live' || p === 'open') : p === f;
  });
  row.innerHTML = filtered.map(ev => {
    const p = state.pings[ev.id];
    const sel = ev.id === state.manifest?.id;
    const players = p?.online ? `<span class="on">${icon('i-users')}${p.players.online}/${p.players.max}</span>` : `<span>${icon('i-users')}—</span>`;
    return `<button class="ev-card ${sel ? 'selected' : ''}" data-id="${esc(ev.id)}"
        style="--art:${esc(cardArt(ev))};--c1:${ev.event.accent};--c2:${ev.event.accent2};--glow:${rgba(ev.event.accent, .8)}">
      <div class="ev-emblem"><i class="ring"></i>${ev.event.icon ? `<img src="${esc(ev.event.icon)}" alt="">` : '<i class="core"></i>'}</div>
      <div class="ev-top">${statusChip(ev)}${ev.private ? `<span class="ev-lock" title="Evento privado">${icon('i-lock')}</span>` : ''}${sel ? `<span class="ev-check">${icon('i-check')}</span>` : ''}</div>
      <div class="ev-body">
        <div class="ev-cat">${esc(ev.category)}</div>
        <div class="ev-name">${esc(ev.event.name)}</div>
        <div class="ev-meta"><span>${icon('i-cube')}${esc(ev.game.minecraft)}${ev.game.loader !== 'vanilla' ? ' · ' + esc(LOADER_NAMES[ev.game.loader] || ev.game.loader) : ''}</span>${players}</div>
      </div>
    </button>`;
  }).join('') + (filtered.length ? '' : '<div class="events-empty">No hay eventos en esta categoría.</div>')
    + `<button class="ev-join" id="join-card"><span class="plus">${icon('i-plus')}</span>Unirse con código<span>Eventos y servidores privados</span></button>`;

  $$('.ev-card', row).forEach(c => c.addEventListener('click', () => selectEvent(c.dataset.id)));
  $('#join-card').addEventListener('click', openJoin);
}

$$('#event-filters button').forEach(b => b.addEventListener('click', () => {
  $$('#event-filters button').forEach(x => x.classList.toggle('active', x === b));
  state.eventFilter = b.dataset.filter; renderEventCards();
}));
$$('[data-scroll]').forEach(b => b.addEventListener('click', () => { $('#event-row').scrollBy({ left: Number(b.dataset.scroll) * 532 }); }));
$('#event-row').addEventListener('wheel', e => { if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { e.currentTarget.scrollLeft += e.deltaY; e.preventDefault(); } }, { passive: false });

async function selectEvent(id, { silent = false } = {}) {
  if (state.manifest?.id === id && !silent) return;
  try {
    if (!silent) await api.events.select(id);
  } catch (err) { toast('No se puede cambiar de evento', err.message, 'err'); return; }
  state.manifest = state.events.find(e => e.id === id) || state.events[0];
  state.rulesAccepted = await api.rules.status();
  applyTheme(state.manifest.event);
  renderEvent();
  renderEventCards();
  setupSettings.refresh?.();
  refreshServer();
  const hero = $('#hero');
  hero.animate([{ opacity: .4, transform: 'scale(.99)' }, { opacity: 1, transform: 'none' }], { duration: 450, easing: 'cubic-bezier(.2,.8,.2,1)' });
}

function applyLoad(res) {
  state.events = res.events;
  state.hub = res.hub;
  state.source = res.source;
  state.privateEnabled = res.privateEnabled;
  const ann = res.hub?.announcement;
  $('#announce').hidden = !ann;
  document.body.classList.toggle('has-announce', !!ann);
  $('#announce-text').textContent = ann || '';
}

/* ───────────────────────── Actualización en vivo ───────────────────────── */
function notifyRevoked(res) {
  for (const r of res.revoked || []) {
    const why = { revoked: 'La organización ha desactivado tu código.', released: 'Tu código se ha desvinculado de tu cuenta.', gone: 'El evento ya no está disponible.' }[r.reason] || '';
    toast(`Acceso retirado: ${r.name}`, why, 'err', 8000);
  }
}

api.events.onUpdated(async res => {
  const before = new Set(state.events.map(e => e.id));
  const prevSelected = state.manifest?.id;
  applyLoad(res);
  notifyRevoked(res);
  const fresh = state.events.filter(e => !before.has(e.id));
  // Si el evento seleccionado desaparece se cambia al que indique el launcher.
  const stillThere = state.events.some(e => e.id === prevSelected);
  await selectEvent(stillThere ? prevSelected : res.selectedId, { silent: true });
  for (const ev of fresh.slice(0, 3)) toast('¡Nuevo evento disponible!', ev.event.name, 'ok', 7000);
  if (!stillThere && prevSelected) toast('El evento que tenías abierto ya no está disponible', '', 'info', 6000);
});

/* ───────────────────────── Private events ───────────────────────── */
function openJoin() {
  $('#join-code').value = ''; $('#join-error').textContent = '';
  openModal('#modal-join');
  setTimeout(() => $('#join-code').focus(), 60);
}
$('#join-open').addEventListener('click', openJoin);
// Formato automático XXXX-XXXX-XXXX mientras se escribe.
$('#join-code').addEventListener('input', e => {
  const raw = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
  e.target.value = raw.replace(/(.{4})(?=.)/g, '$1-');
});
$('#join-form').addEventListener('submit', async e => {
  e.preventDefault();
  const input = $('#join-code');
  const btn = $('#join-submit');
  btn.disabled = true; $('#join-error').textContent = '';
  try {
    const res = await api.events.join(input.value);
    applyLoad(res);
    closeModal('#modal-join');
    await selectEvent(res.selectedId, { silent: true });
    toast('¡Te has unido!', res.joined, 'ok');
    navigate('home');
  } catch (err) {
    $('#join-error').textContent = err.message;
    input.classList.remove('shake'); void input.offsetWidth; input.classList.add('shake');
  } finally { btn.disabled = false; }
});
$('#leave-event').addEventListener('click', async () => {
  const m = state.manifest;
  if (!m.private || !confirm(`¿Abandonar «${m.event.name}»? Podrás volver a unirte con el código.`)) return;
  try {
    const res = await api.events.leave(m.code);
    applyLoad(res);
    await selectEvent(res.selectedId, { silent: true });
    navigate('home');
    toast('Has abandonado el evento', m.event.name);
  } catch (err) { toast('No se pudo abandonar', err.message, 'err'); }
});

/* ───────────────────────── Server status ───────────────────────── */
function paintServer(s) {
  const st = $('#server-state');
  if (!s) { st.className = 'server-state'; st.querySelector('span').textContent = 'Comprobando'; return; }
  if (s.online) {
    st.className = 'server-state on'; st.querySelector('span').textContent = 'En línea';
    $('#server-players').textContent = `${s.players.online}/${s.players.max}`;
    $('#server-ping').textContent = `${s.latency} ms`;
    $('#server-version').textContent = s.version || '';
    $('#server-motd').textContent = s.motd || '';
    $('#server-meter').style.width = `${s.players.max ? Math.min(100, s.players.online / s.players.max * 100) : 0}%`;
    $('#server-sample').innerHTML = s.players.sample.map(n => `<span><img src="https://mc-heads.net/avatar/${encodeURIComponent(n)}/16" alt="">${esc(n)}</span>`).join('');
    if (s.favicon) $('#server-icon').innerHTML = `<img src="${s.favicon}" alt="">`;
  } else {
    st.className = 'server-state off'; st.querySelector('span').textContent = 'Fuera de línea';
    $('#server-players').textContent = '—'; $('#server-ping').textContent = ''; $('#server-version').textContent = '';
    const ph = eventPhase(state.manifest).phase;
    $('#server-motd').textContent = !state.manifest.server.host ? ''
      : ph === 'upcoming' ? 'El servidor no responde ahora mismo. Se abrirá a la hora del evento.'
      : ph === 'ended' ? 'El evento ha terminado y el servidor está cerrado.'
      : 'El servidor no responde. Puede estar reiniciándose; vuelve a intentarlo en unos minutos.';
    $('#server-meter').style.width = '0'; $('#server-sample').innerHTML = '';
  }
}

async function refreshServer() {
  const btn = $('#server-refresh');
  btn.classList.add('spin');
  const id = state.manifest.id;
  try {
    state.pings[id] = await api.server.ping(id);
    if (state.manifest.id === id) paintServer(state.pings[id]);
    renderEventCards();
  } catch { /* ignorar */ }
  setTimeout(() => btn.classList.remove('spin'), 400);
}
async function refreshAllServers() {
  await Promise.all(state.events.map(async ev => {
    try { state.pings[ev.id] = await api.server.ping(ev.id); } catch { /* ignorar */ }
  }));
  if (state.manifest) paintServer(state.pings[state.manifest.id]);
  renderEventCards();
}
$('#server-refresh').addEventListener('click', refreshServer);

/* ───────────────────────── Accounts ───────────────────────── */
function avatarHtml(acc) {
  if (!acc) return icon('i-user');
  if (state.heads[acc.id]) return `<img src="${state.heads[acc.id]}" alt="" style="image-rendering:pixelated">`;
  const initial = esc(acc.name.charAt(0).toUpperCase());
  const id = acc.type === 'microsoft' ? acc.uuid : acc.name;
  return `<img src="https://mc-heads.net/avatar/${encodeURIComponent(id)}/64" alt="" data-fallback="${initial}">`;
}
document.addEventListener('error', e => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement)) return;
  if (img.dataset.fallback !== undefined) img.replaceWith(document.createTextNode(img.dataset.fallback));
  else if (img.closest('#server-sample')) img.remove();
  else if (img.closest('#server-icon, .ev-emblem')) img.src = 'assets/logo.png';
}, true);

function renderAccounts() {
  const { accounts, activeId } = state.accounts;
  const active = accounts.find(a => a.id === activeId);
  $('#account-avatar').innerHTML = avatarHtml(active);
  $('#account-name').textContent = active ? active.name : 'Sin cuenta';
  $('#account-type').textContent = active ? (active.type === 'microsoft' ? 'Microsoft' : 'Offline') : 'Añadir cuenta';

  const list = $('#account-list');
  list.innerHTML = accounts.length ? accounts.map(a => `
    <div class="account-row ${a.id === activeId ? 'active' : ''}" data-id="${a.id}">
      <span class="avatar">${avatarHtml(a)}</span>
      <div class="who"><b>${esc(a.name)}</b><span>${a.type === 'microsoft' ? 'Minecraft: Java Edition' : 'Sin autenticación'}</span></div>
      <span class="badge ${a.type === 'microsoft' ? 'ms' : 'off'}">${a.type === 'microsoft' ? 'Microsoft' : 'Offline'}</span>
      ${a.id === activeId ? `<span class="check-dot">${icon('i-check')}</span>` : ''}
      <button class="icon-btn" data-remove="${a.id}" title="Eliminar cuenta">${icon('i-trash')}</button>
    </div>`).join('')
    : `<div class="empty-accounts">${icon('i-user')}<div>Aún no has añadido ninguna cuenta</div></div>`;

  $$('.account-row', list).forEach(row => row.addEventListener('click', async e => {
    if (e.target.closest('[data-remove]')) return;
    state.accounts = await api.accounts.select(row.dataset.id);
    renderAccounts(); updateReadiness(); Skins.accountChanged();
  }));
  $$('[data-remove]', list).forEach(b => b.addEventListener('click', async () => {
    state.accounts = await api.accounts.remove(b.dataset.remove);
    renderAccounts(); updateReadiness(); Skins.accountChanged(); toast('Cuenta eliminada');
  }));

  const m = state.manifest;
  $('#add-ms').hidden = m && !m.auth.microsoft;
  $('#offline-form').hidden = !(m && m.auth.offline);
  $('#offline-note').textContent = m && m.auth.offline
    ? 'El modo offline solo funciona en servidores del evento configurados para permitirlo.'
    : 'Este evento requiere una cuenta de Microsoft con Minecraft: Java Edition.';
}

$('#account-chip').addEventListener('click', () => { renderAccounts(); openModal('#modal-accounts'); });
$('#add-ms').addEventListener('click', async () => {
  const btn = $('#add-ms'); btn.disabled = true;
  try {
    const acc = await api.accounts.addMicrosoft();
    state.accounts = await api.accounts.list();
    renderAccounts(); updateReadiness(); Skins.accountChanged();
    toast('Sesión iniciada', `Bienvenido, ${acc.name}`, 'ok');
    closeModal('#modal-accounts');
  } catch (err) {
    if (!/cancel|closed|user\.cancelled/i.test(err.message)) toast('No se pudo iniciar sesión', err.message, 'err', 7000);
  } finally { btn.disabled = false; }
});
$('#offline-form').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    const acc = await api.accounts.addOffline($('#offline-name').value);
    $('#offline-name').value = '';
    state.accounts = await api.accounts.list();
    renderAccounts(); updateReadiness(); Skins.accountChanged();
    toast('Cuenta añadida', acc.name, 'ok');
    closeModal('#modal-accounts');
  } catch (err) { toast('Nombre no válido', err.message, 'err'); }
});

/* ───────────────────────── Rules ───────────────────────── */
$('#rules-check').addEventListener('change', e => { $('#rules-accept').disabled = !e.target.checked; });
function openRules() { $('#rules-check').checked = false; $('#rules-accept').disabled = true; openModal('#modal-rules'); }
$('#rules-accept').addEventListener('click', async () => {
  await api.rules.accept();
  state.rulesAccepted = true;
  renderRules(); updateReadiness();
  closeModal('#modal-rules');
  play();
});
$('#rules-accept-inline').addEventListener('click', openRules);

/* ───────────────────────── Launch ───────────────────────── */
function updateReadiness() {
  if (!state.manifest || state.phase !== 'idle') return;
  const hint = $('#dock-hint'), btn = $('#play');
  const active = state.accounts.accounts.find(a => a.id === state.accounts.activeId);
  const m = state.manifest;
  let msg = 'Todo listo para jugar', warn = false, locked = false;
  if (m.maintenance?.active) { msg = m.maintenance.message || 'Evento en mantenimiento'; warn = true; locked = true; }
  else if (!active) { msg = 'Añade una cuenta para jugar'; warn = true; }
  else if (active.type === 'offline' && !m.auth.offline) { msg = 'Este evento requiere cuenta Microsoft'; warn = true; }
  else if (m.rules.required && m.rules.items.length && !state.rulesAccepted) { msg = 'Acepta el reglamento antes de jugar'; warn = true; }
  else if (m.server.host && state.settings.autoJoin && m.server.autoJoin) msg = `Entrarás directo a ${m.server.name}`;
  hint.textContent = msg;
  hint.classList.toggle('warn', warn);
  btn.classList.toggle('locked', locked);
  $('#play-text').textContent = locked ? 'MANTENIMIENTO' : 'JUGAR';
}

function setPhase(phase) {
  state.phase = phase;
  const btn = $('#play');
  btn.classList.toggle('busy', phase === 'busy');
  btn.classList.toggle('running', phase === 'running');
  $('#launch-info').hidden = phase === 'busy';
  $('#progress').hidden = phase !== 'busy';
  $('#play-fill').style.width = '0';
  if (phase === 'busy') { $('#play-text').textContent = '0%'; renderSteps(-1); }
  if (phase === 'running') { $('#play-text').textContent = 'EN JUEGO'; $('#dock-hint').textContent = 'Minecraft se está ejecutando'; $('#dock-hint').classList.remove('warn'); }
  if (phase === 'idle') updateReadiness();
  document.body.classList.toggle('in-game', phase !== 'idle');
  Background.setPaused(phase === 'running' || state.settings?.reduceMotion);
}

function renderSteps(current) {
  $('#steps').innerHTML = STEP_LABELS.map((label, i) => `<span class="${i < current ? 'done' : i === current ? 'current' : ''}">${label}</span>`).join('');
}

api.game.onState(s => {
  if (state.phase !== 'busy') return;
  renderSteps(s.index);
  const step = Math.max(0, Math.min(1, s.progress));
  const pct = Math.round(step * 100);
  const total = Math.round(((s.index + step) / s.total) * 100);
  $('#progress-label').textContent = s.label;
  $('#progress-detail').textContent = s.detail || '';
  $('#progress-pct').textContent = `${pct}%`;
  $('#progress-bar').style.width = `${pct}%`;
  $('#play-fill').style.width = `${total}%`;
  $('#play-text').textContent = `${total}%`;
});
api.game.onRunning(() => {
  setPhase('running');
  toast('¡Minecraft iniciado!', state.settings.autoJoin && state.manifest.server.host ? `Conectando a ${state.manifest.server.name}…` : 'Diviértete', 'ok');
});
api.game.onExit(info => {
  setPhase('idle');
  if (info.crashed) {
    toast('Minecraft se cerró inesperadamente', `Código de salida ${info.code}`, 'err', 8000);
    if (state.settings.showConsoleOnCrash) navigate('console');
  }
});

async function play() {
  if (state.phase === 'running') {
    if (confirm('¿Cerrar Minecraft? Perderás el progreso no guardado.')) api.game.kill();
    return;
  }
  if (state.phase !== 'idle' || $('#play').classList.contains('locked')) return;
  const active = state.accounts.accounts.find(a => a.id === state.accounts.activeId);
  if (!active) { renderAccounts(); openModal('#modal-accounts'); return; }
  setPhase('busy');
  try {
    await api.game.play();
  } catch (err) {
    setPhase('idle');
    if (err.message === 'RULES_REQUIRED') openRules();
    else showError('No se pudo iniciar el juego', err.message);
  }
}
$('#play').addEventListener('click', play);

/* ───────────────────────── Console ───────────────────────── */
const MAX_LOG_ROWS = 4000;
function logMatches(l) {
  if (state.logFilter !== 'all' && l.level !== state.logFilter) return false;
  if (state.logFilter === 'all' && l.level === 'debug') return false;
  return !state.logSearch || l.line.toLowerCase().includes(state.logSearch);
}
function logRow(l) {
  const div = document.createElement('div');
  div.className = `log ${l.level}`;
  let text = esc(l.line);
  if (state.logSearch) {
    const re = new RegExp(esc(state.logSearch).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi');
    text = text.replace(re, m => `<mark>${m}</mark>`);
  }
  div.innerHTML = `<time>${new Date(l.t).toTimeString().slice(0, 8)}</time><span>${text}</span>`;
  return div;
}
function renderLogs() {
  const c = $('#console');
  const rows = state.logs.filter(logMatches);
  c.innerHTML = rows.length ? '' : '<div class="console-empty">Sin entradas que mostrar.</div>';
  const frag = document.createDocumentFragment();
  rows.slice(-MAX_LOG_ROWS).forEach(l => frag.appendChild(logRow(l)));
  c.appendChild(frag);
  c.scrollTop = c.scrollHeight;
}
function updateBadge() {
  const b = $('#console-badge');
  b.hidden = !state.unseenErrors;
  b.textContent = state.unseenErrors > 99 ? '99+' : state.unseenErrors;
}
api.game.onLog(l => {
  state.logs.push(l);
  if (state.logs.length > 8000) state.logs.splice(0, 2000);
  if (l.level === 'error' && state.page !== 'console') { state.unseenErrors++; updateBadge(); }
  if (!logMatches(l)) return;
  const c = $('#console');
  const stick = c.scrollHeight - c.scrollTop - c.clientHeight < 60;
  $('.console-empty', c)?.remove();
  c.appendChild(logRow(l));
  while (c.childElementCount > MAX_LOG_ROWS) c.firstElementChild.remove();
  if (stick) c.scrollTop = c.scrollHeight;
});
$$('#log-filter button').forEach(b => b.addEventListener('click', () => {
  $$('#log-filter button').forEach(x => x.classList.toggle('active', x === b));
  state.logFilter = b.dataset.filter; renderLogs();
}));
let searchTimer;
$('#log-search').addEventListener('input', e => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { state.logSearch = e.target.value.trim().toLowerCase(); renderLogs(); }, 180);
});
$('#log-copy').addEventListener('click', async () => {
  const text = state.logs.filter(logMatches).map(l => `[${new Date(l.t).toTimeString().slice(0, 8)}] ${l.line}`).join('\n');
  await navigator.clipboard.writeText(text);
  toast('Registro copiado', `${text ? text.split('\n').length : 0} líneas`, 'ok');
});
$('#log-clear').addEventListener('click', () => { state.logs = []; renderLogs(); });
$('#log-folder').addEventListener('click', () => api.shell.openGameDir());

/* ───────────────────────── Apariencia (oscuro / claro / automático) ───────────────────────── */
const systemLight = window.matchMedia('(prefers-color-scheme: light)');
function applyAppearance(theme = state.settings?.theme || 'dark') {
  const light = theme === 'light' || (theme === 'auto' && systemLight.matches);
  document.body.classList.toggle('light', light);
}
systemLight.addEventListener('change', () => applyAppearance());

/* ───────────────────────── Settings ───────────────────────── */
let saveTimer, pendingPatch = {};
function saveSettings(patch) {
  Object.assign(state.settings, patch);
  Object.assign(pendingPatch, patch);
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { api.settings.set(pendingPatch); pendingPatch = {}; }, 150);
}

function setupSettings() {
  const s = state.settings;
  const total = state.info.totalMemoryMb;
  const slider = $('#ram-slider');
  const max = Math.max(4096, Math.min(32768, Math.floor(total * 0.75 / 512) * 512));
  slider.min = 1024; slider.max = max; slider.value = Math.min(s.ramMax, max);
  const pos = v => ((v - slider.min) / (slider.max - slider.min)) * 100;
  const paintMarks = () => {
    const rec = state.manifest.game.recommendedRam;
    $('#ram-marks').innerHTML = [1024, Math.round(max / 2 / 1024) * 1024, max].map(v => `<span style="left:${pos(v)}%">${(v / 1024).toFixed(0)} GB</span>`).join('') +
      (rec <= max ? `<span class="rec" style="left:${pos(rec)}%">Recomendado</span>` : '');
    $('#ram-hint').textContent = `Tu equipo tiene ${(total / 1024).toFixed(1)} GB · ${state.manifest.event.name} recomienda ${(rec / 1024).toFixed(1)} GB.`;
  };
  const paintRam = () => {
    const v = Number(slider.value);
    $('#ram-value').textContent = (v / 1024).toFixed(1);
    slider.style.setProperty('--fill', `${pos(v)}%`);
    $('#tag-ram').textContent = `${(v / 1024).toFixed(1).replace('.0', '')} GB RAM`;
  };
  slider.addEventListener('input', () => { paintRam(); saveSettings({ ramMax: Number(slider.value) }); });
  paintRam(); paintMarks();
  setupSettings.refresh = paintMarks;

  $('#jvm-args').value = s.jvmArgs;
  $('#jvm-args').addEventListener('change', e => saveSettings({ jvmArgs: e.target.value.trim() }));

  const res = `${s.width}x${s.height}`;
  if (![...$('#resolution').options].some(o => o.value === res)) $('#resolution').add(new Option(res.replace('x', ' × '), res));
  $('#resolution').value = res;
  $('#resolution').addEventListener('change', e => { const [w, h] = e.target.value.split('x').map(Number); saveSettings({ width: w, height: h }); });

  const bindToggle = (id, key, after) => {
    const el = $(id); el.checked = !!s[key];
    el.addEventListener('change', () => { saveSettings({ [key]: el.checked }); after && after(el.checked); });
  };
  bindToggle('#fullscreen', 'fullscreen');
  bindToggle('#auto-join', 'autoJoin', updateReadiness);
  bindToggle('#console-crash', 'showConsoleOnCrash');
  bindToggle('#reduce-motion', 'reduceMotion', on => { document.body.classList.toggle('reduce-motion', on); Background.setPaused(on); });
  document.body.classList.toggle('reduce-motion', !!s.reduceMotion);

  const bindSeg = (id, get, set) => {
    const btns = $$(`${id} button`);
    const paint = v => btns.forEach(b => b.classList.toggle('active', b.dataset.value === v));
    paint(get());
    btns.forEach(b => b.addEventListener('click', () => { paint(b.dataset.value); set(b.dataset.value); }));
  };
  bindSeg('#after-launch', () => s.afterLaunch, v => saveSettings({ afterLaunch: v }));
  bindSeg('#theme-mode', () => s.theme || 'dark', v => {
    state.settings.theme = v;
    applyAppearance(v);
    // Se guarda al momento (sin esperar) para que el tema nativo cambie a la vez.
    api.settings.set({ theme: v }).catch(() => {});
  });

  const javaRow = $('#java-custom-row');
  const paintJava = () => { $('#java-path-label').textContent = s.javaPath || 'Ninguno seleccionado'; };
  let javaMode = s.javaPath ? 'custom' : 'auto';
  javaRow.hidden = javaMode === 'auto';
  bindSeg('#java-mode', () => javaMode, v => {
    javaMode = v; javaRow.hidden = v === 'auto';
    if (v === 'auto') saveSettings({ javaPath: '' });
    paintJava();
  });
  paintJava();
  $('#java-browse').addEventListener('click', async () => {
    const p = await api.settings.pickJava();
    if (p) { saveSettings({ javaPath: p }); paintJava(); }
  });

  $('#open-game-dir').addEventListener('click', () => api.shell.openGameDir());
  $('#open-data-dir').addEventListener('click', () => api.shell.openDataDir());
  $('#repair').addEventListener('click', async () => {
    await api.game.repair();
    toast('Reparación programada', 'Los archivos se verificarán al pulsar Jugar.', 'ok');
  });
  $('#data-dir').textContent = state.info.dataDir;
  $('#about-line').textContent = `v${state.info.version} · Electron ${state.info.electron}`;

  // Navegación lateral de ajustes
  const page = $('#page-settings');
  $$('.set-nav a').forEach(a => a.addEventListener('click', () => {
    const target = $(`#${a.dataset.anchor}`);
    page.scrollTo({ top: target.offsetTop - 90, behavior: 'smooth' });
  }));
  page.addEventListener('scroll', () => {
    let current = 'set-look';
    $$('.set-group').forEach(g => { if (g.offsetTop - 140 <= page.scrollTop) current = g.id; });
    $$('.set-nav a').forEach(a => a.classList.toggle('active', a.dataset.anchor === current));
  });
}

/* ───────────────────────── Animated background ───────────────────────── */
const Background = (() => {
  const canvas = $('#bg-canvas');
  const ctx = canvas.getContext('2d');
  let w = 0, h = 0, dpr = 1, raf = 0, paused = false, t0 = performance.now();
  let c1 = [124, 92, 255], c2 = [34, 211, 238];
  const mouse = { x: 0, y: 0, tx: 0, ty: 0 };
  const cubes = Array.from({ length: 26 }, () => spawn(true));

  function spawn(initial) {
    return {
      x: 0.04 + Math.random() * 0.92, y: initial ? Math.random() : 1.1,
      z: 0.25 + Math.random() * 0.9, s: 8 + Math.random() * 26,
      vy: 0.006 + Math.random() * 0.012, rot: Math.random() * Math.PI, vr: (Math.random() - .5) * .25,
      hue: Math.random()
    };
  }
  const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const mix = (a, b, k) => a.map((v, i) => Math.round(v + (b[i] - v) * k));

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = canvas.clientWidth; h = canvas.clientHeight;
    canvas.width = w * dpr; canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function drawGrid(t) {
    const horizon = h * 0.58;
    const px = mouse.x * 30;
    ctx.save();
    const fade = ctx.createLinearGradient(0, horizon, 0, h);
    fade.addColorStop(0, `rgba(${c1.join()},0)`);
    fade.addColorStop(1, `rgba(${c1.join()},0.32)`);
    ctx.strokeStyle = fade; ctx.lineWidth = 1;
    // líneas de fuga
    const vx = w * 0.62 + px;
    for (let i = -22; i <= 22; i++) {
      ctx.beginPath(); ctx.moveTo(vx, horizon); ctx.lineTo(vx + i * w * 0.09, h + 40); ctx.stroke();
    }
    // líneas horizontales con desplazamiento
    const speed = (t * 0.00006) % 1;
    for (let i = 0; i < 18; i++) {
      const p = (i + speed) / 18;
      const y = horizon + Math.pow(p, 2.4) * (h - horizon + 40);
      ctx.globalAlpha = Math.min(1, p * 1.6);
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }
    ctx.restore();
    // resplandor del horizonte
    const g = ctx.createRadialGradient(vx, horizon, 0, vx, horizon, w * 0.5);
    g.addColorStop(0, `rgba(${c2.join()},0.16)`); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(0, horizon - w * 0.25, w, w * 0.5);
  }

  function drawCube(c, dt) {
    c.y -= c.vy * dt * c.z;
    c.rot += 0.02 * dt;
    if (c.y < -0.15) Object.assign(c, spawn(false));
    const bob = Math.sin(c.rot + c.hue * 6) * 4 * c.z;
    const x = c.x * w + mouse.x * 40 * c.z, y = c.y * h + mouse.y * 26 * c.z + bob;
    const s = c.s * c.z, k = 0.866 * s, hs = s * 0.5;
    const col = mix(c1, c2, c.hue);
    const a = (0.10 + 0.42 * c.z) * Math.min(1, (1 - c.y) * 1.4);
    const face = (pts, alpha) => {
      ctx.beginPath(); pts.forEach(([px, py], i) => i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)); ctx.closePath();
      ctx.fillStyle = `rgba(${col.join()},${alpha * a})`; ctx.fill();
      ctx.strokeStyle = `rgba(${col.join()},${a})`; ctx.stroke();
    };
    ctx.lineWidth = 1;
    // Vóxel isométrico: cara superior, izquierda y derecha.
    face([[x, y - s], [x + k, y - hs], [x, y], [x - k, y - hs]], 0.32);
    face([[x - k, y - hs], [x, y], [x, y + s], [x - k, y + hs]], 0.14);
    face([[x, y], [x + k, y - hs], [x + k, y + hs], [x, y + s]], 0.22);
  }

  let last = performance.now();
  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min(64, now - last) / 16.67; last = now;
    mouse.x += (mouse.tx - mouse.x) * 0.04; mouse.y += (mouse.ty - mouse.y) * 0.04;
    ctx.clearRect(0, 0, w, h);
    drawGrid(now - t0);
    cubes.sort((a, b) => a.z - b.z).forEach(c => drawCube(c, dt));
  }

  function start() { if (!raf && !paused && !document.hidden) { last = performance.now(); raf = requestAnimationFrame(frame); } }
  function stop() { cancelAnimationFrame(raf); raf = 0; }

  window.addEventListener('resize', resize);
  window.addEventListener('mousemove', e => { mouse.tx = e.clientX / innerWidth - .5; mouse.ty = e.clientY / innerHeight - .5; });
  document.addEventListener('visibilitychange', () => (document.hidden ? stop() : start()));
  resize();

  return {
    setColors(a, b) { c1 = hex(a); c2 = hex(b); },
    setPaused(p) {
      paused = !!p;
      if (paused) { stop(); if (!raf) { ctx.clearRect(0, 0, w, h); drawGrid(0); cubes.forEach(c => drawCube(c, 0)); } }
      else start();
    },
    start
  };
})();


/* ───────────────────────── Skins ───────────────────────── */
const Skins = (() => {
  const s = {
    viewer: null, noGL: false, current: null, original: null, profile: null,
    anim: 'idle', rotate: true, loadedFor: undefined, library: [], busy: false
  };

  const loadImage = src => new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('No se pudo leer la imagen.'));
    img.src = src;
  });

  /** Skin provisional propia de Nex (para cuentas sin skin oficial). */
  function placeholderSkin() {
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const x = c.getContext('2d');
    const r = (col, ...rects) => { x.fillStyle = col; for (const [a, b, w, h] of rects) x.fillRect(a, b, w, h); };
    const skin = '#e3b892', hair = '#2c1d47', shirt = '#8b2fd9', shirt2 = '#b05cff', pants = '#1f1640', shoes = '#0d0a17';
    r(skin, [0, 0, 32, 16]);
    r(hair, [8, 0, 8, 8], [24, 8, 8, 8], [8, 8, 8, 2], [0, 8, 8, 3], [16, 8, 8, 3]);
    r('#ffffff', [9, 12, 1, 1], [14, 12, 1, 1]);
    r('#7c3aed', [10, 12, 1, 1], [13, 12, 1, 1]);
    r('#b07a5a', [11, 14, 2, 1]);
    r(shirt, [16, 16, 24, 16]);
    r(shirt2, [20, 20, 8, 1], [23, 23, 2, 5], [21, 25, 6, 1]);
    r(skin, [40, 16, 16, 16], [32, 48, 16, 16]);
    r(shirt, [40, 16, 16, 8], [32, 48, 16, 8]);
    r(pants, [0, 16, 16, 16], [16, 48, 16, 16]);
    r(shoes, [0, 30, 16, 2], [16, 62, 16, 2]);
    return c.toDataURL('image/png');
  }

  async function headOf(dataUrl, size = 64) {
    const img = await loadImage(dataUrl);
    const c = document.createElement('canvas'); c.width = c.height = size;
    const x = c.getContext('2d');
    x.imageSmoothingEnabled = false;
    x.drawImage(img, 8, 8, 8, 8, 0, 0, size, size);
    x.drawImage(img, 40, 8, 8, 8, 0, 0, size, size); // capa de sombrero
    return c.toDataURL('image/png');
  }

  /** Las skins delgadas (Alex) dejan transparente la columna 54-55 del brazo derecho. */
  async function detectSlim(dataUrl) {
    const img = await loadImage(dataUrl);
    if (img.height !== 64) return false;
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const x = c.getContext('2d'); x.drawImage(img, 0, 0);
    const px = x.getImageData(54, 20, 2, 12).data;
    for (let i = 3; i < px.length; i += 4) if (px[i] !== 0) return false;
    return true;
  }

  function capeFront(dataUrl, canvas) {
    loadImage(dataUrl).then(img => {
      const scale = img.width / 64;
      canvas.width = 10; canvas.height = 16;
      const x = canvas.getContext('2d'); x.imageSmoothingEnabled = false;
      x.drawImage(img, 1 * scale, 1 * scale, 10 * scale, 16 * scale, 0, 0, 10, 16);
    }).catch(() => {});
  }

  /* ───── Visor 3D ───── */
  function ensureViewer() {
    if (s.viewer || s.noGL) return;
    const vp = $('#skin-viewport');
    try {
      if (!window.skinview3d) throw new Error('sin visor');
      s.viewer = new skinview3d.SkinViewer({ canvas: $('#skin-canvas'), width: vp.clientWidth, height: vp.clientHeight, zoom: 0.82, fov: 45 });
      s.viewer.autoRotate = s.rotate;
      s.viewer.autoRotateSpeed = 0.55;
      s.viewer.controls.enablePan = false;
      s.viewer.controls.minDistance = 25;
      s.viewer.controls.maxDistance = 80;
      setAnimation(s.anim);
      new ResizeObserver(() => s.viewer && s.viewer.setSize(vp.clientWidth, vp.clientHeight)).observe(vp);
    } catch {
      s.noGL = true;
      $('#skin-canvas').hidden = true;
      $('#skin-fallback').hidden = false;
      $('.ss-hint').hidden = true;
    }
    $('#skin-rotate').classList.toggle('active', s.rotate);
  }

  function setAnimation(name) {
    s.anim = name;
    $$('#skin-anim button').forEach(b => b.classList.toggle('active', b.dataset.value === name));
    if (!s.viewer) return;
    const A = { idle: 'IdleAnimation', walk: 'WalkingAnimation', run: 'RunningAnimation', fly: 'FlyingAnimation' }[name];
    s.viewer.animation = A && skinview3d[A] ? new skinview3d[A]() : null;
    if (name === 'run' && s.viewer.animation) s.viewer.animation.speed = 0.9;
  }

  const isDirty = () => !!(s.current && s.original && (s.current.dataUrl !== s.original.dataUrl || s.current.variant !== s.original.variant));

  function activeAccount() {
    return state.accounts.accounts.find(a => a.id === state.accounts.activeId) || null;
  }

  function paint() {
    const c = s.current; if (!c) return;
    $('#skin-title').textContent = c.title;
    $('#skin-source').textContent = c.source;
    $$('#skin-variant button').forEach(b => b.classList.toggle('active', b.dataset.value === c.variant));
    $('#skin-dirty').hidden = !isDirty();
    const acc = activeAccount();
    const ms = acc?.type === 'microsoft' && s.profile;
    const apply = $('#skin-apply');
    apply.disabled = !ms || !isDirty() || s.busy;
    apply.title = !acc ? 'Añade una cuenta' : acc.type !== 'microsoft' ? 'Solo las cuentas de Microsoft pueden aplicar skins' : '';
    $('#skin-reset').disabled = !ms || s.busy;
    $$('.lib-item').forEach(el => el.classList.toggle('current', el.dataset.url === c.dataUrl));
  }

  async function show(skin) {
    s.current = { capeDataUrl: null, ...skin };
    $('#skin-fallback').src = skin.dataUrl;
    if (s.viewer) {
      await s.viewer.loadSkin(skin.dataUrl, { model: skin.variant === 'slim' ? 'slim' : 'default' });
      s.viewer.loadCape(skin.capeDataUrl || null);
    }
    paint();
  }

  function notice(html) {
    const n = $('#skin-notice');
    n.hidden = !html;
    n.innerHTML = html ? `${icon('i-info')}<div>${html}</div>` : '';
  }

  async function loadProfile() {
    const acc = activeAccount();
    s.loadedFor = acc?.id || null;
    s.profile = null;
    $('#capes-card').hidden = true;
    notice('');
    try {
      const p = await api.skins.profile();
      if (p.none) {
        notice('Añade una cuenta para cambiar tu skin. Mientras tanto puedes previsualizar y guardar skins en tu biblioteca.');
        s.original = { dataUrl: placeholderSkin(), variant: 'classic' };
        await show({ ...s.original, title: 'Vista previa', source: 'Sin cuenta seleccionada' });
      } else if (p.offline) {
        notice(`<b>${esc(p.name)}</b> es una cuenta offline: puedes previsualizar skins, pero solo las cuentas de Microsoft pueden aplicarlas.
          En servidores con SkinsRestorer escribe <code>/skin &lt;nombre&gt;</code> dentro del juego.`);
        s.original = { dataUrl: placeholderSkin(), variant: 'classic' };
        await show({ ...s.original, title: p.name, source: 'Cuenta offline · skin de vista previa' });
      } else {
        s.profile = p;
        const cape = p.capes.find(c => c.active);
        s.original = { dataUrl: p.skin?.dataUrl || placeholderSkin(), variant: p.skin?.variant || 'classic' };
        await show({ ...s.original, capeDataUrl: cape?.dataUrl || null, title: p.name, source: 'Tu skin actual en Minecraft' });
        renderCapes();
        if (p.skin?.dataUrl) { state.heads[acc.id] = await headOf(p.skin.dataUrl); renderAccounts(); }
      }
    } catch (err) {
      notice(`No se pudo cargar tu perfil: ${esc(err.message)}`);
      s.original = { dataUrl: placeholderSkin(), variant: 'classic' };
      await show({ ...s.original, title: acc?.name || 'Vista previa', source: 'Sin conexión con Minecraft' });
    }
  }

  function renderCapes() {
    const p = s.profile;
    const card = $('#capes-card');
    card.hidden = !p || !p.capes.length;
    if (card.hidden) return;
    $('#capes-count').textContent = `${p.capes.length} disponible${p.capes.length === 1 ? '' : 's'}`;
    const none = !p.capes.some(c => c.active);
    $('#capes').innerHTML = `<button class="cape ${none ? 'active' : ''}" data-cape=""><span class="none">Sin capa</span></button>` +
      p.capes.map(c => `<button class="cape ${c.active ? 'active' : ''}" data-cape="${esc(c.id)}" title="${esc(c.alias)}"><canvas></canvas><small>${esc(c.alias)}</small></button>`).join('');
    $$('#capes .cape[data-cape]').forEach(btn => {
      const cape = p.capes.find(c => c.id === btn.dataset.cape);
      if (cape?.dataUrl) capeFront(cape.dataUrl, btn.querySelector('canvas'));
      btn.addEventListener('click', () => chooseCape(cape || null));
    });
  }

  async function chooseCape(cape) {
    if (s.busy) return;
    s.busy = true; paint();
    try {
      await api.skins.cape(cape ? cape.id : null);
      s.profile.capes.forEach(c => { c.active = cape ? c.id === cape.id : false; });
      s.current.capeDataUrl = cape?.dataUrl || null;
      if (s.viewer) s.viewer.loadCape(s.current.capeDataUrl);
      renderCapes();
      toast(cape ? `Capa «${cape.alias}» activada` : 'Capa oculta', '', 'ok');
    } catch (err) { toast('No se pudo cambiar la capa', err.message, 'err', 6000); }
    finally { s.busy = false; paint(); }
  }

  async function renderLibrary() {
    try { s.library = await api.skins.library(); } catch { s.library = []; }
    $('#library-count').textContent = s.library.length ? `${s.library.length} skin${s.library.length === 1 ? '' : 's'}` : '';
    const wrap = $('#skin-library');
    if (!s.library.length) { wrap.innerHTML = '<div class="lib-empty">Guarda skins aquí para cambiar entre ellas con un clic.</div>'; return; }
    const heads = await Promise.all(s.library.map(i => headOf(i.dataUrl).catch(() => i.dataUrl)));
    wrap.innerHTML = s.library.map((i, n) => `
      <button class="lib-item" data-id="${esc(i.id)}" data-url="${esc(i.dataUrl)}" title="${esc(i.name)} · ${i.variant === 'slim' ? 'delgado' : 'clásico'}">
        <img src="${heads[n]}" alt=""><small>${esc(i.name)}</small>
        <span class="del" data-del="${esc(i.id)}" title="Eliminar">${icon('i-trash')}</span>
      </button>`).join('');
    $$('.lib-item', wrap).forEach(el => el.addEventListener('click', async e => {
      const item = s.library.find(i => i.id === el.dataset.id);
      if (e.target.closest('[data-del]')) {
        await api.skins.remove(item.id); toast('Skin eliminada de la biblioteca', item.name); renderLibrary(); return;
      }
      await show({ dataUrl: item.dataUrl, variant: item.variant, capeDataUrl: s.current?.capeDataUrl, title: item.name, source: 'Desde tu biblioteca' });
    }));
    paint();
  }

  /* ───── Entradas: archivo, arrastrar, nombre ───── */
  async function loadFromDataUrl(dataUrl, name) {
    try {
      await api.skins.validate(dataUrl);
      const variant = (await detectSlim(dataUrl)) ? 'slim' : 'classic';
      await show({ dataUrl, variant, capeDataUrl: s.current?.capeDataUrl, title: name || 'Skin subida', source: `Archivo · modelo ${variant === 'slim' ? 'delgado' : 'clásico'} detectado` });
      toast('Skin cargada', 'Revisa la vista previa y pulsa «Aplicar skin».', 'ok');
    } catch (err) { toast('Skin no válida', err.message, 'err', 6000); }
  }

  $('#skin-drop').addEventListener('click', async () => {
    try {
      const f = await api.skins.pickFile();
      if (f) await loadFromDataUrl(f.dataUrl, f.name);
    } catch (err) { toast('Skin no válida', err.message, 'err', 6000); }
  });

  let dragDepth = 0;
  const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
  document.addEventListener('dragenter', e => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; if (state.page === 'skins') document.body.classList.add('dragging-skin'); });
  document.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) document.body.classList.remove('dragging-skin'); });
  document.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
  document.addEventListener('drop', e => {
    e.preventDefault(); dragDepth = 0; document.body.classList.remove('dragging-skin');
    if (state.page !== 'skins') return;
    const file = e.dataTransfer.files[0];
    if (!file) return;
    if (!/\.png$/i.test(file.name) && file.type !== 'image/png') { toast('Skin no válida', 'La skin debe ser un archivo PNG.', 'err'); return; }
    const reader = new FileReader();
    reader.onload = () => loadFromDataUrl(reader.result, file.name.replace(/\.png$/i, '').slice(0, 32));
    reader.readAsDataURL(file);
  });

  $('#skin-lookup').addEventListener('submit', async e => {
    e.preventDefault();
    const name = $('#skin-lookup-name').value.trim();
    const btn = $('#skin-lookup-btn'), out = $('#skin-lookup-result');
    if (!name) return;
    btn.disabled = true; btn.textContent = 'Buscando…';
    try {
      const r = await api.skins.lookup(name);
      const head = await headOf(r.dataUrl);
      out.className = 'lookup-result'; out.hidden = false;
      out.innerHTML = `<img class="head" src="${head}" alt=""><div><b>${esc(r.name)}</b><span>Modelo ${r.variant === 'slim' ? 'delgado' : 'clásico'} · cargada en la vista previa</span></div>
        <button class="icon-btn" id="lookup-save" title="Guardar en la biblioteca">${icon('i-bookmark')}</button>`;
      $('#lookup-save').addEventListener('click', () => saveToLibrary({ name: r.name, dataUrl: r.dataUrl, variant: r.variant, source: 'jugador' }));
      await show({ dataUrl: r.dataUrl, variant: r.variant, capeDataUrl: s.current?.capeDataUrl, title: `Skin de ${r.name}`, source: `Copiada de ${r.name}` });
    } catch (err) {
      out.className = 'lookup-result error'; out.hidden = false; out.textContent = err.message;
    } finally { btn.disabled = false; btn.textContent = 'Buscar'; }
  });

  /* ───── Acciones ───── */
  async function saveToLibrary(item) {
    try {
      const saved = await api.skins.save(item);
      toast(saved.duplicate ? 'Ya estaba en tu biblioteca' : 'Guardada en tu biblioteca', saved.name, saved.duplicate ? 'info' : 'ok');
      renderLibrary();
    } catch (err) { toast('No se pudo guardar', err.message, 'err'); }
  }
  $('#skin-save').addEventListener('click', () => {
    const c = s.current; if (!c) return;
    const name = c.title.replace(/^Skin de /, '') || `Skin ${s.library.length + 1}`;
    saveToLibrary({ name, dataUrl: c.dataUrl, variant: c.variant, source: c.source });
  });

  $('#skin-apply').addEventListener('click', async () => {
    const c = s.current; if (!c || s.busy) return;
    s.busy = true; paint();
    const btn = $('#skin-apply'); btn.innerHTML = `${icon('i-refresh')}Aplicando…`;
    try {
      await api.skins.apply({ dataUrl: c.dataUrl, variant: c.variant });
      s.original = { dataUrl: c.dataUrl, variant: c.variant };
      s.current.source = 'Tu skin actual en Minecraft';
      s.current.title = s.profile?.name || c.title;
      const acc = activeAccount();
      if (acc) { state.heads[acc.id] = await headOf(c.dataUrl); renderAccounts(); }
      toast('¡Skin aplicada!', 'Puede tardar un minuto en verse en los servidores.', 'ok', 6000);
    } catch (err) { toast('No se pudo aplicar la skin', err.message, 'err', 7000); }
    finally { s.busy = false; btn.innerHTML = `${icon('i-check')}Aplicar skin`; paint(); }
  });

  $('#skin-reset').addEventListener('click', async () => {
    if (s.busy || !confirm('¿Volver a la skin por defecto de Minecraft?')) return;
    s.busy = true; paint();
    try {
      await api.skins.reset();
      toast('Skin restablecida', 'Tu cuenta vuelve a la skin por defecto.', 'ok');
      await loadProfile();
    } catch (err) { toast('No se pudo restablecer', err.message, 'err', 6000); }
    finally { s.busy = false; paint(); }
  });

  $$('#skin-anim button').forEach(b => b.addEventListener('click', () => setAnimation(b.dataset.value)));
  $$('#skin-variant button').forEach(b => b.addEventListener('click', async () => {
    if (!s.current || s.current.variant === b.dataset.value) return;
    await show({ ...s.current, variant: b.dataset.value });
  }));
  $('#skin-rotate').addEventListener('click', () => {
    s.rotate = !s.rotate;
    if (s.viewer) s.viewer.autoRotate = s.rotate;
    $('#skin-rotate').classList.toggle('active', s.rotate);
  });

  return {
    async open() {
      ensureViewer();
      if (s.viewer) s.viewer.renderPaused = false;
      const acc = activeAccount();
      if (s.loadedFor !== (acc?.id || null)) await loadProfile();
      renderLibrary();
    },
    close() { if (s.viewer) s.viewer.renderPaused = true; },
    accountChanged() { s.loadedFor = undefined; if (state.page === 'skins') this.open(); }
  };
})();

/* ───────────────────────── Actualizaciones del launcher ───────────────────────── */
function paintUpdate(u) {
  if (!u) return;
  const text = {
    dev: 'Modo desarrollo: las actualizaciones solo funcionan en la versión instalada.',
    idle: 'Comprobando…', checking: 'Buscando actualizaciones…',
    latest: `Tienes la última versión (v${u.current}).`,
    downloading: `Descargando la versión ${u.version || ''}… ${u.percent || 0}%`,
    ready: `La versión ${u.version} está lista. Se instalará al cerrar el launcher.`,
    disabled: 'Las actualizaciones automáticas no están configuradas.',
    error: `No se pudo comprobar: ${u.error || 'error desconocido'}`
  }[u.status] || '';
  $('#update-status').textContent = text;
  const btn = $('#update-btn');
  btn.hidden = u.status !== 'ready';
  $('#update-btn-text').textContent = `Actualizar a v${u.version || ''}`;
  if (u.status === 'ready' && !paintUpdate.notified) {
    paintUpdate.notified = true;
    toast('Nueva versión del launcher', `La v${u.version} se instalará al cerrar, o pulsa «Actualizar» arriba.`, 'ok', 8000);
  }
}
api.updates.onState(paintUpdate);
$('#update-check').addEventListener('click', async () => { try { paintUpdate(await api.updates.check()); } catch (err) { toast('No se pudo comprobar', err.message, 'err'); } });
$('#update-btn').addEventListener('click', async () => {
  try { await api.updates.install(); } catch (err) { toast('No se puede actualizar ahora', err.message, 'err'); }
});
setTimeout(() => api.updates.state().then(paintUpdate).catch(() => {}), 1500);

/* ───────────────────────── Boot ───────────────────────── */
async function boot() {
  const splash = msg => { $('#splash-status').textContent = msg; };
  try {
    state.info = await api.app.info();
    if (state.info.platform === 'darwin') document.body.classList.add('mac');
    state.settings = await api.settings.get();
    applyAppearance();

    splash('Sincronizando eventos…');
    const res = await api.manifest.load();
    applyLoad(res);
    notifyRevoked(res);
    if (res.warning && res.source === 'cache') toast('Modo sin conexión', 'Se muestra la última versión guardada de los eventos.', 'info', 6000);

    splash('Cargando cuentas…');
    state.accounts = await api.accounts.list();

    state.manifest = state.events.find(e => e.id === res.selectedId) || state.events[0];
    state.rulesAccepted = await api.rules.status();
    applyTheme(state.manifest.event);
    renderEvent();
    renderEventCards();
    renderAccounts();
    setupSettings();
    renderSteps(-1);
    updateReadiness();

    setInterval(() => { tickCountdown(); }, 1000);
    setInterval(() => { renderTimeline(); renderEventCards(); }, 60000);
    refreshAllServers();
    setInterval(refreshAllServers, 30000);

    const prev = await api.game.logs();
    state.logs = prev; if (prev.length) renderLogs();
    const st = await api.game.status();
    setPhase(st.running ? 'running' : 'idle');
  } catch (err) {
    showError('Error al iniciar el launcher', err.message);
  } finally {
    setTimeout(() => { document.body.classList.remove('booting'); moveIndicator(); }, 500);
    if (!state.settings?.reduceMotion) Background.start(); else Background.setPaused(true);
  }
}

boot();
