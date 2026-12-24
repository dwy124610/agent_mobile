# 移动端本地验收记录

# 当前前端视觉与渲染性能优化状态（2026-12-25 07:48 +0800）

本轮对标 `yt-erp` 视觉、布局与动效契约（Cool Slate + Royal Cobalt，纯白统一画布 + 1px 细边微影卡片 + 清晰短距动效），全面升级了 PC 本机控制台、官网安装页、本地下载页与移动端全部页面，并完成了亚 10ms 交互渲染优化。构建源码已提交推送至 `origin/main`（`58324163e0dd698f2e71cbc8fd7d4f354fb4e57c`），iOS `1.0.25 (29)` 已完成签名归档、TestFlight 上传与 App Store Connect API 独立核验。

| 平台 | 当前状态 | 核验结果 |
| --- | --- | --- |
| PC 端（控制台 / 官网 / 本地下载页） | 已完成源码升级并重编 Bundle（`5832416`） | `bun run check`（`tsc --noEmit` + 77 项 Bun 测试 / 602 断言 + `build:host` + `build:relay`）与 `bun run test:browser` 全部通过；Playwright Chrome 实测关键交互（页签切换 p95 `0.3ms`、连接模式切换 `0.2ms`、主题切换 `0.1ms`、教程弹窗开合与切页 `4.9ms`、脚本搜索过滤 `0.2ms`、终端展开/收起 `0.0ms`、Agent 乐观切换 `0.0ms`）全部 `<10ms`，桌面 `1440px` 与移动 `390px` 截图视觉核验通过。 |
| iOS / TestFlight | **`1.0.25 (29)` · 已启用内部测试** | `xin.dwy520ryj.agentmobile`（arm64 Release），基于 `58324163e0dd698f2e71cbc8fd7d4f354fb4e57c` 归档至 `apps/mobile/ios/build/AgentMobile-1.0.25-b29.xcarchive`（`CFBundleShortVersionString=1.0.25`、`CFBundleVersion=29`，含 `AgentMobile.app.dSYM` 及 7 个框架 dSYM，`codesign --verify --deep --strict` 通过）。导出 IPA `apps/mobile/ios/build/export-1.0.25-b29/AgentMobile.ipa`（`20,207,614` 字节，SHA-256 `ac35c2447748d6938bb911ad8868056e5339e7ffbe8da6f4a8de5d93654d0711`，原有 `iOS Distribution` 证书 SHA-1 `A6C82AC93770BB2EF8735AB752BE130E26E29555`，团队 `UUH2XCRF4Y`，`testFlightInternalTestingOnly=true`）。2026-12-25 07:48:34 +0800 经 App Store Connect API（App ID `6848520626`）独立核实：`buildId=1779d6d5-4f9d-41c8-821a-2fdaf28fdb9a`，`uploadedDate=2026-12-24T15:46:23-08:00`，`expirationDate=2027-03-24T16:46:23-07:00`，`processingState=VALID`，`expired=false`，`internalBuildState=IN_BETA_TESTING`，`externalBuildState=NOT_APPLICABLE`，`autoNotifyEnabled=true`，已自动关联「内部测试组」（`hasAccessToAllBuilds=true`）。未变更测试组，未提交外部测试或 App Store 公开审核。 |
| Android 原生包 | **未构建包含本次 UI 升级的新 APK** | 既有 `dist/mobile-local/agent-mobile-1.0.25-22.apk`（SHA-256 `25d701be51db21df4c38f99638da2abda584dd62baf8c9c6518ead57ed84e0a0`，正式证书 `9d3d75d8a331033cd366b315e9a7e456d6a5642c0fc4f5935074edf9e35badf2`）构建于 2026-12-22，**不含 `5832416` 前端升级**，未将其复标为新版产物。待需要发 Android 包时再按 `apps/mobile/app.json` 递增 `versionCode` 重新签名构建与模拟器真入口验收。 |
| 本地下载页 | 当前未运行常驻服务（`:45981` 未监听） | 本轮仅发 iOS TestFlight，未启动或对外展示含旧 Android 包的本地下载页；启动时需显式使用 `AM_SUPPORT_QR`（不入库）并仅绑定私网接口，iOS 文案保持“添加客服，申请加入 TestFlight”。 |

- **验证边界**：`1.0.25 (29)` 已完成编译、原生签名、dSYM 生成、IPA 导出与 TestFlight 内部测试状态独立 API 核验；真机上的实际 UI 观感、手势/键盘滚动、配对重连、权限弹窗及真实 Apple IAP 订阅尚未在实体 iPhone 上人工复核。

源码基线为 `58324163e0dd698f2e71cbc8fd7d4f354fb4e57c`（`origin/main`）。

# 当前连接修复状态（2026-12-22 10:06 +0800）

本轮修复了旧会员配对资料仍使用明文官方中继地址导致重连失败的问题。移动端和宿主会把旧 `http://121.41.12.23:8790`、`ws://121.41.12.23:8790` 迁移到 `https://121.41.12.23:8790`。连接等待页上的“模型路由”按钮已移除。协议迁移、移动回归和全仓测试均通过。

| 项目 | 状态 |
| --- | --- |
| 本机宿主 | `agent-mobile-host@1.0.29` 已从本地 tarball 安装，原 hostId 和 1 台已配对设备保留，状态文件已迁移到 HTTPS，中继 `/health` 返回 200，`relayConnected=true`。 |
| Android | `1.0.25`（versionCode 22）Gradle Release 成功，使用现有正式证书签名。APK `dist/mobile-local/agent-mobile-1.0.25-22.apk`，SHA-256 `25d701be51db21df4c38f99638da2abda584dd62baf8c9c6518ead57ed84e0a0`，证书 SHA-256 `9d3d75d8a331033cd366b315e9a7e456d6a5642c0fc4f5935074edf9e35badf2`。已正常覆盖安装到 `emulator-5554` 和 `emulator-5562`，包元数据显示 versionCode 22。 |
| 模拟器连接验证 | 旧版先通过手动配对保存旧 HTTP 官方地址，升级到 versionCode 22 后 SecureStore 自动迁移，连接官方中继成功。冷启动后仍在线，宿主端确认 `online=1` 并收到 `session.listByAgent`。页面不再显示“模型路由”按钮。 |
| iOS / TestFlight | build 28 已归档、导出并上传，IPA SHA-256 `bfd0bf14870a4f0a020463396c48984e5fc19744e6d2a0bee28d5866b0773dbb`。App Store Connect API 独立核实 `1.0.25 (28)` 为 `VALID`、`expired=false`、`IN_BETA_TESTING`，Delivery UUID `be8d74e5-47c4-47d6-873f-040a8ece6281`。 |
| 本地下载页 | 已刷新到正式签名 Android `1.0.25（22）` 和已核实的 TestFlight `1.0.25（28）`。iOS 文案仍是“添加客服，申请加入 TestFlight”，没有上传 IPA 或客服二维码到仓库。 |

源码基线为 `c97380f24e2bf353e202808245dffd66cd45d571`，工作区包含本轮未提交修改。宿主 tarball SHA-256 为 `826cd12e72ad8866814739a3d3762112838a58cee899d6e2ef7d9242ac7247b0`。

# 当前发布状态（2026-12-21 19:28 +0800）

本次会员回调修正已重新构建并独立核验。工作区修改尚未提交。

| 平台 | 当前构建 | 核验结果 |
| --- | --- | --- |
| Android | 1.0.25（21） | 已按 `apps/mobile/app.json` 与 Expo 配置生成正式签名 APK `dist/mobile-local/agent-mobile-1.0.25-21.apk`。SHA-256 `b469ced6f5c8dea24c40d4130a3a4c47ca2a8e526765326cffd5e7b620df488a`，签名证书 SHA-256 `9d3d75d8a331033cd366b315e9a7e456d6a5642c0fc4f5935074edf9e35badf2`。已覆盖安装到 `emulator-5554`，包内版本 `1.0.25`、`versionCode=21`。Android 购买按钮按设计提示仅在 iOS App Store 版本启用。 |
| iOS | 1.0.25（27） | Archive `apps/mobile/ios/build/AgentMobile-1.0.25-b27.xcarchive`，`codesign --verify --deep --strict` 通过。导出 IPA `apps/mobile/ios/build/export-1.0.25-b27/AgentMobile.ipa`，SHA-256 `c8a5aad209b851ed9a782dd457783e09b11b6dbb66ee3579bc7cac838a82fe64`，使用原有 Distribution 团队 `UUH2XCRF4Y`。 |
| App Store Connect | build 27 | Delivery UUID `908bd365-2256-45b2-b5d5-1a6171237190`。经 API 独立核实 `processingState=VALID`、`expired=false`，并已关联 App Store 版本 `1.0`。应用状态仍为 `PREPARE_FOR_SUBMISSION`，未点击最终提交。 |
| 订阅 | `agentmobile.pro.monthly` | 中国大陆价格 ¥6/月，自动续期月订阅。订阅状态 `READY_TO_SUBMIT`。审核截图资源已上传并处理完成，尺寸 `1290×2796`，资源状态 `COMPLETE`。 |
| 公网中继 | `https://121.41.12.23:8790` | `AM_APPLE_APP_ID=6848520626` 已修正并重启生效。HTTPS `/health` 返回 200，IP 证书 SAN 含 `IP:121.41.12.23`，明文 HTTP/WS 无响应。免费计划 1 台设备，Pro 3 台设备，移动端与 PC 端按同一 `hostId` 计数。 |

本地安装页已切换到当前构建。`http://127.0.0.1:45981/` 与当前私网接口 `http://192.168.159.68:45981/` 均显示 Android `1.0.25（21）`、iOS TestFlight `1.0.25（27）`，并提供客服二维码。两个地址下载的 `agent-mobile-1.0.25-21.apk` 均与 `dist/mobile-local/agent-mobile-1.0.25-21.apk` 字节一致，SHA-256 为 `b469ced6f5c8dea24c40d4130a3a4c47ca2a8e526765326cffd5e7b620df488a`。旧的 `172.20.10.3` 地址已失效，未继续作为当前下载地址展示。

## 本轮购买回调修正

`MembershipCard` 已注册 `expo-iap 6.8.0` 的 `onPurchaseSuccess`。收到交易后会调用 `/v1/apple/verify`，服务端验签成功后完成交易并更新会员状态。交易 ID 有进行中和已完成去重，失败时仍可重试。真实 Apple 付款、恢复、退款和续订尚未在实体设备上完成，当前验证边界是编译、服务端单测和 UI 真入口展示。

## App Store Server Notifications V2

生产和沙盒 URL 均配置为 `https://121.41.12.23:8790/v1/apple/notifications`。沙盒 Request a Test Notification API 返回成功，生产接口目前返回 401，未将生产通知标记为已验证。服务器使用 App Store Connect App ID `6848520626`，而不是订阅 Apple ID `6850144446`。

## 上架阻塞项

App Store Connect 仍要求中国大陆分发提供安全评估，以及 AIGC 服务声明和备案信息。仓库没有臆造这些材料，需由维护人补齐或确认是否在目标地区分发。当前版本和订阅保持“准备提交”状态，未提交审核、未发布外部测试或公开版本。

# 1.0.25（20）/ iOS 1.0.25（26）· Apple 会员购买入口与服务端交易校验

核验时间为 2026-12-21（上海时间）。工作区源码基线为 `c97380f24e2bf353e202808245dffd66cd45d571`，本次改动尚未提交。移动端版本号已从 1.0.24（19）/25 递增到 1.0.25（20）/26。

| 平台 | 版本 | 核验结果 |
| --- | --- | --- |
| Android | 1.0.25（20） | **未生成可分发 APK**。按 `apps/mobile/app.json` 与 Expo 插件执行了 `expo prebuild --clean --no-install`，Gradle 构建因本机没有 Android SDK（`SDK location not found`）中止。没有把旧 APK 重命名为新版本，也没有更新 `dist/mobile-local/`。 |
| iOS | 1.0.25（26） | **未生成可提交 Archive**。Expo prebuild 和 CocoaPods 已接入 `ExpoIap 6.8.0`，模拟器 Release 构建在解析 OpenIAP Swift Package 时等待 GitHub 网络，未形成可安装构建。 |
| 公网中继 | `https://121.41.12.23:8790` | 已部署本次 `relay.js`，内置 TLS 直连，证书 SAN 已核验包含 `IP:121.41.12.23`，HTTP 明文请求不再提供响应。systemd 已改为低权限 `agent-mobile-relay` 用户，Apple 交易校验与 Server Notifications V2 接口已启用。 |
| TestFlight | 1.0.24（25） | 继续沿用之前独立核实的 `VALID`、未过期、内部测试构建。它不包含本次会员购买入口，不能标记为本次改动的可用版本，也未上传或提交新构建。 |

### 本次移动端改动

- 设置页加入 Apple 自动续期月订阅入口、恢复购买和订阅管理链接。产品 ID 为 `agentmobile.pro.monthly`。
- 购买请求用当前 `hostId` 派生 `appAccountToken`，服务端只接受与主机匹配的 Apple 交易。
- Android 设备数继续由服务端统一限制，免费 1 台，Pro 3 台。Android 尚未接入 Google Play 商品，当前购买按钮明确提示 iOS App Store 版本。

### 构建与验证边界

- `bun run check` 通过，77 项测试、585 个断言，宿主与中继 Bundle 均成功生成。
- Android 生产签名基线仍为证书 `9d3d75d8a331033cd366b315e9a7e456d6a5642c0fc4f5935074edf9e35badf2`，本次没有新 APK，因此没有新的 SHA-256。
- 未在实体设备上验证 StoreKit 真购买、恢复购买、退款或续订回调。服务端未配置真实 Apple `.p8`、根证书和中继公网 IP，因此没有声称会员已可实际收款或已上架。

## 1.0.28（宿主）/ 1.0.24（移动端）· 修复 AGY 摘要库与锁检测瞬时失效

核验时间为 2026-12-21 16:35 +0800。移动端沿用 `03a7d90`（`1.0.24`，无代码改动）；宿主 `1.0.28` 修复 `conversation_summaries.db`（WAL 模式并发写入）只读打开偶发 `SQLITE_CANTOPEN` 与 `lsof`/`ps` 瞬时失败导致的 AGY「电脑端运行中」归零。

| 平台 | 版本 | 核验结果 |
| --- | --- | --- |
| Mac 宿主 | 1.0.28 | 已通过 `bun run release:stage`（`tsc --noEmit`、71 项 Bun 测试 / 569 断言、Chrome 回归与隔离安装冒烟全部通过）生成 `dist/release/releases/agent-mobile-host-1.0.28.tgz`（`198,390` 字节，SHA-256 `6d9c1b94faef5a9af281345fc9bb6afcb1a5854a856630b8c1eecda54161889f`，shasum `4d9a99ff6fb719016eca655d8864f195a9baf926`，integrity `sha512-ciFhaiW0hEKWy7SvdWZymNQE0dYZp7rKma0bjQWn8pz7e/2iw5tgDZR8bc/cSS9fBBZ0NmWcLioH6R5X7l2K8w==`）。本机全局 `am` 已升级至 `1.0.28` 并由 `launchd`（`xin.dwy520ryj.agentmobile.local`，PID `1585`/`1586`）重连，`dist/host.js` SHA-256 `1c45008055fa16c595a9cb960c607624cd65191fa2f772f92f5e92e9036b11ff` 一致；用户已于手机端下拉刷新确认正常。公共 npm 发布待完成本次 2FA 浏览器确认（确认前 `latest` 仍为 `1.0.27`）。 |
| Android | 1.0.24（19） | 沿用 `03a7d90` 正式签名 APK `dist/mobile-local/agent-mobile-1.0.24-19.apk`（`65,976,465` B，SHA-256 `dba551d86f1a4c9aaa0dd76caf68f82bd4e250d89107786497d2a35e36fc0252`，证书 `9d3d75d8a331033cd366b315e9a7e456d6a5642c0fc4f5935074edf9e35badf2`）；局域网下载页已切至当前 `en0` IP `http://172.20.10.3:45981/`。 |
| iOS / TestFlight | 1.0.24（25） | 沿用 `03a7d90` 构建，2026-12-21 13:26 经 App Store Connect API 独立核实 `VALID`、`expired=false`、`IN_BETA_TESTING`（`buildId=f1cae3e5-bd2d-4ae2-8b10-ef309900db8b`，过期 `2027-03-20T03:46:20-07:00`，关联「内部测试组」）。本地下载页已显示 `TestFlight 1.0.24 (25) · 已启用内部测试` + 客服二维码。 |

- **变更与验证**：`packages/host/src/agents.ts` 对 `scanAgyFromSummariesDb` 增加最多 3 次异步退避重试（全部失败打印错误码告警），并对 `readLockHolders` / `listAgyLockHolders` 与 `listProcessesAsync` 增加瞬时失败重试；`packages/host/src/agySessions.test.ts` 新增 `SQLITE_CANTOPEN` 重试单测。20 轮并发压测中曾观测到 1 次 `180ms` 窗口内持续 `SQLITE_CANTOPEN`（随后下一轮自动恢复为 10 条活跃）。

## 1.0.24 · 全部 Agent 默认视图、桌面状态修正与宿主 1.0.27 整数时间戳修复

核验时间为 2026-12-21 13:31 +0800。移动端构建源码为 `03a7d90b3024f0585efd5053a2c9e881b3c8967e`（此后 `apps/mobile/` 与 `packages/protocol/` 无代码改动）；宿主 `1.0.27` 在 `03a7d90` 基础上包含当前工作区的 `observedAt` / `eventId` 取整修复。

| 平台 | 版本 | 核验结果 |
| --- | --- | --- |
| Mac 宿主 | 1.0.27 | 已通过 `bun run release:stage`（`tsc --noEmit`、70 项 Bun 测试 / 566 断言、Chrome 回归与隔离安装冒烟全部通过）生成 `dist/release/releases/agent-mobile-host-1.0.27.tgz`（`198,004` 字节，SHA-256 `7def5323e0e3b40889eb3b152923cc53e02566396379d5a2df3128b6e6d62e84`，shasum `40f932dd0918db3bedc0f222563cc3eae2b88675`）。**已正式发布至公共 npm registry**（`2026-12-21T05:46:01.772Z` 生效，`dist-tags.latest=1.0.27`，`dist.integrity=sha512-gU1bWVxtamZc+p2nK0sDm7TSiTNSNKfO3Yb6VEGK0z2fw4Cn5tFIUSUAXrNBsGFp97N1ym3taKNltTnfTzdpxQ==`，与本地 tarball 完全一致）。本机全局 `am` 已升级至 `1.0.27` 并由 `launchd`（`xin.dwy520ryj.agentmobile.local`，PID `47416`/`47419`）重连，实测 `dist/host.js` SHA-256 `c256f264c7bce7c28db2bbea17894f0b1ad4492b8469e0d2afd5c89c2c57a33f` 与打包产物一致，`relayConnected=true`，原 `hostId`（`BcXw5wtfJxFdel85mYKPGu-QCrFq`）与已配对 iPhone 完整保留。 |
| 公网中继 | 1.0.25（未变更） | `http://121.41.12.23:8790/health` 返回 `{"ok":true,"service":"agent-mobile-relay"}`；本次重新构建的 `packages/relay/dist/relay.js` SHA-256 仍为 `95cd088bc140e021358867f5917fe865d7ffd8e56c9a9dea610691d286a9f7ff`（与 1.0.25 相同）。本轮未向公网服务器上传 `agent-mobile-host-1.0.27.tgz` 离线包。 |
| Android | 1.0.24（19） | `xyz.dyyrjj.agentmobile`，arm64-v8a 与 x86_64。沿用 `03a7d90` 源码于 2026-12-20 19:18 签名上架的 `dist/mobile-local/agent-mobile-1.0.24-19.apk`（`65,976,465` 字节，SHA-256 `dba551d86f1a4c9aaa0dd76caf68f82bd4e250d89107786497d2a35e36fc0252`），已批准正式签名证书 SHA-256 `9d3d75d8a331033cd366b315e9a7e456d6a5642c0fc4f5935074edf9e35badf2`。因 `apps/mobile/` 自 `03a7d90` 后无改动，未无故递增 `versionCode` 重打。 |
| iOS | 1.0.24（25） | `xin.dwy520ryj.agentmobile`，arm64 Release 归档（`apps/mobile/ios/build/AgentMobile-1.0.24-b25.xcarchive`，2026-12-20 17:44:12 +0800 创建），`codesign --verify --deep --strict` 通过；`dSYMs/` 含 `AgentMobile.app.dSYM` 及 7 个框架 dSYM。 |
| TestFlight | 1.0.24（25） | 2026-12-21 13:26:53 +0800 经 App Store Connect API（App ID `6848520626`）独立核实：`buildId=f1cae3e5-bd2d-4ae2-8b10-ef309900db8b`，上传时间 `2026-12-20T02:46:20-08:00`，`processingState=VALID`，`expired=false`，`internalBuildState=IN_BETA_TESTING`，`externalBuildState=READY_FOR_BETA_SUBMISSION`，过期时间 `2027-03-20T03:46:20-07:00`，已关联现有「内部测试组」（`hasAccessToAllBuilds=true`）。因移动端无新代码改动且 `autoNotifyEnabled=true`，未重复上传构建 26；未变更测试组或提交外部测试/公开发布。 |

### 功能验证与限制

- **AGY 会话丢失根因与回归验证**：旧版宿主 `1.0.26` 返回的 AGY `agentActivity.observedAt` 含小数（如 `1797830570201.952`），移动端 `historicalSessionEntrySchema` 要求整数而静默丢弃全部活跃 AGY 会话（实测 10 条丢 10 条）。升级至 `1.0.27` 逻辑后，复测 `claude`（active=1）、`codex`（active=5）、`agy`（active=10）、`opencode`、`grok` 全部 `dropped=0`（注：过程中曾观测到 1 次 `agy` 瞬时返回 `active=0 / 232ms`，随后连续 4 次均返回 `active=10 / 83–167ms`）。
- **Android `1.0.24（19）` 设备与下载页验证**：
  - `emulator-5554` 已安装 `base.apk` 的 SHA-256 为 `dba551d86f1a4c9aaa0dd76caf68f82bd4e250d89107786497d2a35e36fc0252`，与上架 APK 逐字节一致。
  - 原有 `dist/mobile-local/preview-1.0.24/` 留存 2026-12-20 验收截图（含 `01-all-agents-home.png`–`09-resumed-online.png`）；**本轮未在设备上重跑**全套真入口交互清单（配对重连、相机/通知权限、Home/返回、键盘滚动、只读观察滑切、模型路由），也未在实体 iPhone / Android 真机上复核升级后 AGY 会话展示（需用户在已配对手机上实际下拉刷新确认）。
- **常驻本地下载页刷新与跨设备核验**：已将 `launchctl` 下两个常驻任务从旧版 `1.0.22 (23)` / 过期 IP `192.168.234.68` 更新为 `AM_IOS_VERIFIED_BUILD='1.0.24 (25)'` 与当前 Wi‑Fi IP `192.168.0.102`：
  - `http://127.0.0.1:45981/`（`xin.dwy520ryj.agentmobile.local-downloads`，PID `48434`）与 `http://192.168.0.102:45981/`（`xin.dwy520ryj.agentmobile.lan-downloads`，PID `48436`）均返回 200，显示 `1.0.24（19）· 本地侧载` 与 `TestFlight 1.0.24 (25) · 已启用内部测试` 及微信客服二维码（「添加客服，申请加入 TestFlight」），不含 `.ipa` 或邀约链接。
  - 本机 Chrome 解码 `/android/qr.svg` 得 `http://192.168.0.102:45981/android/agent-mobile-1.0.24-19.apk`，拉取 `65,976,465` 字节并核对 SHA-256 与 `.sha256` 端点均一致；截图已存至 `dist/mobile-local/preview-1.0.24/lan-download-page-1.0.24.png`。
  - 独立设备 `emulator-5554` 经局域网 `192.168.0.102:45981` 拉取 `/android/agent-mobile-1.0.24-19.apk`，SHA-256 为 `dba551d86f1a4c9aaa0dd76caf68f82bd4e250d89107786497d2a35e36fc0252`，完全一致。

## 1.0.23 · 修复移动端额度「近 30 天」查询超时、旧宿主兼容与每日用量柱图渲染

核验时间为 2026-12-20 16:56 +0800。构建源码为 `3902ac86244e44fe1ffe33f4d4c75a3dced5e0e6`。

| 平台 | 版本 | 核验结果 |
| --- | --- | --- |
| Mac 宿主与公网中继 | 1.0.25 | 公网服务器 `http://121.41.12.23:8790` 已部署 `agent-mobile-host-1.0.25.tgz`（`197.0 kB`，SHA-256 `9a0786e667ec1330754498804c76dfa83a8050aa21367e0fb26ddda0c03d6ae5`）、静态安装页与新版 `relay.js`（SHA-256 `95cd088bc140e021358867f5917fe865d7ffd8e56c9a9dea610691d286a9f7ff`）；`/health` 返回 200（`ok=true`）、`/api/status` 返回 404，公网 URL 隔离安装冒烟与 `bun run test:public`（55 个断言，QR 到加密 `host.ready` 958 ms）均通过。本机全局 `am` 已平滑升级至 `1.0.25` 并重连，原 `hostId` 与已配对 iPhone 完整保留。未发布至公共 npm registry。 |
| Android | 1.0.23（18） | `xyz.dyyrjj.agentmobile`，arm64-v8a 与 x86_64。由 `apps/mobile/app.json` 与 `withAndroidTransport.cjs` 经 `expo prebuild --clean` 重建，沿用已批准正式签名证书（SHA-256 `9d3d75d8a331033cd366b315e9a7e456d6a5642c0fc4f5935074edf9e35badf2`）签名，通过 `scripts/stage-mobile-android.sh` 上架至 `dist/mobile-local/agent-mobile-1.0.23-18.apk`。 |
| iOS | 1.0.23（24） | `xin.dwy520ryj.agentmobile`，arm64 Release 归档（`AgentMobile-1.0.23-b24.xcarchive`）及 `codesign --verify --deep --strict` 通过，已于 2026-12-20 15:45:47 +0800 上传至 App Store Connect（`** EXPORT SUCCEEDED **`）。应用自身 dSYM 已归档；Apple 提示 `ExpoCameraBarcodeScanning`、`React`、`ReactNativeDependencies`、`hermesvm` 四个预编译框架缺少 dSYM。 |
| TestFlight | 1.0.23（24） | 2026-12-20 15:49:33 +0800 经 App Store Connect API（App ID `6848520626`）独立核实构建有效（`VALID`）、未过期（`expired=false`）且处于内部测试（`IN_BETA_TESTING`），构建 ID `53c6b253-7e18-4e68-ab85-c5a4738a86d6`，过期时间 `2027-03-20T00:46:40-07:00`。现有「内部测试组」（`hasAccessToAllBuilds=true`）已自动关联 24；未调整测试组或成员，未提交外部测试或公开发布。 |

### 功能验证

- **根因与性能实测**：
  - 移动端 `callRpc` 此前漏将 `usage.query` 列入 90 秒超时白名单，默认仅 12 秒即超时失败；现已纳入 90 秒超时，规范化查询参数与缓存键，并在遇到旧版宿主（`UNKNOWN_METHOD`）时对标准周期（`today`/`7d`/`30d`）自动回退 `usage.getAnalytics`，同时监听 `hostEpoch` 以在重连后自动恢复查询。
  - 宿主端 `packages/host/src/usage.ts` 改为 256 KiB 原始字节分块扫描与按需预过滤（跳过无关大行的 UTF-8 解码与 `JSON.parse`），`queryUsage` 按周期设置 `mtimeMs` 截止边界；本机实测 1.05 GB / 199 个 Claude+Codex 日志文件冷查询 `30d` 由 **5,072–7,236 ms 降至 461 ms**（提速 11–15 倍，统计结果逐项一致：28,400 轮 / 30 根柱）。
  - 移动端 `QuotaAccountsScreen` 修复横向 `FlatList` 缺失显式高度及 `flexDirection: 'row'` 冲突导致的柱图空白，并为 `30d` 增加固定列宽与自动滚动至最近日期。
  - TypeScript、65 项 Bun 测试（518 个断言，含 `usageQuery.test.ts` 与 30 天跨块 CRLF 单测）、浏览器回归、公网安装冒烟与 `bun run test:public` 全部通过。
- **Android 1.0.23（18）正式签名包真入口实测（320 × 640 Android 35 模拟器，同签名覆盖升级）**：
  - 从 `1.0.22（17）` 覆盖安装至 `1.0.23（18）` 成功，提取已安装 `base.apk`（`65,968,273` 字节）与签名产物逐字节一致。
  - 接入隔离 30 天合成宿主（含跨 256 KiB 分块 CRLF 行与 24 天前至今日的 Claude/Codex 数据），实测手动配对上线、进入「额度」页加载「近 7 天」（`1.03M` / `76.8%` / `$1.53` / `3` 轮）、切换「近 30 天」（`3.64M` / `76.2%` / `$5.6` / `7` 轮）、横向「每日用量」柱图正常渲染并自动定位至最新日期（`12-15`–`12-20`）、项目排行与模型排行完整展示、点按 `12-19` 柱下钻当日明细（`330.0K` / `71%` / `$0.64` / `1` 轮）、Home 退后台回前台自动重连保留查询状态及硬件返回键。
- **未在设备上核验项**：实体 iPhone / Android 真机、真实摄像头扫码、相机/通知首次授权弹窗（本轮为同签名覆盖升级与额度专项实测）、带真实 Orca 窗口的只读观察滑切及 iOS 模拟器交互触控（受当前 Xcode Device Hub 接管输入限制，同源码 iOS Release 归档及 TestFlight 内部测试已独立核验通过）。

### 安装包与下载页验证

- 正式签名 APK 位于 `dist/mobile-local/agent-mobile-1.0.23-18.apk`（含 `.sha256`），共 `65,968,273` 字节，SHA-256 为 `78c8acb278cbc0a0b1ba2a55cdfb4a9342930b0b6004c139e5c81b47d5266d35`，正式签名证书 SHA-256 为 `9d3d75d8a331033cd366b315e9a7e456d6a5642c0fc4f5935074edf9e35badf2`。
- 验收截图保存在 `dist/mobile-local/preview-1.0.23/`。
- 常驻本地安装页已刷新至 `1.0.23（18）· 本地侧载` 与 `TestFlight 1.0.23 (24) · 已启用内部测试`：`http://192.168.234.68:45981/` 与 `http://127.0.0.1:45981/` 均返回 200，经局域网拉取 `/android/agent-mobile-1.0.23-18.apk` 核验 SHA-256 与上架文件完全一致。

## 1.0.22 · 默认配对页、三模式中继（官方/自定义/局域网）、Android 局域网与三态提醒定位

核验时间为 2026-12-20 11:09 +0800。Git 基线为 `1af1fbbddcafc70c0433b2031c708763c90d6fa1`（含本次未提交改动），源码清单 `dist/mobile-local/source-1.0.22.sha256`（131 项）SHA-256 为 `cb874c4eb182f97343f2fe2594cb264c1fb3864a97eeb59666baa05a4ac2f618`。

| 平台 | 版本 | 核验结果 |
| --- | --- | --- |
| Mac 宿主 | 1.0.22 | 已正式发布至公共 npm registry：`agent-mobile-host@1.0.22`（`195,571` 字节，SHA-256 `996d250d19a435912c04223eff40d5c6c49de01a5fe6e3bcc90e33cdf3b03599`，npm shasum `76234574d806129bea244a47e70dc3172db3a9d3`）。本机已通过 `npm install -g agent-mobile-host@1.0.22` 升级并平滑重连，原有 `hostId`、已配对 iPhone、Agent 配置与中继连接均完整保留。 |
| Android | 1.0.22（17） | `xyz.dyyrjj.agentmobile`，arm64-v8a 与 x86_64。由 `apps/mobile/app.json` 与 `withAndroidTransport.cjs` 通过 `expo prebuild --clean` 重建，经维护人明确批准新建的正式签名证书（`~/.config/agent-mobile-signing/release.p12`，权限 `0600`，不入库；证书 SHA-256 `9d3d75d8a331033cd366b315e9a7e456d6a5642c0fc4f5935074edf9e35badf2`）签名，已通过 `scripts/stage-mobile-android.sh` 上架至 `dist/mobile-local/agent-mobile-1.0.22-17.apk`。 |
| iOS | 1.0.22（23） | `xin.dwy520ryj.agentmobile`，arm64 Release 归档（`AgentMobile-1.0.22-b23.xcarchive`）及签名检查通过，已于 2026-12-20 10:26:29 +0800 上传至 App Store Connect。应用自身 `AgentMobile.app.dSYM` 已归档；Apple 提示 `ExpoCameraBarcodeScanning`、`React`、`ReactNativeDependencies`、`hermesvm` 四个预编译框架缺少 dSYM。 |
| TestFlight | 1.0.22（23） | 2026-12-20 10:29:00 +0800 经 App Store Connect API（App ID `6848520626`）独立核实构建有效（`VALID`）、未过期（`expired=false`）且处于内部测试（`IN_BETA_TESTING`），构建 ID `195f9a9d-b8d7-41ee-b938-9c83e4d4cffb`，过期时间 `2027-03-19T19:27:28-07:00`。现有「内部测试组」（`hasAccessToAllBuilds=true`）已自动关联 23；未调整测试组或成员，未提交外部测试或公开发布。 |

### 功能验证

- **宿主、协议与控制台**：Chrome 回归验证 `am start` 默认进入「设备绑定」页并自动展示一次性配对二维码；验证「官方中继 / 自定义中继 / 局域网」三模式切换、自定义中继 `/health` 测活、三标签交互式教程弹窗、脚本工作台增删改跑停、`Agent 配置` 开关及 375px 响应式无横向溢出。新增 `session.statusChanged` 可选 `exitCode` 与 Claude/AGY `waiting` 状态确定性 `eventId`。TypeScript、60 项 Bun 测试（499 个断言）、浏览器回归及隔离 npm 安装冒烟全部通过；已通过公共 npm 安装并验证本机 `127.0.0.1:45880` 控制台与守护进程在线。
- **Android 1.0.22（17）正式签名包真入口实测（320 × 640 Android 35 模拟器，净安装）**：
  - **三模式与局域网配对**：使用隔离合成宿主启动内嵌局域网中继（`ws://172.20.10.3:48794`），Android 正式签名包实测完成相机运行时授权弹窗（`While using the app`）、局域网配对上线、Home 退后台回前台自动重连、硬件返回键、Shell 终端软键盘输入与滚动、通知运行时授权弹窗（`Allow`）及 Agent 启动方式与模型配置展开。
  - **已完成 / 待用户审核 / 异常三态提醒与快速定位**：在合成宿主中依次触发 `待用户审核`（`waiting_input` hook）、`已完成`（回合结束）及 `异常`（退出码 `7` 非零崩溃），实测验证三色差异化顶部浮层提醒（琥珀「待审核·去处理」/ 翠绿「已完成·去查看」/ 警示红「异常·去定位」）、顶部状态速览胶囊条、底部「会话」Tab 紧急角标、优先级排序与每行左侧 4px 彩色状态条，点击顶部 `异常` 胶囊一键直达异常退出任务终端现场，「设置 → 通知」历史列表完整保留三条分色提醒与「定位」入口。
- **iOS 1.0.22（23）模拟器与归档实测（iOS 26.5）**：包含三态提醒与视觉标志的 Release 模拟器构建重装冷启动成功，渲染及截图核对正常；同源码 Release 真机归档与 TestFlight 内部测试核验通过。受当前 Xcode Device Hub 接管模拟器触控输入影响，未在 iOS 模拟器完成交互式触控点击；状态提醒与路由核心逻辑已由单测、Android 实测与 E2E 覆盖。
- **未在设备上核验项**：实体 iPhone / Android 真机、真实摄像头扫码、Android 端带真实 Orca 窗口的只读观察左右滑切（本次合成测试会话未绑定真实桌面进程，只读观察逻辑由 7 项 `desktopObservation.test.ts` 与浏览器回归覆盖）及 iOS 模拟器交互触控。

### 安装包与下载页验证

- 正式签名 APK 位于 `dist/mobile-local/agent-mobile-1.0.22-17.apk`（含 `.sha256`），共 `65,964,177` 字节，SHA-256 为 `a74cca248c606bec4f839d08cf1cddc776899888cf21d33835164eab1dd0bd65`，正式签名证书 SHA-256 为 `9d3d75d8a331033cd366b315e9a7e456d6a5642c0fc4f5935074edf9e35badf2`（与先前 `qa-only/` 下本机调试证书 `ce552ce0...` 不同；曾安装过 QA 包的设备需先卸载旧 QA 包后再安装本正式包，后续版本沿用此正式证书即可平滑覆盖升级）。模拟器净安装后提取 `base.apk` 校验哈希逐字节一致。
- 验收截图保存在 `dist/mobile-local/preview-1.0.22/`（含局域网下载页截图 `lan-download-page-1.0.22.png`）。
- 常驻本地安装页已刷新上线并完成跨设备核验：`http://192.168.234.68:45981/`（当前 Wi‑Fi 局域网接口）与 `http://127.0.0.1:45981/`（本机回环）均提供已验签的 `1.0.22（17）· 本地侧载` Android APK 与 `TestFlight 1.0.22 (23) · 已启用内部测试` + 微信客服二维码「添加客服，申请加入 TestFlight」。已由独立 Chrome 解码局域网 Android 二维码并下载比对，同时由独立 Android 模拟器设备经局域网实际拉取 APK，字节数（`65,964,177`）与 SHA-256 完全一致。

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
