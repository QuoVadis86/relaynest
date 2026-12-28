import { getPool } from '../subscriptions/pool.js';
import { savePool, InputError, check } from './store.js';
import { deviceLink, listDevices, changeDevice } from './devices.js';
import { readHistory, recordTest } from './history.js';
import { backup, restore } from './backup.js';

export async function handleCloud(request, kv, path, url, host) {
  try {
    check(kv, '请先绑定 KV', 409);
    check(request.headers.get('X-Console') === '1', '请在控制台操作', 403);
    const read = request.method === 'GET';
    check(read || request.method === 'POST', '请求方式错误', 405);
    if (!read) check(request.headers.get('content-type')?.startsWith('application/json'), '请提交 JSON');
    const limit = path === 'backup' ? 4200000 : 16384;
    check(Number(request.headers.get('content-length') || 0) <= limit, '文件过大', 413);
    let input;
    if (!read) {
      const raw = await request.text();
      check(raw.length <= limit, '文件过大', 413);
      try {
        input = JSON.parse(raw);
      } catch {
        throw new InputError('无法解析 JSON');
      }
      check(input && typeof input === 'object' && !Array.isArray(input));
    }
    let result;
    if (path === 'pool') result = read ? await getPool(kv) : await savePool(kv, input);
    else if (path === 'device-link') {
      check(!read, '请使用 POST', 405);
      result = await deviceLink(kv, input);
    } else if (path === 'devices') result = read ? await listDevices(kv) : await changeDevice(kv, input);
    else if (path === 'history')
      result = read ? await readHistory(kv) : await recordTest(kv, input, url.hostname, host);
    else if (path === 'backup') result = read ? await backup(kv) : await restore(kv, input);
    else throw new InputError('未知操作', 404);
    return Response.json(result);
  } catch (e) {
    if (e instanceof InputError) return Response.json({ error: e.message }, { status: e.status });
    if (e instanceof TypeError)
      return Response.json({ error: '数据格式不正确，请检查输入' }, { status: 400 });
    return Response.json({ error: 'KV 操作失败，请稍后重试' }, { status: 503 });
  }
}
