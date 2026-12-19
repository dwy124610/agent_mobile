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
  expect(blocks.length).toBeLessThanOrEqual(120);
  expect(blocks.map(b=>b.text).join("\n").split("\n")).toHaveLength(500);
  expect(blocks[0]?.text).toContain('item 0');
  expect(blocks.at(-1)?.text.endsWith('item 499')).toBe(true);
});

test('CLI chrome never becomes a message', () => {
  const claude = parseTerminalChat('Claude Code v2.1.332\nauto/deepseek-v4.1-flash[1m]\nAPI Usage Billing\n~/orca/yt-erp\n❯ /clear\n\nUpdate available · run brew upgrade\nclaude-code@la…\n───\n▶▶ auto mode on (shift+tab to cycle)', 'claude');
  expect(claude.filter(b=>b.kind==='user')).toEqual([{kind:'user',text:'/clear'}]);
  expect(claude.map(b=>b.text).join('')).not.toMatch(/Update|auto mode|Billing|brew/);
  const codex = parseTerminalChat('>_ OpenAI Codex (v0.179.0)\n ~/agent_mobile\npermissions: YOLO mode\n• Model changed to gpt-6.3-astra high\n Local ^x b cycle\n⚠ weekly limit: only 2% left\n›\nGPT-6.3-Astra high fast · ~/agent_mobile\n⚠ 3 warnings · f2 to view','codex');
  expect(codex.some(b=>b.kind==='assistant'||b.kind==='user')).toBe(false);
  expect(codex.map(b=>b.text).join('')).toContain('weekly limit');
});
