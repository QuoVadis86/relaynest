import { devices, bindDevices } from './devices.js';
import { api } from './api.js';
import { $, esc, notify } from './ui.js';

export const cloudPages = {
  devices,
  history:
    () => `<section id="history"><div class="panel-title"><h2>延迟与可用率</h2><span class="badge">近 30 天</span></div>
 <p>展示最近 100 轮测试。成功率按实际请求次数计算，失败不计入延迟。数据按测试类型和目标分组，各网络的样本合并计算。成功率只代表采样时的表现。</p>
 <label>测试对象<select id="target" aria-label="测试对象"></select></label>
 <div id="trend"></div></section>
 <section><div class="panel-title"><h2>节点和入口成功率</h2><a class="more" href="#edges">前往 IP 优选</a></div>
 <p>在电脑上运行「IP 优选」里的命令可测试 HTTPS 入口。要测试完整线路，下载自动优选配置，在安装过依赖的项目目录运行以下命令，替换为下载文件的路径。</p><p><code>npm run measure:nodes -- RelayNest.yaml</code></p><p>每个节点将通过 VLESS 请求 www.gstatic.com/generate_204 三次。导入生成的 JSON 报告即可查看曲线。请勿上传含凭证的 YAML 文件。</p>
 <input type="file" id="report" accept=".json" aria-label="导入测速报告"><div id="rank"></div></section>`,
  backup:
    () => `<section id="backup"><div class="panel-title"><h2>导出配置</h2><span class="badge">JSON</span></div>
 <p>包含节点配置页面中的参数、优选地址来源、自定义列表和云端共享 IP。记录的是 KV 中的设置，环境变量仍优先生效。</p>
 <p class="notice">文件为明文，自定义地址、代理或转换服务 URL 可能含敏感信息。请妥善保管。不会导出部署密钥、设备授权、服务集成凭证、测速记录或操作日志。</p>
 <button class="primary" id="export-config">下载配置备份</button></section>
 <section><h2>从备份恢复</h2><p>仅使用自己信任的备份。恢复会覆盖上述设置，外部订阅源或转换服务可能接收节点信息。设备授权保持不变。</p>
 <input type="file" id="backup-file" aria-label="选择配置备份" accept=".json"><p id="preview"></p>
 <button id="restore" disabled>下载当前副本并恢复</button></section>`,
};
export function bindCloud(id, reload) {
  const init = { devices: bindDevices, history: bindHistory, backup: bindBackup }[id];
  init(reload).catch((e) => notify(e.message, true));
}
async function readFile(el, size) {
  const file = el.files[0];
  if (!file || file.size > size) throw Error('请选择大小合适的 JSON 文件');
  try {
    return JSON.parse(await file.text());
  } catch {
    throw Error('无法读取 JSON 文件');
  }
}
function download(data) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  a.download = 'relaynest-backup-' + Date.now() + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
async function bindBackup(reload) {
  const input = $('#backup-file'),
    apply = $('#restore'),
    preview = $('#preview');
  let file;
  $('#export-config').onclick = async () => {
    try {
      download(await api('cloud/backup'));
    } catch (e) {
      notify(e.message, true);
    }
  };
  input.onchange = async () => {
    apply.disabled = true;
    preview.textContent = '';
    try {
      file = await readFile(input, 4200000);
      if (
        file?.schema !== 'relaynest/1' ||
        !file.settings ||
        !Array.isArray(file.ips) ||
        typeof file.addresses !== 'string'
      )
        throw Error('不支持此备份文件');
      const v = file.settings;
      preview.textContent = [
        v.name,
        v.protocol,
        v.transport,
        file.ips.length + ' 个共享 IP',
        '外部来源 ' + (v.remote || '无'),
        '转换服务 ' + v.converter,
        '模板 ' + v.template,
      ].join(' · ');
      apply.disabled = false;
    } catch (e) {
      notify(e.message, true);
    }
  };
  apply.onclick = async () => {
    if (!confirm('确认信任所选备份并覆盖当前节点设置、地址列表和云端共享 IP？')) return;
    input.disabled = apply.disabled = true;
    try {
      download(await api('cloud/backup'));
      await api('cloud/backup', file);
      notify('已恢复，跨地区同步可能需要片刻');
      await reload();
    } catch (e) {
      notify(e.message, true);
    } finally {
      input.disabled = apply.disabled = false;
    }
  };
}
const when = (time) =>
  new Date(time).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
function stats(rows) {
  const success = rows.reduce((n, r) => n + r.ok, 0),
    total = rows.reduce((n, r) => n + r.total, 0);
  return { success, total, percent: ((100 * success) / total).toFixed(1) + '%' };
}
function graph(rows) {
  const { success, total, percent } = stats(rows);
  const last = rows.at(-1),
    max = Math.max(1, ...rows.map((r) => r.ms ?? 0));
  const x = (i) => (rows.length === 1 ? 300 : 10 + (580 * i) / (rows.length - 1)),
    y = (n) => 123 - (110 * n) / max;
  const markers = rows
    .map(({ time, ms }, i) => {
      const prev = rows[i - 1]?.ms;
      const line =
        ms != null && prev != null
          ? '<line x1="' + x(i - 1) + '" y1="' + y(prev) + '" x2="' + x(i) + '" y2="' + y(ms) + '"/>'
          : '';
      return (
        line +
        '<circle cx="' +
        x(i) +
        '" cy="' +
        (ms === null ? 130 : y(ms)) +
        '" r="4" class="' +
        (ms === null ? 'bad' : 'ok') +
        '"><title>' +
        when(time) +
        ' · ' +
        (ms === null ? '失败' : ms + ' ms') +
        '</title></circle>'
      );
    })
    .join('');
  return `<div class="metrics"><div><span>请求成功率</span><b>${percent}</b></div><div><span>成功请求</span><b>${success} / ${total}</b></div><div><span>最近中位延迟</span><b>${last.ms === null ? '失败' : last.ms + ' ms'}</b></div><div><span>测试轮数</span><b>${rows.length}</b></div></div>
 <p>每轮中位延迟 · 纵轴 0 – ${max} ms · 红点表示该轮全部失败</p>
 <svg class="trend-line" viewBox="0 0 600 140" role="img" aria-label="中位延迟，按测试时间排列">${markers}</svg>
 <div class="panel-title"><span>${when(rows[0].time)}</span><span>${when(last.time)}</span></div>
 <details class="compare"><summary>查看每轮记录</summary>${rows
   .slice()
   .reverse()
   .map(
     (r) =>
       '<p>' +
       when(r.time) +
       ' · ' +
       (r.ms === null ? '失败' : r.ms + ' ms') +
       ' · 成功 ' +
       r.ok +
       '/' +
       r.total +
       '</p>',
   )
   .join('')}</details>`;
}
async function bindHistory() {
  const target = $('#target'),
    file = $('#report'),
    trend = $('#trend'),
    rank = $('#rank');
  let history = await api('cloud/history');
  if (!target.isConnected) return;
  function draw() {
    const series = new Map();
    for (const row of history.slice().reverse()) {
      for (const [ip, ok, ms] of row.values) {
        const title =
          row.kind === 'vless'
            ? 'VLESS · ' + (ip ?? '域名') + ' → ' + row.host
            : ip
              ? 'HTTPS · ' + ip + ' → ' + row.host
              : '浏览器 → ' + row.host;
        if (!series.has(title)) series.set(title, []);
        series.get(title).push({
          ip,
          time: row.time,
          ok,
          ms,
          total: row.kind === 'browser' ? 7 : 3,
          measured: row.kind !== 'browser',
        });
      }
    }
    const keys = [...series.keys()];
    target.hidden = !keys.length;
    target.innerHTML = keys.map((k) => '<option>' + esc(k) + '</option>').join('');
    target.onchange = () => {
      trend.innerHTML = keys.length
        ? graph(series.get(target.value))
        : '<p class="empty">暂无数据，请在 IP 优选中完成一次测试。</p>';
    };
    target.onchange();
    const groups = keys
      .filter((k) => series.get(k)[0].measured)
      .map((k) => ({ k, ...stats(series.get(k)) }))
      .sort((a, b) => b.success / b.total - a.success / a.total);
    rank.innerHTML =
      groups
        .map(
          ({ k, percent, success, total }) =>
            '<div class="links"><button data-index="' +
            keys.indexOf(k) +
            '">' +
            esc(k) +
            '</button><b>' +
            percent +
            ' · ' +
            success +
            '/' +
            total +
            '</b></div>',
        )
        .join('') || '<p class="empty">尚未导入入口或线路测试报告</p>';
    rank.onclick = (e) => {
      const b = e.target.closest('button');
      if (b) {
        target.selectedIndex = Number(b.dataset.index);
        target.onchange();
        target.scrollIntoView({ block: 'center' });
      }
    };
  }
  draw();
  file.onchange = async () => {
    file.disabled = true;
    try {
      const data = await readFile(file, 16384);
      if (!['ip', 'vless'].includes(data?.kind)) throw Error('请选择入口或线路测试报告');
      const row = await api('cloud/history', data);
      history = [row, ...history].sort((a, b) => b.time - a.time).slice(0, 100);
      draw();
      notify('测试报告已保存');
    } catch (e) {
      notify(e.message, true);
    } finally {
      file.value = '';
      file.disabled = false;
    }
  };
}
