// -----------------------------------------------------------------------------
// Device type: KICK CHANNEL
//
// One Gladys device per watched channel, read-only, with the feature keys of
// the Twitch integration (prohand/gladys-twitch) so a user of both finds the
// same names:
//   - live      0/1, the channel is streaming        (scene "device state")
//   - viewers   current viewer count                 (dashboard, charts)
//   - uptime    minutes since the stream started     ("live for 2 h" scenes)
//   - title     title of the stream                  (text)
//   - game      category streamed                    (text)
//   - started   start of the stream, local time      (text: Gladys has no date type)
//
// The external id is built from the Kick BROADCASTER USER ID, never the slug:
// a streamer can rename their channel, and Gladys keys the device, its
// history, its scenes and its dashboards on that id.
// -----------------------------------------------------------------------------

import {
  DEVICE_FEATURE_CATEGORIES,
  DEVICE_FEATURE_TYPES,
  DEVICE_FEATURE_UNITS,
} from '@gladysassistant/integration-sdk';
import { LOCALES, pick } from '../i18n.js';

export const DEVICE_TYPE = 'channel';

export const FEATURES = {
  LIVE: 'live',
  VIEWERS: 'viewers',
  UPTIME: 'uptime',
  TITLE: 'title',
  GAME: 'game',
  STARTED: 'started',
};

/** Feature names, fixed by Gladys when the device is created. */
export const NAMES = {
  en: {
    live: 'Live',
    viewers: 'Viewers',
    uptime: 'Live for',
    title: 'Stream title',
    game: 'Category',
    started: 'Stream start',
  },
  fr: {
    live: 'En direct',
    viewers: 'Spectateurs',
    uptime: 'En direct depuis',
    title: 'Titre du direct',
    game: 'Catégorie',
    started: 'Début du direct',
  },
  de: {
    live: 'Live',
    viewers: 'Zuschauer',
    uptime: 'Live seit',
    title: 'Stream-Titel',
    game: 'Kategorie',
    started: 'Stream-Beginn',
  },
  es: {
    live: 'En directo',
    viewers: 'Espectadores',
    uptime: 'En directo desde',
    title: 'Título del directo',
    game: 'Categoría',
    started: 'Inicio del directo',
  },
};

// The margin covers a clock gone wrong or a marathon stream.
const MAX_UPTIME_MINUTES = 7 * 24 * 60;

export function channelIds(gladys, broadcasterId) {
  return gladys.externalIds(DEVICE_TYPE, String(broadcasterId));
}

export function channelUrl(slug) {
  return `https://kick.com/${slug}`;
}

/**
 * The discovery payload of one channel.
 * @param {object} channel `{ id, slug, name }` (id: the broadcaster user id)
 * @param {string} language a key of LANGUAGES, for the feature names
 */
export function buildChannelDevice(gladys, channel, language) {
  const ids = channelIds(gladys, channel.id);
  const names = pick(language, NAMES);
  // Every feature declares min/max: Gladys stores them NOT NULL.
  const feature = (key, category, type, extra) => ({
    name: names[key],
    external_id: ids.feature(key),
    category,
    type,
    read_only: true,
    has_feedback: false,
    keep_history: true,
    ...extra,
  });
  return {
    name: `Kick ${channel.name || channel.slug}`,
    external_id: ids.device,
    // The container reads every channel in one request on its own timer:
    // Gladys would poll each device on its own.
    should_poll: false,
    params: [
      { name: 'slug', value: channel.slug },
      { name: 'url', value: channelUrl(channel.slug) },
    ],
    features: [
      // A read-only binary switch: the one binary Gladys renders as on/off
      // everywhere (dashboard, scene "device state" trigger and condition).
      feature(FEATURES.LIVE, DEVICE_FEATURE_CATEGORIES.SWITCH, DEVICE_FEATURE_TYPES.SWITCH.BINARY, {
        min: 0,
        max: 1,
      }),
      feature(
        FEATURES.VIEWERS,
        DEVICE_FEATURE_CATEGORIES.COUNTER_SENSOR,
        DEVICE_FEATURE_TYPES.SENSOR.INTEGER,
        { min: 0, max: 100_000_000 },
      ),
      feature(
        FEATURES.UPTIME,
        DEVICE_FEATURE_CATEGORIES.DURATION,
        DEVICE_FEATURE_TYPES.DURATION.INTEGER,
        { min: 0, max: MAX_UPTIME_MINUTES, unit: DEVICE_FEATURE_UNITS.MINUTES },
      ),
      feature(FEATURES.TITLE, DEVICE_FEATURE_CATEGORIES.TEXT, DEVICE_FEATURE_TYPES.TEXT.TEXT, {
        min: 0,
        max: 0,
        keep_history: false,
      }),
      feature(FEATURES.GAME, DEVICE_FEATURE_CATEGORIES.TEXT, DEVICE_FEATURE_TYPES.TEXT.TEXT, {
        min: 0,
        max: 0,
        keep_history: false,
      }),
      feature(FEATURES.STARTED, DEVICE_FEATURE_CATEGORIES.TEXT, DEVICE_FEATURE_TYPES.TEXT.TEXT, {
        min: 0,
        max: 0,
        keep_history: false,
      }),
    ],
  };
}

/** Whole minutes since `startedAt` (ISO date), 0 when unknown. */
export function uptimeMinutes(startedAt, now) {
  const started = Date.parse(startedAt ?? '');
  if (Number.isNaN(started)) {
    return 0;
  }
  return Math.min(MAX_UPTIME_MINUTES, Math.max(0, Math.floor((now - started) / 60_000)));
}

/**
 * The start of a stream, written in the language of the configuration and
 * the time zone of Gladys (the supervisor injects `TZ`): "06/12/2026 21:04".
 * Empty when the date is unknown.
 */
export function formatStart(startedAt, language, timeZone) {
  const started = Date.parse(startedAt ?? '');
  if (Number.isNaN(started)) {
    return '';
  }
  const format = (zone) =>
    new Intl.DateTimeFormat(pick(language, LOCALES), {
      dateStyle: 'short',
      timeStyle: 'short',
      ...(zone ? { timeZone: zone } : {}),
    }).format(new Date(started));
  try {
    return format(timeZone);
  } catch {
    // A `TZ` Intl does not know: the process default rather than nothing.
    return format(undefined);
  }
}

/**
 * The states of one channel, in the `publishStates` format.
 *
 * Offline, the title, the category and the start are left alone: they keep
 * the last stream's, which is what a dashboard wants to show ("last streamed:
 * ..."). A text state is never empty (Gladys ignores it).
 *
 * @param {object | null} stream the Kick livestream, `null` when offline
 * @param {{ now: number, language: string, timeZone?: string }} context
 */
export function buildChannelStates(gladys, broadcasterId, stream, context) {
  const ids = channelIds(gladys, broadcasterId);
  const state = (key, value) => ({ device_feature_external_id: ids.feature(key), state: value });
  const text = (key, value) => ({ device_feature_external_id: ids.feature(key), text: value });
  if (!stream) {
    return [state(FEATURES.LIVE, 0), state(FEATURES.VIEWERS, 0), state(FEATURES.UPTIME, 0)];
  }
  const states = [
    state(FEATURES.LIVE, 1),
    state(FEATURES.VIEWERS, Math.max(0, Math.round(Number(stream.viewer_count) || 0))),
    state(FEATURES.UPTIME, uptimeMinutes(stream.started_at, context.now)),
  ];
  if (stream.stream_title) {
    states.push(text(FEATURES.TITLE, String(stream.stream_title)));
  }
  if (stream.category?.name) {
    states.push(text(FEATURES.GAME, String(stream.category.name)));
  }
  const started = formatStart(stream.started_at, context.language, context.timeZone);
  if (started) {
    states.push(text(FEATURES.STARTED, started));
  }
  return states;
}
