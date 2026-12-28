# RelayNest

RelayNest 把 VLESS 转发、登录页面、管理控制台和私有订阅打包到一个 Cloudflare Worker。单节点只需要设置 `ADMIN`。不需要 VPS、Docker、KV、独立后台或第三方订阅转换服务。

[本地预览](#本地预览) · [部署](#部署) · [导入订阅](#导入订阅) · [配置表](#配置表) · [常见问题](#常见问题) · [架构](docs/architecture.md)

![RelayNest 控制台概览，使用本地测试数据](docs/images/overview.png)

<details>
<summary>查看登录页和手机界面</summary>

<img src="docs/images/login.png" alt="管理员登录页" width="720">
<img src="docs/images/mobile.png" alt="手机端控制台" width="300">

截图来自本地浏览器测试。域名、机房、地址和操作记录均为测试数据。
</details>

## 本地预览

准备 Node.js 22.13+ 或 24+ 和 npm。在仓库根目录执行以下命令。

```sh
npm ci
npm run preview
```

控制台会打印仅监听本机的 HTTPS 地址和随机管理员密码。预览使用 Miniflare 临时证书和模拟域名，默认不绑定 KV，浏览器可能提示证书未受信任。按 Ctrl+C 停止，设置随进程清空。设置环境变量 `PREVIEW_KV=1` 可预览带临时 KV 的完整控制台。预览中的域名和凭证仅用于演示界面。

## 部署

```text
手机 / 电脑 ── HTTPS ──────→ 同一个 Worker 提供登录、控制台与订阅
           └─ VLESS + WS ─→ 同一个 Worker 通过 TCP 直连目标
```

### 1. 构建 Worker

```sh
npm ci
npm run check
```

检查通过后，单文件产物位于 `dist/_worker.js`。在 Cloudflare Workers 中创建一个模块 Worker，使用构建产物的内容保存并部署。根目录的 `_worker.js` 是源码入口，单独复制它会缺少依赖。使用 Wrangler 的项目可参考 [wrangler.toml](wrangler.toml)，部署前请替换为自己的绑定和服务名。

### 2. 仅设置 ADMIN

1. 在 Worker 中新增名为 `ADMIN` 的 Secret，使用独立的随机密码。保存并部署。
2. 用该 Worker 的 HTTPS 域名打开 `/admin`，输入密码登录。
3. 在概览中选择「复制节点」，导入支持 VLESS / WebSocket / TLS 的客户端。导入后测试实际连接。

无需绑定 KV。没有固定 `UUID` 时，修改管理员密码或 KEY 会改变派生的节点身份，需要重新导入。建议长期使用时将 UUID v4 单独设为 Secret。

### 3. 按需开启订阅

再添加至少 32 个字符的随机 `PROFILE_TOKEN`，重新部署。每个 Secret 都应独立生成。第一条命令生成随机密码或令牌，第二条生成 UUID v4。

```sh
node -p "require('node:crypto').randomBytes(32).toString('hex')"
node -p "crypto.randomUUID()"
```

## 导入订阅

在「订阅管理」中复制私有订阅，添加到手机和电脑的客户端中。两个格式都由当前 Worker 本地生成，包含同一个 VLESS / WebSocket / TLS 节点，默认使用 443 端口。

| 选择 | 请求路径 | 返回内容 |
| --- | --- | --- |
| Base64 订阅 | `/profiles?token=<PROFILE_TOKEN>` | Base64 编码的分享链接 |
| 明文订阅 | `/profiles?token=<PROFILE_TOKEN>&format=uri` | 可直接导入的 URI |

**把订阅链接和单节点链接当作密码保管。** 更换令牌只能撤销已分享的订阅地址。需要撤销已经导入的节点时，还应更换 UUID。

## 控制台

未绑定 KV 时提供概览、订阅管理和使用指南。只有需要保存配置、地址和日志时，才需要为同一个 Worker 绑定名称为 `KV` 的 Cloudflare KV 命名空间。绑定后会自动显示额外的菜单。

- **概览** 显示 Worker 域名、本次请求的边缘机房、协议设置和近期操作。状态来自配置，实际连通性请在客户端确认。
- **节点配置** 调整优选订阅的协议、传输、路径、更新间隔及转换服务。Shadowsocks 在此界面固定使用 WebSocket。
- **优选地址** 支持随机网段、自定义列表和外部订阅生成器。自定义列表每行一个地址，例如 `edge.example.org:443#入口一`。
- **操作日志** 支持按操作类型、IP 和地区过滤。日志只覆盖管理及部分订阅事件。
- **服务集成** 可配置 Cloudflare 用量查询与 Telegram 通知。凭证写入 KV，启用通知后会向对应机器人发送操作信息。

管理页的脚本、样式、图标均随 Worker 构建。默认转发使用 Worker 的 TCP 出站能力，DNS 转发使用 [Cloudflare DNS over HTTPS](https://developers.cloudflare.com/1.1.1.1/encryption/dns-over-https/make-api-requests/dns-wireformat/)。不再自动连接上游项目的代理或下载远程 IP 表。

KV 模式下的优选订阅 `/sub` 和私有订阅 `/profiles` 彼此独立。优选订阅的通用格式默认在本地生成。Clash、sing-box 格式转换会调用外部服务。外部地址源、上游代理、用量查询和 Telegram 通知也会访问相应服务。只使用单 Worker 时无需配置这些功能。

## 配置表

| 名称 | 设置位置 | 说明 |
| --- | --- | --- |
| `ADMIN` | Secret | 必填，登录控制台使用 |
| `UUID` | Secret | 固定 VLESS 身份，省略时沿用上游派生逻辑 |
| `PROFILE_TOKEN` | Secret | 可选，私有订阅访问令牌，长度至少 32 个字符 |
| `HOST` | 变量 | 可选。默认使用请求域名，私有订阅使用列表首个域名 |
| `KV` | KV 绑定 | 可选，保存后台设置、优选地址、服务集成和日志 |
| `OFF_LOG` | 变量 | 设为 1 关闭 KV 操作日志，通知另行控制 |
| `LOCAL_PROBE` | 变量 | 默认关闭。设为 1 时，部分测速域名会直接收到本地 204 响应 |

## 常见问题

**为什么私有订阅返回 404 或 503？**

404 时检查 HTTPS、ADMIN 和 PROFILE_TOKEN。503 时检查 HOST 是否为有效的主机名。

**为什么部分目标无法直连？**

单 Worker 模式受平台出站能力和目标网络限制。没有配置上游时，直连失败会结束连接。更换入口 IP 不一定能解决出口问题。服务只处理 DNS 相关的 UDP 请求，不提供通用 UDP 转发。

**为什么后台保存后短时间仍显示旧值？**

先确认没有环境变量覆盖对应配置，例如 PATH。KV 跨地区读取可能暂时返回旧值，稍后刷新再确认。

**可以直接在旧部署上覆盖吗？**

建议先用独立 Worker 测试。需要沿用持久化配置时，请先备份已有 KV。新控制台延续部分旧字段，尚未对所有历史配置和第三方客户端完成迁移测试。

## 开发与验证

| 命令 | 工作内容 |
| --- | --- |
| `npm run build` | 打包 Web 界面和 Worker，输出 `dist/_worker.js` |
| `npm run format` | 格式化前后端和测试代码 |
| `npm run check` | 检查格式、重新构建、运行协议和 Workers 集成测试 |
| `npm run test:web` | 使用本机 Chrome 测试登录、复制、配置持久化、移动导航和退出。可设 BROWSER_CHANNEL 为 msedge |

详见 [目录职责和请求路径](docs/architecture.md)。本地回环测试不覆盖公网路由、真实账户、证书续期或所有设备的客户端兼容性。

## 来源与许可

基于 [cmliu/edgetunnel](https://github.com/cmliu/edgetunnel/tree/fc736822f42c8fe3ce400ae6c638471fdcf459c6) 开发，保留原 Git 历史、[许可证](LICENSE)、[原始说明与署名](README.upstream.md)。2026-12-28 起的本地改造包括模块拆分、内置管理界面、私有订阅、单 Worker 运行模式和测试。
