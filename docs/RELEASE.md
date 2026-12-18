# 安装包发布与中继部署

## 分发范围

宿主使用独立清单 `distribution/package.json`，包名为 `agent-mobile-host`。仓库根及 Bun 工作区仍是私有包。1.0.6 默认直连国内 IP 中继 `http://121.41.12.23:8790`，原 `am.dyyrjj.xyz` 配置会自动迁移，当前状态见[验收报告](VERIFICATION.md)。该版本未提交到公共 npm registry。

## 准备下一个版本

1. 在 `distribution/package.json` 递增版本，同步 `distribution/README.md`、`README.md` 和 `packages/relay/site/index.html` 中的版本及下载地址。构建成功后，旧目录会移至 `dist/previous.*/release`，只部署新的 `dist/release/`。
2. 使用 Bun 1.4.5、Node.js 20+、npm 和本地 Chrome。在仓库根执行以下命令。安装冒烟测试通过默认中继注册一次性配对码，并在结束后关闭临时宿主。

```sh
bun install --frozen-lockfile
bun run release:stage
bun run test:public
```

构建阶段会进行类型检查、单测、端到端测试、Chrome 测试和隔离安装。通过 Bun 的打包清单收集实际捆绑的第三方许可。产物包括 `distribution/agent-mobile-host-<version>.tgz`、`dist/release/` 和 `packages/relay/dist/relay.js`。打包内容应只有 5 个文件，分别为 package.json、README、许可声明、Node 启动器及宿主构建。宿主的平台运行时由可选依赖提供，安装时请保留 optional dependencies。

## 发布到 npm 公共注册表

先确认 registry 账号对目标包名有发布权限。始终在 `distribution` 下使用已验证过的 tgz。发布时的双因素认证或可信发布配置由包维护人管理，令牌不写入仓库。

```sh
cd distribution
version=$(node -p 'require("./package.json").version')
npm whoami
npm publish "agent-mobile-host-$version.tgz" --access public --dry-run --ignore-scripts
```

准备正式发布时运行以下命令。发布后把安装页改为已验证的 registry 包名和版本，继续保留 HTTPS 下载及校验文件。

```sh
npm publish "agent-mobile-host-$version.tgz" --access public --ignore-scripts
npm view "agent-mobile-host@$version" version dist.integrity
npm install -g "agent-mobile-host@$version"
am start
```

## 生产站点

当前服务器使用 Linux x64、systemd 和 Nginx。宿主守护进程运行在个人电脑上。公网服务器只需要静态文件、Relay 构建和对应运行时。

- `/var/www/agent-mobile/` 对应 `dist/release/`。先上传版本化压缩包与 SHA-256，在目标机执行 `sha256sum -c <文件名>.sha256`，再原子替换 `style.css`、`site.js`、`index.html`。回滚时恢复旧静态入口文件即可。
- `/opt/agent_mobile/relay.js` 对应 `packages/relay/dist/relay.js`。Linux x64 运行时通过 `npm install --prefix /opt/agent_mobile/runtime --ignore-scripts @oven/bun-linux-x64@1.4.5` 安装。其他架构需要修改 systemd 中的执行路径。
- `packages/relay/deploy/agent-mobile-relay.service` 使用动态低权限用户，在 `121.41.12.23` 上直接监听 `0.0.0.0:8790`（环境变量 `AM_RELAY_HOST=0.0.0.0`、`AM_RELAY_PORT=8790`、`AM_RELAY_DOMAIN=121.41.12.23:8790`、`AM_SITE_DIR=/var/www/agent-mobile`），不占用该机 80/443 端口的既有 ERP 服务。需要在阿里云安全组与本机防火墙放行 TCP `8790`。更新前保存旧 bundle 和服务定义，配置变更后执行 `systemctl daemon-reload`。切换构建后重启 `agent-mobile-relay` 并检查健康状态。若失败，恢复旧版本、重启并复测。重启会清空中继内存中的未使用配对码，已授权设备由宿主重连后恢复。
- 生产主机复用现有 SNI 分流。仅为 `am.dyyrjj.xyz` 增加到 `127.0.0.1:10460` 的映射。该端口由 `packages/relay/deploy/nginx-am.dyyrjj.xyz.conf` 处理，独立部署时按环境改为 443。HTTP-01 使用 `http-acme.conf`。证书续期通过 acme.sh 安装证书钩子执行 `nginx -t` 及 reload。变更路由前保留旧配置，验证失败时恢复并重新校验。私钥和 SSH 配置只放在服务器或本地运维环境。
- 管理页仅通过用户电脑上的 `am open` 访问。不要在公网代理 45880，也不要上传 `~/.config/agent-mobile`、`~/.local/share/agent-mobile` 或个人终端记录。

新域名使用 Cloudflare 代理。先通过 HTTP-01 签发源站证书，再用仅匹配 `https://am.dyyrjj.xyz/*` 的规则配置 Full (strict) 回源。保留其他站点的 TLS 和 DNS 设置。验证公网配对和加密重连后，核对并移除旧主机名的专用 DNS 记录。旧地址在缓存过期前单独返回 410，避免访问落到其他站点。之后清理旧主机名的路由和专用证书续期任务。

在仓库根执行上线复测。`test:public` 解码临时宿主生成的二维码图片，调用手机端代码认领并计时到收到加密的 `host.ready`。健康检查应返回 `ok=true`，管理接口应返回 404。只部署静态站点时无需重启 Relay。

```sh
curl -fsS http://121.41.12.23:8790/health
curl -sS -o /dev/null -w '%{http_code}\n' http://121.41.12.23:8790/api/status
version=$(node -p 'require("./distribution/package.json").version')
sh scripts/smoke-install.sh "http://121.41.12.23:8790/releases/agent-mobile-host-$version.tgz"
bun run test:public
```
