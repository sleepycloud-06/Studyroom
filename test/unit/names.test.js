import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isValidRoomCode, parseRoomInput, randomRoomCode } from '../../public/js/names.js';
import { normalizeRoomId } from '../../server/rooms.js';

test('random codes are valid on both client and server', () => {
  for (let i = 0; i < 200; i += 1) {
    const code = randomRoomCode();
    assert.ok(isValidRoomCode(code), code);
    assert.equal(normalizeRoomId(code), code);
  }
});

test('parseRoomInput accepts codes, messy typing and invite links', () => {
  assert.equal(parseRoomInput('quiet-fox-42'), 'quiet-fox-42');
  assert.equal(parseRoomInput('  Quiet Fox 42 '), 'quiet-fox-42');
  assert.equal(parseRoomInput('https://studyroom.example.com/r/calm-owl-17'), 'calm-owl-17');
  assert.equal(parseRoomInput('http://localhost:3000/r/calm-owl-17?x=1'), 'calm-owl-17');
  assert.equal(parseRoomInput(''), null);
  assert.equal(parseRoomInput('!'), null);
  assert.equal(parseRoomInput('a'), null);
});
