# 独立 Hysteria 2 服务端

本目录使用[官方镜像](https://v2.hysteria.network/docs/getting-started/Installation/)的固定摘要，实测版本 v2.14.1。模板假设已有域名、证书和一台可以接收 UDP 的 Docker 主机。

1. 将 HY2 的独立域名直接解析到该主机。Worker 使用另一个域名。
2. 在本目录创建 `private/`，放入证书链 `fullchain.pem` 与私钥 `privkey.pem`，将 `server.example.yaml` 复制为 `private/server.yaml`。
3. 用独立随机密码替换空的 `auth.password`，并把相同值写入 Worker 的 `HY2_PASSWORD`。勿以空密码启动。证书和密码文件只授予服务所需权限。
4. 在主机防火墙上允许目标 UDP 端口，默认 443。如果改用其他外部端口，请同时设置 Compose 环境和 Worker 的 `HY2_PORT`。容器内部仍监听 443。
5. 在该目录执行 `docker compose config --quiet`，确认配置和证书准备完毕后执行 `docker compose up -d`。用 `docker compose logs --tail=30` 核对启动状态。自行管理证书续期，更新后重启服务使新证书生效。

## 本地回环测试

从仓库根目录运行 `npm run test:hy2`。需要 Python 3.10+、Python 包 `cryptography`、Node.js 和支持 Linux 容器的 Docker Compose。首次运行需要取得固定的镜像。测试在临时目录生成证书、密码和客户端配置，在关闭外部网络的容器中验证实际的 HY2 握手和 TCP 数据往返。它不会使用生产证书、开放主机端口或常驻服务。

分享链接格式见 [HY2 URI 规范](https://v2.hysteria.network/docs/developers/URI-Scheme/)。
