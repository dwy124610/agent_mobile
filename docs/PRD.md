# Agent Mobile (`agent_mobile`) 产品需求规格说明书（PRD）

| 属性 | 内容 |
| :--- | :--- |
| **产品名称** | **Agent Mobile**（项目标识 `agent_mobile`，完全独立的跨端终端操控与编排服务） |
| **默认公网中继域名** | **`am.dwy520ryj.xin`**（启用 TLS 443 加密 WebSocket 与 HTTPS 配对认领） |
| **客户端支持平台** | **iOS**（iPhone / iPad，Bundle ID `xin.dwy520ryj.agentmobile`）与 **Android**（Application ID `xin.dwy520ryj.agentmobile`） |
| **宿主机支持平台** | **macOS**（支持全套 CLI、iOS Simulator 与 Android Emulator）及 **Linux**（支持全套 CLI 与 Android Emulator） |

## 1. 产品定位与参考基线

`agent_mobile` 是一个不依赖任何外部桌面网关客户端的**完全独立服务**。宿主机运行轻量守护进程（`@agent-mobile/host`，提供 `am` CLI 与本地 Web 配对页），通过部署在 `am.dwy520ryj.xin` 的零信任端到端加密中继（`@agent-mobile/relay`）与手机 App（`@agent-mobile/mobile`）直连。

各核心模块的设计借鉴来源标注如下：
- **端到端加密配对与纯内存密文转发中继**：采用 `@noble` `X25519 + Ed25519 + HKDF-SHA256 + AES-256-GCM` 零信任握手机制与宿主纯出站反向连接思路（借鉴 `owenthereal/upterm`）。
- **动态 Agent 菜单、高保真终端与原生中文打字双模交互**：结合 `amantus-ai/vibetunnel` 的高还原度终端画布及快捷按键栏，与 `chart21/relay` 的原生输入框直灌 PTY/`tmux` 架构（根治移动端 WebView 中文输入法吞字重影）。
- **一键跨 Agent 会话转移（Handoff）与技能提取编排**：借鉴 OpenCode 生态 `joshuadavidthomas/opencode-handoff`、`bristena-op/opencode-session-handoff`、`happier-dev/happier` 及 `OpenClaw` 的 `SKILL.md` 沉淀与链路式多棒编排。
- **多账号免登热切（Hot-Swap）、额度分析与终端内嵌手机模拟器实时验收**：深度借鉴 `stablyai/orca` 的 `Usage & Accounts`（免重登切号、按会话独立绑号、撞限额顺延池）与 `Mobile Emulator` / `orca-emulator`（在终端内同屏观看模拟器实时画面与 AI 操控点击轨迹）。
- **弱网环形缓冲续传与滑动窗口流控**：借鉴 `ekzhang/sshx` 的字节偏移增量补帧与高吞吐背压控制。

## 2. 八大核心功能域（Epics & User Stories）

### Epic 1：独立扫码配对、多主机切换与 `am.dwy520ryj.xin` 公网中继
- **US-01**：宿主机执行 `am pair` 或打开本地配对控制台（`127.0.0.1:45880`）生成一次性配对二维码；手机扫码自动协商 256 位对称密钥并绑定机器。
- **US-02**：支持 `默认公网中继 (am.dwy520ryj.xin)`、`自建 VPS 中继` 与 `局域网 / Tailscale 直连` 三种连接方式；中继仅在内存转发密文帧，零明文落盘。
- **US-03**：支持同时绑定多台 Mac / Linux 主机，手机顶栏一键切换当前主机，任一端解绑即时吊销权限。

### Epic 2：可配置动态 Agent 底部菜单与按 Agent 专属会话列表
- **US-04**：在「配置」页自动探测本机已安装的 `Claude Code (claude)`、`Codex (codex)`、`OpenCode (opencode)`、`Antigravity (agy)`、`Grok (grok)`，支持开关决定哪些显示在底部菜单、调整排列顺序，以及新增自定义 CLI Agent。
- **US-05**：底部菜单栏动态渲染 `[ 已开启的各 Agent 菜单 ] + [ 通用终端 ] + [ 额度/账号 ] + [ 配置 ]`，并展示运行绿点与待审批琥珀色数字角标。
- **US-06**：点击某个 Agent 底部菜单，展示该 Agent 专属的**活跃中会话列表**与本机**近期可一键 `--resume` 的历史会话列表**；支持新建会话时指定工作目录、指定绑定账号槽位及自动创建独立 Git Worktree 分支。

### Epic 3：桌面级高保真 TUI 渲染与底部 RN 原生中文操控
- **US-07**：终端主视口完整支持 **24-bit TrueColor 真彩色**、**256 色**、**备用屏幕缓冲（`?1049h`）**、**无缝圆角与双线 Box-Drawing 边框（`╭─╮╰─╯`）**、**DEC 2026 同步重绘防闪烁**与**中英文 2:1 等宽对齐**，支持双指捏合缩放字号并自动触发 `150ms` 防抖 `pty.resize` 重排 TUI 列宽。
- **US-08**：底部采用 React Native 原生多行 `<TextInput>` 输入中文、语音或粘贴多行代码（自动包裹 Bracketed Paste `\x1b[200~...\x1b[201~`），上方固定虚拟快捷键栏（`Esc`、`Tab`、`Shift+Tab`、方向键、`Enter`、`Ctrl+C` 与斜杠命令芯片）及动态权限审批大按钮条；运行中支持将下一条消息加入待发队列（Queue）。

### Epic 4：独立的「通用终端（Mac Shell）」日常命令运维
- **US-09**：底部独立「通用终端」菜单管理多个 `zsh` / `bash` 会话，随时在手机执行常规 Mac 命令，内置常用运维快捷命令芯片（`git status`、`lsof -i`、`top`、`tail -f` 等可自定义）以及操作 `vim` / `htop` 的全键盘直通模式。

### Epic 5：一键跨 Agent 会话转移（Handoff）与技能提取编排（参考 OC）
- **US-10**：会话顶栏点击 `⇄ 转移`，自动提取当前任务背景、已完成进展摘要与涉及文件清单（带预估 Token 数及 `仅传 @path / 附带内容 / 剔除` 切换），通过隐藏交接文件 `.git/agent-mobile-handoff-*.md` 无污染引导目标 Agent 接力或同 Agent 净窗续接。
- **US-11**：支持一键从会话操作轨迹提炼标准 `SKILL.md` 并同步安装至 `~/.claude/skills`、`~/.codex/skills`、`~/.config/opencode/skills` 等多端目录；支持启动 `Agent A → 自动 Handoff → Agent B` 多步接力编排流水线。

### Epic 6：多账号免登热切、按会话绑号与额度深度分析（参考 Orca）
- **US-12**：为同一 Agent 维护多个隔离凭证槽位（`~/.config/agent-mobile/accounts/<agent>/<slot>/`），支持免 `/login` 一键热切全局默认号（Hot-Swap）、不同并行会话同时绑定不同账号互不冲突、以及撞限额（`429` / `100%`）自动顺延切下一可用号。
- **US-13**：提供各账号 5h 滚动窗口与周限额进度条、动态重置倒计时、会话输入框旁内嵌额度微胶囊，以及 **今日 / 近 7 天 / 近 30 天** Token、缓存命中率、折算 USD 成本按日柱状下钻与三维排行榜（按 Agent / 项目仓库 / 模型）。

### Epic 7：贴靠在终端内的「远程手机模拟器」实时观看与 AI 验收监控（参考 Orca）
- **US-14**：在终端详情页点击顶栏 `📱 模拟器`，原位展开**上下分屏**或**悬浮画中画小窗**实时查看 Mac 上的 iOS Simulator / Android Emulator（按需差分抽帧，画面静止时 `0 fps` 零流量，弱网自动丢旧画面帧保终端打字零延迟）。
- **US-15**：内置 `am-emulator` 操控技能（`am sim list | boot | tap | swipe | type | button | screenshot`），AI 调用时在手机端模拟器画面同步渲染**点击涟漪圆环、滑动箭头轨迹与动作说明字幕**；支持用户真机手指反向触控接管模拟器，或一键截帧画圈标注发回当前终端输入框 `@path` 让 AI 现场修改。

### Epic 8：断线无损补帧、截图投递与安全锁
- **US-16**：每个会话维护 `256KB` 字节偏移环形缓冲与 `256KB` 滑动窗口背压，跨网断线重连后按 `lastKnownOffset` 无损补帧；支持手机相册图片加密上传转 `@path`、单列 Git Diff 行级批注发回会话及应用安全锁。
