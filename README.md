# Agent Mobile

在 macOS 或 Linux 上运行宿主服务，用浏览器管理本机脚本、授权设备和 Agent 菜单。配对后的 iOS 或 Android 客户端可通过加密中继操作终端、接力会话和查看模拟器。

[验收报告](docs/VERIFICATION.md) · [发布与部署](docs/RELEASE.md)

## 一键安装和启动

需要 Node.js 20+ 和 npm。支持 macOS / Linux 的 x64、arm64。请通过项目维护者提供的安装页下载安装包、核对 SHA-256，并在下载目录运行：

```sh
npm install -g ./agent-mobile-host-1.0.16.tgz && am start
```

安装包由项目安装页分发，npm 会按平台安装固定版本的 Bun，无需预装 Bun。尚未发布到 npm 公共注册表。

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

### 手机快捷命令与编排

在「终端 → 快捷命令 → 管理」长按左侧手柄拖动排序，也可以添加或删除自定义命令。保存后顺序保留；管理不会运行命令，内置命令只能排序。

在会话页的「编排」或「设置 → 多 Agent 编排模板」进入全屏编排。任务目标是本次要完成的事；步骤里可选择插入任务目标。保存模板会返回原页面，不会启动任务。

### 模型路由

在「会话 → 模型路由」查看这台电脑由 Agent Mobile 管理的活跃会话，按 Agent、模型和项目名分组。不显示完整工作路径、终端内容或账号凭据；旧会话或没有可信运行记录的 Agent 不猜测实际模型。实际模型仅在可从对应会话的结构化响应确认时显示，可能与请求或启动配置不同。

新建 Antigravity 会话时的选择来自宿主安装的 [Antigravity CLI 模型列表](https://antigravity.google/docs/cli/reference/)，不用内置的旧型号清单。

### 只读观察电脑终端

在运行宿主的 Mac 上打开 Orca。如果手机提示电脑端未开启观察，可在宿主上运行 `am observe enable`。在手机「会话 → 电脑端运行中」点对应会话「继续」左侧的蓝色「观察」。只打开能与当前本地 Orca 窗口准确关联的会话，在观察页左右滑动可切换从本次列表已验证的会话。连接中断或 App 进入后台时暂时隐藏画面；重连后重新验证同一个会话，不自动切到别的终端。观察页与交互终端共享主题、字体和本地缩放，但无键盘、终端输入和尺寸控制。手机只接收当前终端画面的文字，不新建、接管、调整或向终端输入，也不读取未提交的编辑框和滚动历史。暂不支持普通 macOS 终端、Orca 的远程 SSH 终端或离线会话。

新安装默认开启只读观察。升级会保留明确开启/关闭的配置；旧版缺少许可文件时无法区分从未设置和曾关闭，为尊重原选择，升级后仍关闭，可在宿主上用 `am observe enable` 主动开启。仅接受已配对设备对准确对应本地 Orca 会话的只读请求。用 `am observe disable` 可持久关闭，或撤销设备配对。

手机 App 支持跟随系统、白色和暗黑外观。终端默认跟随应用，也可以单独选择配色。顶部菜单可进入会话、终端、额度和设置；额度只显示用量趋势。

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

### 会话执行状态和通知

电脑端终端还开着，不代表 Agent 还在执行。已授权的本地 Claude 会话从结构化状态和当前轮次结束记录判断执行中、已完成、待输入、异常或未知；不会把短暂静默、等待授权或历史记录当完成。其他 Agent 缺少等价证据时仍显示未知；手机托管的 Agent 进程异常退出时可发出提醒。应用内可查看实时通知，在「设置 → 通知」开启系统本地通知需要系统权限。断连、后台挂起或首连之前的事件不补送，没有远程推送。通知不含命令、终端输出或会话标题。
