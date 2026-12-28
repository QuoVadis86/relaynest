import { carrierNames } from '../core/carrier.js';
import { getPool, poolKey } from '../subscriptions/pool.js';
import { parseEdges } from '../subscriptions/edges.js';

export class InputError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
export function check(value, message = '数据格式不正确，请检查输入', status = 400) {
  if (!value) throw new InputError(message, status);
}
export function validateIPs(ips) {
  check(Array.isArray(ips) && ips.every((v) => typeof v === 'string' && !v.includes(',')));
  if (!ips.length) return [];
  try {
    return parseEdges(ips.join(','));
  } catch {
    throw new InputError('请检查 Cloudflare IPv4 地址，最多 12 个');
  }
}
export async function savePool(kv, { ips, version, carrier = 'cf' }) {
  check(typeof carrier === 'string' && Object.hasOwn(carrierNames, carrier), '未知运营商');
  const current = await getPool(kv);
  check(version === current.version, '云端地址已变化，请刷新后核对', 409);
  const next = { ...current, version: crypto.randomUUID(), updated: Date.now() };
  if (carrier === 'cf') next.ips = validateIPs(ips);
  else next.byCarrier[carrier] = validateIPs(ips);
  await kv.put(poolKey, JSON.stringify(next));
  return next;
}
export async function listMetadata(kv, prefix, limit) {
  let cursor;
  const rows = [];
  do {
    const page = await kv.list({ prefix, limit: limit - rows.length, cursor });
    for (const key of page.keys) if (key.metadata) rows.push(key.metadata);
    if (page.list_complete || !page.cursor) break;
    cursor = page.cursor;
  } while (rows.length < limit);
  return rows;
}
