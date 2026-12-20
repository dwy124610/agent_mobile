// Android network-security-config does not support private CIDR ranges (10/8, 172.16/12, 192.168/16).
// Allow cleartext at the OS transport layer so LAN IPv4 relays work, while JS pairing/socket layers
// strictly enforce assertMobileRelayTransport (allowing only TLS, loopback, private LAN IPv4, and the default relay).
const { AndroidConfig, withAndroidManifest, withDangerousMod } = require('expo/config-plugins');
const { mkdir, writeFile } = require('node:fs/promises');
const { join } = require('node:path');

module.exports = (config) => {
  config = withAndroidManifest(config, (mod) => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults);
    app.$['android:networkSecurityConfig'] = '@xml/agent_mobile_network_security';
    delete app.$['android:usesCleartextTraffic'];
    return mod;
  });
  return withDangerousMod(config, ['android', async (mod) => {
    const dir = join(mod.modRequest.platformProjectRoot, 'app/src/main/res/xml');
    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, 'agent_mobile_network_security.xml'),
      '<?xml version="1.0" encoding="utf-8"?>\n' +
      '<network-security-config>\n' +
      '  <base-config cleartextTrafficPermitted="true" />\n' +
      '</network-security-config>\n',
    );
    return mod;
  }]);
};
