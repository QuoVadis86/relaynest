// Exercise the exported VLESS profile against one fixed HTTPS 204 target.
// The subscription URL and UUID never enter the report.
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { Duplex } from 'node:stream';
import { connect } from 'node:tls';
import WebSocket from 'ws';
import { compareEdges, workerHost } from './measure.mjs';
import { isEdgeAddress } from '../src/subscriptions/edges.js';
const target = 'www.gstatic.com';
export function parseNodes(config) {
  const nodes = config?.proxies;
  if (!Array.isArray(nodes) || !nodes.length || nodes.length > 13)
    throw Error('请使用控制台下载的 RelayNest.yaml');
  const host = workerHost('https://' + nodes[0].server);
  const ids = new Set();
  for (const n of nodes) {
    if (
      n.type !== 'vless' ||
      n.tls !== true ||
      n.network !== 'ws' ||
      n.port !== 443 ||
      n.servername !== host ||
      n['ws-opts']?.headers?.Host !== host ||
      !/^\/(rn-device\/[0-9a-f]{32})?$/.test(n['ws-opts'].path) ||
      !/^([0-9a-f]{8}-)([0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(n.uuid) ||
      n.uuid !== nodes[0].uuid ||
      n['ws-opts'].path !== nodes[0]['ws-opts'].path ||
      ids.has(n.server) ||
      (n.server !== host && !isEdgeAddress(n.server))
    )
      throw Error('配置不符合 RelayNest 的 VLESS 格式');
    ids.add(n.server);
  }
  return { host, servers: [...ids], path: nodes[0]['ws-opts'].path, uuid: nodes[0].uuid };
}
export function testTunnel(ws, uuid, tlsOptions = {}) {
  const start = performance.now();
  return new Promise((resolve, reject) => {
    let first = true,
      skip = 2,
      done = false,
      secure;
    const timer = setTimeout(() => finish(false), 8000);
    function finish(ok) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      secure?.destroy();
      ws.terminate();
      if (ok) resolve({ ms: performance.now() - start });
      else reject(Error('节点测试失败'));
    }
    ws.on('error', () => finish(false));
    ws.on('close', () => finish(false));
    ws.once('open', () => {
      const stream = new Duplex({
        read() {},
        write(chunk, _, cb) {
          const data = first
            ? Buffer.concat([
                Buffer.of(0),
                Buffer.from(uuid.replaceAll('-', ''), 'hex'),
                Buffer.of(0, 1, 1, 187, 2, target.length),
                Buffer.from(target),
                chunk,
              ])
            : chunk;
          first = false;
          ws.send(data, cb);
        },
      });
      stream.on('error', () => finish(false));
      ws.on('message', (data, binary) => {
        if (!binary) return finish(false);
        // RelayNest sends VLESS version 0 and an empty options block.
        while (skip && data.length) {
          if (data[0] !== 0) return finish(false);
          skip--;
          data = data.subarray(1);
        }
        if (data.length && !done) stream.push(data);
      });
      secure = connect({ socket: stream, servername: target, rejectUnauthorized: true, ...tlsOptions });
      secure.on('error', () => finish(false));
      secure.on('close', () => finish(false));
      secure.once('secureConnect', () =>
        secure.write('GET /generate_204 HTTP/1.1\r\nHost: ' + target + '\r\nConnection: close\r\n\r\n'),
      );
      let head = '';
      secure.on('data', (data) => {
        head += data.toString('latin1');
        if (head.length > 16384) return finish(false);
        if (head.includes('\r\n\r\n')) finish(/^HTTP\/1\.[01] 204(?: |\r)/.test(head));
      });
    });
  });
}
async function main(path) {
  const {
    host,
    servers,
    uuid,
    path: wsPath,
  } = parseNodes(JSON.parse(await readFile(path || 'RelayNest.yaml', 'utf8')));
  console.log('通过 ' + servers.length + ' 条线路请求 https://' + target + '/generate_204，每条测试 3 次');
  const results = await compareEdges(host, servers, (_, server) => {
    const ws = new WebSocket('wss://' + server + wsPath, {
      servername: host,
      headers: { Host: host },
      rejectUnauthorized: true,
      perMessageDeflate: false,
      handshakeTimeout: 5000,
      maxPayload: 65536,
    });
    return testTunnel(ws, uuid);
  });
  const rows = results.map(({ ip, samples }) => ({ ip: ip === host ? null : ip, samples }));
  console.table(
    results.map((r) => ({ 入口: r.ip, 成功: r.success + '/3', 中位毫秒: r.median?.toFixed(1) ?? '—' })),
  );
  const name = 'relaynest-lines-' + Date.now() + '.json';
  await writeFile(name, JSON.stringify({ kind: 'vless', time: Date.now(), host, rows }), { flag: 'wx' });
  console.log('可在「延迟记录」中导入 ' + name);
  if (!results[0].success) process.exitCode = 1;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv[2]).catch(() => {
    console.error('无法完成测试，请确认文件为本项目生成的 RelayNest.yaml，且目录可写。');
    process.exitCode = 1;
  });
}
