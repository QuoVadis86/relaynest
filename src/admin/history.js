import { check, listMetadata } from './store.js';
import { isEdgeAddress } from '../subscriptions/edges.js';
import { summarize } from '../core/metrics.js';
const prefix = 'rn:test:';
export function readHistory(kv) {
  return listMetadata(kv, prefix, 100);
}
export async function recordTest(kv, { kind, rows, host, time: measured }, hostname, profileHost) {
  check(['browser', 'ip', 'vless'].includes(kind));
  check(
    host === hostname || (kind === 'vless' && typeof host === 'string' && host === profileHost),
    '测试报告域名与当前控制台不一致',
  );
  const line = kind === 'vless';
  const browser = kind === 'browser';
  check(Array.isArray(rows) && rows.length > 0 && rows.length <= (browser ? 1 : line ? 13 : 12));
  const seen = new Set();
  const values = rows.map(({ ip, samples }) => {
    check(browser ? ip === null : (line && ip === null) || isEdgeAddress(ip));
    check(!seen.has(ip));
    seen.add(ip);
    check(
      Array.isArray(samples) &&
        samples.length === (browser ? 7 : 3) &&
        samples.every((ms) => ms === null || (Number.isFinite(ms) && ms >= 0 && ms <= 120000)),
    );
    const { success, median } = summarize(samples.map((ms) => ({ ms })));
    return [ip, success, median === null ? null : Math.round(median * 10) / 10];
  });
  const now = Date.now();
  const time = browser ? now : (measured ?? now);
  check(
    Number.isSafeInteger(time) && time <= now + 300000 && time > now - 29 * 86400000,
    '报告时间无效或已超过 29 天',
  );
  const id = browser || !measured ? crypto.randomUUID() : kind + '-' + host;
  const key = prefix + (9999999999999 - time) + '-' + id;
  if (!browser && measured) check(!(await kv.get(key)), '这份报告已导入', 409);
  const metadata = { time, kind, host, values };
  await kv.put(key, '1', { metadata, expiration: Math.ceil(time / 1000) + 30 * 86400 });
  return metadata;
}
