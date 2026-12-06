// -----------------------------------------------------------------------------
// Integration configuration.
//
// Filled in by the user in the Configuration screen, from the `config_schema`
// of `gladys-assistant-integration.json`. This module provides the defaults and
// normalizes the received object, so the rest of the code never deals with
// `undefined`, strings typed in a number field or a channel list pasted with
// links and `@` signs.
// -----------------------------------------------------------------------------

import { LANGUAGES } from './i18n.js';

// Defaults: they MUST stay consistent with the `default` values declared in the
// manifest `config_schema` (checked by test/manifest.test.js).
export const DEFAULT_CONFIG = {
  client_id: '',
  client_secret: '',
  channels: '',
  // Seconds between two reads of the Kick API. One request covers up to 50
  // channels; Kick publishes no quota, two minutes stays gentle.
  poll_frequency: 120,
  // Language of the feature names and of the start time (fixed by Gladys when
  // the device is created: a device integration does not receive the user's
  // language).
  language: 'fr',
};

export const MIN_POLL_FREQUENCY = 120;
export const MAX_POLL_FREQUENCY = 3600;

// The Kick API answers up to 50 channels per request (`slug` or
// `broadcaster_user_id`): more would need several requests per poll for a
// dashboard nobody can read anyway.
export const MAX_CHANNELS = 50;

// Kick channel slugs: lowercase letters, digits, dashes and underscores, 25
// characters at most (the API refuses longer ones).
const SLUG_PATTERN = /^[a-z0-9][a-z0-9_-]{0,24}$/;

/**
 * Turn the free text of the `channels` field into Kick channel slugs.
 *
 * Users paste what they have at hand: `xqc`, `@xQc`, `https://kick.com/xqc`,
 * one per line or comma-separated. Everything becomes a lowercase slug; what
 * still is not one is reported, so the "Test the connection" action can name
 * it.
 *
 * @param {unknown} raw the `channels` config value
 * @returns {{ slugs: string[], invalid: string[] }}
 */
export function parseChannels(raw) {
  const slugs = [];
  const invalid = [];
  for (const entry of String(raw ?? '').split(/[\s,;]+/)) {
    if (!entry) {
      continue;
    }
    const slug = entry
      .replace(/^(https?:\/\/)?(www\.|m\.)?kick\.com\//i, '')
      .replace(/^@/, '')
      .replace(/[/?#].*$/, '')
      .toLowerCase();
    if (!SLUG_PATTERN.test(slug)) {
      invalid.push(entry);
    } else if (!slugs.includes(slug)) {
      slugs.push(slug);
    }
  }
  return { slugs: slugs.slice(0, MAX_CHANNELS), invalid };
}

/**
 * Merge the user config with the defaults.
 * @param {Record<string, unknown>} raw config returned by the SDK
 */
export function normalizeConfig(raw = {}) {
  const pollFrequency = Number(raw.poll_frequency ?? DEFAULT_CONFIG.poll_frequency);
  return {
    ...DEFAULT_CONFIG,
    ...raw,
    client_id: String(raw.client_id ?? '').trim(),
    client_secret: String(raw.client_secret ?? '').trim(),
    channels: String(raw.channels ?? ''),
    poll_frequency: Number.isFinite(pollFrequency)
      ? Math.round(Math.min(MAX_POLL_FREQUENCY, Math.max(MIN_POLL_FREQUENCY, pollFrequency)))
      : DEFAULT_CONFIG.poll_frequency,
    language: LANGUAGES.includes(raw.language) ? raw.language : DEFAULT_CONFIG.language,
  };
}

/** Whether the config carries what the Kick API needs. */
export function hasCredentials(config) {
  return config.client_id !== '' && config.client_secret !== '';
}
