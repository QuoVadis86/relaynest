import { defaultEdges, isEdgeAddress, sampleEdges } from '../src/subscriptions/edges.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { Miniflare } from 'miniflare';
import { createHash } from 'node:crypto';

const uuid = '12345678-1234-4321-8123-123456789abc';
const token = 'local-test-token-abcdefghijklmnopqrstuvwxyz';
const origin = 'https://edge.example.org';
const bindings = {
  UUID: uuid,
  ADMIN: 'test-only',
  PROFILE_TOKEN: token,
  TCP_CONCURRENT_DIAL: '1',
  OFF_LOG: '1',
};
const md5 = (x) => createHash('md5').update(x).digest('hex');
const legacyToken = md5(md5('edge.example.org' + uuid).slice(7, 27));
function worker(t, { kv = false, secrets = bindings } = {}) {
  const requests = [];
  t.after(() => assert.deepEqual(requests, []));
  const mf = new Miniflare({
    modules: true,
    scriptPath: 'dist/_worker.js',
    compatibilityDate: '2025-11-04',
    bindings: secrets,
    kvNamespaces: kv ? ['KV'] : [],
    cf: { colo: 'LAX', asn: 1 },
    outboundService: (r) => {
      requests.push(new URL(r.url).origin);
      return new Response(null, { status: 502 });
    },
  });
  t.after(() => mf.dispose());
  return mf;
}

test('private feed rejects unknown tokens and returns the Worker link without caching', async (t) => {
  const mf = worker(t);
  const path = origin + '/profiles?token=';
  for (const key of ['', 'invalid', legacyToken]) {
    const r = await mf.dispatchFetch(path + key);
    assert.equal(r.status, 404);
    await r.text();
  }
  const response = await mf.dispatchFetch(path + token);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /no-store/);
  const text = atob(await response.text());
  const plain = await mf.dispatchFetch(path + token + '&format=uri');
  assert.equal(await plain.text(), text);
  assert.equal(text.split('\n').length, 9);
  const v = new URL(text.split('\n')[0]);
  assert.equal(v.username, uuid);
  assert.equal(v.hostname, 'edge.example.org');
  assert.equal(v.searchParams.get('type'), 'ws');
  assert.equal(v.protocol, 'vless:');
});

test('KV subscriptions and admin authentication remain available', async (t) => {
  const mf = worker(t, { kv: true });
  const response = await mf.dispatchFetch(origin + '/sub?target=mixed&token=' + legacyToken, {
    headers: { 'User-Agent': 'Mozilla/5.0' },
  });
  const text = await response.text();
  assert.equal(response.status, 200, text.slice(0, 100));
  assert.equal(text.split('\n').length, 16);
  assert.ok(text.split('\n').every((link) => link.startsWith('vless://' + uuid + '@')));

  const r = await mf.dispatchFetch(origin + '/admin', { redirect: 'manual' });
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), '/login');
  await r.text();
});

test('VLESS WebSocket forwards a request to an actual loopback TCP server', { timeout: 15000 }, async (t) => {
  await roundTrip(t, worker(t), '/', uuid);
});
async function roundTrip(t, mf, path, uuid) {
  const server = createServer((socket) => {
    socket.on('error', () => {});
    socket.once('data', (data) => socket.write(Buffer.concat([Buffer.from('echo:'), data])));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const { port } = server.address();
  const r = await mf.dispatchFetch(origin + path, { headers: { Upgrade: 'websocket' } });
  assert.equal(r.status, 101);
  const ws = r.webSocket;
  ws.accept();
  t.after(() => ws.close());
  const received = new Promise((resolve, reject) => {
    let bytes = Buffer.alloc(0);
    ws.addEventListener('message', ({ data }) => {
      bytes = Buffer.concat([bytes, Buffer.from(data)]);
      if (bytes.length >= 11) resolve(bytes);
    });
    ws.addEventListener('close', () => reject(Error('socket closed early')));
  });
  ws.send(
    Buffer.concat([
      Buffer.of(0),
      Buffer.from(uuid.replaceAll('-', ''), 'hex'),
      Buffer.of(0, 1, port >> 8, port & 255, 1, 127, 0, 0, 1),
      Buffer.from('ping'),
    ]),
  );
  const bytes = await received;
  assert.deepEqual(bytes, Buffer.concat([Buffer.of(0, 0), Buffer.from('echo:ping')]));
}

test('console only reveals the private URL on an authorized explicit request', async (t) => {
  const mf = worker(t);
  const get = (path, init = {}) => mf.dispatchFetch(origin + path, { redirect: 'manual', ...init });
  for (const path of ['/login', '/ui/styles.css', '/ui/app.js']) {
    const r = await get(path);
    assert.equal(r.status, 200);
    const body = await r.text();
    assert.ok(!body.includes('edt-pages.github.io') && !body.includes(token));
  }
  const login = await get('/login', {
    method: 'POST',
    body: new URLSearchParams({ password: bindings.ADMIN }).toString(),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const status = await get('/admin/status.json', { headers: { cookie } });
  assert.match(status.headers.get('cache-control'), /no-store/);
  const info = await status.text();
  assert.equal(JSON.parse(info).hasKV, false);
  assert.ok(!info.includes(token));
  const path = '/admin/profile-url';
  assert.equal((await get(path, { method: 'POST' })).status, 302);
  assert.equal((await get(path, { method: 'POST', headers: { cookie } })).status, 403);
  const headers = { cookie, 'X-Console': '1' };
  assert.equal(
    (await get(path, { method: 'POST', headers: { ...headers, Origin: 'https://invalid.example' } })).status,
    403,
  );
  const result = await get(path, { method: 'POST', headers });
  assert.equal((await result.json()).url, origin + '/profiles?token=' + token);
});

test('ADMIN alone allows a single-node link and refuses writes without storage', async (t) => {
  const mf = worker(t, { secrets: { ADMIN: 'local-only' } });
  const r = await mf.dispatchFetch(origin + '/login', { method: 'POST', body: 'password=local-only' });
  assert.equal(r.status, 200);
  const cookie = r.headers.get('set-cookie').split(';')[0];
  const get = (path, method = 'GET') =>
    mf.dispatchFetch(origin + '/admin/' + path, { method, headers: { cookie } });
  const info = await (await get('status.json')).json();
  assert.equal(info.hasKV, false);
  assert.equal(info.logging, false);
  assert.equal(info.available, false);
  const config = await (await get('config.json')).json();
  assert.equal(new URL(config.LINK).hostname, 'edge.example.org');
  assert.equal(new URL(config.LINK).protocol, 'vless:');
  assert.equal((await get('config.json', 'POST')).status, 409);
  assert.equal((await get('profile-url', 'POST')).status, 403);
  assert.equal((await mf.dispatchFetch(origin + '/sub')).status, 404);
});

test(
  'Worker DNS uses Cloudflare DoH and preserves split and consecutive VLESS datagrams',
  { timeout: 10000 },
  async (t) => {
    const query = Buffer.from('012001000001000000000000076578616d706c65036f72670000010001', 'hex');
    const answer = Buffer.from(query);
    answer[2] = 0x81;
    answer[3] = 0x83;
    const sent = [];
    const mf = new Miniflare({
      modules: true,
      scriptPath: 'dist/_worker.js',
      compatibilityDate: '2025-11-04',
      bindings: { ADMIN: bindings.ADMIN, UUID: uuid },
      cf: { colo: 'AAA' },
      outboundService: async (req) => {
        sent.push([
          req.method,
          req.url,
          req.headers.get('content-type'),
          Buffer.from(await req.arrayBuffer()).toString('hex'),
        ]);
        return new Response(answer, { headers: { 'content-type': 'application/dns-message' } });
      },
    });
    t.after(() => mf.dispose());
    const { webSocket: ws } = await mf.dispatchFetch(origin + '/', { headers: { Upgrade: 'websocket' } });
    ws.accept();
    t.after(() => ws.close());
    const messages = [];
    const result = new Promise((resolve, reject) => {
      ws.addEventListener('message', (ev) => {
        messages.push(Buffer.from(ev.data));
        if (messages.length === 2) resolve();
      });
      ws.addEventListener('close', () => reject(Error('Unexpected close ' + JSON.stringify(sent))));
    });
    const frame = Buffer.concat([Buffer.of(0, query.length), query]);
    ws.send(
      Buffer.concat([
        Buffer.of(0),
        Buffer.from(uuid.replaceAll('-', ''), 'hex'),
        Buffer.of(0, 2, 0, 53, 1, 1, 1, 1, 1),
        frame.subarray(0, 5),
      ]),
    );
    ws.send(Buffer.concat([frame.subarray(5), frame]));
    await result;
    const expected = Buffer.concat([Buffer.of(0, answer.length), answer]);
    assert.deepEqual(messages, [Buffer.concat([Buffer.of(0, 0), expected]), expected]);
    assert.deepEqual(
      sent,
      Array(2).fill([
        'POST',
        'https://cloudflare-dns.com/dns-query',
        'application/dns-message',
        query.toString('hex'),
      ]),
    );
  },
);

async function admin(t, kv = true) {
  const mf = worker(t, { kv, secrets: { ADMIN: bindings.ADMIN, UUID: uuid, OFF_LOG: '1' } });
  const call = (path, options) => mf.dispatchFetch(origin + path, { redirect: 'manual', ...options });
  const login = await call('/login', { method: 'POST', body: 'password=' + bindings.ADMIN });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const api = (path, body, extra) =>
    call('/admin/cloud/' + path, {
      headers: { cookie, 'X-Console': '1', 'Content-Type': 'application/json', ...extra },
      method: body ? 'POST' : 'GET',
      body: JSON.stringify(body),
    });
  const json = async (...args) => {
    const r = await api(...args);
    const data = await r.json();
    assert.equal(r.status, 200, JSON.stringify(data.error));
    return data;
  };
  return { mf, call, api, json, cookie };
}
test('cloud writes require KV, a session and a same-origin console request', async (t) => {
  const { api, call } = await admin(t);
  assert.equal((await call('/admin/cloud/backup')).status, 302);
  assert.equal((await api('devices', {}, { 'X-Console': '0' })).status, 403);
  assert.equal((await api('pool', {}, { Origin: 'https://example.net' })).status, 403);
  assert.equal((await api('pool', { version: '', ips: ['127.0.0.1'] })).status, 400);
  assert.equal((await (await admin(t, false)).api('pool')).status, 409);
});
const create = { action: 'create', name: 'Phone', ips: null, expires: 0 };
const devicePath = ({ device, token }) => '/device?id=' + device.id + '&token=' + token;
test(
  'independent device UUID forwards VLESS over the generated path and follows cloud changes',
  { timeout: 15000 },
  async (t) => {
    const { mf, json, call, api } = await admin(t);
    const phone = await json('devices', create);
    const pc = await json('devices', { ...create, ips: ['172.64.1.2'] });
    const pool = await json('pool', { version: '', ips: ['104.16.2.3'] });
    assert.equal((await api('pool', { version: '', ips: [] })).status, 409);
    const read = async (d) => (await call(devicePath(d) + '&format=mihomo')).json();
    const a = await read(phone),
      b = await read(pc);
    assert.equal(a.proxies[1].server, pool.ips[0]);
    assert.equal(b.proxies[1].server, '172.64.1.2');
    const node = a.proxies[0],
      path = node['ws-opts'].path;
    assert.notEqual(node.uuid, uuid);
    assert.notEqual(node.uuid, b.proxies[0].uuid);
    const updated = await json('devices', { ...pc.device, action: 'edit', name: 'Desktop', ips: [] });
    assert.equal(updated.device.name, 'Desktop');
    assert.equal((await read(pc)).proxies.length, 1);
    await json('devices', { ...updated.device, action: 'edit', ips: pc.device.ips });
    const raw = await (await call(devicePath(phone) + '&format=uri')).text();
    assert.equal(new URL(raw.split('\n')[0]).searchParams.get('path'), path);
    assert.equal((await call(devicePath({ ...phone, token: pc.token }))).status, 404);
    await json('pool', { version: pool.version, ips: ['104.24.2.3'] });
    assert.equal((await read(phone)).proxies[1].server, '104.24.2.3');
    assert.equal((await read(pc)).proxies[1].server, '172.64.1.2');
    await roundTrip(t, mf, path, node.uuid);
  },
);
test('device rotation, stale versions, expiry, disabling and deletion prevent reuse', async (t) => {
  const { mf, json, api, call } = await admin(t);
  const phone = await json('devices', create);
  const list = await json('devices');
  assert.deepEqual(list, [phone.device]);
  assert.ok(!('digest' in list[0]) && !('uuid' in list[0]) && !('token' in list[0]));
  const original = await (await call(devicePath(phone) + '&format=uri')).text();
  const rotated = await json('devices', { ...phone.device, action: 'rotate' });
  assert.equal((await call(devicePath(phone))).status, 404);
  const profile = await (await call(devicePath(rotated) + '&format=uri')).text();
  assert.notEqual(new URL(profile.split('\n')[0]).username, new URL(original.split('\n')[0]).username);
  assert.equal((await api('devices', { ...phone.device, action: 'enable' })).status, 409);
  const off = await json('devices', { ...rotated.device, action: 'disable' });
  assert.equal((await call(devicePath(rotated))).status, 404);
  const path = new URL(profile.split('\n')[0]).searchParams.get('path');
  assert.equal((await call(path, { headers: { Upgrade: 'websocket' } })).status, 404);
  const on = await json('devices', { ...off.device, action: 'enable' });
  assert.equal((await call(devicePath(rotated))).status, 200);
  const kv = await mf.getKVNamespace('KV');
  const key = 'rn:device:' + on.device.id;
  const data = await kv.get(key, 'json');
  await kv.put(key, JSON.stringify({ ...data, expires: Date.now() - 1 }));
  assert.equal((await call(devicePath(rotated))).status, 404);
  assert.equal((await call(path, { headers: { Upgrade: 'websocket' } })).status, 404);
  await json('devices', { ...on.device, action: 'delete' });
  assert.equal(await kv.get(key), null);
});
test('history keeps zero successes separate from latency, expires and checks source', async (t) => {
  const { api, json, mf } = await admin(t);
  const row = {
    kind: 'browser',
    host: 'edge.example.org',
    rows: [{ ip: null, samples: [null, null, 4, 6, 7, 8, 20] }],
  };
  const result = await json('history', row);
  assert.deepEqual(result.values, [[null, 5, 7]]);
  const ip = await json('history', {
    ...row,
    kind: 'ip',
    rows: [{ ip: '104.16.1.2', samples: [null, null, null] }],
  });
  assert.deepEqual(ip.values, [['104.16.1.2', 0, null]]);
  assert.equal((await api('history', { ...row, host: 'example.org' })).status, 400);
  const line = {
    ...row,
    time: Date.now() - 3000,
    kind: 'vless',
    rows: [{ ip: null, samples: [11, null, 15] }],
  };
  const first = await json('history', line);
  assert.deepEqual(first.values, [[null, 2, 13]]);
  assert.equal((await api('history', line)).status, 409);
  assert.equal((await json('history')).length, 3);
  const kv = await mf.getKVNamespace('KV');
  assert.ok((await kv.list({ prefix: 'rn:test:' })).keys.every((k) => k.expiration > Date.now() / 1000));
});
test('backup restores settings, pool and custom entries without importing credentials', async (t) => {
  const { api, json, mf, call, cookie } = await admin(t);
  await (await call('/admin/config.json', { headers: { cookie } })).text();
  const kv = await mf.getKVNamespace('KV');
  await kv.put('ADD.txt', 'example.org:443#saved');
  await kv.put('tg.json', JSON.stringify({ BotToken: 'never-export' }));
  const file = await json('backup');
  assert.ok(!JSON.stringify(file).includes(uuid) && !JSON.stringify(file).includes('never-export'));
  assert.equal((await api('backup', { ...file, ips: ['127.0.0.1'], addresses: 'bad' })).status, 400);
  assert.equal(await kv.get('ADD.txt'), 'example.org:443#saved');
  file.settings.name = 'Recovered';
  file.ips = ['104.16.1.1'];
  file.byCarrier.cu = ['104.26.1.1'];
  file.addresses = 'example.org:8443';
  file.settings.UUID = 'bad';
  await json('backup', file);
  assert.equal((await json('backup')).settings.name, 'Recovered');
  assert.equal((await json('pool')).ips[0], '104.16.1.1');
  assert.deepEqual((await json('pool')).byCarrier.cu, file.byCarrier.cu);
  assert.equal(await kv.get('ADD.txt'), file.addresses);
  assert.equal((await kv.get('config.json', 'json')).UUID, uuid);
  assert.equal((await kv.get('tg.json', 'json')).BotToken, 'never-export');
});

test('client links use explicit formats or the requesting app, preserving legacy defaults', async (t) => {
  const mf = worker(t);
  const path = origin + '/profiles?token=' + token + '&ips=104.16.1.1';
  const feed = (format, ua) =>
    mf.dispatchFetch(path + (format ? '&format=' + format : ''), { headers: { 'User-Agent': ua } });
  const legacy = await (await feed('', 'Clash.Meta')).text();
  assert.equal(atob(legacy).split('\n').length, 2);
  const yaml = await (await feed('clash', 'Shadowrocket')).text();
  assert.match(yaml, /^proxies:$/m);
  assert.match(yaml, /^proxy-groups:$/m);
  assert.match(yaml, /MATCH,RelayNest/);
  for (const ua of ['Mihomo/1.19', 'Clash-Verge/v2', 'Clash.Meta', 'FlClash/0.8', 'ClashX.Meta']) {
    const r = await feed('auto', ua);
    assert.equal(r.headers.get('vary'), 'User-Agent');
    assert.match(r.headers.get('content-type'), /yaml/);
    assert.match(r.headers.get('cache-control'), /no-store/);
    assert.equal(await r.text(), yaml);
  }
  for (const ua of ['Shadowrocket/2.2', 'Mozilla/5.0', 'UnknownClient']) {
    assert.equal(await (await feed('auto', ua)).text(), legacy);
  }
  assert.equal(await (await feed('shadowrocket', 'Clash')).text(), legacy);
  assert.equal((await feed('bad', 'Clash')).status, 400);
  assert.equal((await mf.dispatchFetch(origin + '/profiles?format=auto&token=wrong')).status, 404);
});
test('device links can be copied again without exposing secrets or rotating legacy nodes', async (t) => {
  const { api, json, call, mf } = await admin(t);
  const created = await json('devices', { ...create, ips: ['104.16.1.1'] });
  const id = created.device.id;
  assert.equal((await api('device-link')).status, 405);
  assert.equal((await api('device-link', { id }, { 'X-Console': '0' })).status, 403);
  assert.equal((await json('device-link', { id })).token, created.token);
  const kv = await mf.getKVNamespace('KV');
  const key = 'rn:device:' + id;
  const record = await kv.get(key, 'json');
  const legacy = 'a'.repeat(64);
  record.digest = createHash('sha256').update(legacy).digest('base64');
  await kv.put(key, JSON.stringify(record), { metadata: created.device });
  const oldPath = devicePath({ ...created, token: legacy });
  const issued = await json('device-link', { id });
  const path = devicePath({ ...created, ...issued });
  assert.ok(!JSON.stringify(await json('devices')).includes(issued.token));
  const oldText = await (await call(oldPath)).text();
  assert.equal((await call(oldPath)).status, 200);
  const rocket = await (
    await call(path + '&format=auto', { headers: { 'User-Agent': 'Shadowrocket' } })
  ).text();
  assert.equal(rocket, oldText);
  const links = atob(rocket)
    .split('\n')
    .map((v) => new URL(v));
  assert.equal(links[0].username, record.uuid);
  assert.equal(links[1].searchParams.get('path'), '/rn-device/' + id);
  const yaml = await (await call(path + '&format=auto', { headers: { 'User-Agent': 'Clash.Meta' } })).text();
  assert.ok(yaml.includes(record.uuid) && yaml.includes('/rn-device/' + id) && !yaml.includes(issued.token));
  assert.equal((await call(path.slice(0, -1) + (path.endsWith('1') ? '0' : '1'))).status, 404);
  const off = await json('devices', { ...created.device, action: 'disable' });
  assert.equal((await call(path)).status, 404);
  assert.equal((await api('device-link', { id })).status, 409);
  const on = await json('devices', { ...off.device, action: 'enable' });
  await json('devices', { ...on.device, action: 'rotate' });
  assert.equal((await call(path)).status, 404);
  assert.equal((await call(oldPath)).status, 404);
});

test('automatic carrier detection, manual override and stable, distinct carrier lists', async (t) => {
  const mf = worker(t);
  const base = origin + '/profiles?token=' + token + '&format=uri';
  const fetchList = async (extra, asn) =>
    (await (await mf.dispatchFetch(base + extra, { cf: { country: 'CN', asn, asOrganization: '' } })).text())
      .split('\n')
      .map((line) => new URL(line).hostname);
  const host = 'edge.example.org';
  const lists = [];
  for (const [carrier, asn] of [
    ['ct', 4134],
    ['cu', 4837],
    ['cmcc', 9808],
    ['cf', 64500],
  ]) {
    const expected = defaultEdges(host, 8, carrier);
    assert.equal(new Set(expected).size, 8);
    assert.ok(expected.every(isEdgeAddress));
    assert.ok(sampleEdges(200, carrier).every(isEdgeAddress));
    assert.deepEqual(await fetchList('', asn), [host, ...expected]);
    assert.deepEqual(await fetchList('&cnIspCode=' + carrier, 4134), [host, ...expected]);
    lists.push(expected.join(','));
  }
  assert.equal(new Set(lists).size, 4);
  assert.deepEqual(await fetchList('&mode=dns', 9808), [host]);
  assert.deepEqual(await fetchList('&cnIspCode=ct&ips=104.16.0.1', 9808), [host, '104.16.0.1']);
});
test('operator KV pools stay separate, retain fixed devices and apply on refresh', async (t) => {
  const { call, json, api } = await admin(t);
  const phone = await json('devices', create);
  const fixed = await json('devices', { ...create, ips: [] });
  const read = async (d, code) =>
    (
      await (
        await call(devicePath(d) + '&format=mihomo' + (code ? '&cnIspCode=' + code : ''), {
          cf: { country: 'CN', asn: 4134, asOrganization: '' },
        })
      ).json()
    ).proxies
      .map((p) => p.server)
      .slice(1);
  let pool = await json('pool', { version: '', ips: ['104.16.1.1'] });
  assert.deepEqual(await read(phone), pool.ips);
  assert.equal((await read(phone, 'ct')).length, 8);
  for (const [carrier, ip] of [
    ['ct', '104.17.1.2'],
    ['cu', '104.18.1.1'],
    ['cmcc', '104.19.1.1'],
  ]) {
    pool = await json('pool', { version: pool.version, ips: [ip], carrier });
  }
  assert.deepEqual(await read(phone), pool.byCarrier.ct);
  for (const code of ['ct', 'cu', 'cmcc']) assert.deepEqual(await read(phone, code), pool.byCarrier[code]);
  assert.deepEqual(await read(phone, 'cf'), pool.ips);
  assert.deepEqual(await read(fixed, 'cu'), []);
  assert.equal((await api('pool', { version: pool.version, ips: [], carrier: '__proto__' })).status, 400);
  await json('pool', { version: pool.version, ips: [], carrier: 'ct' });
  assert.deepEqual(await read(phone), pool.ips);
  assert.deepEqual(await read(phone, 'cmcc'), pool.byCarrier.cmcc);
});
