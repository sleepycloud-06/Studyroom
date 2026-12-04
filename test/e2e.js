// End-to-end test: two people (two browser windows with fake cameras and a
// fake microphone that "talks") use one room. Needs Playwright with Chromium:
//   npm i -D playwright && npx playwright install chromium
// Run with: npm run test:e2e
//
// Timer minutes are shortened to one second (TIME_SCALE=60).

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startServer } from '../server/index.js';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const results = [];
let failed = false;

async function step(name, fn) {
  try {
    await fn();
    results.push(`  ✓ ${name}`);
  } catch (error) {
    failed = true;
    results.push(`  ✗ ${name}\n      ${String(error.message).split('\n')[0]}`);
    throw error;
  }
}

function watchErrors(page, label, errors) {
  page.on('pageerror', (error) => errors.push(`${label} page error: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`${label} console error: ${message.text()}`);
  });
}

async function expectTrue(page, fn, arg, message, timeout = 15_000) {
  try {
    await page.waitForFunction(fn, arg, { timeout });
  } catch {
    throw new Error(message);
  }
}

/**
 * A WAV file that sounds a bit like talking: syllables of a buzzy voice with
 * a pause after every third one. Chrome loops it as the fake microphone.
 */
function writeVoiceWav(file) {
  const rate = 48_000;
  const samples = rate * 6;
  const buffer = Buffer.alloc(44 + samples * 2);
  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + samples * 2, 4);
  buffer.write('WAVEfmt ', 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20); // PCM
  buffer.writeUInt16LE(1, 22); // mono
  buffer.writeUInt32LE(rate, 24);
  buffer.writeUInt32LE(rate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i += 1) {
    const time = i / rate;
    const syllable = Math.floor(time / 0.25);
    const envelope = syllable % 4 === 3 ? 0 : Math.sin(Math.PI * ((time % 0.25) / 0.25));
    const pitch = 140 + ((syllable * 37) % 90);
    let value = 0;
    for (let h = 1; h <= 6; h += 1) value += Math.sin(2 * Math.PI * pitch * h * time) / h;
    buffer.writeInt16LE(Math.round(Math.max(-1, Math.min(1, 0.35 * envelope * value)) * 32767), 44 + i * 2);
  }
  writeFileSync(file, buffer);
}

/** Loudest moment (RMS) of the sound playing from a remote person's audio element over ~1.5 s. */
function remoteLoudness(page) {
  return page.evaluate(async () => {
    const audio = document.querySelector('.tile:not(.self) audio');
    const track = audio?.srcObject?.getAudioTracks()[0];
    if (!track) return -1;
    const ctx = new AudioContext();
    await ctx.resume();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 2048;
    ctx.createMediaStreamSource(new MediaStream([track])).connect(analyser);
    const data = new Float32Array(analyser.fftSize);
    let loudest = 0;
    for (let i = 0; i < 15; i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      analyser.getFloatTimeDomainData(data);
      let sum = 0;
      for (const v of data) sum += v * v;
      loudest = Math.max(loudest, Math.sqrt(sum / data.length));
    }
    await ctx.close();
    return loudest;
  });
}

const tempDir = mkdtempSync(path.join(tmpdir(), 'studyroom-e2e-'));
const voiceFile = path.join(tempDir, 'voice.wav');
writeVoiceWav(voiceFile);

const server = await startServer({ port: 0, host: '127.0.0.1', env: { ...process.env, TIME_SCALE: '60' } });
const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
// A second server that only allows relayed connections but has no relay:
// the situation of two people whose networks block direct connections.
const relayOnly = await startServer({ port: 0, host: '127.0.0.1', env: { ICE_TRANSPORT_POLICY: 'relay', STUN_URLS: '' } });
const relayOrigin = `http://127.0.0.1:${relayOnly.httpServer.address().port}`;

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${voiceFile}`],
});

const errors = [];
const newPerson = async (label, site = origin) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'en-US' });
  await context.grantPermissions(['camera', 'microphone'], { origin: site });
  const page = await context.newPage();
  watchErrors(page, label, errors);
  return page;
};

try {
  const alice = await newPerson('Alice');
  const bob = await newPerson('Bob');
  let roomUrl = '';

  await step('Alice creates a room and sees her camera in the lobby', async () => {
    await alice.goto(origin);
    await alice.fill('#home-name', 'Alice');
    await alice.click('#home-create');
    await alice.waitForSelector('#view-lobby:not([hidden])');
    await expectTrue(alice, () => document.querySelector('#lobby-video').srcObject?.getVideoTracks().length === 1, null, 'no camera preview');
    roomUrl = alice.url();
    if (!/\/r\/[a-z]+-[a-z]+-\d+$/.test(roomUrl)) throw new Error(`unexpected room URL ${roomUrl}`);
  });

  await step('the lobby mic test works while muted', async () => {
    await expectTrue(alice, () => document.querySelector('#lobby-mic').classList.contains('off'), null, 'mic should start muted');
    await expectTrue(alice, () => parseFloat(document.querySelector('#lobby-level').style.width) > 5, null, 'mic level meter does not move');
    await expectTrue(alice, () => document.querySelector('#lobby-mic-hint').textContent.includes('Your mic works'), null, 'mic hint did not confirm the mic works');
  });

  await step('Alice joins with her mic muted', async () => {
    await alice.click('#lobby-join');
    await alice.waitForSelector('#view-room:not([hidden])');
    await alice.waitForSelector('.tile.self');
    if (!(await alice.locator('#btn-mic').evaluate((b) => b.classList.contains('off')))) throw new Error('mic should start muted');
  });

  await step('talking while muted shows a "you\'re muted" hint', async () => {
    await expectTrue(alice, () => document.querySelector('#toasts').textContent.includes("You're muted"), null, 'no muted hint');
  });

  await step('Bob opens the invite link and joins', async () => {
    await bob.goto(roomUrl);
    await bob.waitForSelector('#view-lobby:not([hidden])');
    await bob.fill('#lobby-name', 'Bob');
    await bob.click('#lobby-join');
    await bob.waitForSelector('#view-room:not([hidden])');
  });

  await step('both see two video tiles', async () => {
    await expectTrue(alice, () => document.querySelectorAll('.tile').length === 2, null, 'Alice does not see 2 tiles');
    await expectTrue(bob, () => document.querySelectorAll('.tile').length === 2, null, 'Bob does not see 2 tiles');
  });

  await step('video and audio arrive (in separate elements)', async () => {
    const remoteMediaPlaying = () => {
      const tile = document.querySelector('.tile:not(.self)');
      const video = tile?.querySelector('video');
      const audio = tile?.querySelector('audio');
      const track = audio?.srcObject?.getAudioTracks()[0];
      return Boolean(video && video.videoWidth > 0 && track?.readyState === 'live' && !audio.paused && !audio.muted);
    };
    await expectTrue(alice, remoteMediaPlaying, null, "Alice can't see or hear Bob", 20_000);
    await expectTrue(bob, remoteMediaPlaying, null, "Bob can't see or hear Alice", 20_000);
    await expectTrue(alice, () => !document.querySelector('.tile:not(.self) .tile-notice').textContent, null, 'still says connecting');
    for (const page of [alice, bob]) {
      if (await page.locator('#sound-banner').isVisible()) throw new Error('the browser blocked sound');
    }
  });

  await step("Bob hears silence while Alice is muted, and her voice once she unmutes", async () => {
    const muted = await remoteLoudness(bob);
    if (!(muted >= 0 && muted < 0.005)) throw new Error(`expected silence while muted, measured ${muted}`);
    await alice.click('#btn-mic');
    await alice.waitForTimeout(800);
    const talking = await remoteLoudness(bob);
    if (!(talking > 0.02)) throw new Error(`expected to hear Alice, measured ${talking}`);
  });

  await step("Alice's frame lights up for both while she talks", async () => {
    await expectTrue(bob, () => document.querySelector('.tile:not(.self)').classList.contains('speaking'), null, 'Bob sees no speaking frame');
    await expectTrue(bob, () => Number(getComputedStyle(document.querySelector('.tile:not(.self)')).getPropertyValue('--level')) > 0, null, 'glow does not follow her voice');
    await expectTrue(alice, () => document.querySelector('.tile.self').classList.contains('speaking'), null, 'Alice sees no speaking frame on her own tile');
    if (!(await bob.locator('.tile:not(.self) .tile-voice').isVisible())) throw new Error('no sound bars next to her name');
  });

  await step("Bob unmutes and Alice sees his mic on", async () => {
    await bob.click('#btn-mic');
    await expectTrue(alice, () => document.querySelector('.tile:not(.self) .tile-mic:not(.off)') || document.querySelector('.tile:not(.self).speaking'), null, "Bob's mic still shows off");
  });

  await step('the connection check explains how everyone is connected', async () => {
    await alice.click('#btn-netcheck');
    await expectTrue(alice, () => document.querySelector('#net-dialog').open, null, 'dialog did not open');
    await expectTrue(alice, () => document.querySelector('#net-peers').textContent.includes('Bob: Connected directly'), null, 'peer route not shown', 20_000);
    await expectTrue(alice, () => document.querySelector('#net-local').textContent.includes('No relay server'), null, 'missing TURN status');
    await expectTrue(alice, () => !document.querySelector('#net-advice').hidden && document.querySelector('#net-advice').textContent.includes('TURN'), null, 'no advice about TURN');
    await alice.click('#net-dialog button[type="submit"]');
    await expectTrue(alice, () => !document.querySelector('#net-dialog').open, null, 'dialog did not close');
  });

  await step('Alice sets a goal and Bob sees it under her video', async () => {
    await alice.fill('#goal-input', 'Chapter 4 problem set');
    await alice.locator('#goal-input').blur();
    await expectTrue(bob, () => document.querySelector('.tile:not(.self) .tile-goal')?.textContent.includes('Chapter 4'), null, 'goal not shown');
  });

  await step('chat messages arrive with an unread badge', async () => {
    await alice.click('.tab[data-tab="chat"]');
    await alice.fill('#chat-input', 'hello, ready to study?');
    await alice.press('#chat-input', 'Enter');
    await expectTrue(bob, () => document.querySelector('#chat-badge').textContent === '1' && !document.querySelector('#chat-badge').hidden, null, 'no unread badge');
    await bob.click('.tab[data-tab="chat"]');
    await expectTrue(bob, () => document.querySelector('#chat-list').textContent.includes('hello, ready to study?'), null, 'message missing');
    await alice.click('.tab[data-tab="focus"]');
    await bob.click('.tab[data-tab="focus"]');
  });

  await step('finishing a task tells the room', async () => {
    await bob.fill('#task-input', 'Read the paper');
    await bob.press('#task-input', 'Enter');
    await bob.check('#task-list input[type="checkbox"]');
    await expectTrue(alice, () => document.querySelector('#toasts').textContent.includes('Bob finished a task'), null, 'no celebration toast');
  });

  await step('timer settings apply to everyone', async () => {
    await alice.click('#timer-settings-btn');
    await alice.fill('#set-focus', '3');
    await alice.fill('#set-short', '2');
    await alice.click('#timer-settings button[type="submit"]');
    await expectTrue(bob, () => document.querySelector('#timer-meta').textContent.includes('3 min focus'), null, 'Bob did not get the new settings');
  });

  await step('starting focus syncs both timers and mutes Bob', async () => {
    await alice.click('#timer-toggle');
    for (const page of [alice, bob]) {
      await expectTrue(page, () => document.querySelector('#timer-bar').dataset.phase === 'focus', null, 'focus did not start');
    }
    await expectTrue(bob, () => document.querySelector('#btn-mic').classList.contains('off'), null, 'Bob was not auto-muted');
    await expectTrue(alice, () => document.querySelector('#session-chip').textContent.includes('This block'), null, 'session chip missing');
    await expectTrue(alice, () => !document.querySelector('.tile:not(.self)').classList.contains('speaking'), null, 'muted Bob still lights up');
  });

  await step('after the block, a reward card offers points to claim', async () => {
    await expectTrue(alice, () => document.querySelector('#timer-bar').dataset.phase === 'shortBreak', null, 'break did not start', 10_000);
    await expectTrue(alice, () => !document.querySelector('#reward-card').hidden, null, 'no reward card');
    await expectTrue(alice, () => !document.querySelector('#break-tip').hidden, null, 'no break idea shown');
    await expectTrue(bob, () => document.querySelector('.tile.self .tile-status').textContent.includes('On break'), null, "Bob's status didn't follow the break");
    const claimText = await alice.textContent('#reward-claim');
    const points = Number(claimText.match(/\+(\d+)/)?.[1]);
    if (!(points >= 7)) throw new Error(`expected at least 7 points (focus minutes + bonus), got "${claimText}"`);
    await alice.click('#reward-claim');
    await expectTrue(alice, (p) => Number(document.querySelector('#points-balance').textContent) === p, points, 'balance not updated');
    await expectTrue(alice, () => document.querySelector('#reward-card').hidden, null, 'card still visible');
  });

  await step('"Be right back" shows a placeholder to others', async () => {
    await bob.click('#status-switch [data-status="brb"]');
    await expectTrue(alice, () => document.querySelector('.tile:not(.self)').classList.contains('brb'), null, 'no BRB placeholder');
    await expectTrue(bob, () => document.querySelector('#btn-cam').classList.contains('off'), null, 'camera should turn off');
  });

  await step('distraction-free view hides the videos', async () => {
    await alice.click('#btn-focus-view');
    await expectTrue(alice, () => !document.querySelector('#focus-view').hidden && document.querySelector('#stage').classList.contains('focus-mode'), null, 'focus view not shown');
    await alice.click('#btn-focus-view');
  });

  await step('the interface switches to Chinese', async () => {
    await bob.click('#view-room [data-lang-toggle]');
    await expectTrue(bob, () => document.querySelector('.tab[data-tab="focus"]').textContent === '专注', null, 'tabs not translated');
    await expectTrue(bob, () => document.querySelector('#btn-leave').textContent.includes('离开'), null, 'leave button not translated');
  });

  await step('when Bob leaves, Alice is alone again', async () => {
    await bob.click('#btn-leave');
    await bob.waitForSelector('#view-home:not([hidden])');
    await expectTrue(alice, () => document.querySelectorAll('.tile').length === 1, null, "Bob's tile is still there");
  });

  await step('without a relay, blocked networks get an explanation instead of an endless "Connecting…"', async () => {
    const carol = await newPerson('Carol', relayOrigin);
    const dave = await newPerson('Dave', relayOrigin);
    await carol.goto(`${relayOrigin}/r/blocked-room`);
    await carol.fill('#lobby-name', 'Carol');
    await carol.click('#lobby-join');
    await carol.waitForSelector('.tile.self');
    await dave.goto(`${relayOrigin}/r/blocked-room`);
    await dave.fill('#lobby-name', 'Dave');
    await dave.click('#lobby-join');
    await expectTrue(carol, () => document.querySelector('.tile:not(.self) .tile-notice')?.textContent === 'Connecting…', null, 'no "Connecting…" notice');
    await expectTrue(carol, () => document.querySelector('.tile:not(.self) .tile-help'), null, 'no "Why?" link after waiting', 25_000);
    await expectTrue(carol, () => document.querySelector('#toasts').textContent.includes("Video with Dave can't connect"), null, 'no explanation toast');
    await carol.click('.tile:not(.self) .tile-help');
    await expectTrue(carol, () => document.querySelector('#net-peers').textContent.includes("Dave: Can't connect"), null, 'check does not show the failed connection');
    await expectTrue(carol, () => document.querySelector('#net-local').textContent.includes('No relay server'), null, 'check does not say the relay is missing');
    await carol.keyboard.press('Escape');
    await expectTrue(carol, () => !document.querySelector('#net-dialog').open, null, 'Escape did not close the dialog');
  });

  await step('no errors in any browser console', async () => {
    if (errors.length) throw new Error(errors.join(' | '));
  });
} catch {
  // the failing step is already recorded
} finally {
  await browser.close();
  await server.close();
  await relayOnly.close();
  rmSync(tempDir, { recursive: true, force: true });
}

console.log(results.join('\n'));
if (errors.length) console.log(`\nConsole errors:\n${errors.join('\n')}`);
console.log(failed ? '\nE2E FAILED' : '\nE2E PASSED');
process.exit(failed ? 1 : 0);
