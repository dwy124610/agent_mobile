import { base64 } from '@scure/base';

// ECMA-48 CSI parameters/intermediates and terminal control strings, including
// OSC hyperlinks/titles and DCS/APC/PM/SOS. Incomplete final strings are not text.
export function stripTerminalControls(input: string): string {
  return input
    .replace(/(?:\x1b\]|\x9d)[\s\S]*?(?:\x07|\x1b\\|\x9c|$)/g, '')
    .replace(/(?:\x1b[P_X^]|[\x90\x98\x9e\x9f])[\s\S]*?(?:\x1b\\|\x9c|$)/g, '')
    .replace(/(?:\x1b\[|\x9b)[\x30-\x3f]*[\x20-\x2f]*(?:[\x40-\x7e]|$)/g, '')
    .replace(/\x1b[\x20-\x2f]*(?:[\x30-\x7e]|$)/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, '');
}

export function cleanTerminalPreview(input: string, maxLength = 96): string {
  const lines = stripTerminalControls(input).split('\n')
    .map(line => line.replace(/\uFFFD/g, '').replace(/\s+/g, ' ').trim())
    .filter(line => line && !/^[╭╮╰╯│─━┏┓┗┛┃┌┐└┘┬┴├┤┼ ]+$/.test(line));
  const last = lines.at(-1) ?? '';
  const chars = Array.from(last);
  return chars.length > maxLength ? chars.slice(0, Math.max(0, maxLength - 1)).join('') + '…' : last;
}


export function trimTerminalReplayPrefix(dataBase64: string, byteCount: number): string {
  return base64.encode(base64.decode(dataBase64).subarray(byteCount));
}
