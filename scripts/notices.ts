import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const { inputs } = JSON.parse(readFileSync('distribution/dist/metafile.json', 'utf8'));
const packages = new Set<string>();
for (const input of Object.keys(inputs)) {
  const match = /^(.*node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(input);
  if (match) packages.add(match[1]!);
}
const notices = [...packages].sort().map((dir) => {
  const { name, version } = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));
  const license = readdirSync(dir).find((name) => /^licen[sc]e(\..*)?$/i.test(name));
  if (!license) throw new Error('Missing license for ' + name);
  return [name + '@' + version, readFileSync(join(dir, license), 'utf8').trim()].join('\n\n');
});
writeFileSync('distribution/THIRD_PARTY_NOTICES.txt', notices.join('\n\n----------------------\n\n') + '\n');
