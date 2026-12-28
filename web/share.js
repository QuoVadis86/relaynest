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
     ? `<p>选择已有设备，或给新用户起个名字。点下方按钮就能生成并复制链接，发给对方后直接在软件里添加订阅。</p>
 <div class="share-fields"><label>分享对象<select id="recipient" disabled><option value="">新建独立订阅</option></select></label>
 <label id="nickname">备注名称 · 选填<input id="alias" maxlength="40" placeholder="例如 小林的手机"></label><a class="more" href="#devices">管理设备 ${icon('arrow')}</a></div>
 <p id="share-note" role="status">正在读取设备…</p>`
     : available
       ? '<p>链接使用同一个节点身份。若需给不同用户单独授权和停用，请绑定 KV。</p>'
       : '<p class="notice">绑定 KV 可直接为每个人生成独立链接。只用共享订阅时，也可在 Worker 设置至少 32 个字符的 PROFILE_TOKEN 后重新部署。</p>'
 }
 <div class="share-cards">${choices.map(([format, title, hint, glyph]) => `<div class="share-card"><span class="symbol">${icon(glyph)}</span><h3>${title}</h3><p>${hint}</p><button ${hasKV || !available ? 'disabled' : ''} class="${format === 'auto' ? 'primary' : ''}" data-client="${format}">${icon('copy')}复制${format === 'auto' ? '通用' : title}链接</button></div>`).join('')}</div>
 <p class="hint">自动识别依赖客户端标识。识别失败时，复制对应软件的专用链接。Clash 配置要求支持 VLESS 的内核，默认由自动组代理客户端接管的全部流量。</p>
 <p class="hint">全部由当前 Worker 生成。链接含访问凭证，请私下发送。</p></section>`;
}
export async function bindShare({ hasKV, available }) {
  const root = $('#share'),
    select = $('#recipient'),
    alias = $('#alias'),
    note = $('#share-note');
  const buttons = [...root.querySelectorAll('button[data-client]')];
  if (!hasKV && !available) return;
  const lock = (busy) => {
    for (const button of buttons) button.disabled = busy;
    if (select) {
      select.disabled = busy;
      alias.disabled = busy;
    }
  };
  const add = (d) => select.add(new Option(d.name + ' · ' + d.id.slice(0, 6), d.id));
  function describe() {
    $('#nickname').hidden = !!select.value;
    note.textContent = select.value
      ? '可以重复复制链接，已有订阅继续有效。请为不同用户选择「新建独立订阅」。'
      : '首次复制会创建一个长期有效的订阅，默认跟随云端 IP 列表。可在设备管理中设置到期时间。';
  }
  if (hasKV) {
    try {
      const devices = await api('cloud/devices');
      if (!root.isConnected) return;
      devices.filter(active).forEach(add);
      select.onchange = describe;
      describe();
      lock(false);
    } catch (e) {
      note.textContent = e.message;
      return;
    }
  }
  for (const button of buttons)
    button.onclick = async () => {
      const format = button.dataset.client;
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
        if (root.isConnected) await copyText(href);
      } catch (e) {
        notify(e.message, true);
      } finally {
        lock(false);
      }
    };
}
