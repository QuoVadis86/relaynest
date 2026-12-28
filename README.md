# EdgeTunnel Next

一个支持 VLESS 和 Hysteria 2 的自托管项目。同一份私有订阅可以给手机和电脑使用。客户端选中哪个节点，流量就发往对应的服务端。

| 线路 | 连接方式 | 运行位置 |
| --- | --- | --- |
| VLESS | WebSocket + TLS，默认 443/TCP | Cloudflare Worker |
| Hysteria 2 | QUIC，默认 443/UDP | 独立服务器上的官方 Hysteria 2 容器 |

Worker 上的 `/profiles` 只负责分发配置。选中 HY2 后客户端直连 HY2 主机。普通 Worker 的 HTTP 入口无法直接运行这套 HY2 服务端。参见 [Cloudflare 协议表](https://developers.cloudflare.com/workers/reference/protocols/) 和 [Hysteria 服务端文档](https://v2.hysteria.network/docs/getting-started/Server/)。

## 开发

使用 Node.js 22.13+ 或 24+ 与 npm。在仓库根目录运行以下命令。

```sh
npm ci
npm run check
```

检查包含 Prettier、esbuild、协议单元测试和 Miniflare 本地集成测试。运行 `npm run format` 可统一格式。运行 `npm run build` 生成单文件 `dist/_worker.js`。使用 Wrangler 时从根目录读取 `wrangler.toml`，手动上传单文件时使用构建产物。根目录的 `_worker.js` 只负责引入源码。

[目录职责和请求路径](docs/architecture.md) · [HY2 服务端部署和隔离测试](deploy/hy2/README.md)

## Worker 配置

| 变量 | 用途 |
| --- | --- |
| `ADMIN` | 独立的管理密码，使用 Worker Secret。私有订阅要求显式设置此项 |
| `UUID` | 建议设置固定 UUID v4 作为 VLESS 身份，省略时沿用上游派生逻辑 |
| `HOST` | 绑定到 Worker 的域名。省略时读取请求主机名，多域名时私有订阅取第一个 |
| `PROFILE_TOKEN` | 独立的随机订阅令牌，至少 32 个字符，使用 Worker Secret |
| `HY2_HOST` | 直连 HY2 服务端的 DNS 名称，需匹配该服务器证书 |
| `HY2_PASSWORD` | 与 HY2 服务端一致的密码，使用 Worker Secret |
| `HY2_PORT` | HY2 对外 UDP 端口，默认 443 |
| `KV` | 开启原有后台和旧订阅所需的 KV 绑定，私有订阅不依赖它 |
| `LOCAL_PROBE` | 默认关闭。设为 1 后对上游指定的测速域名返回本地 204，不反映实际转发延迟 |

可用 `node -p "crypto.randomUUID()"` 生成 UUID，每个密码或令牌分别使用 `node -p "require('node:crypto').randomBytes(32).toString('hex')"` 生成。私密值只存放在部署环境或已忽略的本地配置中。

## 导入订阅

访问绑定到 Worker 的 HTTPS 域名，使用以下两种格式之一。

```text
https://edge.example.org/profiles?token=<PROFILE_TOKEN>
https://edge.example.org/profiles?token=<PROFILE_TOKEN>&format=uri
```

第一种返回 Base64 编码的分享链接列表，第二种返回逐行明文链接。客户端需要支持对应协议和导入格式。完全省略 HY2 环境变量时只生成 VLESS。若填写了部分 HY2 配置，端点会返回 503。缺少访问凭证时返回 404。

这条私有订阅固定生成 VLESS + WS + TLS 和可选的 HY2，不读取旧后台的优选地址或传输设置。旧版 `/sub` 和第三方转换器不会自动得到新增的 HY2 密码。订阅 URL 和正文都包含敏感信息，请勿公开，检查外层访问日志是否保留查询参数。

## 兼容范围

保留了上游的管理页、旧订阅、Telegram 集成、代理出口和其他传输逻辑。管理页仍从外部网站加载，旧订阅可能调用第三方服务，默认转发策略可能使用上游代理。首次公开部署前应确认这些依赖符合自己的要求。当前没有完成全部客户端、公网线路、性能和所有旧功能的验证。

本仓库基于 [cmliu/edgetunnel](https://github.com/cmliu/edgetunnel/tree/fc736822f42c8fe3ce400ae6c638471fdcf459c6)，保留 [LICENSE](LICENSE)、[上游说明与署名](README.upstream.md) 和 Git 历史。2026-12-28 的改造包括模块拆分、按请求加载配置、官方 TCP Socket 接口、私有订阅、独立 HY2 部署模板和本地回归测试。
