# 本地移动端安装

本页只在 Mac 的指定私有网络接口上提供 APK 与客服二维码。不要代理到公网，也不要开放 `am open` 的管理端口。
手机必须与 Mac 在同一个可以互访的 Wi‑Fi。访客网络或公司网络可能阻止设备彼此访问。
网络变化且新的局域网尚未确认时，可用 `AM_DOWNLOAD_BIND=127.0.0.1` 仅在 Mac 打开客服页；此时不展示手机直下的 Android 下载二维码。
宿主本机控制台的「设备绑定」页会同时显示此下载页的局域网地址，配对二维码和移动端安装入口可从同一页面找到。

## Android

从仓库根目录按锁文件安装依赖，准备 JDK 21 与 Android SDK，然后运行：

```sh
bun install --frozen-lockfile
(cd apps/mobile && CI=1 bunx expo prebuild --platform android --no-install)
(cd apps/mobile/android && ./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a,x86_64)
```

生成的 Expo 模板 APK 仍可能使用默认调试签名，不是可分发的正式包。由维护人通过已有并获授权的签名配置签名。
用 Android SDK 的 `apksigner verify --print-certs` 核对证书，确认包名 `xyz.dyyrjj.agentmobile`、版本号、构建号与架构。
只在 Android 上实际装好、验收通过后，用 `scripts/stage-mobile-android.sh /absolute/path/to/verified.apk` 检查包版本和签名并生成 SHA-256。
运行时设置 `AM_ANDROID_CERT_SHA256`（经批准的签名证书指纹）和 `AM_ANDROID_BUILD_TOOLS`（SDK build-tools 路径）。不得拿测试签名覆盖不同签名安装。
默认中继受原有端到端配对认证保护。Android 1.0.22 起放开局域网私网 IPv4（`10.x / 172.16-31.x / 192.168.x`）与默认中继，仍拦截公网明文中继；自建公网中继请使用 HTTPS/WSS。
系统会话通知是本地通知，须允许系统通知；它不是后台远程推送。

## 启动

```sh
AM_DOWNLOAD_BIND="$(ipconfig getifaddr en0)" \
AM_SUPPORT_QR="$HOME/orca/account_info/.private/wechat.jpg" \
AM_IOS_VERIFIED_BUILD='已确认有效的版本 (构建号)' \
bun packages/host/scripts/serve-mobile-downloads.ts
```

如果没有核实 TestFlight 构建，省略 `AM_IOS_VERIFIED_BUILD`，网站不会声称有可用新构建。
按终端提示打开本地站，连接同一 Wi‑Fi 的手机扫码下载，再比对下载 APK 的校验值。
iOS 仅提示添加客服、申请加入 TestFlight；不发自动邀约或 IPA。
