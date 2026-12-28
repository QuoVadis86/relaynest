import { deviceUrl, active } from './share.js';
import { $, esc, notify } from './ui.js';
import { api, copyText } from './api.js';
import { selectedIPs } from './edges.js';

export function devices() {
  return `<section id="devices">
<div class="panel-title"><h2 id="device-title">新增设备</h2><span class="badge">独立 UUID</span></div>
<p>每台设备有自己的订阅链接与节点身份。共享列表更新后，跟随它的设备刷新订阅即可获取新地址。</p>
<div class="fields"><label>设备名称<input id="device-name" maxlength="40" placeholder="例如 我的手机"></label>
<label>有效期至 · 选填<input type="datetime-local" id="expires"></label>
<label>入口来源<select id="source"><option value="pool">跟随云端共享列表</option><option value="fixed">固定当前勾选的 IP</option><option value="dns">仅域名</option><option value="keep" hidden>保留原有固定 IP</option></select></label>
<label>订阅格式<select id="format"><option value="auto">自动识别客户端</option><option value="shadowrocket">小火箭 · Shadowrocket</option><option value="clash">Clash · Mihomo</option><option value="base64">通用 Base64</option><option value="mihomo">Mihomo 自动优选</option><option value="uri">明文 URI</option></select></label></div>
<p id="source-info"></p>
<div class="rn-row"><button class="primary" id="issue" disabled>创建设备</button><button id="cancel-edit" hidden>取消编辑</button><a class="more" href="#edges">选择入口</a></div>
<div id="issued" class="cloud-pool" hidden><h3>订阅链接</h3><p>可以随时在设备列表按客户端重新复制。Mihomo 配置将客户端接管的全部流量交给自动组。</p>
<div class="rn-row"><button id="copy-device" class="primary">复制订阅链接</button><button id="dismiss">完成</button></div></div>
</section>
<section><div class="panel-title"><h2>设备列表</h2><span id="device-count" class="badge">加载中</span></div>
<p>停用或重置后，旧凭证无法更新订阅或建立新连接。KV 跨地区同步可能超过 60 秒，已建立的连接会保留到断开。</p>
<div id="device-list"></div></section>`;
}
export async function bindDevices() {
  const root = $('#devices'),
    list = $('#device-list'),
    issue = $('#issue'),
    name = $('#device-name'),
    source = $('#source'),
    expires = $('#expires'),
    format = $('#format'),
    issued = $('#issued');
  let [rows, pool] = await Promise.all([api('cloud/devices'), api('cloud/pool')]);
  if (!root.isConnected) return;
  let editing = null,
    link = null;
  function info() {
    const ips =
      source.value === 'pool'
        ? pool.ips
        : source.value === 'fixed'
          ? selectedIPs()
          : source.value === 'keep'
            ? editing.ips
            : [];
    $('#source-info').textContent =
      source.value === 'pool'
        ? '自动匹配运营商列表，未配置时使用通用列表或 8 个内置候选 IP。'
        : ips.length
          ? '域名 + ' + ips.join(' · ')
          : '仅使用域名入口';
  }
  source.onchange = info;
  function reset(d = null) {
    editing = d;
    name.value = d?.name ?? '';
    const date = new Date(d?.expires ?? 0);
    expires.value = d?.expires
      ? new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
      : '';
    source.querySelector('[value=keep]').hidden = !d?.ips?.length;
    source.value = d?.ips ? (d.ips.length ? 'keep' : 'dns') : 'pool';
    $('#device-title').textContent = d ? '编辑设备' : '新增设备';
    issue.textContent = d ? '保存修改' : '创建设备';
    $('#cancel-edit').hidden = !d;
    info();
  }
  function draw() {
    $('#device-count').textContent = rows.length + ' / 100';
    list.innerHTML =
      rows
        .map((d) => {
          const state = !d.enabled ? '已停用' : d.expires && d.expires <= Date.now() ? '已过期' : '已启用';
          return `<div class="rn-device" data-id="${d.id}"><div class="panel-title"><h3>${esc(d.name)}</h3><span class="badge ${state === '已启用' ? '' : 'muted'}">${state}</span></div>
 <p>${d.ips === null ? '跟随云端' : d.ips.length ? esc(d.ips.join(' · ')) : '仅域名'} · ${d.expires ? new Date(d.expires).toLocaleString() + ' 到期' : '长期有效'}</p>
 ${active(d) ? `<div class="rn-row quick-links"><button data-op="auto">复制通用链接</button><button data-op="shadowrocket">复制小火箭</button><button data-op="clash">复制 Clash</button></div>` : ''}<div class="rn-row"><button data-op="edit">编辑</button><button data-op="rotate">重置令牌和 UUID</button><button data-op="${d.enabled ? 'disable' : 'enable'}">${d.enabled ? '停用' : '启用'}</button><button data-op="delete">删除</button></div></div>`;
        })
        .join('') || '<p class="empty">还没有设备。可以为手机和电脑分别创建订阅。</p>';
  }
  function hide() {
    link = null;
    issued.hidden = true;
  }
  $('#dismiss').onclick = hide;
  $('#copy-device').onclick = () => {
    if (!link) return;
    link.searchParams.set('format', format.value);
    copyText(link.href);
  };
  $('#cancel-edit').onclick = () => reset();
  async function save(action, d, fields = {}) {
    issue.disabled = true;
    list.inert = true;
    try {
      const result = await api('cloud/devices', { action, id: d?.id, version: d?.version, ...fields });
      if (!root.isConnected) return;
      hide();
      rows = rows.filter((v) => v.id !== d?.id);
      if (result.device) rows.unshift(result.device);
      if (result.token) {
        link = new URL('/device', location.origin);
        link.searchParams.set('id', result.device.id);
        link.searchParams.set('token', result.token);
        issued.hidden = false;
        $('h3', issued).textContent = result.device.name + ' · 订阅已生成';
        issued.scrollIntoView({ block: 'center' });
      }
      reset();
      draw();
      notify(result.token ? '已签发独立订阅' : '设备已更新');
    } catch (e) {
      notify(e.message, true);
    } finally {
      issue.disabled = false;
      list.inert = false;
    }
  }
  issue.disabled = false;
  info();
  draw();
  issue.onclick = () => {
    const ips =
      source.value === 'pool'
        ? null
        : source.value === 'keep'
          ? editing.ips
          : source.value === 'fixed'
            ? selectedIPs()
            : [];
    if (source.value === 'fixed' && !ips.length) return notify('请先勾选 IP', true);
    save(editing ? 'edit' : 'create', editing, {
      ips,
      name: name.value.trim(),
      expires: expires.value ? new Date(expires.value).getTime() : 0,
    });
  };
  list.onclick = (e) => {
    const b = e.target.closest('[data-op]');
    if (!b) return;
    const d = rows.find((v) => v.id === b.closest('[data-id]').dataset.id),
      action = b.dataset.op;
    if (['auto', 'shadowrocket', 'clash'].includes(action)) {
      b.disabled = true;
      api('cloud/device-link', { id: d.id })
        .then(({ token }) => {
          if (root.isConnected) return copyText(deviceUrl(d.id, token, action));
        })
        .catch((e) => notify(e.message, true))
        .finally(() => (b.disabled = false));
      return;
    }
    if (action === 'edit') {
      reset(d);
      name.focus();
      return;
    }
    if (action === 'rotate' && !confirm('重置后，旧订阅和已导入的旧节点都会失效。继续？')) return;
    if (action === 'delete' && !confirm('删除此设备并撤销其订阅和节点？此操作无法恢复。')) return;
    save(action, d);
  };
}
