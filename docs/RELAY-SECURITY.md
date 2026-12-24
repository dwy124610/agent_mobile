# 中继上线前安全基线

当前公网实例为 `https://121.41.12.23:8790` 和 `wss://121.41.12.23:8790`。生产环境已使用 IP SAN 证书、低权限 systemd 用户、原生 TLS 直连和 Apple App Store Server API。服务器的 `AM_APPLE_APP_ID` 必须填写 App Store Connect App ID `6848520626`，订阅 Apple ID `6850144446` 只用于 App Store Connect 商品资源。

## 已加入代码

- HTTP 接口拒绝跨站 `Origin`，只接受同主机请求或 `AM_RELAY_ALLOWED_ORIGINS` 中的精确来源，移除了 `Access-Control-Allow-Origin: *`。
- `/pair/claim` 默认每个来源每分钟最多 12 次，待处理配对默认每个房间最多 4 个，超出返回 `429` 并带 `Retry-After`。
- WebSocket 握手默认每个来源每分钟最多 120 次，每个来源最多 64 条并发连接。
- 房间数默认上限 4096，WebSocket 文本帧再次检查字节长度，避免大 JSON 在解析前消耗内存。
- 静态站点增加 `Content-Security-Policy`、`Referrer-Policy`、`Cross-Origin-Resource-Policy` 和下载附件标记。
- systemd 部署改为只监听 `127.0.0.1`。公网流量必须经过 Caddy 或 Nginx 的 TLS 入口，不能直接开放 Bun 端口。

可按部署规模调整这些环境变量。

```sh
AM_RELAY_ALLOWED_ORIGINS=https://relay.example.com
AM_RELAY_TRUST_PROXY=1
AM_RELAY_MAX_ROOMS=4096
AM_RELAY_MAX_SOCKETS_PER_CLIENT=64
AM_RELAY_PAIR_CLAIMS_PER_MINUTE=12
AM_RELAY_WS_HANDSHAKES_PER_MINUTE=120
AM_RELAY_MAX_PENDING_CLAIMS=4
AM_RELAY_ENTITLEMENTS_FILE=/etc/agent-mobile/entitlements.json
AM_RELAY_DEFAULT_PLAN=free
AM_RELAY_FREE_DEVICE_LIMIT=1
AM_RELAY_PAID_DEVICE_LIMIT=3
# Apple Server Notifications V2 should POST signedPayload to /v1/apple/notifications
# IP:port 直连时启用，证书 SAN 必须包含客户端访问的 IP
AM_RELAY_TLS_CERT=/etc/agent-mobile/relay-cert.pem
AM_RELAY_TLS_KEY=/etc/agent-mobile/relay-key.pem
```

只有在反向代理会覆盖 `X-Forwarded-For`、`X-Real-IP` 和 `X-Forwarded-Proto` 时才启用 `AM_RELAY_TRUST_PROXY=1`。Nginx 示例已补上这些头。局域网内嵌中继保持 `trustProxy=false`，因此不会信任客户端伪造的地址头。

## 设备数与会员状态

中继现在按 `hostId` 读取一个本地只读授权文件。免费计划保留 1 台已配对设备，`pro` 计划保留 3 台，流量本身不设用量上限。移动端和宿主端加入的设备都进入同一个授权列表，超过计划上限的设备会被中继拒绝或撤销。

授权文件示例。文件应由支付服务在服务器上原子替换，权限设为 `0640`，不要放进静态站点。

```json
{
  "<hostId>": {
    "plan": "pro",
    "expiresAt": "2027-01-21T00:00:00.000Z"
  }
}
```

文件损坏、记录缺失或 `expiresAt` 已过期时自动回落到免费计划。Apple 购买校验服务应在确认订阅有效后写入这个文件。客户端提交的价格、会员标志或设备数不会被中继信任。

如果不用域名，可以让 Bun 直接监听一个端口并启用 TLS。客户端地址写成 `https://IP:端口`，WebSocket 会使用 `wss://IP:端口`。证书必须包含该 IP 的 `subjectAltName`，自签证书不能直接用于正式移动端，端口也应在云安全组限制来源。没有 TLS 证书时只能把端口限制在局域网、Tailscale 或其他 VPN 内。

## 公网 IP + 端口部署

可以不使用域名。将 `packages/relay/deploy/relay.env.ip.example` 复制为服务器上的 `/etc/agent-mobile/relay.env`，把 `PUBLIC_IP`、证书路径和 Apple 配置替换为真实值，再启用 `agent-mobile-relay-ip.service`。客户端地址使用 `https://公网IP:端口`，WebSocket 会自动使用 `wss://公网IP:端口`。

证书必须是受系统信任的证书，并且 `subjectAltName` 必须包含公网 IP。自签证书无法直接用于正式 iOS/Android 客户端。没有证书时，端口只能暴露给局域网、Tailscale 或其他 VPN，不能用于公网用户。

上线前还需要完成以下检查。

1. 云安全组只放行选定的 TLS 端口，管理 SSH 使用单独的来源白名单。检查 `ss -lntp` 和防火墙规则，确认没有明文 8790 暴露。
3. 配对二维码、OTP、宿主私钥和支付凭据不写日志、不进 Git、不通过客服或下载页分发。日志只保留时间、结果、限流命中和匿名化设备标识。
4. 在生产代理前做限速、连接数和超时复测，并验证二次使用 OTP 返回 `INVALID_OTP`。代理配置变更后执行 `nginx -t` 或 `caddy validate`。
5. 购买和会员额度不能由移动端自报。服务端现在通过 Apple App Store Server API 查询交易，并用 Apple 根证书验证签名、产品 ID、Bundle ID、`appAccountToken`、撤销状态和到期时间，确认后才原子写入授权文件。App Store Server Notifications V2 的 `signedPayload` 应配置为 `https://公网IP:端口/v1/apple/notifications`，用于续订、退款和过期后的自动回收。
6. 试用只能由服务端按账户、设备和活动规则发放，并设置过期时间、总额度和并发上限。管理端充值必须二次认证、审计并支持撤销，不能把“余额”放进 QR 或 WebSocket 客户端消息里。

## 会员与购买后端的边界

当前仓库把 Apple 校验作为中继的受限接口 `/v1/apple/verify`，但只有配置完整的 Apple 私钥、根证书和授权文件路径后才会启用。未配置时接口返回 `APPLE_VERIFICATION_NOT_CONFIGURED`，不会发放会员。校验后的授权写入和中继设备限制共用同一个 `hostId`，移动端和 PC 端设备会计入同一上限。

App Store Connect 中已创建自动续期月订阅 `agentmobile.pro.monthly`，中国大陆价格为 ¥6.00，移动端已提供购买、恢复购买和订阅管理入口。购买时使用按 `hostId` 派生的 `appAccountToken`，服务端拒绝把合法交易重放到其他主机。产品价格仍以 App Store Connect 展示为准，各地区可能不同。

上线验收应保留 Apple 交易校验、退款/撤销、订阅过期、重复通知和断网重试的服务端证据。没有这些证据前，不应在 App Store 文案中承诺自动加入 TestFlight、永久额度或无限流量。
