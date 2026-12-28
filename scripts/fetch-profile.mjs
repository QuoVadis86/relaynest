import { writeFile } from 'node:fs/promises';
import { request } from 'node:https';
import { pathToFileURL } from 'node:url';
import { defaultEdges } from '../src/subscriptions/edges.js';
import { probeEdge, workerHost } from './measure.mjs';

function download(url, ip) {
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: ip || url.hostname,
        servername: url.hostname,
        headers: { Host: url.hostname },
        path: url.pathname + url.search,
        agent: false,
        rejectUnauthorized: true,
        signal: AbortSignal.timeout(9000),
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.destroy();
          reject(Error('Subscription unavailable'));
          return;
        }
        let body = '';
        res.setEncoding('utf8');
        res.on('error', reject);
        res.on('data', (chunk) => {
          body += chunk;
          if (body.length > 131072) res.destroy(Error('Oversized response'));
        });
        res.on('end', () => resolve(body));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

export async function fetchProfile(raw, probe = probeEdge, get = download) {
  const url = new URL(raw);
  if (
    url.username ||
    url.password ||
    url.hash ||
    !['/device', '/profiles'].includes(url.pathname) ||
    !url.searchParams.get('token')
  )
    throw Error('Invalid subscription');
  const host = workerHost(url.origin);
  const format = url.searchParams.get('format');
  const yaml = !['uri', 'shadowrocket', 'base64'].includes(format);
  url.searchParams.set('format', yaml ? 'clash' : 'uri');
  // Probe without credentials. Download only via a responsive edge with the original TLS hostname.
  const candidates = [null, ...defaultEdges(host, 8, url.searchParams.get('cnIspCode'))];
  for (let i = 0; i < candidates.length; i += 3) {
    let ip;
    try {
      ip = await Promise.any(
        candidates.slice(i, i + 3).map(async (candidate) => {
          await probe(host, candidate);
          return candidate;
        }),
      );
    } catch {
      continue;
    }
    const data = await get(url, ip);
    if (
      yaml
        ? !/^proxies:$/m.test(data) || !/^proxy-groups:$/m.test(data)
        : !data
            .trim()
            .split('\n')
            .every((line) => line.startsWith('vless://'))
    )
      throw Error('Invalid response');
    return { data, ext: yaml ? 'yaml' : 'txt' };
  }
  throw Error('No reachable edge');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.stdin.isTTY) throw Error();
    let raw = '';
    for await (const chunk of process.stdin) {
      raw += chunk;
      if (raw.length > 4096) throw Error();
    }
    const { data, ext } = await fetchProfile(raw.trim());
    const file = 'relaynest-' + Date.now() + '.' + ext;
    await writeFile(file, data, { mode: 0o600, flag: 'wx' });
    console.log('已保存 ' + file + '，文件含凭证，请妥善保管。');
  } catch {
    console.error(
      '下载失败。请检查网络和订阅有效期。PowerShell 中先复制链接，再运行 Get-Clipboard | npm run fetch:profile',
    );
    process.exitCode = 1;
  }
}
