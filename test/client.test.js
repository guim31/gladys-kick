// -----------------------------------------------------------------------------
// The Kick client against the fake Kick: app token, wrong credentials, token
// renewal, 429 with Retry-After, batching, image hosts.
// -----------------------------------------------------------------------------

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createKickClient,
  DEFAULT_RETRY_AFTER_S,
  KickAuthError,
  KickRateLimitError,
  liveStream,
  MAX_IMAGE_BYTES,
  parseRetryAfter,
} from '../src/kick/client.js';
import { CLIENT_ID, CLIENT_SECRET, createFakeKick } from './helpers/fakeKick.js';
import { createClock, twoChannels } from './helpers/setup.js';

function client(kick, options = {}) {
  return createKickClient({
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    fetch: kick.fetch,
    ...options,
  });
}

test('resolves channels by slug and reads their live streams with one app token', async () => {
  const kick = twoChannels();
  kick.goLive(1002, { stream_title: 'Live!', viewer_count: 3 });
  const kc = client(kick);
  const channels = await kc.getChannelsBySlug(['alice', 'bob', 'nobody']);
  assert.deepEqual(
    channels.map((c) => [c.broadcaster_user_id, c.slug]),
    [
      [1001, 'alice'],
      [1002, 'bob'],
    ],
  );
  const byId = await kc.getChannelsByIds([1001, 1002]);
  assert.deepEqual(
    byId.map((c) => [
      c.broadcaster_user_id,
      liveStream(c)?.stream_title,
      liveStream(c)?.viewer_count,
    ]),
    [
      [1001, undefined, undefined],
      [1002, 'Live!', 3],
    ],
  );
  const users = await kc.getUsers([1001]);
  assert.equal(users[0].name, 'Alice');
  const tokenRequests = kick.requests.filter((r) => r.url.startsWith('https://id.kick.com/'));
  assert.equal(tokenRequests.length, 1, 'the token is reused');
  assert.match(
    kick.requests.at(-2).url,
    /channels\?broadcaster_user_id=1001&broadcaster_user_id=1002$/,
  );
});

test('wrong Client Secret: KickAuthError, and the secret never appears in the message', async () => {
  const kick = createFakeKick();
  const kc = createKickClient({
    clientId: CLIENT_ID,
    clientSecret: 'wrong-secret',
    fetch: kick.fetch,
  });
  await assert.rejects(kc.authenticate(), (err) => {
    assert.ok(err instanceof KickAuthError);
    assert.equal(err.status, 401);
    assert.doesNotMatch(err.message, /wrong-secret/);
    return true;
  });
});

test('a revoked token is renewed once, a second refusal is an auth error', async () => {
  const kick = twoChannels();
  const kc = client(kick);
  await kc.getChannelsBySlug(['alice']);
  kick.revokeTokens();
  const [channel] = await kc.getChannelsBySlug(['alice']);
  assert.equal(channel.slug, 'alice');

  kick.failWith = { status: 403 };
  await assert.rejects(kc.getChannelsBySlug(['alice']), KickAuthError);
});

test('the token is renewed a minute before it expires', async () => {
  const kick = twoChannels();
  kick.expiresIn = 3600;
  const clock = createClock();
  const kc = client(kick, { now: clock.now });
  await kc.getChannelsBySlug(['alice']);
  clock.advance(3600_000 - 30_000);
  await kc.getChannelsBySlug(['alice']);
  const tokenRequests = kick.requests.filter((r) => r.url.startsWith('https://id.kick.com/'));
  assert.equal(tokenRequests.length, 2);
});

test('429 on the API or on the token endpoint: KickRateLimitError with the delay', async () => {
  const kick = twoChannels();
  const kc = client(kick);
  kick.failWith = { status: 429, headers: { 'Retry-After': '42' } };
  await assert.rejects(kc.getChannelsByIds([1001]), (err) => {
    assert.ok(err instanceof KickRateLimitError);
    assert.equal(err.retryAfter, 42);
    return true;
  });

  const other = client(kick);
  kick.tokenFailWith = { status: 429 };
  await assert.rejects(other.authenticate(), (err) => {
    assert.ok(err instanceof KickRateLimitError);
    assert.equal(err.retryAfter, DEFAULT_RETRY_AFTER_S);
    return true;
  });
});

test('Retry-After: seconds, HTTP date, or the default', () => {
  const now = Date.parse('2026-12-06T20:00:00Z');
  assert.equal(parseRetryAfter('30', now), 30);
  assert.equal(parseRetryAfter('Sun, 06 Dec 2026 20:02:00 GMT', now), 120);
  assert.equal(parseRetryAfter(null, now), DEFAULT_RETRY_AFTER_S);
  assert.equal(parseRetryAfter('soon', now), DEFAULT_RETRY_AFTER_S);
});

test('more than 50 channels are read in several requests', async () => {
  const kick = createFakeKick();
  const ids = [];
  for (let i = 1; i <= 60; i += 1) {
    kick.addChannel({ id: i, slug: `streamer${i}` });
    kick.goLive(i);
    ids.push(i);
  }
  const found = await client(kick).getChannelsByIds(ids);
  assert.equal(found.filter(liveStream).length, 60);
});

test('images: only https Kick hosts, at most the size the core accepts', async () => {
  const kick = twoChannels();
  const kc = client(kick);
  const url = 'https://images.kick.com/video_thumbnails/alice/AbCdEf/480.webp';
  kick.setImage(url, Buffer.from('RIFF....WEBP'));
  assert.equal(await kc.fetchImage(url), Buffer.from('RIFF....WEBP').toString('base64'));
  await assert.rejects(kc.fetchImage('https://evil.example/x.webp'), /Refusing/);
  await assert.rejects(kc.fetchImage('http://images.kick.com/x.webp'), /Refusing/);
  await assert.rejects(kc.fetchImage('https://notkick.com/x.webp'), /Refusing/);
  const big = 'https://images.kick.com/video_thumbnails/alice/AbCdEf/1080.webp';
  kick.setImage(big, Buffer.alloc(MAX_IMAGE_BYTES + 1));
  await assert.rejects(kc.fetchImage(big), /too large/);
});

test('liveStream: the stream of a live channel, null offline (zero start time ignored)', () => {
  // A /channels entry as the OpenAPI description shows it, anonymized.
  const live = {
    broadcaster_user_id: 123,
    slug: 'john-doe',
    stream_title: 'My first stream',
    category: { id: 101, name: 'Old School Runescape', thumbnail: '' },
    stream: { is_live: true, start_time: '2026-12-06T19:00:00Z', viewer_count: 67, thumbnail: 't' },
  };
  assert.deepEqual(liveStream(live), {
    started_at: '2026-12-06T19:00:00Z',
    viewer_count: 67,
    stream_title: 'My first stream',
    category: live.category,
    thumbnail: 't',
  });
  const offline = { ...live, stream: { is_live: false, start_time: '0001-01-01T00:00:00Z' } };
  assert.equal(liveStream(offline), null);
  assert.equal(liveStream({}), null);
});

test('images: a redirect is not followed', async () => {
  const calls = [];
  const kc = createKickClient({
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    fetch: async (url, init) => {
      calls.push(init.redirect);
      return new Response('x');
    },
  });
  await kc.fetchImage('https://files.kick.com/a.webp');
  assert.deepEqual(calls, ['error']);
});
