import { test, expect } from 'bun:test';
import { ByteOffsetRingBuffer } from './ringBuffer';

test('initial replay and card tail do not start on a UTF-8 continuation byte', () => {
  const ring = new ByteOffsetRingBuffer(9);
  ring.append(Buffer.from('今中国😊'));
  const initial = ring.readSince('id');
  expect(initial.startOffset).toBe(6);
  expect(Buffer.from(initial.dataBase64, 'base64').toString()).toBe('国😊');
  expect(ring.tailCleanText(5)).toBe('😊');
  const fresh = ring.readSince('id', undefined, 8);
  expect(fresh.startOffset).toBe(6);
  expect(Buffer.from(fresh.dataBase64, 'base64').toString()).toBe('国😊');
  const old = ring.readSince('id', 0);
  expect(old.isSnapshotReset).toBe(true);
});
