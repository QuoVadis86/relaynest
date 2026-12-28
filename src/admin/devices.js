import { subscriptionEdges } from '../subscriptions/pool.js';
import { check, validateIPs, listMetadata } from './store.js';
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
// A device's existing random token digest is private KV data. Use it as a
// per-device signing key so a logged-in user can reissue the same link without
// storing a plaintext token or invalidating pre-upgrade subscriptions.
async function shareToken(d, supplied) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(d.digest),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify'],
  );
  const message = enc.encode('RelayNest/device/v1/' + d.id);
  if (supplied) {
    const bytes = Uint8Array.from(supplied.slice(3).match(/../g), (hex) => parseInt(hex, 16));
    return crypto.subtle.verify('HMAC', key, bytes, message);
  }
  const mac = await crypto.subtle.sign('HMAC', key, message);
  return 'v1.' + Array.from(new Uint8Array(mac), (v) => v.toString(16).padStart(2, '0')).join('');
}
export async function deviceLink(kv, { id }) {
  const d = await activeDevice(kv, id);
  check(d, '设备不存在、已停用或已过期，请刷新', 409);
  return { token: await shareToken(d) };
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
  return { device: metadata, token: token ? await shareToken(device) : undefined };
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
    !/^(?:v1\.)?[a-f0-9]{64}$/.test(token)
  )
    return denied();
  try {
    const d = await activeDevice(env.KV, id);
    if (!d) return denied();
    const valid = token.startsWith('v1.') ? await shareToken(d, token) : (await hash(token)) === d.digest;
    if (!valid) return denied();
    const ips = await subscriptionEdges(env.KV, host, d.ips, request, url);
    return renderProfile(
      host,
      d.uuid,
      ips,
      url.searchParams.get('format') ?? 'base64',
      '/rn-device/' + id,
      request.headers.get('User-Agent'),
    );
  } catch {
    return new Response('Unavailable', { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
