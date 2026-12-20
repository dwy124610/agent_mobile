# Agent Mobile Host (`agent-mobile-host`)

在 macOS / Linux 上运行 Agent Mobile 宿主服务，打开本机控制台自动展示一次性配对二维码，并支持 **官方中继 / 自定义中继（自建 VPS）/ 局域网直连** 三种连接模式。需要 Node.js 20+ 与 npm；安装包自带平台版 Bun 运行时，无需预装 Bun。

## 一键安装与启动

```sh
npm install -g agent-mobile-host && am start
```

`am start` 会自动打开本机控制台（默认进入「设备绑定」页并自动生成配对二维码）。保持该终端运行，用手机 Agent Mobile App 扫码即可连接。

### 常用命令

| 命令 | 说明 |
| --- | --- |
| `am start` | 启动宿主服务并打开本机控制台（默认展示配对二维码） |
| `am daemon` / `am start --no-open` | 无桌面后台模式启动 |
| `am open` | 重新打开已授权的本机控制台 |
| `am pair` | 在终端打印一次性配对二维码与链接 |
| `am status` | 查看当前连接模式、中继状态与已绑定设备 |
| `am relay --host 127.0.0.1 --port 8790` | 在自有 VPS 启动自定义加密中继服务 |

## 三种连接模式

可在控制台「设备绑定 → 连接方式」一键切换，内置完整交互式教程：

1. **官方中继（默认）**：免配置、免 KEY，安装启动后扫码即用，中继仅内存转发 AES-256-GCM 密文帧。
2. **自定义中继（自建 VPS）**：在公网服务器运行 `npm install -g agent-mobile-host && am relay --host 127.0.0.1 --port 8790`，前置 Caddy / Nginx 开启 HTTPS/WSS，在控制台填入 `wss://你的域名` 自动测活并切换。
3. **局域网直连**：宿主自动在 `0.0.0.0:18790` 拉起本机内嵌中继并生成局域网 IPv4 配对码，手机与电脑连同一 Wi-Fi 即可直连，流量不出局域网。

## 安全提示

浏览器授权链接、配对码和终端输出均属于敏感数据，请勿转发。绑定手机将授予该手机当前系统用户的终端权限，已绑定设备可随时在控制台解绑。宿主状态保存在 `~/.config/agent-mobile/`。

[GitHub 仓库与手机端说明](https://github.com/dwy124610/agent_mobile)
