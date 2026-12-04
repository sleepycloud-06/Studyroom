import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TALKING_LEVEL, VoiceMeter, loudness } from '../../public/js/voice.js';

const LOUD = 0.15; // normal speech
const QUIET = 0.002; // room noise

test('loudness maps levels onto 0..1 on a decibel scale', () => {
  assert.equal(loudness(0), 0);
  assert.equal(loudness(-1), 0);
  assert.equal(loudness(Number.NaN), 0);
  assert.equal(loudness(10 ** (-50 / 20)), 0);
  assert.equal(loudness(10 ** (-15 / 20)), 1);
  assert.equal(loudness(1), 1);
  assert.ok(Math.abs(loudness(10 ** (-30 / 20)) - 0.5) < 1e-9);
  assert.ok(loudness(0.05) < loudness(0.1));
});

test('two loud readings in a row start "talking"; one is not enough', () => {
  const meter = new VoiceMeter();
  assert.equal(meter.push(QUIET).speaking, false);
  assert.equal(meter.push(LOUD).speaking, false, 'a single click or bump is ignored');
  assert.equal(meter.push(QUIET).speaking, false);
  meter.push(LOUD);
  const { speaking, intensity } = meter.push(LOUD);
  assert.equal(speaking, true);
  assert.ok(intensity > 0.3, `glow should rise quickly, got ${intensity}`);
});

test('short pauses between words keep the frame lit; a real pause ends it', () => {
  const meter = new VoiceMeter();
  meter.push(LOUD);
  meter.push(LOUD);
  for (let i = 0; i < 5; i += 1) assert.equal(meter.push(QUIET).speaking, true, `still talking after ${i + 1} quiet readings`);
  assert.equal(meter.push(QUIET).speaking, false);
  let intensity = 1;
  for (let i = 0; i < 30; i += 1) ({ intensity } = meter.push(QUIET));
  assert.equal(intensity, 0, 'the glow fades out completely');
});

test('louder speech makes a stronger glow; garbage readings count as silence', () => {
  const soft = new VoiceMeter();
  const loud = new VoiceMeter();
  let a = 0;
  let b = 0;
  for (let i = 0; i < 10; i += 1) {
    a = soft.push(TALKING_LEVEL * 1.5).intensity;
    b = loud.push(0.3).intensity;
  }
  assert.ok(a > 0 && b > a, `soft ${a} should glow less than loud ${b}`);

  const meter = new VoiceMeter();
  for (const reading of [undefined, null, Number.NaN, -3, Infinity]) assert.equal(meter.push(reading).speaking, false);
  meter.reset();
  assert.equal(meter.intensity, 0);
});
