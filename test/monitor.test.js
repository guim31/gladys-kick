// -----------------------------------------------------------------------------
// The monitor through the whole wiring: devices, states, scene triggers,
// connection status, transport badge, 429 pause and the container's own timer.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryStore, sceneEvents, setup, start, twoChannels } from './helpers/setup.js';
import { OFFLINE_CONFIRMATIONS, SCENE_TRIGGERS } from '../src/kick/monitor.js';

const DEVICE = 'ext:kick:channel:1001';

test('one device per channel, keyed on the Kick broadcaster id, never polled by Gladys', async (t) => {
  const { gladys, app } = await start({ config: { channels: '@Alice, https://kick.com/bob' } });
  t.after(app.stop);
  const devices = gladys.fake.discoveredDevices;
  assert.deepEqual(
    devices.map((device) => [device.name, device.external_id, device.should_poll]),
    [
      ['Kick Alice', 'ext:kick:channel:1001', false],
      ['Kick Bob', 'ext:kick:channel:1002', false],
    ],
  );
  assert.deepEqual(
    devices[0].features.map((feature) => [feature.external_id.split(':').pop(), feature.name]),
    [
      ['live', 'En direct'],
      ['viewers', 'Spectateurs'],
      ['uptime', 'En direct depuis'],
      ['title', 'Titre du direct'],
      ['game', 'Catégorie'],
      ['started', 'Début du direct'],
    ],
  );
  assert.deepEqual(devices[0].params, [
    { name: 'slug', value: 'alice' },
    { name: 'url', value: 'https://kick.com/alice' },
  ]);
});

test('the feature names follow the language of the configuration', async (t) => {
  const { gladys, app } = await start({ config: { channels: 'alice', language: 'de' } });
  t.after(app.stop);
  assert.deepEqual(
    gladys.fake.discoveredDevices[0].features.map((feature) => feature.name),
    ['Live', 'Zuschauer', 'Live seit', 'Stream-Titel', 'Kategorie', 'Stream-Beginn'],
  );
});

test('publishes the live stream states, offline channels at 0', async (t) => {
  const kick = twoChannels();
  kick.goLive(1001, {
    stream_title: 'Speedrun',
    category: 'Chess',
    viewer_count: 42,
    started_at: '2026-12-06T19:00:00Z',
  });
  const { gladys, app } = await start({ kick });
  t.after(app.stop);
  const last = (key, id = 1001) => gladys.fake.lastState(`ext:kick:channel:${id}:${key}`);
  assert.equal(last('live'), 1);
  assert.equal(last('viewers'), 42);
  assert.equal(last('uptime'), 60);
  assert.equal(last('title'), 'Speedrun');
  assert.equal(last('game'), 'Chess');
  // 19:00 UTC, in the time zone of Gladys (Paris) and the configured language.
  assert.equal(last('started'), '06/12/2026 20:00');
  assert.equal(last('live', 1002), 0);
  assert.equal(last('viewers', 1002), 0);
  assert.equal(last('title', 1002), undefined, 'never an empty text');
});

test('a first sight is a baseline: no "stream started" for a channel already live', async (t) => {
  const kick = twoChannels();
  kick.goLive(1001);
  const { gladys, app } = await start({ kick });
  t.after(app.stop);
  assert.deepEqual(sceneEvents(gladys), []);
});

test('fires stream_online, category_changed and stream_offline on the transitions', async (t) => {
  const { gladys, kick, monitor, clock, app } = await start();
  t.after(app.stop);

  kick.goLive(1001, {
    stream_title: 'Hello',
    category: 'Chess',
    started_at: new Date(clock.time).toISOString(),
  });
  await monitor.poll();
  assert.deepEqual(sceneEvents(gladys), [
    [
      SCENE_TRIGGERS.STREAM_ONLINE,
      {
        channel: DEVICE,
        channel_name: 'Alice',
        slug: 'alice',
        title: 'Hello',
        game: 'Chess',
        url: 'https://kick.com/alice',
      },
    ],
  ]);

  // Same stream, same category: nothing new.
  await monitor.poll();
  assert.equal(gladys.fake.sceneEvents.length, 1);

  kick.update(1001, { category: 'Slots' });
  await monitor.poll();
  assert.deepEqual(sceneEvents(gladys)[1], [
    SCENE_TRIGGERS.CATEGORY_CHANGED,
    {
      channel: DEVICE,
      channel_name: 'Alice',
      slug: 'alice',
      game: 'Slots',
      previous_game: 'Chess',
      title: 'Hello',
    },
  ]);

  clock.advance(90 * 60_000);
  kick.goOffline(1001);
  for (let i = 0; i < OFFLINE_CONFIRMATIONS; i += 1) {
    await monitor.poll();
  }
  assert.deepEqual(sceneEvents(gladys)[2], [
    SCENE_TRIGGERS.STREAM_OFFLINE,
    { channel: DEVICE, channel_name: 'Alice', slug: 'alice', duration_minutes: 90 },
  ]);
  assert.equal(gladys.fake.lastState(`${DEVICE}:live`), 0);
  assert.equal(gladys.fake.lastState(`${DEVICE}:uptime`), 0);
  // Offline, the last title, category and start stay.
  assert.equal(gladys.fake.lastState(`${DEVICE}:game`), 'Slots');
  assert.equal(gladys.fake.lastState(`${DEVICE}:started`), '06/12/2026 21:00');
});

test('a stream missing from one answer is not declared offline', async (t) => {
  const { gladys, kick, monitor, app } = await start();
  t.after(app.stop);
  kick.goLive(1001);
  await monitor.poll();
  const events = gladys.fake.sceneEvents.length;

  kick.dropStreams = 1;
  await monitor.poll();
  assert.equal(gladys.fake.lastState(`${DEVICE}:live`), 1);
  await monitor.poll();
  assert.equal(gladys.fake.sceneEvents.length, events, 'no offline, no second online');
  assert.equal(gladys.fake.lastState(`${DEVICE}:live`), 1);
});

test('a new start time is a new stream, even without an offline poll in between', async (t) => {
  const { gladys, kick, monitor, app } = await start();
  t.after(app.stop);
  kick.goLive(1001, { started_at: '2026-12-06T19:00:00Z' });
  await monitor.poll();
  kick.goLive(1001, { started_at: '2026-12-06T19:58:00Z' });
  await monitor.poll();
  assert.deepEqual(
    sceneEvents(gladys).map(([key]) => key),
    [SCENE_TRIGGERS.STREAM_ONLINE, SCENE_TRIGGERS.STREAM_ONLINE],
  );
});

test('a restart remembers what it saw: no event for the same stream, one for a new one', async (t) => {
  const store = createMemoryStore();
  const kick = twoChannels();
  kick.goLive(1001, { started_at: '2026-12-06T19:00:00Z' });
  const first = await start({ kick, store });
  first.app.stop();
  assert.equal(store.channels['1001'].started_at, '2026-12-06T19:00:00Z');

  const second = await start({ kick, store });
  t.after(second.app.stop);
  assert.deepEqual(sceneEvents(second.gladys), [], 'same stream after the restart');

  // Went offline and live again while the integration was down.
  kick.goLive(1001, { started_at: '2026-12-06T19:50:00Z' });
  const third = await start({ kick, store });
  t.after(third.app.stop);
  assert.deepEqual(
    sceneEvents(third.gladys).map(([key]) => key),
    [SCENE_TRIGGERS.STREAM_ONLINE],
  );
});

test('reports the connection and the cloud transport, unreachable when Kick fails', async (t) => {
  const { gladys, kick, monitor, app } = await start();
  t.after(app.stop);
  assert.deepEqual(gladys.fake.connectionStatus, { connected: true });
  assert.deepEqual(
    gladys.fake.transports.map((entry) => [entry.device_external_id, entry.transport]),
    [
      [DEVICE, 'cloud'],
      ['ext:kick:channel:1002', 'cloud'],
    ],
  );

  kick.failWith = { status: 503 };
  const { error } = await monitor.poll();
  assert.equal(error.status, 503);
  assert.equal(gladys.fake.connectionStatus.connected, false);
  // The whole multi-language object, never a single language (core 5.2+).
  assert.deepEqual(Object.keys(gladys.fake.connectionStatus.message), ['en', 'fr', 'de', 'es']);
  assert.match(gladys.fake.connectionStatus.message.fr, /injoignable/);
  assert.equal(gladys.fake.transports.at(-1).transport, 'unreachable');

  kick.failWith = null;
  await monitor.poll();
  assert.deepEqual(gladys.fake.connectionStatus, { connected: true });
  assert.equal(gladys.fake.transports.at(-1).transport, 'cloud');
});

test('a 429 pauses the reads for the Retry-After delay', async (t) => {
  const { gladys, kick, monitor, clock, app } = await start();
  t.after(app.stop);
  kick.failWith = { status: 429, headers: { 'Retry-After': '600' } };
  await monitor.poll();
  assert.match(gladys.fake.connectionStatus.message.en, /429/);

  kick.failWith = null;
  const before = kick.requests.length;
  clock.advance(5 * 60_000);
  const { error } = await monitor.poll();
  assert.equal(error.status, 429, 'still paused');
  assert.equal(kick.requests.length, before, 'Kick left alone during the pause');

  clock.advance(5 * 60_000 + 1000);
  assert.deepEqual(await monitor.poll(), {});
  assert.deepEqual(gladys.fake.connectionStatus, { connected: true });
});

test('refused credentials: the status says so, no device', async (t) => {
  const { gladys, app } = await start({ config: { client_secret: 'wrong' } });
  t.after(app.stop);
  assert.equal(gladys.fake.connectionStatus.connected, false);
  assert.match(gladys.fake.connectionStatus.message.fr, /refusé/);
  assert.deepEqual(gladys.fake.discoveredDevices, []);
});

test('no credentials: the status asks for them', async (t) => {
  const { gladys, kick, app } = await start({ config: { client_id: '', client_secret: '' } });
  t.after(app.stop);
  assert.equal(gladys.fake.connectionStatus.connected, false);
  assert.match(gladys.fake.connectionStatus.message.en, /Client ID/);
  assert.equal(kick.requests.length, 0);
});

test('a device added in Gladys gets every state again, offline texts included', async (t) => {
  const kick = twoChannels();
  kick.goLive(1001, { stream_title: 'Hello', category: 'Chess', viewer_count: 7 });
  const { gladys, monitor, app } = await start({ kick });
  t.after(app.stop);
  kick.goOffline(1001);
  for (let i = 0; i < OFFLINE_CONFIRMATIONS; i += 1) {
    await monitor.poll();
  }
  const device = gladys.fake.discoveredDevices[0];
  const before = gladys.fake.states.length;
  await gladys.fake.deviceCreated(device);
  const republished = gladys.fake.states.slice(before).map((s) => s.device_feature_external_id);
  for (const key of ['live', 'viewers', 'uptime', 'title', 'game', 'started']) {
    assert.ok(republished.includes(`${DEVICE}:${key}`), `${key} republished`);
  }
  assert.ok(gladys.fake.widgetRefreshes.length > 0, 'widget refreshed');
});

test('the container reads Kick on its own timer, without onPoll', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { gladys, kick, app } = await start();
  t.after(app.stop);
  kick.goLive(1001);
  t.mock.timers.tick(120_000);
  // Let the poll triggered by the timer run its requests.
  for (let i = 0; i < 50 && gladys.fake.lastState(`${DEVICE}:live`) !== 1; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  assert.equal(gladys.fake.lastState(`${DEVICE}:live`), 1);
});

test('onPoll is only a fallback: skipped right after a timer read', async (t) => {
  const { gladys, kick, app } = await start();
  t.after(app.stop);
  const before = kick.requests.length;
  const ack = await gladys.fake.poll(gladys.fake.discoveredDevices[0]);
  assert.equal(ack.success, true);
  assert.equal(kick.requests.length, before);
});

test('a resolution that failed at boot is retried by the polls, then the devices appear', async (t) => {
  const kick = twoChannels();
  kick.failWith = { status: 429, headers: { 'Retry-After': '60' } };
  const { gladys, monitor, clock, app } = await start({ kick });
  t.after(app.stop);
  assert.deepEqual(gladys.fake.discoveredDevices, []);
  kick.failWith = null;
  clock.advance(61_000);
  assert.deepEqual(await monitor.poll(), {});
  assert.equal(gladys.fake.discoveredDevices.length, 2);
  assert.equal(gladys.fake.lastState(`${DEVICE}:live`), 0);
});

test('an unknown time zone neither breaks the poll nor stops the loop', async (t) => {
  const kick = twoChannels();
  kick.goLive(1001, { started_at: '2026-12-06T19:00:00Z' });
  const ctx = setup({ kick, config: { channels: 'alice' }, timeZone: ':Not/AZone' });
  await ctx.gladys.connect();
  t.after(ctx.app.stop);
  assert.equal(ctx.gladys.fake.lastState(`${DEVICE}:live`), 1);
  assert.ok(ctx.gladys.fake.lastState(`${DEVICE}:started`));
});

test('after a restart, a stream missing from the first answer does not flap to offline', async (t) => {
  const store = createMemoryStore();
  const kick = twoChannels();
  kick.goLive(1001, { started_at: '2026-12-06T19:00:00Z', viewer_count: 5 });
  (await start({ kick, store })).app.stop();
  kick.dropStreams = 1;
  const second = await start({ kick, store });
  t.after(second.app.stop);
  assert.equal(second.gladys.fake.lastState(`${DEVICE}:live`), undefined, 'nothing published yet');
  await second.monitor.poll();
  assert.equal(second.gladys.fake.lastState(`${DEVICE}:live`), 1);
  assert.deepEqual(sceneEvents(second.gladys), []);
});

test('stop() during a poll does not re-arm the timer', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { kick, app } = await start();
  t.after(app.stop);
  const before = kick.requests.length;
  t.mock.timers.tick(120_000);
  app.stop();
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve));
  const afterFirst = kick.requests.length;
  assert.ok(afterFirst > before, 'the timer poll ran');
  t.mock.timers.tick(240_000);
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(kick.requests.length, afterFirst, 'no poll after stop()');
});
