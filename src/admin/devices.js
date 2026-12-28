import { check, getPool, validateIPs, listMetadata } from './store.js';
import { renderProfile } from '../subscriptions/profiles.js';
const prefix = 'rn:device:';
const validId = (id) => typeof id === 'string' && /^[0-9a-f]{32}$/.test(id);
function random() {
  return crypto.randomUUID().replaceAll('-', '');
}
async function hash(token) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}
export async function listDevices(kv) {
  return (await listMetadata(kv, prefix, 1000)).sort((a, b) => b.created - a.created);
}
export async function changeDevice(kv, input) {
  const { action, id, version } = input;
  const create = action === 'create';
  check(['create', 'edit', 'rotate', 'disable', 'enable', 'delete'].includes(action));
  let device;
  if (create) {
    check((await listDevices(kv)).length < 100, '最多保留 100 台设备');
    device = { id: random(), created: Date.now(), enabled: true };
  } else {
    check(validId(id));
    device = await kv.get(prefix + id, 'json');
    check(device && device.version === version, '设备状态已变化，请刷新', 409);
    if (action === 'delete') {
      await kv.delete(prefix + id);
      return { deleted: id };
    }
    if (action === 'enable' || action === 'disable') device.enabled = action === 'enable';
  }
  if (create || action === 'edit') {
    const { name, ips, expires } = input;
    check(
      typeof name === 'string' &&
        name.trim().length > 0 &&
        name.length <= 40 &&
        !/[\u0000-\u001f]/.test(name),
      '请填写 1–40 字的设备名称',
    );
    check(
      Number.isSafeInteger(expires) &&
        (expires === 0 || (expires > Date.now() && expires < 8640000000000000)),
      '到期时间必须晚于现在',
    );
    Object.assign(device, { name: name.trim(), ips: ips === null ? null : validateIPs(ips), expires });
  }
  let token;
  if (create || action === 'rotate') {
    token = random() + random();
    device.digest = await hash(token);
    device.uuid = crypto.randomUUID();
  }
  device.version = random();
  const { digest, uuid, ...metadata } = device;
  await kv.put(prefix + device.id, JSON.stringify(device), { metadata });
  return { device: metadata, token };
}
export async function activeDevice(kv, id) {
  if (!kv || !validId(id)) return null;
  const d = await kv.get(prefix + id, 'json');
  return d?.enabled && (!d.expires || d.expires > Date.now()) ? d : null;
}
export async function deviceProfile({ request, url, env, host }) {
  const denied = () =>
    new Response('Not found', { status: 404, headers: { 'Cache-Control': 'private, no-store' } });
  const id = url.searchParams.get('id'),
    token = url.searchParams.get('token');
  if (
    !env.ADMIN ||
    request.method !== 'GET' ||
    url.protocol !== 'https:' ||
    !token ||
    !/^[a-f0-9]{64}$/.test(token)
  )
    return denied();
  try {
    const d = await activeDevice(env.KV, id);
    if (!d || (await hash(token)) !== d.digest) return denied();
    const ips = d.ips ?? (await getPool(env.KV)).ips;
    return renderProfile(host, d.uuid, ips, url.searchParams.get('format') ?? 'base64', '/rn-device/' + id);
  } catch {
    return new Response('Unavailable', { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
