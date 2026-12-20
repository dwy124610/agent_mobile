import {
  DEFAULT_RELAY_DOMAIN, classifyRelayEndpoint, createPairProof, decryptEnvelope, deriveSessionKey, envelopeSchema,
  generateX25519KeyPair, isLanIPv4, isLoopbackHost, normalizeRelayEndpoints, parsePairingUri, randomId,
  relayClaimTokenFromSecret, welcomePayloadSchema, type RandomBytesFn,
} from '@agent-mobile/protocol';

const failures = new Map([
  ['HOST_OFFLINE', '电脑不在线，请启动宿主后重试'],
  ['INVALID_OTP', '配对码已失效，请在电脑上重新生成'],
  ['PAIR_REJECTED_OR_TIMEOUT', '验证超时，请重新生成配对码'],
  ['TOO_MANY_DEVICES', '已达设备上限，请先解绑一台设备'],
]);

/** Allows TLS, loopback, private LAN IPv4 (RFC1918 / link-local), and the default official relay. Refuses arbitrary public cleartext. */
export function assertMobileRelayTransport(endpoint: ReturnType<typeof normalizeRelayEndpoints>, platform: string) {
  if (platform !== 'android') return;
  const dest = new URL(endpoint.httpBase);
  const legacy = new URL(DEFAULT_RELAY_DOMAIN);
  const allowedCleartext =
    isLoopbackHost(dest.hostname) ||
    isLanIPv4(dest.hostname) ||
    (legacy.protocol === 'http:' && dest.hostname === legacy.hostname);
  if (dest.protocol === 'http:' && !allowedCleartext) {
    throw new Error('Android 不支持公网明文中继，请使用官方中继、HTTPS/WSS 自建中继或局域网私网地址');
  }
}

export function readPairingCode(input: string) {
  try {
    const payload = parsePairingUri(input);
    const endpoint = normalizeRelayEndpoints(payload.relay);
    if (!/^[\w-]{43}$/.test(payload.pub)) throw new Error();
    return { payload, endpoint };
  } catch {
    throw new Error('配对码无效，请扫描电脑上的配对码');
  }
}

// Overlap the TLS handshake with the claim. The socket stays idle until the
// welcome is verified and the profile has been saved on the phone.
export function preparePairingSocket(input: string): WebSocket | undefined {
  const { payload, endpoint } = readPairingCode(input);
  try {
    const socket = new WebSocket(endpoint.wsBase + '/ws/mobile/' + payload.hostId);
    socket.onerror = () => {}; // A failed handshake is retried after the claim.
    return socket;
  } catch {
    return undefined;
  }
}

export function openMobileSocket(url: string, prepared?: WebSocket) {
  if (prepared?.url === url &&
      (prepared.readyState === WebSocket.CONNECTING || prepared.readyState === WebSocket.OPEN)) {
    return prepared;
  }
  return new WebSocket(url);
}

export function authenticateMobileSocket(
  socket: WebSocket,
  profile: { mobileId: string; relayAccessToken: string },
  isCurrent: () => boolean = () => true,
) {
  const authenticate = () => {
    if (!isCurrent() || socket.readyState !== WebSocket.OPEN) return;
    socket.onopen = null;
    try {
      socket.send(JSON.stringify({
        type: 'mobile.auth', mobileId: profile.mobileId, accessToken: profile.relayAccessToken,
      }));
    } catch {
      try { socket.close(); } catch { /* already disconnected */ }
    }
  };
  if (socket.readyState === WebSocket.OPEN) authenticate();
  else socket.onopen = authenticate;
}

// Keep network and validation independent of the camera and SecureStore.
export async function claimHost(
  input: string,
  deviceName: string,
  random: RandomBytesFn,
  request: (url: string, init: RequestInit) => Promise<Response> = fetch,
) {
  const { payload, endpoint } = readPairingCode(input);
  const { hostId, secret, pub } = payload;
  const kem = generateX25519KeyPair(random);
  const mobileId = 'mob_' + randomId(random).slice(0, 14);
  const device = { mobileId, mobilePubKey: kem.publicKey, deviceName: deviceName.slice(0, 80) };
  const proof = createPairProof(secret, hostId, device);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  let response: Response;
  let text: string;
  try {
    response = await request(endpoint.httpBase + '/pair/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...device, hostId, otp: relayClaimTokenFromSecret(secret), proof }),
      signal: controller.signal,
    });
    text = await response.text();
  } catch {
    const mode = classifyRelayEndpoint(payload.relay).mode;
    if (mode === 'lan') {
      throw new Error(
        controller.signal.aborted
          ? '无法连接局域网中继（超时），请确认与电脑连同一 Wi-Fi、允许本地网络权限并放行电脑防火墙'
          : '无法连接局域网中继，请确认手机与电脑在同一 Wi-Fi 且关闭路由器 AP 隔离',
      );
    }
    throw new Error(controller.signal.aborted ? '连接超时，请重试' : '连接失败，请检查网络');
  } finally {
    clearTimeout(timer);
  }

  if (response.status === 429) throw new Error('操作频繁，请稍后重试');
  let data;
  try { data = JSON.parse(text); } catch { /* non-JSON response from the proxy */ }
  if (!response.ok || data?.ok !== true || !data?.encryptedWelcome) {
    throw new Error(failures.get(data?.error) ?? '中继暂不可用，请稍后重试');
  }

  try {
    const sessionKey = deriveSessionKey(kem.privateKey, pub, hostId, mobileId);
    const message = envelopeSchema.parse(data.encryptedWelcome);
    const welcome = welcomePayloadSchema.parse(decryptEnvelope(sessionKey, message, hostId, mobileId));
    if (welcome.hostId !== hostId) throw new Error();
    return {
      hostId, hostName: welcome.hostName || payload.name, relayEndpoint: payload.relay,
      hostPubKey: pub, mobileId, mobilePrivKey: kem.privateKey, mobilePubKey: kem.publicKey,
      relayAccessToken: welcome.relayAccessToken, pairedAt: welcome.pairedAt,
    };
  } catch {
    throw new Error('主机验证失败，请重新生成配对码');
  }
}
