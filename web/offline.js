import qrcode from 'qrcode-generator';
import { clashProfile } from '../src/subscriptions/mihomo.js';
import { copyText } from './api.js';

function save(data, filename) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(
    data instanceof Blob ? data : new Blob([data], { type: 'application/octet-stream' }),
  );
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
function drawQR(canvas, text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount();
  canvas.width = canvas.height = (n + 8) * 8;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000';
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) if (qr.isDark(y, x)) ctx.fillRect((x + 4) * 8, (y + 4) * 8, 8, 8);
}

export async function offline(root, link) {
  if (link.origin !== location.origin) throw Error('仅支持当前站点的订阅');
  link.searchParams.set('format', 'uri');
  const response = await fetch(link, {
    cache: 'no-store',
    redirect: 'error',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal: AbortSignal.timeout(12000),
  });
  if (!response.ok) throw Error('订阅暂不可用。新设备可能还在同步，请稍后重试。');
  const text = await response.text();
  const lines = text.trim().split('\n');
  if (!lines.every((line) => line.startsWith('vless://'))) throw Error('订阅格式异常');
  const nodes = lines.map((line) => new URL(line));
  const first = nodes[0];
  if (!root.isConnected) return;
  const dialog = document.createElement('dialog');
  dialog.id = 'offline';
  dialog.setAttribute('aria-labelledby', 'offline-title');
  dialog.innerHTML = `<div class="panel-title"><h2 id="offline-title">离线导入</h2><button id="close-offline">关闭</button></div>
 <p>小火箭扫码添加单个节点。域名连不上时，可切换 IP 再试。</p>
 <select aria-label="选择扫码入口" id="qr-edge"></select>
 <canvas aria-label="VLESS 节点二维码"></canvas>
 <div class="rn-row"><button id="save-qr">保存二维码</button><button id="copy-nodes">复制全部节点</button><button id="save-clash" class="primary">下载 Clash 配置</button></div>
 <p class="hint">仅在本机生成。二维码、文件和节点都含凭证，请私下发送。离线导入后不会自动更新订阅。</p>`;
  const pick = dialog.querySelector('select'),
    canvas = dialog.querySelector('canvas');
  nodes.forEach((node, i) => pick.add(new Option((i ? 'IP · ' : '域名 · ') + node.hostname, String(i))));
  pick.selectedIndex = nodes.length > 1 ? 1 : 0;
  pick.onchange = () => drawQR(canvas, lines[pick.selectedIndex]);
  pick.onchange();
  dialog.querySelector('#save-qr').onclick = () =>
    canvas.toBlob((blob) => {
      if (blob) save(blob, 'RelayNest-QR.png');
    });
  dialog.querySelector('#copy-nodes').onclick = () => copyText(text);
  dialog.querySelector('#save-clash').onclick = () =>
    save(
      clashProfile(
        first.hostname,
        first.username,
        nodes.slice(1).map((node) => node.hostname),
        first.searchParams.get('path'),
      ),
      'RelayNest.yaml',
    );
  dialog.querySelector('#close-offline').onclick = () => dialog.close();
  dialog.onclose = () => dialog.remove();
  root.append(dialog);
  dialog.showModal();
}
