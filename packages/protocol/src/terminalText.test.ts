import { test, expect } from 'bun:test';
import { cleanTerminalPreview, stripTerminalControls, trimTerminalReplayPrefix } from './terminalText';

test('clean previews hide ANSI/OSC and clipped replacement bytes but preserve Chinese, emoji and line drawing', () => {
  const message = '\x1b[38:2::51:82:101m\x1b]8;;example\x1b\\�清理 👩🏽‍💻 ╭─╮\x1b]8;;\x07\x1b[0m\x1bPdiscarded\x1b\\';
  expect(cleanTerminalPreview(message)).toBe('清理 👩🏽‍💻 ╭─╮');
  expect(stripTerminalControls('old\rnew\x1b[2K\x1b(B中文\x1b_Gpayload\x1b\\')).toBe('old\nnew中文');
  expect(stripTerminalControls('正常\x1b]broken title')).toBe('正常');
  expect(cleanTerminalPreview('abc😊😊', 3)).toBe('ab…');
  expect(Buffer.from(trimTerminalReplayPrefix(Buffer.from('中hello').toString('base64'), 3), 'base64').toString()).toBe('hello');
});
