import { offline } from './offline.js';
import { chooseEdges } from '../src/subscriptions/pool.js';
import { carrierNames } from '../src/core/carrier.js';
import { api, copyText } from './api.js';
import { $, icon, notify } from './ui.js';

export function deviceUrl(id, token, format = 'auto') {
  const url = new URL('/device', location.origin);
  url.searchParams.set('id', id);
  url.searchParams.set('token', token);
  url.searchParams.set('format', format);
  return url.href;
}
export function active(d) {
  return d.enabled && (!d.expires || d.expires > Date.now());
}
export function sharePanel({ hasKV, available }) {
  const ready = hasKV || available;
  const choices = [
    ['auto', '自动识别', '同一条链接，客户端更新时自动匹配格式', 'link'],
    ['shadowrocket', '小火箭', 'Shadowrocket · 首页 → ＋ → Subscribe', 'bolt'],
    ['clash', 'Clash', 'Clash Verge Rev / Mihomo · 订阅 → 导入', 'grid'],
  ];
  return `<section id="share">
 <div class="panel-title"><h2>分享订阅</h2><span class="badge ${ready ? '' : 'muted'}">${hasKV ? '独立授权' : available ? '共享节点' : '待配置'}</span></div>
 ${
   hasKV
     ? `<p>每位用户使用一份独立订阅。选好网络和软件，复制链接给对方。</p>
 <div class="share-fields"><label>分享对象<select id="recipient" disabled><option value="">新建独立订阅</option></select></label>
 <label id="nickname">备注名称 · 选填<input id="alias" maxlength="40" placeholder="例如 小林的手机"></label><a class="more" href="#devices">管理设备 ${icon('arrow')}</a></div>
 <p id="share-note" role="status">正在读取设备…</p>`
     : available
       ? '<p>链接使用同一个节点身份。若需给不同用户单独授权和停用，请绑定 KV。</p>'
       : '<p class="notice">绑定 KV 可直接为每个人生成独立链接。只用共享订阅时，也可在 Worker 设置至少 32 个字符的 PROFILE_TOKEN 后重新部署。</p>'
 }
 ${
   ready
     ? `<div class="carrier-row"><label>运营商优选<select id="share-carrier"><option value="auto">自动 · 跟随下载网络</option>${Object.entries(
         carrierNames,
       )
         .map(([key, name]) => '<option value="' + key + '">' + name + '</option>')
         .join(
           '',
         )}</select></label><div><b id="node-count" role="status"></b><p id="carrier-tip"></p></div></div>`
     : ''
 }
 <div class="share-cards">${choices.map(([format, title, hint, glyph]) => `<div class="share-card"><span class="symbol">${icon(glyph)}</span><h3>${title}</h3><p>${hint}</p><button ${hasKV || !available ? 'disabled' : ''} class="${format === 'auto' ? 'primary' : ''}" data-client="${format}">${icon('copy')}复制${format === 'auto' ? '通用' : title}链接</button></div>`).join('')}</div>
 ${ready ? '<div class="rn-row offline-row"><div><h3>对方下载不了订阅？</h3><p>小火箭可扫码，Clash 可导入本地文件。</p></div><button data-client="offline" disabled>离线导入</button></div>' : ''}
 <p class="hint">订阅含凭证，请私下发送。Clash 需支持 VLESS，默认自动测速，也可手动选线。</p></section>`;
}
export async function bindShare({ hasKV, available, host, carrier }) {
  const root = $('#share'),
    select = $('#recipient'),
    alias = $('#alias'),
    note = $('#share-note');
  const buttons = [...root.querySelectorAll('button[data-client]')];
  if (!hasKV && !available) return;
  const network = $('#share-carrier');
  const devicesById = new Map();
  let pool = { ips: [] };
  function preview() {
    const fixed = devicesById.get(select?.value)?.ips;
    const auto = network.value === 'auto',
      code = auto ? carrier : network.value;
    const ips = chooseEdges(host, pool, fixed, code, auto);
    network.disabled = fixed != null;
    $('#node-count').textContent =
      (auto && fixed == null ? '预计 ' : '') +
      (1 + ips.length) +
      ' 个节点 · 1 个域名 + ' +
      ips.length +
      ' 个 IP';
    $('#carrier-tip').textContent =
      fixed != null
        ? '设备已固定入口，可在设备管理中修改。'
        : auto
          ? '当前网络 · ' + carrierNames[carrier] + '。代理可能影响识别，可手动指定。'
          : (pool.byCarrier?.[code]?.length || (code === 'cf' && pool.ips.length)
              ? '使用云端列表。'
              : '使用内置候选网段。') + '请在客户端测试实际延迟。';
  }
  network.onchange = preview;
  const lock = (busy) => {
    for (const button of buttons) button.disabled = busy;
    if (busy) network.disabled = true;
    else preview();
    if (select) {
      select.disabled = busy;
      alias.disabled = busy;
    }
  };
  const add = (d) => {
    devicesById.set(d.id, d);
    select.add(new Option(d.name + ' · ' + d.id.slice(0, 6), d.id));
  };
  function describe() {
    preview();
    $('#nickname').hidden = !!select.value;
    note.textContent = select.value
      ? '可以重复复制链接，已有订阅继续有效。请为不同用户选择「新建独立订阅」。'
      : '首次复制或离线导入会新建设备。可在设备管理中设置有效期。';
  }
  if (hasKV) {
    try {
      const [devices, cloud] = await Promise.all([api('cloud/devices'), api('cloud/pool')]);
      pool = cloud;
      if (!root.isConnected) return;
      devices.filter(active).forEach(add);
      select.onchange = describe;
      describe();
      lock(false);
    } catch (e) {
      note.textContent = e.message;
      return;
    }
  } else lock(false);
  for (const button of buttons)
    button.onclick = async () => {
      const format = button.dataset.client,
        choice = network.disabled ? 'auto' : network.value;
      lock(true);
      try {
        let href;
        if (hasKV) {
          let id = select.value,
            token;
          if (!id) {
            const name = alias.value.trim() || '订阅 ' + crypto.randomUUID().slice(0, 6);
            const result = await api('cloud/devices', { action: 'create', name, ips: null, expires: 0 });
            if (!root.isConnected) return;
            id = result.device.id;
            token = result.token;
            add(result.device);
            select.value = id;
            alias.value = '';
            describe();
          } else {
            ({ token } = await api('cloud/device-link', { id }));
          }
          href = deviceUrl(id, token, format);
        } else {
          const link = new URL((await api('profile-url', {})).url);
          link.searchParams.set('format', format);
          href = link.href;
        }
        if (!root.isConnected) return;
        const link = new URL(href);
        if (choice !== 'auto') link.searchParams.set('cnIspCode', choice);
        if (format === 'offline') await offline(root, link);
        else await copyText(link.href);
      } catch (e) {
        notify(e.message, true);
      } finally {
        if (root.isConnected) lock(false);
      }
    };
}
