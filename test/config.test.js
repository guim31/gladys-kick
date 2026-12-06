import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CONFIG, MAX_CHANNELS, normalizeConfig, parseChannels } from '../src/config.js';

test('channel names, @names and kick.com links become slugs', () => {
  assert.deepEqual(
    parseChannels('xQc, @Alice\nhttps://kick.com/bob?ref=x ; www.kick.com/carol_tv/videos alice'),
    { slugs: ['xqc', 'alice', 'bob', 'carol_tv'], invalid: [] },
  );
  assert.deepEqual(parseChannels('ok, bad!name, ' + 'a'.repeat(26)), {
    slugs: ['ok'],
    invalid: ['bad!name', 'a'.repeat(26)],
  });
  assert.deepEqual(parseChannels(undefined), { slugs: [], invalid: [] });
});

test('50 channels at most', () => {
  const many = Array.from({ length: 60 }, (_, i) => `streamer${i}`).join(',');
  assert.equal(parseChannels(many).slugs.length, MAX_CHANNELS);
});

test('the interval stays between 2 minutes and an hour, the language among the four', () => {
  assert.deepEqual(normalizeConfig(), DEFAULT_CONFIG);
  assert.equal(normalizeConfig({ poll_frequency: '30' }).poll_frequency, 120);
  assert.equal(normalizeConfig({ poll_frequency: 99999 }).poll_frequency, 3600);
  assert.equal(normalizeConfig({ poll_frequency: 'abc' }).poll_frequency, 120);
  assert.equal(normalizeConfig({ language: 'it' }).language, 'fr');
  assert.equal(normalizeConfig({ language: 'es' }).language, 'es');
  assert.equal(normalizeConfig({ client_id: ' id ' }).client_id, 'id');
});
