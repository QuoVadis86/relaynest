import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { connect } from 'node:net';
import { connect as tls } from 'node:tls';
import { X509Certificate } from 'node:crypto';
import { WebSocket, WebSocketServer } from 'ws';
import { Miniflare } from 'miniflare';
import { testTunnel, parseNodes } from '../scripts/nodes.mjs';
import { mihomoProfile } from '../src/subscriptions/mihomo.js';
import { parseVlessRequest } from '../src/protocols/vless.js';

const uuid = crypto.randomUUID();
test('only RelayNest profiles with verified TLS and supported IPs can be tested', () => {
  const p = JSON.parse(mihomoProfile('edge.example.org', uuid, ['104.16.1.1']));
  assert.deepEqual(parseNodes(p).servers, ['edge.example.org', '104.16.1.1']);
  p.proxies[1].server = '127.0.0.1';
  assert.throws(() => parseNodes(p));
  p.proxies.pop();
  p.proxies[0].tls = false;
  assert.throws(() => parseNodes(p));
});
test(
  'line test validates TLS inside VLESS, rejects non-204, and handles split response headers',
  { timeout: 20000 },
  async (t) => {
    const mf = new Miniflare({
      host: '127.0.0.1',
      https: true,
      port: 0,
      modules: true,
      cf: {},
      script:
        "let count=0; export default {fetch(req){return new Response(null,{status:++count===1&&req.url.endsWith('/generate_204')&&req.headers.get('host')==='www.gstatic.com'?204:500});}}",
    });
    t.after(() => mf.dispose());
    const { port } = await mf.ready;
    const pin = tls({ host: '127.0.0.1', port, rejectUnauthorized: false });
    await once(pin, 'secureConnect');
    const ca = new X509Certificate(pin.getPeerCertificate().raw).toString();
    pin.destroy();
    const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    await once(server, 'listening');
    t.after(() => server.close());
    server.on('connection', (socket) => {
      const remote = connect(port, '127.0.0.1');
      let first = true;
      socket.on('message', (bytes) => {
        if (!first) return remote.write(bytes);
        first = false;
        const parsed = parseVlessRequest(bytes, uuid);
        assert.equal(parsed.hostname, 'www.gstatic.com');
        assert.equal(parsed.port, 443);
        socket.send(Buffer.of(0));
        socket.send(Buffer.of(0));
        remote.write(parsed.rawClientData);
      });
      remote.on('data', (chunk) => socket.send(chunk));
      remote.on('error', () => socket.terminate());
      socket.on('close', () => remote.destroy());
    });
    const attempt = () =>
      testTunnel(new WebSocket('ws://127.0.0.1:' + server.address().port), uuid, {
        ca,
        servername: 'localhost',
      });
    assert.ok((await attempt()).ms > 0);
    await assert.rejects(attempt());
  },
);
