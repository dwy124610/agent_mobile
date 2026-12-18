# Agent Mobile

在 macOS 或 Linux 上运行宿主服务，用浏览器管理本机脚本、授权设备和 Agent 菜单。配对后的 iOS 或 Android 客户端可通过加密中继操作终端、接力会话和查看模拟器。

[安装与连接](http://121.41.12.23:8790/) · [中继健康检查](http://121.41.12.23:8790/health) · [验收报告](docs/VERIFICATION.md) · [发布与部署](docs/RELEASE.md)

## 一键安装和启动

需要 Node.js 20+ 和 npm。支持 macOS / Linux 的 x64、arm64。可在项目目录运行以下命令，预置脚本会以该目录为默认工作目录。

```sh
npm install -g --allow-remote=root http://121.41.12.23:8790/releases/agent-mobile-host-1.0.6.tgz && am start
```

安装包由本站分发，npm 会按平台安装固定版本的 Bun 运行时，无需预装 Bun。命令中的 `--allow-remote=root` 仅用于此次 URL 安装。也可以先下载 [安装包](http://121.41.12.23:8790/releases/agent-mobile-host-1.0.6.tgz)，对照 [SHA-256](http://121.41.12.23:8790/releases/agent-mobile-host-1.0.6.tgz.sha256) 后运行 `npm install -g ./agent-mobile-host-1.0.6.tgz`。尚未将该包发布到 npm 公共注册表。

`am start` 在前台运行并自动打开浏览器。请保持该进程运行。按 Ctrl+C 停止服务及其托管任务。已经运行时使用 `am open` 重新打开已授权的控制台。

![Agent Mobile 浏览器脚本工作台，展示脚本库、运行输出及历史](docs/images/dashboard.png)

| 想做什么 | 操作 |
| --- | --- |
| 运行脚本 | 在「脚本工作台」新建脚本，填写工作目录和 Shell 命令，保存后点击运行。可查看输出、退出码、耗时或停止进程组 |
| 绑定手机 | 在「设备绑定」生成一次性二维码，用手机 App 扫码或粘贴链接。5 分钟过期，重新生成会替换旧码 |
| 撤销设备 | 在「设备绑定」点解绑。已连接设备会断开，旧令牌失效 |
| 配置 Agent | 在「Agent 配置」切换会话页的 Agent 显示。手机端可排序和添加自定义命令 |
| 切换中继 | 点右上角设置。可用默认公网、自建 WSS 或局域网中继。修改后请让手机使用相同地址 |
| 无桌面启动 | `am daemon` 或 `am start --no-open`。运行 `am status` 检查连接，`am pair` 在终端显示配对码 |
| 模拟器 | `am sim list`、`am sim screenshot <deviceId>`。触控命令见 `am --help`。需要技能时执行 `am sim install-skill` |
| 卸载 | 停止宿主进程后运行 `npm uninstall -g agent-mobile-host`。本机配置和配对记录会保留 |

**权限边界**　绑定设备拥有当前系统用户的终端权限。仅绑定可信手机，不要转发控制台私密链接、配对码或日志。管理服务只监听 `127.0.0.1:45880`。直接访问根路径会要求授权，可通过 `am open` 获得授权。不要把本机端口代理到公网。浏览器脚本通过 `/bin/sh` 非交互执行，建议给每个脚本指定绝对路径。

宿主状态和本地脚本默认位于 `~/.config/agent-mobile/`。私钥与账号凭证通过文件权限保护，未使用系统钥匙串加密，请勿提交或共享这些文件。上传和截图位于 `~/.local/share/agent-mobile/`。可通过 `AM_STATE_DIR`、`AM_DASHBOARD_PORT`、`AM_RELAY_ENDPOINT` 覆盖默认配置，启动服务和执行后续命令应使用相同环境。

## 手机端

### 只读观察电脑终端

在运行宿主的 Mac 上打开 Orca，并在升级宿主后运行 `am observe enable`。在已配对的手机端点顶部「观察」，在同一画面向左或向右滑动，切换已打开的本地 Orca 终端。手机只接收当前终端画面的文字，不新建、接管、调整或向终端输入，也不读取未提交的编辑框和滚动历史。暂不支持普通 macOS 终端、Orca 的远程 SSH 终端或离线会话。

观察默认关闭，启用后对该宿主的全部现有配对设备生效。用 `am observe disable` 随时关闭，无需重启宿主；手机将在下一轮轮询时清除画面。仅给可信设备配对。

手机 App 支持跟随系统、白色和暗黑外观。终端默认跟随应用，也可以单独选择配色。底栏固定为会话、终端、额度、设置。

更换应用标识后需安装新版并重新扫码。开发签名 IPA 仅供已登记的 iPhone 使用。也可从源码运行。在安装 Bun 1.4.5 的开发机上执行以下命令。

```sh
bun install --frozen-lockfile
bun run mobile
```

可用兼容 Expo SDK 58 的客户端打开开发服务，或在配好 Xcode / Android SDK 后，从仓库根目录运行 `bun run --cwd apps/mobile ios` 或 `bun run --cwd apps/mobile android`。开发服务的二维码用来打开 App。进入 App 后，再扫描宿主生成的一次性配对码。手机和宿主请使用同一版本。

需要在手机上连接局域网中继时，请使用手机能访问的主机地址，手机上的 `127.0.0.1` 指向手机自身。自建公网中继必须配置 HTTPS/WSS。模拟器画面需要 Xcode 的 `simctl` 或 Android 的 `adb`，iOS 点按、滑动和输入另需 `idb`。

## 源码开发与验收

工作区使用 Bun 和锁文件。不要在源码根目录用 npm 安装 workspace 依赖。对外分发使用独立的 `distribution/` 清单。

```sh
bun install --frozen-lockfile
bun run check
bun run test:browser
bun run host
```

在另一终端运行 `bun run open` 或 `bun run pair`。默认连接公网中继。本地回归可先运行 `bun run relay`，再用 `AM_RELAY_ENDPOINT=127.0.0.1:8790 bun run host`。运行 `bun run test:public` 会用临时宿主身份通过生产中继执行集成测试。

| 目录 | 内容 |
| --- | --- |
| `packages/protocol` | Zod 契约、配对证明、密钥派生和加密帧 |
| `packages/relay` | 内存中继、公开安装页、Nginx 和 systemd 配置 |
| `packages/host` | CLI、本机管理页、脚本执行、PTY、账号、交接和模拟器 |
| `apps/mobile` | React Native / Expo 客户端与离线终端渲染器 |
| `distribution` | npm 清单、启动器和第三方许可 |
| `scripts` | 协议仿真、浏览器和模拟器回归、安装验证和发布准备 |

完整规格见 [需求](docs/PRD.md)、[设计](docs/DESIGN.md) 和 [验收用例](docs/ACCEPTANCE.md)。已实现范围、尚未通过的项目和复测条件见 [逐项验收报告](docs/VERIFICATION.md)。
