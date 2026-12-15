/**
 * Puerta de entrada del panel en Cloudflare Workers.
 *  /api/*    → NexHub (Durable Object único con los datos)
 *  /admin/*  → archivos del panel, con cabeceras de seguridad
 */
export { NexHub } from './hub.js';

const PANEL_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' https: data:; style-src 'self' 'unsafe-inline'; font-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'X-Robots-Tag': 'noindex, nofollow'
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      return env.HUB.get(env.HUB.idFromName('hub')).fetch(request);
    }
    if (url.pathname === '/' || url.pathname === '/admin') {
      return Response.redirect(new URL('/admin/', url).toString(), 302);
    }
    if (!url.pathname.startsWith('/admin/')) return new Response('No encontrado', { status: 404 });
    const res = await env.ASSETS.fetch(request);
    const headers = new Headers(res.headers);
    for (const [k, v] of Object.entries(PANEL_HEADERS)) headers.set(k, v);
    if (url.protocol === 'https:') headers.set('Strict-Transport-Security', 'max-age=63072000; includeSubDomains');
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
  }
};
