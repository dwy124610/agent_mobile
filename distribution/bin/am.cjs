#!/usr/bin/env node
'use strict';
const { spawn } = require('node:child_process');
const path = require('node:path');
const { platform, arch } = process;
const cpu = arch === 'arm64' ? 'aarch64' : arch;
const musl = platform === 'linux' && !process.report.getReport().header.glibcVersionRuntime;
const name = '@oven/bun-' + platform + '-' + cpu + (musl ? '-musl' : '');
let runtime;
try {
  runtime = require.resolve(name + '/bin/bun');
} catch {
  console.error('缺少 ' + name + '，请使用 npm install --include=optional 安装。');
  process.exit(1);
}
const child = spawn(runtime, [path.join(__dirname, '../dist/host.js'), ...process.argv.slice(2)], {
  stdio: 'inherit',
  env: { ...process.env, PATH: process.env.PATH + path.delimiter + path.dirname(runtime) },
});
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => { if (!child.killed) child.kill(signal); });
}
child.on('error', (err) => { console.error(err.message); process.exitCode = 1; });
child.on('exit', (code, signal) => { process.exitCode = code ?? (signal ? 1 : 0); });
