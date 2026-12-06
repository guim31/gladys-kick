// -----------------------------------------------------------------------------
// Quiet logs: a normal refresh writes nothing at the info level, a failure
// that repeats writes one line when it starts and one when it ends, and the
// credentials never appear, whatever happens.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { start, twoChannels } from './helpers/setup.js';
import { CLIENT_SECRET } from './helpers/fakeKick.js';
import { OFFLINE_CONFIRMATIONS } from '../src/kick/monitor.js';

/** Capture what the SDK logger writes (console.log and console.error). */
function captureLogs(t) {
  const previous = process.env.LOG_LEVEL;
  process.env.LOG_LEVEL = 'debug';
  t.after(() => {
    if (previous === undefined) delete process.env.LOG_LEVEL;
    else process.env.LOG_LEVEL = previous;
  });
  const lines = [];
  const record = (...args) => lines.push(args.map(String).join(' '));
  t.mock.method(console, 'log', record);
  t.mock.method(console, 'error', record);
  t.mock.method(console, 'warn', record);
  t.mock.method(console, 'info', record);
  t.mock.method(console, 'debug', record);
  return {
    lines,
    loud: () => lines.filter((line) => !line.includes('[DEBUG]')),
    clear: () => lines.splice(0),
  };
}

test('normal refresh cycles write nothing at the info level', async (t) => {
  const logs = captureLogs(t);
  const kick = twoChannels();
  const { gladys, monitor, app } = await start({ kick });
  t.after(app.stop);
  logs.clear();
  kick.goLive(1001, { category: 'Chess' });
  await monitor.poll();
  kick.update(1001, { category: 'Slots', viewer_count: 99 });
  await monitor.poll();
  kick.goOffline(1001);
  for (let i = 0; i < OFFLINE_CONFIRMATIONS; i += 1) await monitor.poll();
  await gladys.fake.widgetGet('kick_channels', { settings: {}, language: 'fr' });
  assert.deepEqual(logs.loud(), []);
  assert.ok(logs.lines.length > 0, 'the cycles are visible with LOG_LEVEL=debug');
});

test('a repeated failure writes one line when it starts and one when it ends', async (t) => {
  const logs = captureLogs(t);
  const { kick, monitor, app } = await start();
  t.after(app.stop);
  logs.clear();
  kick.failWith = { status: 503 };
  for (let i = 0; i < 5; i += 1) await monitor.poll();
  kick.failWith = null;
  for (let i = 0; i < 3; i += 1) await monitor.poll();
  const lines = logs.loud();
  assert.equal(lines.length, 2, lines.join('\n'));
  assert.match(lines[0], /\[WARN\].*503/);
  assert.match(lines[1], /\[INFO\].*answers again/);
});

test('the Client Secret and the token never reach the logs', async (t) => {
  const logs = captureLogs(t);
  const { gladys, kick, monitor, app } = await start();
  t.after(app.stop);
  for (const failWith of [{ status: 401 }, { status: 429 }, { status: 500 }]) {
    kick.failWith = failWith;
    await monitor.poll();
    await gladys.fake.action('test_connection');
  }
  await start({ config: { client_secret: 'another-wrong-secret' } }).then(({ app: a }) => a.stop());
  const all = logs.lines.join('\n');
  assert.doesNotMatch(all, new RegExp(CLIENT_SECRET));
  assert.doesNotMatch(all, /another-wrong-secret/);
  assert.doesNotMatch(all, /APPTOKEN/);
});
