'use strict';
/**
 * Server List Ping (protocolo de estado de Minecraft Java ≥ 1.7).
 * Resuelve registros SRV, mide latencia y devuelve jugadores, versión y MOTD.
 */
const net = require('net');
const dns = require('dns').promises;

function writeVarInt(value) {
  const bytes = [];
  let v = value >>> 0;
  do {
    let b = v & 0x7f;
    v >>>= 7;
    if (v !== 0) b |= 0x80;
    bytes.push(b);
  } while (v !== 0);
  return Buffer.from(bytes);
}

function readVarInt(buf, offset = 0) {
  let value = 0, size = 0, b;
  do {
    if (offset + size >= buf.length) return null; // incompleto
    b = buf[offset + size];
    value |= (b & 0x7f) << (7 * size);
    size++;
    if (size > 5) throw new Error('VarInt demasiado largo');
  } while (b & 0x80);
  return { value, size };
}

function packet(id, payload) {
  const body = Buffer.concat([writeVarInt(id), payload]);
  return Buffer.concat([writeVarInt(body.length), body]);
}

function chatToText(component) {
  if (component == null) return '';
  if (typeof component === 'string') return component;
  let out = component.text || component.translate || '';
  if (Array.isArray(component.extra)) out += component.extra.map(chatToText).join('');
  return out;
}

async function resolveSrv(host, port) {
  if (port !== 25565 || net.isIP(host)) return { host, port };
  try {
    const [srv] = await dns.resolveSrv(`_minecraft._tcp.${host}`);
    if (srv) return { host: srv.name, port: srv.port };
  } catch { /* sin SRV */ }
  return { host, port };
}

async function ping(hostname, port = 25565, timeout = 5000) {
  const target = await resolveSrv(hostname, Number(port) || 25565);
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: target.host, port: target.port });
    let buffer = Buffer.alloc(0);
    let started = 0;
    const fail = err => { socket.destroy(); reject(err); };
    socket.setTimeout(timeout, () => fail(new Error('Tiempo de espera agotado')));
    socket.on('error', fail);

    socket.on('connect', () => {
      const host = Buffer.from(hostname, 'utf8');
      const portBuf = Buffer.alloc(2); portBuf.writeUInt16BE(target.port);
      const handshake = Buffer.concat([writeVarInt(767), writeVarInt(host.length), host, portBuf, writeVarInt(1)]);
      started = Date.now();
      socket.write(packet(0x00, handshake));
      socket.write(packet(0x00, Buffer.alloc(0)));
    });

    socket.on('data', chunk => {
      buffer = Buffer.concat([buffer, chunk]);
      try {
        const len = readVarInt(buffer);
        if (!len || buffer.length < len.size + len.value) return;
        const latency = Date.now() - started;
        let off = len.size;
        const id = readVarInt(buffer, off); off += id.size;
        const strLen = readVarInt(buffer, off); off += strLen.size;
        const json = JSON.parse(buffer.slice(off, off + strLen.value).toString('utf8'));
        socket.destroy();
        resolve({
          online: true,
          latency,
          version: json.version?.name || '',
          protocol: json.version?.protocol,
          players: {
            online: json.players?.online ?? 0,
            max: json.players?.max ?? 0,
            sample: (json.players?.sample || []).map(p => p.name).slice(0, 12)
          },
          motd: chatToText(json.description).replace(/§[0-9a-fk-or]/gi, '').trim(),
          favicon: typeof json.favicon === 'string' && json.favicon.startsWith('data:image/') ? json.favicon : null
        });
      } catch (err) {
        fail(err);
      }
    });
  });
}

module.exports = { ping };
