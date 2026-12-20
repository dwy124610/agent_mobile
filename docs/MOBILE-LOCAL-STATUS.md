# 移动端本地验收记录

## 1.0.22 · 默认配对页、三模式中继（官方/自定义/局域网）、Android 局域网与三态提醒定位

核验时间为 2026-12-20 10:33 +0800。Git 基线为 `1af1fbbddcafc70c0433b2031c708763c90d6fa1`（含本次未提交改动），源码清单 `dist/mobile-local/source-1.0.22.sha256`（131 项）SHA-256 为 `cb874c4eb182f97343f2fe2594cb264c1fb3864a97eeb59666baa05a4ac2f618`。

| 平台 | 版本 | 核验结果 |
| --- | --- | --- |
| Mac 宿主 | 1.0.22 | 已正式发布至公共 npm registry：`agent-mobile-host@1.0.22`（`195,571` 字节，SHA-256 `996d250d19a435912c04223eff40d5c6c49de01a5fe6e3bcc90e33cdf3b03599`，npm shasum `76234574d806129bea244a47e70dc3172db3a9d3`）。本机已通过 `npm install -g agent-mobile-host@1.0.22` 升级并平滑重连，原有 `hostId`、已配对 iPhone、Agent 配置与中继连接均完整保留。 |
| Android | 1.0.22（17） | `xyz.dyyrjj.agentmobile`，arm64-v8a 与 x86_64。由 `apps/mobile/app.json` 与 `withAndroidTransport.cjs` 重新生成构建，使用本机已有 QA 证书签名（仅限本机 QA，未核实正式签名与官方 APK 基线，未对外分发）。 |
| iOS | 1.0.22（23） | `xin.dwy520ryj.agentmobile`，arm64 Release 归档（`AgentMobile-1.0.22-b23.xcarchive`）及签名检查通过，已于 2026-12-20 10:26:29 +0800 上传至 App Store Connect。应用自身 `AgentMobile.app.dSYM` 已归档；Apple 提示 `ExpoCameraBarcodeScanning`、`React`、`ReactNativeDependencies`、`hermesvm` 四个预编译框架缺少 dSYM。 |
| TestFlight | 1.0.22（23） | 2026-12-20 10:29:00 +0800 经 App Store Connect API（App ID `6848520626`）独立核实构建有效（`VALID`）、未过期（`expired=false`）且处于内部测试（`IN_BETA_TESTING`），构建 ID `195f9a9d-b8d7-41ee-b938-9c83e4d4cffb`，过期时间 `2027-03-19T19:27:28-07:00`。现有「内部测试组」（`hasAccessToAllBuilds=true`）已自动关联 23；未调整测试组或成员，未提交外部测试或公开发布。 |

### 功能验证

- **宿主、协议与控制台**：Chrome 回归验证 `am start` 默认进入「设备绑定」页并自动展示一次性配对二维码；验证「官方中继 / 自定义中继 / 局域网」三模式切换、自定义中继 `/health` 测活、三标签交互式教程弹窗、脚本工作台增删改跑停、`Agent 配置` 开关及 375px 响应式无横向溢出。新增 `session.statusChanged` 可选 `exitCode` 与 Claude/AGY `waiting` 状态确定性 `eventId`。TypeScript、60 项 Bun 测试（499 个断言）、浏览器回归及隔离 npm 安装冒烟全部通过；已通过公共 npm 安装并验证本机 `127.0.0.1:45880` 控制台与守护进程在线。
- **Android 1.0.22（17）真入口实测（320 × 640 Android 35 模拟器，覆盖升级自同签名包）**：
  - **三模式与局域网配对**：使用隔离合成宿主启动内嵌局域网中继（`ws://172.20.10.3:48790` / `:48793`），Android 实测输入局域网配对链接后正确展示「将通过局域网连接」、配对并稳定在线，主机切换器正确展示中继模式；并已实测 Home 退后台回前台重连、硬件返回键、模型路由页、Shell 终端软键盘输入回显与纵向滚动、通知开关及相机权限弹窗。
  - **已完成 / 待用户审核 / 异常三态提醒与快速定位**：在合成宿主中依次触发 `待用户审核`（`waiting_input` hook）、`已完成`（回合结束）及 `异常`（退出码 `7` 非零崩溃），实测验证三色差异化顶部浮层提醒（琥珀「待审核·去处理」/ 翠绿「已完成·去查看」/ 警示红「异常·去定位」）、顶部状态速览胶囊条（`待审核 1 | 异常 1 | 已完成 2`）、底部「会话」Tab 紧急角标、优先级排序与每行左侧 4px 彩色状态条（`待审核`、`异常 · 退出码 7` + `查看异常输出`、`已完成`），点击顶部 `异常 1` 胶囊一键直达 `QA-异常退出任务` 终端现场，且「设置 → 通知」历史列表完整保留三条分色提醒与「定位」入口。
- **iOS 1.0.22（23）模拟器与归档实测（iOS 26.5）**：包含三态提醒与视觉标志的 Release 模拟器构建重装冷启动成功，渲染及截图核对正常；同源码 Release 真机归档与 TestFlight 内部测试核验通过。受当前 Xcode Device Hub 接管模拟器触控输入影响，未在 iOS 模拟器完成交互式触控点击；状态提醒与路由核心逻辑已由单测、Android 实测与 E2E 覆盖。
- **未在设备上核验项**：实体 iPhone / Android 真机、真实摄像头扫码、正式生产签名 APK 覆盖安装、Android 端带真实 Orca 窗口的只读观察左右滑切（本次合成测试会话未绑定真实桌面进程，只读观察逻辑由 7 项 `desktopObservation.test.ts` 与浏览器回归覆盖）及 iOS 模拟器交互触控。

### 安装包与下载页验证

- 本地 QA APK 为 `65,960,081` 字节，SHA-256 为 `2dfd5c1c7105b63530896113b989f59264c4904c7b0a989b5f1aeb927c155045`，证书 SHA-256 为 `ce552ce0959d2b1667933ddce0c26597bb0a37229fd9b9431c1cb30b1642db45`。升级安装后从模拟器提取 `base.apk` 并用 `cmp` 比对逐字节一致。
- 仅保存在 `dist/mobile-local/qa-only/agent-mobile-1.0.22-17.apk`（`0600`），截图保存在 `dist/mobile-local/preview-1.0.22/`。
- 在私网接口 `172.20.10.3:45989` 临时拉起 `serve-mobile-downloads.ts`，由独立 Chrome 解码 Android 二维码并下载同字节 APK，大小（`65,960,081` 字节）与 SHA-256 完全一致，验收后已关闭临时服务。
- 常驻本地安装页已刷新至已核实的 `TestFlight 1.0.22 (23)`：`127.0.0.1:45981`（仅本机回环，含本机 QA 包与 TestFlight 入口）与 `172.20.10.3:45981`（局域网页，**不提供 QA APK**，仅展示 `TestFlight 1.0.22 (23) · 已启用内部测试` 与微信客服二维码「添加客服，申请加入 TestFlight」），均已实测返回 200 并核验页面内容与客服图加载。

## 1.0.21 · 额度筛选、启动排序和模型选择

核验时间为 2026-12-19 20:22 +0800。构建源码为 `082743e266605e3de16081e0cd0910f427331dc5`。

| 平台 | 版本 | 核验结果 |
| --- | --- | --- |
| Mac 宿主 | 1.0.21 | 本机更新并重连，配对身份、账号和观察设置已保留。新查询依赖此版本，未部署到公网。 |
| Android | 1.0.21（16） | `xyz.dyyrjj.agentmobile`，arm64-v8a 和 x86_64。本机 QA 签名，正式签名和官方 APK 基线未核实，未分发。 |
| iOS | 1.0.21（22） | `xin.dwy520ryj.agentmobile`，Release 归档及签名检查通过，已上传内部测试构建。 |
| TestFlight | 1.0.21（22） | App Store Connect 核实构建有效（VALID）、未过期且处于内部测试（IN_BETA_TESTING）。现有内部组已关联 22，过期时间为 2027-03-19T05:21:25-07:00。未调整测试组或成员。 |

### 功能验证

- 额度页第一行选择时间，第二行组合 Agent 和模型。Mac 按本地自然日统计可读的 Claude 和 Codex 日志及 Codex 归档。合成记录验证跨年、日期边界、超过十种模型、空结果和按日查看。
- Android 在 320 × 640 模拟器从同签名的 1.0.20（15）覆盖安装。已验证手动配对、重新连接、相机扫码入口、系统通知开关、Home 和硬件返回、键盘输入、终端滚动、只读观察与左右切换。相机和通知权限已授予，未复测首次授权弹窗。
- iOS 26.5 模拟器 Release XCTest 验证日期、Agent 和模型组合筛选，长按文字跨行排序、点按展开、动态模型选择、观察切换及草稿输入。首次定位设置行时自动化滚动过头，调整测试滚动距离后通过。
- Android 从文字区上拖两项并保存。设置选择 QA Fast 后新建会话继承默认值，手动改选 QA Deep 后，合成进程启动参数为 `--model qa-deep`，模型路由页显示一致。
- 本机成功读取 Codex、Claude、OpenCode、AGY、Grok 的 CLI 模型目录。未逐账号人工比对每个交互菜单，未发送真实推理请求。未在实体手机或生产签名覆盖安装场景验收。
- TypeScript、55 项 Bun 测试（412 个断言）、浏览器回归及宿主安装冒烟均通过。Apple 提示 ExpoCameraBarcodeScanning、React、ReactNativeDependencies 和 hermesvm 四个预编译框架缺少 dSYM，可能影响这些框架的崩溃符号解析。应用自身 dSYM 已归档。

### 安装包验证

- APK 为 65,943,697 字节。模拟器提取的已安装包与构建包逐字节一致。Android Chrome 通过限本机访问的临时私网测试页解码二维码并下载，校验值相同。正式局域网预览页不提供 QA 包。
- APK SHA-256 为 `79c5ce5e6ca81ffd6e30a2dd69f9c9291d41a4cb1bbb430589d73b2fe9b4738c`。
- 签名证书 SHA-256 为 `ce552ce0959d2b1667933ddce0c26597bb0a37229fd9b9431c1cb30b1642db45`。
- 本地 APK 在 `dist/mobile-local/qa-only/agent-mobile-1.0.21-16.apk`，源码清单在 `dist/mobile-local/source-1.0.21.sha256`，合成验收截图在 `dist/mobile-local/preview-1.0.21/`。

## 1.0.20 · 观察编辑、模型路由和会话体验

2026-12-19，上海时间。发布源码 `75410d6235ecdfdba514245792653afbc6637bc9`，后续提交 `415640e` 只新增浏览器回归。移动端及协议源码清单 `dist/mobile-local/source-1.0.20.sha256` 的 SHA-256 为 `0a5cffb349ffe2ba7dd6a72bf198212699ada61947b5efeb37ec4e63765eec9d`。

| 组件 | 版本 | 核验结果 |
| --- | --- | --- |
| Mac 宿主 | 1.0.20 | 本机安装并重连，配对身份、观察开关及设置已保留。编辑默认关闭，Mac 运行 `am edit enable` 可允许全部已配对手机编辑原终端。 |
| Android | 1.0.20（15） | `xyz.dyyrjj.agentmobile`，本机 QA 签名，限隔离测试。正式包和正式签名基线未核实，未分发。 |
| iOS | 1.0.20（21） | `xin.dwy520ryj.agentmobile`，归档和签名检查通过。19:45 Apple 接收内部测试构建，未增加测试人员。 |
| TestFlight | 1.0.20（21） | 19:47:54 经 App Store Connect 查询，上传 COMPLETE，构建 VALID、expired=false、IN_BETA_TESTING，现有内部测试组已关联 21。过期时间为 2027-03-19 04:46:07 UTC−07:00。已复核常驻本机安装页。 |

### 验收和分发

- Expo 配置和插件生成 Android。QA APK 含 arm64-v8a 和 x86_64，65,931,409 字节。SHA-256 为 `bf1cf46fbc100f1b9676ec9064acd69a88771807faa95d4dfcc271c4d1a66092`，证书 SHA-256 为 `ce552ce0959d2b1667933ddce0c26597bb0a37229fd9b9431c1cb30b1642db45`。从 Android 35 模拟器提取的旧版 1.0.19（14）签名一致，升级后提取 APK 与新包逐字节相同。临时私网下载页已用模拟器 Chrome 解码二维码并下载核对哈希，随后关闭。QA 包仅存放于 `dist/mobile-local/qa-only/`。常驻安装页仍只在本机开放，不展示 QA 包。
- Android 320 × 640 合成宿主验证相机授权、通知已授权状态、手动配对、Home、硬件返回、键盘、滑动、终端滚动、只读观察、断线隐藏和重连原窗口、切换 Agent、全屏新建页、模型路由及 /mo 补全。自动化等待界面空闲超时后以截图和触控复核。隔离只读期间只收到观察、心跳和会话列表请求。截图见 `dist/mobile-local/preview-1.0.20/`。
- iOS 26.5 模拟器 Release XCTest 验证合成原窗口编辑回显、退出编辑、滑动、对话、草稿保持和发送。上传时 Apple 提示 ExpoCameraBarcodeScanning、React、ReactNativeDependencies、hermesvm 四个预编译框架缺 dSYM，可能影响这些框架的崩溃符号解析。应用自身 dSYM 已归档。
- TypeScript 和 51 项 Bun 测试（391 个断言）通过。浏览器回归包含 30 轮分帧重放，未观察到空白中间帧。公网宿主包 SHA-256 为 `a35a70823a2a353ecb2e7397eb8b3ace2d26792171a231f7e8609bbad6777254`，远端文件、健康检查、管理端点隔离、临时安装和加密配对重放均已核验。
- 本机升级脚本检查旧宿主后代进程时报错，无法确认重启对临时会话的影响。未在实体手机、真实生产签名升级、真实 Agent 输入及真实模型调用场景下验收。终端解析依赖可见画面，未取得模型证据的会话仍可能显示“暂未识别”。

## 1.0.19 · 历史会话单行快筛（模糊查询 + 时间筛选）

2026-12-19，上海时间。本次仅更新移动客户端（历史会话新增单行模糊搜索与点击式时间筛选，无搜索提交按钮）。Mac 宿主沿用本机 1.0.17，不需要更新协议。未向测试组或公网发布。

| 组件 | 版本 | 可用范围 |
| --- | --- | --- |
| Android | 1.0.19（14） | xyz.dyyrjj.agentmobile，本地 QA 签名，仅在 Android 35 模拟器验收。尚未核实正式 APK 基线及正式生产签名，不提供分发或正式覆盖升级。 |
| iOS | 1.0.19（20） | xin.dwy520ryj.agentmobile，Release 模拟器构建及原生交互验收通过，未上传 TestFlight。 |
| TestFlight | 未核实新构建（不含本次改动） | `1.0.19（20）` 未上传。本次 shell 环境未配置 App Store Connect API Issuer ID，未重新在线查询；`1.0.18（19）` 仅有 16:05:13 的上传回执（未核实可安装性），最近一次 15:51 经 API 核实的活跃版本仍为 `1.0.16（17）`（VALID、expired=false、IN_BETA_TESTING，2027-03-18T07:20:28-07:00 过期），均不含本次改动。未变更测试组。 |

### 来源与签名

- Git 基线为 `b510030f65e031c755fa16f95218e8403536e984`，含既有未提交修改与本次移动客户端改动。源码清单保存在本机 `dist/mobile-local/source-1.0.19.sha256`（119 项），清单 SHA-256 为 `7da5fa051d265934755b0fa5935056df8499b3ba41db96fc834265fad979ddc4`。
- 从 `apps/mobile/app.json` 与 Expo 插件重新生成 Android 工程并构建 Release APK（含 `arm64-v8a` 与 `x86_64`），使用本机已有 Android Debug QA 证书重新签名（证书 SHA-256 为 `ce552ce0959d2b1667933ddce0c26597bb0a37229fd9b9431c1cb30b1642db45`，未使用 Expo 模板默认调试密钥），最终 APK 共 `65,910,929` 字节，SHA-256 为 `7d8380c73d7f31d4f2eecb34414be16032a0d9ef2057f80892c4a2539707a177`。在 Android 35 模拟器从 `1.0.16（11）` 覆盖升级安装成功，提取已安装 APK 并用 `cmp` 比对字节一致。APK 与校验文件仅保存在 `dist/mobile-local/qa-only/`。
- 在私网接口 `172.20.10.3:45987` 临时启动下载页（指定 `AM_MOBILE_RELEASE_DIR=dist/mobile-local/qa-only` 与 `AM_SUPPORT_QR`，省略 `AM_IOS_VERIFIED_BUILD`）。独立浏览器加载页面，核验微信客服二维码加载与“添加客服，申请加入 TestFlight”/“尚未核实最新 TestFlight 构建状态”提示（无 IPA 与邀约链接），使用 `jsqr` 解码 Android 二维码并下载相同字节，核对 `65,910,929` 字节与 SHA-256 一致。临时站已关闭，常驻安装页不提供此 QA 包。

### 验收结果

- 使用隔离合成宿主与合成历史会话（跨今天、昨天、5 天前、15 天前、45 天前）。Android 35（`320 × 640`）模拟器验证：手动配对与在线重连、相机与通知权限弹窗、历史会话单行筛选栏（实时模糊查询、点击式时间筛选抽屉 `全部时间 / 今天 / 昨天 / 近 7 天 / 近 30 天` 及各档计数、时间+关键词联合筛选、行内 `×` 清除、空态 `清空筛选`、深浅色主题、窄屏单行不换行）、恢复历史会话、Shell 终端输入回显与纵向滚动、硬件返回、Home 切后台回前台、模型路由与 Agent 切换。
- iOS 模拟器（iOS 26.5）验证：合成宿主配对、单行历史筛选栏布局、点击式时间筛选抽屉与实时计数、`近 7 天` 筛选、日期模糊查询（`1218`）、行内 `×` 清除及空态 `清空筛选`。
- TypeScript（`tsc --noEmit`）、47 项 Bun 测试（含新增 6 项 `historyFilter.test.ts` 单测）及浏览器回归（`bun run test:browser`）全部通过。合成界面截图保存在 `dist/mobile-local/preview-1.0.19/`。
- 未在设备上核验项：实体真机、真实摄像头扫码、本机电脑端只读观察窗口左右滑切、真实模型调用、正式生产签名覆盖升级，以及本次 App Store Connect API 实时在线查询。

## 1.0.18 · 终端与对话切换

2026-12-19，上海时间。本次只更新移动客户端。Mac 宿主沿用本机 1.0.17，不需要更新协议。未向测试组或公网发布。

| 组件 | 版本 | 可用范围 |
| --- | --- | --- |
| Android | 1.0.18（13） | xyz.dyyrjj.agentmobile，本地 QA 签名，仅在 Android 35 模拟器验收。尚未核实正式 APK 基线及签名，不提供分发或正式覆盖升级。 |
| iOS | 1.0.18（19） | xin.dwy520ryj.agentmobile，Release 模拟器构建及 XCTest 通过，未上传 TestFlight。 |
| TestFlight | 1.0.16（17） | 15:51 通过 App Store Connect API 按应用标识重新查询。最新上传版本为 VALID、expired=false、IN_BETA_TESTING，2027-03-18T07:20:28-07:00 过期。该版不含本次改动。未变更测试组。 |

### 来源与签名

- Git 基线为 `b510030f65e031c755fa16f95218e8403536e984`，含既有未提交修改。源码清单保存在本机 `dist/mobile-local/source-1.0.18.sha256`，清单 SHA-256 为 `34d8a75257aa348836c5d4c14fd251d1b8b56d902e79dc5144938531da6bad3b`。
- 从隔离模拟器提取的原包是 1.0.16（11），SHA-256 为 `11dfc07ce2409afcd1af33eb593971f2d9a0bbc95402ee1430ea3bd3443d0ece`。新旧包均为本机已有 Android Debug QA 证书，证书 SHA-256 为 `ce552ce0959d2b1667933ddce0c26597bb0a37229fd9b9431c1cb30b1642db45`。这只能证明本地测试包的签名连续性。
- 从 Expo 配置及插件生成 Android，使用本机离线 Gradle 缓存构建。最终 APK 包含 arm64-v8a 与 x86_64，共 65,902,737 字节，SHA-256 为 `42a2ba90a25ee90ca93575b8639301362292cb2f764d26f0778c28157592cf2d`。重新提取安装包并用 cmp 比对一致。APK 与校验文件仅保存在 `dist/mobile-local/qa-only/`。
- 在指定私网接口上临时开启仅允许本机来源的下载页。Android 模拟器 Chrome 加载页面，解码 APK 二维码并按该地址下载，字节数和 SHA-256 一致。临时站已关闭。常驻安装页不提供此 QA 包。客服入口为“添加客服，申请加入 TestFlight”。

### 验收结果

- 使用合成终端。iOS XCTest 验证只读观察切换、左右滑动、无输入框、Codex 对话渲染、跨视图保留草稿及发送回显。Android 320 × 640 模拟器验证手动配对、相机和通知权限、Home 与硬件返回、软键盘、Shell 输入回显和纵向滚动、Agent 切换及模型路由。
- Android 验证 Codex 与 Claude Code 消息、工具展开、代码块及视图记忆。从模型按钮填入 /model 并发送，点下一项和确认后合成终端返回 Beta。只读观察跨视图切换、纵向滚动、横向切换、断线隐藏、重连后恢复原窗口及回前台通过。隔离其他客户端复测时只收到观察、心跳及列表请求，未收到输入、按键、新建或调整尺寸请求。
- TypeScript、42 项 Bun 测试（348 个断言）和浏览器回归通过。界面截图保存在 `dist/mobile-local/preview-1.0.18/`。
- 依据终端画面进行启发式分段，无法恢复被截断的记录或保证自定义界面识别准确。未用实体手机、真实摄像头扫码、真实模型或生产签名升级进行验证。

## 上一版 1.0.17 验收记录

2026-12-19，上海时间。此次修复针对 Antigravity 的「电脑端运行中」和只读观察。

| 组件 | 版本 | 可用范围 |
| --- | --- | --- |
| Mac 宿主 | 1.0.17 | 本机已安装并重连，配对、设置与观察权限保持不变。未发布到公网。 |
| Android | 1.0.17（12） | 本地 QA 签名，仅在 Android 35 模拟器验收。没有可供分发的正式 APK。 |
| iOS | 1.0.17（18） | Release 模拟器构建通过，未上传 TestFlight。 |
| TestFlight | 1.0.16（17） | 15:22 通过 App Store Connect API 按应用标识查询构建及内部测试状态。最新构建为 VALID、expired=false、IN_BETA_TESTING，过期时间为 2027-03-18T07:20:28-07:00。未变更测试组。 |

现有客户端可在升级宿主后下拉刷新。每 5 秒自动刷新 Antigravity 前台列表及回到前台时刷新，需要 1.0.17 客户端。

### 来源与校验

基线为 `b510030f65e031c755fa16f95218e8403536e984`。构建包含未提交的工作区变更和此前已有的移动端修改。移动端、协议和宿主源码清单保存在本机 `dist/mobile-local/source-1.0.17.sha256`，清单 SHA-256 为 `997b6c1a125baed9ac4e5ac36edf548c5bfa2b8a751cb1a26605e96320b84722`。

- 本地宿主安装包 SHA-256 为 `76b7972edf81c1e38b5647315f8565e6be836abbe0682278742a7b5d4761dc1e`。
- Android 包名为 `xyz.dyyrjj.agentmobile`。从独立模拟器提取安装包并核对，旧包为 1.0.16（11），SHA-256 为 `11dfc07ce2409afcd1af33eb593971f2d9a0bbc95402ee1430ea3bd3443d0ece`。新旧包均使用原有本地 QA 证书，证书 SHA-256 为 `ce552ce0959d2b1667933ddce0c26597bb0a37229fd9b9431c1cb30b1642db45`。正式签名与正式 APK 基线未核实。
- Android 1.0.17（12）QA APK 为 65,886,353 字节，含 arm64-v8a 与 x86_64，SHA-256 为 `4f6900ee1cdacd2bd38c00b43875482cbb5616194193787a630af1f915058eb1`。APK 和校验文件仅保存在 `dist/mobile-local/qa-only/`。通过临时私网接口限制为本机访问，在 Android 模拟器 Chrome 加载页面、解码二维码并按该地址重新下载，字节数和 SHA-256 一致。临时站已关闭。常驻页仅本机可访问，未提供 QA 包。
- iOS 应用标识为 `xin.dwy520ryj.agentmobile`。客服入口为“添加客服，申请加入 TestFlight”。

### 验收结果

- 本机复核截图的 7 个完全空闲会话均回到历史列表。另一个执行中的会话匹配到唯一的本地 Orca 窗口。真实终端仅检查元数据。
- 使用合成会话验证。iOS 模拟器通过 XCTest，Android 模拟器通过应用界面测试。两个执行中的会话转为空闲后，运行数从 2 降到 0，历史数从 1 增至 3。只有 RUNNING 记录、没有对应持锁进程的会话始终留在历史里。iOS 还验证了恢复执行、观察切换和空闲后终止观察。
- Android 模拟器通过手动配对、相机和通知权限弹窗、Home 与硬件返回、键盘输入和回显、只读终端纵向滚动及左右切换、断线隐藏画面及重连原窗口、Agent 切换和模型路由页面检查。只读期间未发出输入、新建或调整尺寸请求。未验证实体手机、真实相机扫码、真实模型调用及正式包升级。
- TypeScript 检查、37 项 Bun 测试（337 个断言）、浏览器和宿主安装冒烟测试通过。
