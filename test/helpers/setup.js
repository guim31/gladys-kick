// -----------------------------------------------------------------------------
// The whole integration, wired by src/app.js, against the fake Gladys of the
// SDK and the fake Kick of test/helpers/fakeKick.js.
// -----------------------------------------------------------------------------

import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { createApp } from '../../src/app.js';
import { createKickClient } from '../../src/kick/client.js';
import { CLIENT_ID, CLIENT_SECRET, createFakeKick } from './fakeKick.js';

/** A state store in memory, shared by the "restarts" of a test. */
export function createMemoryStore(initial = {}) {
  const store = {
    channels: structuredClone(initial),
    saves: 0,
    async load() {
      return structuredClone(store.channels);
    },
    async save(channels) {
      store.saves += 1;
      store.channels = structuredClone(channels);
    },
  };
  return store;
}

/** A clock the test moves by hand. */
export function createClock(start = Date.parse('2026-12-06T20:00:00Z')) {
  const clock = {
    time: start,
    now: () => clock.time,
    advance(ms) {
      clock.time += ms;
    },
  };
  return clock;
}

/** Two channels: Alice (1001) and Bob (1002). */
export function twoChannels() {
  const kick = createFakeKick();
  kick.addChannel({ id: 1001, slug: 'alice', name: 'Alice' });
  kick.addChannel({ id: 1002, slug: 'bob', name: 'Bob' });
  return kick;
}

/**
 * @param {object} [options]
 * @param {object} [options.config] the integration config (credentials included by default)
 * @param {ReturnType<typeof createFakeKick>} [options.kick]
 * @param {ReturnType<typeof createMemoryStore>} [options.store]
 * @param {ReturnType<typeof createClock>} [options.clock]
 * @param {object[]} [options.devices] devices already added in Gladys
 */
export function setup(options = {}) {
  const kick = options.kick ?? createFakeKick();
  const store = options.store ?? createMemoryStore();
  const clock = options.clock ?? createClock();
  const gladys = createFakeGladys({
    selector: 'kick',
    devices: options.devices ?? [],
    config: {
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      channels: '',
      ...options.config,
    },
  });
  const app = createApp(gladys, {
    stateStore: store,
    now: clock.now,
    timeZone: options.timeZone ?? 'Europe/Paris',
    createClient: (credentials) => createKickClient({ ...credentials, fetch: kick.fetch }),
  });
  return { gladys, kick, store, clock, app, monitor: app.monitor };
}

/** Start the integration on Alice and Bob (or what `options` says). */
export async function start(options = {}) {
  const ctx = setup({ kick: twoChannels(), config: { channels: 'alice, bob' }, ...options });
  await ctx.gladys.connect();
  return ctx;
}

/** The scene events Gladys received, as `[key, data]`. */
export function sceneEvents(gladys) {
  return gladys.fake.sceneEvents.map((event) => [event.key, event.data]);
}
