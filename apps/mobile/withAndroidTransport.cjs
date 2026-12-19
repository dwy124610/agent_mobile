// Android network-security-config supports exact hosts, not private CIDRs.
// Keep legacy pairing transport for the existing relay; do not allow arbitrary cleartext.
const { AndroidConfig, withAndroidManifest, withDangerousMod } = require('expo/config-plugins');
const { readFile, mkdir, writeFile } = require('node:fs/promises');
const { join } = require('node:path');

module.exports = config => {
  config = withAndroidManifest(config, mod => {
    const app = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults);
    app.$['android:usesCleartextTraffic'] = 'false';
    app.$['android:networkSecurityConfig'] = '@xml/agent_mobile_network_security';
    return mod;
  });
  return withDangerousMod(config, ['android', async mod => {
    const wire = await readFile(join(__dirname, '../../packages/protocol/src/wire.ts'), 'utf8');
    const match = wire.match(/export const DEFAULT_RELAY_DOMAIN = '([^']+)'/);
    if (!match) throw new Error('Missing trusted legacy relay endpoint configuration');
    const legacy = new URL(match[1]);
    const local = ['127.0.0.1', 'localhost'];
    const cleartext = legacy.protocol === 'http:' ? [...local, legacy.hostname] : local;
    const dir = join(mod.modRequest.platformProjectRoot, 'app/src/main/res/xml');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'agent_mobile_network_security.xml'),
      '<network-security-config><base-config cleartextTrafficPermitted="false"/>' +
      '<domain-config cleartextTrafficPermitted="true">' +
      cleartext.map(host => {
        if (!/^[a-z0-9.-]+$/i.test(host)) throw new Error('Invalid cleartext host name');
        return '<domain includeSubdomains="false">' + host + '</domain>';
      }).join('') +
      '</domain-config></network-security-config>');
    return mod;
  }]);
};
