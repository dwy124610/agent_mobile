# Agent Mobile (`agent_mobile`) 系统架构与页面详细设计文档（DESIGN）

| 属性 | 内容 |
| :--- | :--- |
| **工程名称** | `agent_mobile`（Bun Workspaces TypeScript Monorepo） |
| **线上公网中继入口** | `http://121.41.12.23:8790`（直连 IP 独立端口 WebSocket 与 HTTP 配对认领入口，全链路 X25519 + AES-256-GCM 端到端加密） |
| **本机配置与数据路径** | 配置：`~/.config/agent-mobile/`（权限 `0600`）· 运行态与上传/截帧：`~/.local/share/agent-mobile/` |
| **移动端应用标识** | Deep Link Scheme：`agent-mobile` · iOS Bundle ID：`xin.dwy520ryj.agentmobile` · Android Package：`xyz.dyyrjj.agentmobile` |

## 1. 模块架构与拓扑

```mermaid
flowchart TB
    subgraph Mobile["iOS / Android 客户端 (@agent-mobile/mobile)"]
        TabBar["固定底栏 (会话 / 终端 / 额度 / 设置)"]
        SimPane["终端内嵌模拟器面板 (分屏/悬浮小窗 + AI 点击涟漪图层 + 反向触控/截帧)"]
        TermView["高保真离线终端视口 (TrueColor + ?1049h 备用屏 + DEC 2026 同步帧 + 圆角边框)"]
        InputBar["原生操控底座 (绑定账号额度胶囊 + 审批条 + 虚拟快捷键栏 + RN 中文输入框)"]
        Sheets["OC 编排抽屉 (Handoff 文件 Token 裁剪 + SKILL.md 提炼 + 单列 Git Diff)"]
        QuotaPage["额度与多账号中心 (5h/周配额倒计时 + 免登 Hot-Swap + 7d/30d 下钻报表)"]
    end

    subgraph Relay["独立公网加密中继 (@agent-mobile/relay · 121.41.12.23:8790)"]
        RoomHub["内存房间转发器 (Ed25519 宿主鉴权 + OTP 配对 + 高优终端通道 / 可丢帧模拟器通道)"]
    end

    subgraph Host["Mac / Linux 独立守护服务 (@agent-mobile/host · am CLI)"]
        PtyPool["双模持久化 PTY 池 (优先 tmux 守护 + 原生 Bun.Terminal PTY + 16ms 合并 + 256KB 环形缓冲)"]
        Vault["多账号隔离凭证仓 (独立 CLAUDE_CONFIG_DIR / CODEX_HOME 注入 + JSONL 消耗增量聚合)"]
        SimBridge["模拟器桥接器 (xcrun simctl / adb 差分抽帧 + am sim 技能与轨迹广播)"]
        OCEngine["OC 编排引擎 (多源会话上下文收割 + .git/agent-mobile-handoff-*.md + 多端 skills 写入)"]
        LocalWeb["本地配对管理控制台 (127.0.0.1:45880 & am pair 终端二维码)"]
    end

    Mobile <-->|"WSS (AES-256-GCM 密文帧)"| RoomHub
    RoomHub <-->|"Outbound WSS"| Host
```

## 2. 端到端加密与双优先级帧协议（`@agent-mobile/protocol`）

1. **密码学命名空间隔离**：所有 HKDF / HMAC / 签名消息均绑定独立域标签 `agent-mobile/<domain>/1`。
2. **扫码零信任防中间人证明**：
   - 配对 URI 参数包含 `v=1`、`relay`（默认指向 `am.dyyrjj.xyz`）、`hostId`、`secret`（一次性随机密钥）、`pub`（宿主机 `X25519` 公钥）与 `name`（宿主机名）。
   - 手机校验二维码后关闭相机，将配对请求与 WebSocket 握手并行处理。只有在解密并核对主机身份、保存设备密钥后，手机才通过当前连接发送认证信息。配对失败时关闭预先建立的连接，握手失败时可重新连接。
   - 宿主机仅向中继注册 `otpHash(relayClaimToken(qrSecret))`；手机向中继提交 `relayClaimToken(qrSecret)` 及基于 `qrSecret` 对 `(hostId, mobileId, mobilePubKey, deviceName)` 计算的 `HMAC-SHA256` `proof`，防止公网中继替换手机公钥实施中间人攻击。
3. **双优先级信封（QoS Priority Envelope）**：
   - `EncryptedEnvelope` 包含 `{ v: 1, senderId, targetId, iv, ct, qos?: "high" | "droppable" }`；
   - 终端输入/输出与 RPC 控制帧标记为 `"high"`（严格有序可靠投递）；模拟器实时画面帧 `sim.frame` 标记为 `"droppable"`，当 WebSocket 写缓冲出现弱网积压时，中继与宿主自动丢弃过期的模拟器中间画面帧，确保终端打字与快捷键 100% 零阻塞。

## 3. 宿主机核心子系统设计（`@agent-mobile/host`）

1. **自适应 `tmux` + `Bun.Terminal` 双后端 PTY 托管**：
   - 自动检测系统 `tmux`：若已安装 `tmux`，会话运行在持久化 `tmux` 会话 `am_<id>` 中并通过 `Bun.spawn({ terminal })` 附着桥接；若本机暂未安装 `tmux`，自动无缝使用 `Bun.spawn({ terminal })` 原生 PTY 进程池，开箱即用零外部依赖。
   - **16ms 帧合并与 DEC 2026 防闪烁**：合并微小 PTY 写入，若检测到 `\x1b[?2026h` 同步绘制开启但尚未收到 `\x1b[?2026l`，额外宽限最多 `8ms` 凑齐整帧，消除 TUI 状态栏闪烁。
   - **256KB 环形缓冲与 256KB 滑动窗口流控**：按单调字节偏移 `offset` 缓存输出，手机断网重连发送 `pty.attach({ sessionId, lastKnownOffset })` 精确拉取缺失区段。
2. **多账号隔离热切换与 JSONL 额度分析器**：
   - 凭证槽位存储在 `~/.config/agent-mobile/accounts/<agentId>/<slotId>/`（`0600`），按会话注入 `CLAUDE_CONFIG_DIR`、`CODEX_HOME` 或自定义 `API_KEY` / `BASE_URL`，并自动软链全局 `skills/`，实现免 `/login` 热切与多会话同时绑定不同账号。
   - 增量扫描本地 `~/.claude/projects/**/*.jsonl`、`~/.codex/sessions/**/*.jsonl` 等会话文件，聚合 `Today / 7d / 30d` Token、缓存命中率、折算 USD 与三维排行。
3. **远程手机模拟器桥接与 `am-emulator` 技能**：
   - 通过 `xcrun simctl` 与 `adb` 枚举/启动模拟器，按需采集缩放帧并做字节哈希去重（静止画面 `0 fps`）；
   - 提供 `am sim list | boot | tap | swipe | type | button | screenshot` 子命令与可通过 `am sim install-skill` 安装的 `am-emulator` `SKILL.md`，每次 AI 调用操控命令均实时通过本地控制端口向手机端广播 `SimulatorAiActionOverlay` 触控涟漪坐标。
4. **OC 会话转移与技能编排引擎**：
   - 采集本地会话历史/环形缓冲文本与 `git status` / `git diff`，估算各文件 Token，确认后写入 `.git/agent-mobile-handoff-<ts>.md`（不污染 `git status`）并拉起目标 Agent 接力；支持一键提炼 `SKILL.md` 同步安装至多个 Agent 技能目录及双棒流水线编排。

## 4. 移动端全页面与控件映射（`@agent-mobile/mobile`）

- **页面 M0（扫码与链接绑定页）**：扫描配对二维码或粘贴配对串绑定主机，支持手动输入配对链接。
- **底部导航**固定为会话、终端、额度、设置。Agent 在会话页顶部切换，显示活跃状态和待审批角标。
- **页面 M1（单 Agent 专属会话列表页）**：顶部展示当前默认账号与 5h 配额切换条；上半区展示该 Agent 活跃会话（置顶待审批并支持行内一键放行、显示项目分支、绑定账号标签、等宽输出摘要与内存占用），下半区展示近期本地历史会话一键 `--resume`；右上角支持新建会话（选目录、绑账号、开 Git Worktree）与启动多棒编排。
- **页面 M2（通用 Mac 终端页）**：管理多个 `zsh`/`bash` 会话，内置 Mac 运维快捷命令芯片与 `vim`/`htop` 直通全键盘开关。
- **页面 M3（高保真 TUI + 内嵌远程手机模拟器工作区）**：
  1. 顶栏：横滑切会话、`📱 模拟器` 原位展开开关、`⇄ 转移`、`✦ 技能 / Diff / ⋯`；
  2. 内嵌模拟器层（条件展开）：支持**上下分屏**与**右上角悬浮小窗**切换、iOS/Android 设备切换与冷启动、**AI 点击涟漪与滑动轨迹图层**、`👆 触控接管`、`📸 截帧画圈喂给 AI`；
  3. 高保真离线终端画布：TrueColor + 256 色 + 备用屏幕缓冲 + 无缝圆角框线 + 双指捏合缩放字号防抖 `pty.resize`；
  4. 账号额度微胶囊（点按中途换号）+ 动态审批大按钮条 + 虚拟快捷键与斜杠命令栏；
  5. 底部 RN 原生多行中文输入框 + `+` 截图加密上传 `@path` + 运行中待发队列（Queue）。
- **页面 M4 & M5（OC 会话转移抽屉 / 技能提取与 Git Diff 抽屉）**：逐文件 Token 裁剪跨 Agent 转移、`SKILL.md` 多端同步安装、单列红绿 Diff 点选行号发回修改意见。
- **页面 M6（额度分析与多账号管理中心）**：`配额与账号池`（5h/周窗口倒计时、免登 Hot-Swap、撞限额顺延策略、单号测活）与 `消耗深度分析`（今日/7d/30d 四宫格、可点击下钻按日柱状图、按 Agent/项目/模型排行榜）。
- **页面 M7（配置中心）**：会话页 Agent 启用开关与排序、新增自定义 CLI、应用外观与终端配色、中继连接模式（`am.dyyrjj.xyz` / 自建 VPS / 局域网）、空闲会话内存释放与应用安全锁。

## 5. 本机管理与分发补充设计

- 宿主服务仅监听 `127.0.0.1`，启动时创建新的访问凭证，按端口写入配置目录，文件权限为 `0600`。CLI 通过 URL 片段把凭证交给本机浏览器。页面立即清除片段，仅在当前标签页的会话存储中保留。管理接口检查 Host、Origin 和 Bearer 凭证。浏览器从同一进程加载静态资源，使用文本节点显示脚本、日志和设备名。
- 本地脚本保存在独立的 `scripts.json`，与手机端快捷命令分开。仅接受已保存的 ID 运行。使用 `/bin/sh` 及独立进程组，最多 4 个并发任务，单个脚本禁止并行启动。只在内存保留最近 25 条记录和每次输出的最后 65536 个字符，服务退出时停止未完成的任务。
- 设备上线后，宿主用配对密钥发送加密的 `host.ready` 事件。后续 `rpc.req` 必须包含当前 `channelId` 以及递增的 `seq`，重新连接后刷新通道。手机和宿主应从同一版本构建。
- 本次公网部署的 Nginx 仅提供安装页、发布文件、健康检查、认领接口和加密 WebSocket。Relay 在内存中维护活跃房间，最后一条连接离开即清理。宿主进程、浏览器授权令牌和脚本库均留在用户电脑。
- 分发目录 `distribution/` 与源码工作区隔离。发布物只含清单、说明、依赖许可、Node 启动器和宿主单文件构建。按操作系统和 CPU 选择 npm 上固定版本的 Bun 二进制依赖，不在安装脚本中下载或执行额外代码。
