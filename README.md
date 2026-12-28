# RelayNest

在一个控制台管理 VLESS 和 Hysteria 2，把同一份私有订阅导入手机与电脑。VLESS 运行在 Cloudflare Workers 上，Hysteria 2 由独立的 UDP 服务端提供。只用 VLESS 时，部署一个 Worker 即可。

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

控制台会打印仅监听本机的 HTTPS 地址和随机管理员密码。预览使用 Miniflare 临时证书和内存 KV，浏览器可能提示证书未受信任。按 Ctrl+C 停止，设置随进程清空。预览中的域名和凭证仅用于演示界面。

## 部署

**同一份订阅，两个独立部署。** 上传 `dist/_worker.js` 只会部署控制台、订阅接口和 VLESS。仓库里的 `deploy/hy2/` 是独立的服务端模板，Worker 不会自动启动它。已有可用的 HY2 服务端时，直接填写连接参数即可。

```text
手机 / 电脑 ── 获取订阅 ──→ RelayNest Worker /profiles
          ├─ 选择 VLESS ─→ edge.example.org  → Cloudflare Worker
          └─ 选择 HY2 ───→ quic.example.org  → 独立 HY2 服务端
```

### 1. 构建 Worker

```sh
npm ci
npm run check
```

检查通过后，单文件产物位于 `dist/_worker.js`。在 Cloudflare Workers 中创建一个模块 Worker，使用构建产物的内容保存并部署。根目录的 `_worker.js` 是源码入口，单独复制它会缺少依赖。使用 Wrangler 的项目可参考 [wrangler.toml](wrangler.toml)，部署前请替换为自己的绑定和服务名。

### 2. 配置登录和 VLESS

1. 为 Worker 添加独立的 `ADMIN` 和 `PROFILE_TOKEN` Secret。建议再设置固定的 `UUID`。
2. 创建一个 KV 命名空间，以变量名 `KV` 绑定到 Worker。控制台与优选订阅依赖该绑定。
3. 绑定自定义 HTTPS 域名，例如 `edge.example.org`。修改绑定或环境变量后重新部署。
4. 访问 `https://edge.example.org/admin`，登录后进入「订阅管理」，复制私有订阅。此时只配置 VLESS 也可以使用。

生成密码或令牌时，每个 Secret 单独运行一次第一条命令。第二条生成 UUID v4。

```sh
node -p "require('node:crypto').randomBytes(32).toString('hex')"
node -p "crypto.randomUUID()"
```

### 3. 按需加入 Hysteria 2

准备一台允许 UDP 入站的服务器、独立域名和匹配的证书。按 [HY2 部署指南](deploy/hy2/README.md) 启动官方容器，再设置 Worker 的 `HY2_HOST` 和 `HY2_PASSWORD`。更新部署后在客户端刷新原有私有订阅。

| 选择的节点 | 实际连接路径 | 默认端口 |
| --- | --- | --- |
| VLESS | 客户端 → Worker → 目标或上游代理 | TCP 443 |
| Hysteria 2 | 客户端 → 独立 HY2 服务端 → 目标 | UDP 443 |

Worker 为 HY2 分发连接参数。普通 HTTP 入口不能直接接收此服务端所需的原始 UDP 流量。参阅 [Cloudflare Workers 协议表](https://developers.cloudflare.com/workers/reference/protocols/) 和 [Hysteria 2 服务端文档](https://v2.hysteria.network/docs/getting-started/Server/)。

## 导入订阅

打开「订阅管理」，根据客户端支持的格式复制链接，在客户端添加远程订阅、刷新并选择节点。两类订阅的配置相互独立。

| 用途 | 选择 | 内容 |
| --- | --- | --- |
| 多设备共用 | 私有订阅 → Base64 | 固定的 VLESS / WebSocket / TLS 与可选 HY2 |
| 单独导入分享链接 | 私有订阅 → 明文 | 每个节点一行，包含认证信息 |
| 多个入口地址 | 优选订阅 → 通用 | 由「节点配置」和「优选地址」控制 |
| 客户端专用配置 | 优选订阅 → Clash 或 sing-box | 由设置中的转换服务处理，未自动加入私有 HY2 密码 |

私有订阅使用 `/profiles?token=<PROFILE_TOKEN>`，加上 `&format=uri` 可获取明文。它由 Worker 本地生成，不依赖 KV 或外部转换器。优选订阅使用 `/sub` 和单独的令牌。多个入口可以共用同一个 Worker，实际出口和地区需要单独验证。

**把订阅链接当作密码保管。** Base64 只是编码。请避免在截图、工单、公共日志或不受信任的订阅转换网站中粘贴链接。更换令牌只会改变订阅访问权限，已下发的节点凭证需要分别更换。

## 控制台

- **概览** 显示 Worker 域名、本次请求的边缘机房、协议设置和近期操作。状态来自配置，实际连通性请在客户端确认。
- **节点配置** 调整优选订阅的协议、传输、路径、更新间隔及转换服务。Shadowsocks 在此界面固定使用 WebSocket。
- **优选地址** 支持随机网段、自定义列表和外部订阅生成器。自定义列表每行一个地址，例如 `edge.example.org:443#入口一`。
- **操作日志** 支持按操作类型、IP 和地区过滤。日志只覆盖管理及部分订阅事件。
- **服务集成** 可配置 Cloudflare 用量查询与 Telegram 通知。凭证写入 KV，启用通知后会向对应机器人发送操作信息。

管理页的脚本、样式、图标均随 Worker 构建。优选地址源、格式转换、默认代理回退和可选集成仍可能连接外部服务。部署前请核对相关配置。

## 配置表

| 名称 | 设置位置 | 说明 |
| --- | --- | --- |
| `ADMIN` | Secret | 管理密码，私有订阅要求显式设置 |
| `UUID` | Secret | 固定 VLESS 身份，省略时沿用上游派生逻辑 |
| `PROFILE_TOKEN` | Secret | 私有订阅访问令牌，长度至少 32 个字符 |
| `HOST` | 变量 | 可选。默认使用请求域名，私有订阅使用列表首个域名 |
| `KV` | KV 绑定 | 保存后台设置、优选地址、服务集成和日志 |
| `HY2_HOST` | 变量 | 直接指向 HY2 服务器的域名，需与证书匹配 |
| `HY2_PASSWORD` | Secret | 必须与 HY2 服务端密码一致 |
| `HY2_PORT` | 变量 | 默认 443，填写服务器对外的 UDP 端口 |
| `OFF_LOG` | 变量 | 设为 1 关闭 KV 操作日志，通知另行控制 |
| `LOCAL_PROBE` | 变量 | 默认关闭。设为 1 时，部分测速域名会直接收到本地 204 响应 |

## 常见问题

**为什么私有订阅返回 404 或 503？**

404 时检查 HTTPS、ADMIN 和 PROFILE_TOKEN。503 时检查域名、HY2 密码及端口。只需要 VLESS 时同时移除三个 HY2 变量。

**为什么订阅里看不到 HY2？**

先确认复制了私有订阅，重载后检查客户端是否支持 Hysteria 2。优选订阅的传输选项不会修改私有订阅。若能看到节点却连不上，请检查 UDP 放行、DNS 直连、证书和密码。

**为什么后台保存后短时间仍显示旧值？**

先确认没有环境变量覆盖对应配置，例如 PATH。KV 跨地区读取可能暂时返回旧值，稍后刷新再确认。

**可以直接在旧部署上覆盖吗？**

建议先创建独立 Worker 和测试 KV。新控制台延续部分旧字段，尚未对所有历史配置和第三方客户端完成迁移测试。

## 开发与验证

| 命令 | 工作内容 |
| --- | --- |
| `npm run build` | 打包 Web 界面和 Worker，输出 `dist/_worker.js` |
| `npm run format` | 格式化前后端和测试代码 |
| `npm run check` | 检查格式、重新构建、运行协议和 Workers 集成测试 |
| `npm run test:web` | 使用本机 Chrome 测试登录、复制、配置持久化、移动导航和退出。可设 BROWSER_CHANNEL 为 msedge |
| `npm run test:hy2` | 通过 Docker 回环验证 HY2 握手与数据转发，依赖见 [部署指南](deploy/hy2/README.md) |

详见 [目录职责和请求路径](docs/architecture.md)。本地回环测试不覆盖公网路由、真实账户、证书续期或所有设备的客户端兼容性。

## 来源与许可

基于 [cmliu/edgetunnel](https://github.com/cmliu/edgetunnel/tree/fc736822f42c8fe3ce400ae6c638471fdcf459c6) 开发，保留原 Git 历史、[许可证](LICENSE)、[原始说明与署名](README.upstream.md)。2026-12-28 起的本地改造包括模块拆分、内置管理界面、私有订阅、独立 HY2 部署模板和测试。
