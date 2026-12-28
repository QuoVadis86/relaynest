import { getPool, poolKey } from '../subscriptions/pool.js';
import { check, validateIPs } from './store.js';

// Only round-trip fields edited in the console. Preserve unrelated keys from the target deployment.
function settings(c) {
  const s = c.优选订阅生成,
    lib = s.本地IP库;
  return {
    protocol: c.协议类型,
    transport: c.传输协议,
    path: c.PATH,
    proxy: c.反代.PROXYIP,
    name: s.SUBNAME,
    hours: Number(s.SUBUpdateTime),
    random: c.随机路径,
    early: c.启用0RTT,
    ech: c.ECH,
    mux: c.连接复用.启用,
    converter: c.订阅转换配置.SUBAPI,
    template: c.订阅转换配置.SUBCONFIG,
    local: s.local,
    randomIPs: lib.随机IP,
    count: Number(lib.随机数量),
    port: Number(lib.指定端口),
    remote: s.SUB ?? '',
  };
}
function validate(v) {
  check(v && ['vless', 'trojan', 'ss'].includes(v.protocol) && ['ws', 'grpc', 'xhttp'].includes(v.transport));
  check(v.protocol !== 'ss' || v.transport === 'ws');
  for (const field of ['path', 'proxy', 'name', 'converter', 'template', 'remote'])
    check(typeof v[field] === 'string' && v[field].length <= 4096 && !/[\u0000-\u001f]/.test(v[field]));
  check(v.path.startsWith('/') && v.name.trim() && v.name.length <= 70);
  check(/^https?:\/\//i.test(v.converter) && /^https?:\/\//i.test(v.template));
  for (const field of ['random', 'early', 'ech', 'mux', 'local', 'randomIPs'])
    check(typeof v[field] === 'boolean');
  check(Number.isInteger(v.count) && v.count >= 1 && v.count <= 200);
  check(Number.isInteger(v.port) && (v.port === -1 || (v.port > 0 && v.port <= 65535)));
  check(Number.isInteger(v.hours) && v.hours >= 1 && v.hours <= 720);
}
function merge(c, v) {
  c.协议类型 = v.protocol;
  c.传输协议 = v.transport;
  c.PATH = v.path;
  c.反代.PROXYIP = v.proxy;
  c.随机路径 = v.random;
  c.启用0RTT = v.early;
  c.ECH = v.ech;
  c.连接复用.启用 = v.mux;
  Object.assign(c.订阅转换配置, { SUBAPI: v.converter, SUBCONFIG: v.template });
  const s = c.优选订阅生成;
  Object.assign(s, { local: v.local, SUB: v.remote || null, SUBNAME: v.name, SUBUpdateTime: v.hours });
  Object.assign(s.本地IP库, { 随机IP: v.randomIPs, 随机数量: v.count, 指定端口: v.port });
  return c;
}
export async function backup(kv) {
  const [config, addresses, pool] = await Promise.all([
    kv.get('config.json', 'json'),
    kv.get('ADD.txt'),
    getPool(kv),
  ]);
  check(config, '请先在节点配置中保存设置', 409);
  const data = settings(config);
  validate(data);
  return {
    schema: 'relaynest/1',
    time: Date.now(),
    settings: data,
    addresses: addresses ?? '',
    ips: pool.ips,
    byCarrier: pool.byCarrier,
  };
}
export async function restore(kv, file) {
  check(file?.schema === 'relaynest/1', '不支持此备份文件');
  validate(file.settings);
  check(typeof file.addresses === 'string' && file.addresses.length <= 1000000);
  const ips = validateIPs(file.ips);
  const byCarrier = Object.fromEntries(
    ['ct', 'cu', 'cmcc'].map((code) => [code, validateIPs(file.byCarrier?.[code] ?? [])]),
  );
  const cfg = await kv.get('config.json', 'json');
  check(cfg, '请先在节点配置中保存设置', 409);
  const config = merge(cfg, file.settings);
  // KV has no multi-key transactions. The UI downloads a recovery copy before applying.
  const results = await Promise.allSettled([
    kv.put('config.json', JSON.stringify(config)),
    kv.put('ADD.txt', file.addresses),
    kv.put(poolKey, JSON.stringify({ version: crypto.randomUUID(), updated: Date.now(), ips, byCarrier })),
  ]);
  check(
    results.every((r) => r.status === 'fulfilled'),
    '部分写入失败，请稍后重试或用恢复前的副本还原',
    503,
  );
  return { ok: true };
}
