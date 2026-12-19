import { expect, test } from 'bun:test';
import { parseTerminalChat } from './terminalChat';

test('Codex turns, tool output, CJK wrapping and redraws', () => {
  const frame = '› 检查\n  登录流程\n\n• Ran bun test\n  └ OK\n• 已通过\n──────\n›\n? for shortcuts';
  const blocks = parseTerminalChat(frame, 'codex');
  expect(blocks).toEqual([
    { kind: 'user', text: '检查\n登录流程' },
    { kind: 'tool', text: 'Ran bun test\n  └ OK' },
    { kind: 'assistant', text: '已通过' },
  ]);
  expect(parseTerminalChat(frame.replace('已通过','通过两项'), 'codex')).toHaveLength(3);
});
test('Claude tools and code preserve literal markers, lines and indentation', () => {
  expect(parseTerminalChat('❯ 解释\n● Read(a.ts)\n  ⎿ 1 line\n● 示例\n  ```ts\n  x\n\n❯ y\n```\n  结束', 'claude')).toEqual([
    { kind: 'user', text: '解释' },
    { kind: 'tool', text: 'Read(a.ts)\n  ⎿ 1 line' },
    { kind: 'assistant', text: '示例' },
    { kind: 'code', language: 'ts', text: '  x\n\n❯ y' },
    { kind: 'assistant', text: '结束' },
  ]);
});
test('menus and unknown output remain inert, partial fences are readable', () => {
  expect(parseTerminalChat('› 1. Yes\n  2. No', 'codex')).toEqual([{ kind: 'output', text: '› 1. Yes\n  2. No' }]);
  expect(parseTerminalChat('<script>doSomething()</script>', 'other')[0]?.kind).toBe('output');
  expect(parseTerminalChat('```\n  x', 'claude')).toEqual([{ kind: 'code', text: '  x' }]);
  expect(parseTerminalChat('  \n›', 'codex')).toEqual([]);
});

test('a question after tool output stays visible outside the collapsed command', () => {
  expect(parseTerminalChat('● Bash(test)\n  ⎿ output\nDo you want to proceed?\n  1. Yes', 'claude').at(-1))
    .toEqual({ kind: 'output', text: 'Do you want to proceed?\n  1. Yes' });
});
test('dense bullet lists stay bounded without losing earlier content', () => {
  const blocks = parseTerminalChat(Array.from({ length: 500 }, (_, i) => '• item ' + i).join('\n'), 'codex');
  expect(blocks).toHaveLength(120);
  expect(blocks[0]?.text).toContain('item 0');
  expect(blocks.at(-1)?.text).toBe('item 499');
});
