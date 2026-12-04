// End-to-end test: two people (two browser windows with fake cameras) use
// one room. Needs Playwright with Chromium installed:
//   npm i -D playwright && npx playwright install chromium
// Run with: npm run test:e2e
//
// Timer minutes are shortened to one second (TIME_SCALE=60).

import { createRequire } from 'node:module';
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

const server = await startServer({ port: 0, host: '127.0.0.1', env: { ...process.env, TIME_SCALE: '60' } });
const origin = `http://127.0.0.1:${server.httpServer.address().port}`;
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || undefined,
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'],
});

const errors = [];
const newPerson = async (label) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'en-US' });
  await context.grantPermissions(['camera', 'microphone'], { origin });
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

  await step('Alice joins with her mic muted', async () => {
    await alice.click('#lobby-join');
    await alice.waitForSelector('#view-room:not([hidden])');
    await alice.waitForSelector('.tile.self');
    if (!(await alice.locator('#btn-mic').evaluate((b) => b.classList.contains('off')))) throw new Error('mic should start muted');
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

  await step("video and audio flow between the two browsers", async () => {
    const remoteVideoPlaying = () => {
      const v = document.querySelector('.tile:not(.self) video');
      return Boolean(v && v.videoWidth > 0 && v.srcObject?.getAudioTracks().length === 1);
    };
    await expectTrue(alice, remoteVideoPlaying, null, "Alice can't see Bob's video", 20_000);
    await expectTrue(bob, remoteVideoPlaying, null, "Bob can't see Alice's video", 20_000);
    await expectTrue(alice, () => !document.querySelector('.tile:not(.self) .tile-notice').textContent, null, 'still says connecting');
  });

  await step("Bob unmutes and Alice sees his mic on", async () => {
    await bob.click('#btn-mic');
    await expectTrue(alice, () => document.querySelector('.tile:not(.self) .tile-mic:not(.off)'), null, "Bob's mic still shows off");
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

  await step('no errors in either browser console', async () => {
    if (errors.length) throw new Error(errors.join(' | '));
  });
} catch {
  // the failing step is already recorded
} finally {
  await browser.close();
  await server.close();
}

console.log(results.join('\n'));
if (errors.length) console.log(`\nConsole errors:\n${errors.join('\n')}`);
console.log(failed ? '\nE2E FAILED' : '\nE2E PASSED');
process.exit(failed ? 1 : 0);
