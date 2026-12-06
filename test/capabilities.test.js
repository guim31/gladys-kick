// -----------------------------------------------------------------------------
// The configuration action, the scene actions and the widget, through the
// whole wiring. Gladys shows in green what a handler returns and in red what
// it throws: every failure must come back as `success: false` with the
// multi-language message.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateWidgetContent } from '@gladysassistant/integration-sdk';
import { start, twoChannels } from './helpers/setup.js';
import { smallerImageUrl } from '../src/capabilities/widget.js';

const DEVICE = 'ext:kick:channel:1001';

// --- test_connection --------------------------------------------------------

test('test_connection: success in green, with the count of live channels', async (t) => {
  const kick = twoChannels();
  kick.goLive(1001);
  const { gladys, app } = await start({ kick });
  t.after(app.stop);
  const ack = await gladys.fake.action('test_connection');
  assert.equal(ack.success, true);
  assert.equal(ack.data.message.fr, 'Connecté à Kick. 2 chaînes suivies, 1 en direct.');
  assert.equal(ack.data.message.de, 'Mit Kick verbunden. 2 Kanäle beobachtet, 1 live.');
});

test('test_connection: wrong credentials, in red', async (t) => {
  const { gladys, app } = await start({ config: { client_secret: 'wrong' } });
  t.after(app.stop);
  const ack = await gladys.fake.action('test_connection');
  assert.equal(ack.success, false);
  assert.match(ack.error.fr, /Kick a refusé le Client ID ou le Client Secret/);
});

test('test_connection: no credentials, no channel, unknown channel, 429: all in red', async (t) => {
  const none = await start({ config: { client_id: '', client_secret: '' } });
  t.after(none.app.stop);
  let ack = await none.gladys.fake.action('test_connection');
  assert.equal(ack.success, false);
  assert.match(ack.error.fr, /Saisissez le Client ID/);

  const empty = await start({ config: { channels: '' } });
  t.after(empty.app.stop);
  ack = await empty.gladys.fake.action('test_connection');
  assert.equal(ack.success, false);
  assert.match(ack.error.fr, /aucune chaîne suivie/);

  const typo = await start({ config: { channels: 'alice, nobody, bad!name' } });
  t.after(typo.app.stop);
  ack = await typo.gladys.fake.action('test_connection');
  assert.equal(ack.success, false);
  assert.match(
    ack.error.fr,
    /1 chaîne suivie, 0 en direct\. Introuvable sur Kick : nobody\. Pas un nom de chaîne : bad!name\./,
  );

  const limited = await start();
  t.after(limited.app.stop);
  limited.kick.failWith = { status: 429, headers: { 'Retry-After': '60' } };
  ack = await limited.gladys.fake.action('test_connection');
  assert.equal(ack.success, false);
  assert.match(ack.error.fr, /429/);
});

// --- scene actions ----------------------------------------------------------

test('get_stream_status: any public channel, live or not', async (t) => {
  const kick = twoChannels();
  kick.addChannel({ id: 2001, slug: 'carol', name: 'Carol' });
  kick.goLive(2001, {
    stream_title: 'Late show',
    category: 'Chess',
    viewer_count: 1234,
    started_at: '2026-12-06T18:30:00Z',
  });
  const { gladys, app } = await start({ kick });
  t.after(app.stop);
  let ack = await gladys.fake.sceneAction('get_stream_status', {
    channel: 'https://kick.com/Carol',
  });
  assert.equal(ack.success, true);
  assert.deepEqual(ack.data.outputs, {
    is_live: true,
    channel_name: 'carol',
    viewer_count: 1234,
    title: 'Late show',
    game: 'Chess',
    uptime_minutes: 90,
  });

  ack = await gladys.fake.sceneAction('get_stream_status', { channel: 'bob' });
  assert.equal(ack.success, true);
  assert.equal(ack.data.outputs.is_live, false);
  assert.equal(ack.data.outputs.viewer_count, 0);
});

test('get_stream_status: unknown channel, invalid name, Kick failing: the action fails', async (t) => {
  const { gladys, kick, app } = await start();
  t.after(app.stop);
  let ack = await gladys.fake.sceneAction('get_stream_status', { channel: 'nobody' });
  assert.equal(ack.success, false);
  assert.match(ack.error.fr, /n'existe pas sur Kick/);

  ack = await gladys.fake.sceneAction('get_stream_status', { channel: '!!!' });
  assert.equal(ack.success, false);
  assert.match(ack.error.fr, /pas un nom de chaîne/);

  kick.failWith = { status: 500 };
  ack = await gladys.fake.sceneAction('get_stream_status', { channel: 'alice' });
  assert.equal(ack.success, false);
  assert.match(ack.error.fr, /injoignable/);
});

test('refresh_channels: reads now, fails when Kick fails', async (t) => {
  const { gladys, kick, app } = await start();
  t.after(app.stop);
  kick.goLive(1002);
  let ack = await gladys.fake.sceneAction('refresh_channels', {});
  assert.equal(ack.success, true);
  assert.deepEqual(ack.data.outputs, { live_count: 1 });
  assert.equal(gladys.fake.lastState('ext:kick:channel:1002:live'), 1);

  kick.failWith = { status: 502 };
  ack = await gladys.fake.sceneAction('refresh_channels', {});
  assert.equal(ack.success, false);
  assert.ok(ack.error.fr);
});

// --- widget -----------------------------------------------------------------

test('widget: live count, one row per channel with thumbnail, link and refresh button', async (t) => {
  const kick = twoChannels();
  kick.goLive(1001, { stream_title: 'Hello', category: 'Chess', viewer_count: 1500 });
  const { gladys, monitor, app } = await start({
    kick,
    // Alice was added in Gladys and renamed there.
    devices: [{ external_id: DEVICE, name: 'Alice (salon)', features: [] }],
  });
  t.after(app.stop);
  const ack = await gladys.fake.widgetGet('kick_channels', { settings: {}, language: 'fr' });
  assert.equal(ack.success, true);
  const { content } = ack.data;
  assert.doesNotThrow(() => validateWidgetContent(content));
  assert.ok(content.components.length <= 8);
  const [tile, list, button] = content.components;
  assert.equal(tile.value, 1);
  assert.equal(list.items.length, 2);
  const [alice, bob] = list.items;
  assert.equal(alice.title, 'Alice (salon)', 'the name given in Gladys');
  assert.equal(alice.subtitle.fr, 'Chess · 1,5k spectateurs');
  assert.equal(alice.description, 'Hello');
  assert.deepEqual(alice.links[0].url, 'https://kick.com/alice');
  assert.equal(bob.title, 'Bob');
  assert.match(alice.image, /^kick-1001-[0-9a-f]{10}$/);
  assert.match(bob.image, /^kick-1002-/);
  assert.equal(button.action.key, 'refresh');

  // The thumbnail is served in a smaller width; the profile picture as is.
  const small = smallerImageUrl(monitor.imageUrl(alice.image));
  assert.match(small, /\/480\.webp$/);
  kick.setImage(small, Buffer.from('thumb'));
  const image = await gladys.fake.widgetGetImage(alice.image);
  assert.equal(image.success, true);
  assert.equal(image.data.image ?? image.data, Buffer.from('thumb').toString('base64'));
  assert.equal((await gladys.fake.widgetGetImage('kick-9-0000000000')).success, false);
});

test('widget settings: chosen channels, live only, thumbnails and button hidden', async (t) => {
  const kick = twoChannels();
  kick.goLive(1002);
  const { gladys, app } = await start({ kick });
  t.after(app.stop);
  const {
    data: { content: data },
  } = await gladys.fake.widgetGet('kick_channels', {
    settings: { only_live: true, show_images: false, show_refresh: false, show_counter: false },
    language: 'en',
  });
  assert.deepEqual(
    data.components.map((c) => c.type),
    ['card-list'],
  );
  assert.equal(data.components[0].items.length, 1);
  assert.equal(data.components[0].items[0].title, 'Bob');
  assert.equal(data.components[0].items[0].image, undefined);

  const chosen = await gladys.fake.widgetGet('kick_channels', {
    settings: { channels: [DEVICE] },
    language: 'en',
  });
  assert.equal(chosen.data.content.components[1].items.length, 1);
  assert.equal(chosen.data.content.components[1].items[0].title, 'Alice');
});

test('widget: not configured, and the refresh action', async (t) => {
  const none = await start({ config: { client_id: '', client_secret: '' } });
  t.after(none.app.stop);
  const { data } = await none.gladys.fake.widgetGet('kick_channels', { settings: {} });
  assert.equal(data.content.components[0].type, 'text');

  const { gladys, kick, app } = await start();
  t.after(app.stop);
  let ack = await gladys.fake.widgetAction('kick_channels', 'refresh', {}, { settings: {} });
  assert.equal(ack.success, true);
  assert.equal(ack.data.message.fr, 'Chaînes rafraîchies');
  kick.failWith = { status: 503 };
  ack = await gladys.fake.widgetAction('kick_channels', 'refresh', {}, { settings: {} });
  assert.equal(ack.success, false);
  assert.match(ack.error.fr, /injoignable/);
  ack = await gladys.fake.widgetAction('kick_channels', 'nope', {}, { settings: {} });
  assert.equal(ack.success, false);
});

test('widget: the content keys stay in sync with the devices', async (t) => {
  const { gladys, app } = await start();
  t.after(app.stop);
  const { data } = await gladys.fake.widgetGet('kick_channels', { settings: {} });
  const externalIds = gladys.fake.discoveredDevices.map((d) => d.external_id);
  assert.equal(data.content.components[1].items.length, externalIds.length);
});

test('widget: a long category is shortened, the viewer count stays', async (t) => {
  const kick = twoChannels();
  const long = 'A very long category name that goes on and on forever and ever';
  kick.goLive(1001, { viewer_count: 123456 });
  kick.update(1001, { category: long });
  const { gladys, app } = await start({ kick });
  t.after(app.stop);
  const { data } = await gladys.fake.widgetGet('kick_channels', { settings: {} });
  for (const text of Object.values(data.content.components[1].items[0].subtitle)) {
    assert.ok(text.length <= 60, text);
    assert.match(text, /123[.,]5k/);
  }
});

test('get_stream_status respects the 429 pause', async (t) => {
  const { gladys, kick, monitor, app } = await start();
  t.after(app.stop);
  kick.failWith = { status: 429, headers: { 'Retry-After': '300' } };
  await monitor.poll();
  kick.failWith = null;
  const before = kick.requests.length;
  const ack = await gladys.fake.sceneAction('get_stream_status', { channel: 'alice' });
  assert.equal(ack.success, false);
  assert.match(ack.error.fr, /429/);
  assert.equal(kick.requests.length, before);
});
