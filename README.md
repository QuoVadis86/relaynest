# RelayNest

RelayNest 把 VLESS 转发、登录页面、管理控制台和私有订阅打包到一个 Cloudflare Worker。单节点只需要设置 `ADMIN`。不需要 VPS、Docker、独立后台或第三方订阅转换服务。**推荐给同一个 Worker 绑定 KV**，开启独立设备授权、云端 IP、延迟与可用率曲线、备份恢复以及原有的配置、日志和通知。

[本地预览](#本地预览) · [部署](#部署) · [设备和云端功能](#设备和云端功能) · [导入订阅](#导入订阅) · [IP 优选](#ip-优选与延迟测试) · [配置表](#配置表) · [常见问题](#常见问题) · [架构](docs/architecture.md)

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

从 GitHub 导入到 [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/) 时，选择 `main` 分支和仓库根目录，Worker 名称与 `wrangler.toml` 的 `name` 保持一致。构建命令留空，部署命令使用 `npx wrangler deploy`。Wrangler 会调用仓库中的构建脚本。

### 2. 仅设置 ADMIN

1. 在 Worker 中新增名为 `ADMIN` 的 Secret，使用独立的随机密码。保存并部署。
2. 用该 Worker 的 HTTPS 域名打开 `/admin`，输入密码登录。
3. 在概览中选择「复制节点」，导入支持 VLESS / WebSocket / TLS 的客户端。导入后测试实际连接。

无需绑定 KV。没有固定 `UUID` 时，修改管理员密码或 KEY 会改变派生的节点身份，需要重新导入。建议长期使用时将 UUID v4 单独设为 Secret。

### 3. 按需开启共享的私有订阅

再添加至少 32 个字符的随机 `PROFILE_TOKEN`，重新部署。每个 Secret 都应独立生成。第一条命令生成随机密码或令牌，第二条生成 UUID v4。

```sh
node -p "require('node:crypto').randomBytes(32).toString('hex')"
node -p "crypto.randomUUID()"
```

## 设备和云端功能

### 绑定 KV

1. 在 Cloudflare 创建单独的 KV 命名空间。已有 RelayNest 数据时复用原命名空间，切换前先备份。不同部署不要共用一个命名空间。
2. 手动部署时，在 Worker 的绑定中添加 KV 命名空间，**变量名必须为 `KV`**。使用 Git 自动部署时，请执行下面的步骤。**手动添加的绑定可能在下次部署时丢失。** [Wrangler 的 keep_vars](https://developers.cloudflare.com/workers/wrangler/configuration/#top-level-only-keys) 用于保留变量。KV 绑定需要单独声明。详见 [Cloudflare KV 绑定说明](https://developers.cloudflare.com/kv/concepts/kv-bindings/)。
3. 使用公开仓库时，在 Worker 的「设置 → 构建」中添加构建变量 `RELAYNEST_KV_ID`，值为原命名空间的 32 位十六进制 ID。将构建命令设为 `node scripts/prepare-kv.mjs`，部署命令设为 `npx wrangler deploy --config wrangler.kv.toml`。构建生成的配置不提交到 Git。变量缺失或格式错误会中止构建。下次部署后检查「设置 → 绑定」中 `KV` 仍指向原命名空间。若之前绑定丢失，恢复时请使用原 ID，避免新建空库。
4. 自行管理部署配置时，也可在 [wrangler.toml](wrangler.toml) 中直接声明绑定，仍用默认构建和部署命令。请选择其中一种方式。

```toml
[[kv_namespaces]]
binding = "KV"
id = "替换为你的命名空间 ID"
```

5. 重新打开 `/admin`，概览中 Cloudflare KV 应显示「已绑定」。设备订阅只需要 `ADMIN` 和 KV，原有的 `/profiles` 仍需要 `PROFILE_TOKEN`。

### 手机和电脑分别授权

在「IP 优选」选择入口并点「同步所选到云端」。另一浏览器可以点「载入云端」取回列表。然后在「设备订阅」为每台设备创建独立订阅，选择有效期和订阅格式。无需第三方转换服务。

| 入口来源 | 刷新设备订阅时的行为 |
| --- | --- |
| 跟随云端共享列表 | 按运营商和通用列表选择，空列表时使用域名和 8 个内置候选 IP |
| 固定当前勾选的 IP | 使用创建或编辑时选中的 IP 和域名 |
| 仅域名 | 只使用域名节点 |

每台设备拥有独立的令牌、UUID 和 WebSocket 路径。管理员可在「订阅管理」或「设备订阅」里重新复制同一设备的链接，升级前已发出的设备链接仍有效。编辑名称、有效期或入口不改变已有链接。临时停用后可以重新启用。重置会同时替换令牌和 UUID，需重新导入。设备丢失时可直接删除，其他设备不受影响。最多保留 100 台设备。

设备凭证是可复制的，不绑定硬件。停用、过期或删除会阻止后续订阅和新连接，已建立的连接不会被主动断开。每次设备 WebSocket 握手读取一次 KV。[KV 跨地区同步可能超过 60 秒](https://developers.cloudflare.com/kv/concepts/how-kv-works/)，同一个键的连续写入也受[平台限制](https://developers.cloudflare.com/kv/platform/limits/)。多人同时编辑时先刷新再核对。删除或重置设备不会撤销之前单独分发的共享节点。

![设备管理，本地演示](docs/images/devices.png)

### 延迟记录和线路成功率

完整的浏览器测试会自动保存。下面两条命令可在安装过依赖的电脑上独立运行。第一条测入口建连，第二条读取「IP 优选」下载的原始配置，逐条通过 VLESS 访问固定 HTTPS 目标。配置仅在本机读取，使用自己生成的文件，切勿公开。

```sh
npm run measure -- https://worker.example.com --report
npm run measure:nodes -- RelayNest.yaml
```

在「延迟记录」导入生成的 `relaynest-*.json`。报告包括目标域名、时间、IP 和耗时，不包含 UUID 或令牌。每条线路独立测试 3 次，8 秒超时，校验证书并要求 `https://www.gstatic.com/generate_204` 返回 204。测试失败也会生成报告。若目标受限，其他站点仍可能正常。Mihomo 自己的定时测试不会自动上传。

数据保留 30 天，界面按类型和目标分组展示最近 100 轮。成功率按成功请求数除以总请求数计算，失败会在曲线上留下缺口。不同客户端和网络的样本会合并。以下为模拟数据，成功率仅反映测试时的情况。

![延迟与可用率，本地模拟数据](docs/images/history.png)

### 备份恢复

「备份恢复」下载节点配置页面的设置、地址来源、自定义地址和云端 IP。只恢复本项目生成且来源可信的文件。JSON 为明文，地址、代理和外部服务 URL 可能含凭证。备份不包含环境变量、设备授权、Cloudflare 和 Telegram 集成密钥、日志或延迟历史，不能代替完整的 KV 迁移。

恢复前页面会请求下载当前配置副本。KV 的多键更新不是原子操作，如提示部分失败，请等待同步后核对并重试，必要时用副本恢复。环境变量仍有更高优先级。

## 导入订阅

### 给别人发一个链接

1. 通过实际要使用的 HTTPS 域名打开 `/admin#subscriptions`。绑定 KV 后，选择「新建独立订阅」，可选填备注。首次复制自动创建设备，默认长期有效并跟随云端 IP 列表。新用户请另建订阅。
2. 在「运营商优选」选择自动或指定用户的网络，再点「复制通用链接」，私下发给对方。对方直接在软件里添加订阅地址，无需登录后台或下载文件。更改云端入口后，客户端刷新原链接即可。
3. 自动识别依靠客户端发送的 User-Agent，无法识别时默认返回通用 Base64。遇到兼容问题，请直接选用对应的专用链接。重新复制或切换格式不会让已发链接失效。

| 复制按钮 | 对方如何添加 | 返回内容 |
| --- | --- | --- |
| 通用链接 | 在所用软件的订阅栏粘贴 | `format=auto`，按客户端选择格式 |
| 小火箭链接 | [Shadowrocket](https://github.com/LOWERTOP/Shadowrocket/wiki) 首页 → ＋ → 类型 Subscribe → URL → 保存 | `format=shadowrocket`，Base64 编码的 VLESS 节点列表 |
| Clash 链接 | Clash Verge Rev 等支持 VLESS 的 Mihomo 客户端 → 订阅 → 粘贴链接 → 导入并启用 | `format=clash`，包含自动优选组的完整 YAML，客户端接管的流量全部交给该组 |

以上格式均由 Worker 本地生成。无 KV 时可配置 `PROFILE_TOKEN` 复制共享链接，所有接收者共用同一节点身份。旧版 `/sub` 的转换设置不影响这三个按钮。链接使用当前后台域名，节点默认使用同一域名。配置了 `HOST` 时请确保它仍指向当前部署。

![按客户端分享订阅](docs/images/subscriptions.png)

### 运营商优选

默认生成 **9 个入口**，其中 1 个使用域名，8 个使用 Cloudflare IPv4。所有入口连接同一个 Worker。未固定 IP 的旧链接刷新即可生效。域名和网络相同时，默认候选在多次刷新间保持稳定。

- **自动** 根据下载请求的网络识别运营商。优先使用对应运营商的云端列表，其次使用通用云端列表，最后使用该网络的内置候选。无法识别时使用通用候选。
- **手动** 可指定电信、联通、移动或通用。分享给别人、通过代理下载或在 Wi-Fi 和蜂窝网络间切换时，建议按实际使用网络选择。对应云端列表为空时直接用该网络的内置候选。
- **分别维护** 在「IP 优选」选择运营商，载入已有列表或换一组。实测后勾选并同步到云端。四个列表独立保存，清空后恢复默认选择逻辑。仅在浏览器里勾选不会修改订阅。
- **固定入口** 设备选了固定 IP 或仅域名时，仍按设备设置执行。共享链接指定 `ips` 时保持所选 IP，`mode=dns` 可只保留域名。

手动选择会在订阅中附加 `cnIspCode=ct`（电信）、`cu`（联通）、`cmcc`（移动）或 `cf`（通用）。内置候选取自上游社区维护的部分[电信](https://raw.githubusercontent.com/cmliu/cmliu/main/CF-CIDR/ct.txt)、[联通](https://raw.githubusercontent.com/cmliu/cmliu/main/CF-CIDR/cu.txt)和[移动](https://raw.githubusercontent.com/cmliu/cmliu/main/CF-CIDR/cmcc.txt)网段。运行时无需访问 GitHub。网段可能过时，实际表现请在目标网络测试。

### 第一次下载超时怎么办

先在相同网络打开订阅域名的 `/login`。若连登录页也超时，客户端可能还没连到 Worker。订阅里的 IP 要在下载成功后才能使用。可以给同一个 Worker 绑定另一个目标网络可达的自定义域名，从该域名登录后重新复制链接。请确认域名由自己控制且证书正常。

1. 管理员能打开后台时，在「订阅管理」选好设备和运营商，点击「离线导入」。小火箭可扫描单个 VLESS 节点二维码，或复制全部节点导入。Clash 可直接导入下载的 YAML 文件。接收方无需先访问订阅地址。二维码在本地生成，文件和二维码请私下传递。离线副本不会自动更新，恢复连接后再添加订阅链接。
2. 电脑有 Node.js 时，也可在仓库目录中先复制自己的订阅链接，再在 PowerShell 执行 `Get-Clipboard | npm run fetch:profile`。工具先用不含凭证的请求检查域名和候选 IP，经可达入口按原域名验证 TLS，不跟随重定向。通用和 Clash 链接保存为 YAML，小火箭链接保存为多行节点文本。文件含凭证，请妥善保管。所有入口都不可达时仍需换网络或使用离线副本。

### 高级选项

以下共享订阅格式均使用 VLESS / WebSocket / TLS，端口为 443。

| 选择 | 请求路径 | 返回内容 |
| --- | --- | --- |
| Base64 订阅 | `/profiles?token=<PROFILE_TOKEN>` | Base64 编码的分享链接 |
| 明文订阅 | `/profiles?token=<PROFILE_TOKEN>&format=uri` | 可直接导入的 URI |
| Mihomo 配置 | `/profiles?token=<PROFILE_TOKEN>&format=mihomo` | 带自动优选策略组的 YAML 配置 |

**把订阅链接和单节点链接当作密码保管。** 更换令牌只能撤销已分享的订阅地址。需要撤销已经导入的节点时，还应更换 UUID。

## IP 优选与延迟测试

打开控制台的「IP 优选」。如果客户端支持 Mihomo，可以直接点「下载自动优选配置」，将 `RelayNest.yaml` 作为独立配置导入，在 Auto 策略组中查看各节点延迟。只需设置 `ADMIN`。**该配置用 `MATCH,RelayNest` 将客户端接管的流量交给 RelayNest 选择组，默认使用 Auto，也可手动指定入口。** 已有自定义分流规则时，建议先备份原配置。

| 你想知道什么 | 使用方式 | 测量范围 |
| --- | --- | --- |
| 当前网络访问 Worker 快吗？ | 点「开始测试」 | 浏览器到当前域名的 HTTPS 往返，可能复用连接。预热一次，再测 7 次，显示成功次数、最低、最高和中位延迟。失败不计为 0 ms |
| 哪个 IP 建连更稳？ | 展开「在电脑上逐个测 IP」，在本机运行显示的命令 | 每个 IP 独立建连 3 次，包含 TCP、TLS 和 Worker 响应，使用原域名校验证书 |
| 哪条 VLESS 线路实际可用？ | 下载自动优选配置，或复制自动优选订阅 | [Mihomo 的 url-test 策略组](https://wiki.metacubex.one/en/config/proxy-groups/url-test/) 通过各节点请求 `https://www.gstatic.com/generate_204`，期望返回 204。每 5 分钟复测，超时 5 秒，切换容差 30 ms |

![IP 优选和入口延迟，本地回环测试示例](docs/images/edges.png)

候选列表默认从内置的部分 [Cloudflare IPv4 网段](https://www.cloudflare.com/ips-v4/) 分散抽取 8 个地址，最多选 12 个。生成配置时保留原域名节点，用同一个 UUID、TLS 域名和 WebSocket Host 连接 443 端口。不同入口可能到达同一机房，出口也可能相同。建议在日常使用的 Wi-Fi 或移动网络下分别测试。延迟仅反映本次请求到对应目标的耗时，不能预测下载速度。

### 可选的电脑端入口测试

在仓库根目录运行以下命令，将示例域名换成自己的 Worker 域名。省略 IP 列表时生成 8 个通用候选。要比较页面中选中的地址，直接使用页面生成的完整命令。

```sh
npm run measure -- https://worker.example.com
```

命令只在本机运行，先验证域名响应，再同时测试最多 2 个入口。每次请求限时 3.5 秒，只携带随机校验值。结果先按成功次数降序，再按中位延迟升序排列。至少成功 2 次才会进入推荐列表，最多推荐 3 个。将末行的 IP 粘贴到页面，点「替换列表」后重新导出即可。若全部失败，请尝试原域名节点。

设置 `PROFILE_TOKEN` 后，还可复制自动优选订阅或通用多节点订阅。后者只列出节点。勾选结果保存在当前浏览器，复制的链接通过 `ips` 参数固定地址，修改后需要重新复制。配置文件、订阅链接和节点链接均含凭证，请勿公开。

## 控制台

未绑定 KV 时提供概览、IP 优选、订阅管理和使用指南。需要设备授权、延迟历史、备份或其他持久化功能时，为同一个 Worker 绑定名称为 `KV` 的 Cloudflare KV 命名空间。绑定后会自动显示额外的菜单。

- **概览** 显示 Worker 域名、本次请求的边缘机房、协议设置和近期操作。状态来自配置，实际连通性请在客户端确认。
- **节点配置** 调整优选订阅的协议、传输、路径、更新间隔及转换服务。Shadowsocks 在此界面固定使用 WebSocket。
- **优选地址** 支持随机网段、自定义列表和外部订阅生成器。自定义列表每行一个地址，例如 `edge.example.org:443#入口一`。
- **操作日志** 支持按操作类型、IP 和地区过滤。日志只覆盖管理及部分订阅事件。
- **服务集成** 可配置 Cloudflare 用量查询与 Telegram 通知。凭证写入 KV，启用通知后会向对应机器人发送操作信息。

管理页的脚本、样式、图标均随 Worker 构建。默认转发使用 Worker 的 TCP 出站能力，DNS 转发使用 [Cloudflare DNS over HTTPS](https://developers.cloudflare.com/1.1.1.1/encryption/dns-over-https/make-api-requests/dns-wireformat/)。不再自动连接上游项目的代理或下载远程 IP 表。

KV 模式下的优选订阅 `/sub` 和私有订阅 `/profiles` 彼此独立。优选订阅的通用格式默认在本地生成。旧版 `/sub` 的 Clash、sing-box 格式转换会调用外部服务。「IP 优选」的 Mihomo 配置由 Worker 直接生成。外部地址源、上游代理、用量查询和 Telegram 通知也会访问相应服务。只使用单 Worker 时无需配置这些功能。

## 配置表

| 名称 | 设置位置 | 说明 |
| --- | --- | --- |
| `ADMIN` | Secret | 必填，登录控制台使用 |
| `UUID` | Secret | 固定 VLESS 身份，省略时沿用上游派生逻辑 |
| `PROFILE_TOKEN` | Secret | 可选，私有订阅访问令牌，长度至少 32 个字符 |
| `HOST` | 变量 | 可选。默认使用请求域名，私有订阅使用列表首个域名 |
| `KV` | KV 绑定 | 可选，保存后台设置、设备授权、入口、测速历史、服务集成和日志 |
| `OFF_LOG` | 变量 | 设为 1 关闭 KV 操作日志，通知另行控制 |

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
| `npm run measure -- https://worker.example.com` | 在电脑上比较入口，需换成已部署的 Worker 域名 |
| `npm run measure:nodes -- RelayNest.yaml` | 本机验证 VLESS 线路，导出可导入的 JSON 报告 |
| `npm run build` | 打包 Web 界面和 Worker，输出 `dist/_worker.js` |
| `npm run format` | 格式化前后端和测试代码 |
| `npm run check` | 检查格式、重新构建、运行协议和 Workers 集成测试 |
| `npm run test:web` | 使用本机 Chrome 测试登录、延迟采样、失败处理、配置下载、复制、配置持久化、移动导航和退出。可设 BROWSER_CHANNEL 为 msedge |

详见 [目录职责和请求路径](docs/architecture.md)。本地回环测试不覆盖公网路由、真实账户、证书续期或所有设备的客户端兼容性。

## 来源与许可

基于 [cmliu/edgetunnel](https://github.com/cmliu/edgetunnel/tree/fc736822f42c8fe3ce400ae6c638471fdcf459c6) 开发，保留原 Git 历史、[许可证](LICENSE)、[原始说明与署名](README.upstream.md)。2026-12-28 起的本地改造包括模块拆分、内置管理界面、私有订阅、单 Worker 运行模式和测试。
