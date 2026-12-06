// -----------------------------------------------------------------------------
// The channel monitor: the heart of the integration.
//
// Every `poll_frequency` seconds, ONE request to `/public/v1/channels` (by
// broadcaster id, up to 50 per request) tells which of the watched channels
// are live, with their stream. From the
// answer the monitor:
//   - publishes the states of the channel devices (only what changed);
//   - fires the scene triggers on the transitions: stream started, stream
//     ended, category changed;
//   - reports the connection status and the per-device transport badge;
//   - keeps the snapshot the dashboard widget renders.
//
// It drives its own timer instead of Gladys' `should_poll`: Gladys would poll
// each device on its own (and only every minute at most), where a single
// request covers them all.
// -----------------------------------------------------------------------------

import { createLogger, DEVICE_TRANSPORTS } from '@gladysassistant/integration-sdk';
import { createHash } from 'node:crypto';
import { hasCredentials, parseChannels } from '../config.js';
import {
  buildChannelDevice,
  buildChannelStates,
  channelIds,
  channelUrl,
  FEATURES,
  formatStart,
  uptimeMinutes,
} from '../devices/channel.js';
import { createKickClient, KickAuthError, KickRateLimitError, liveStream } from './client.js';

const logger = createLogger({ name: 'monitor' });

// Scene trigger keys, as declared in the manifest `scene_triggers` field.
// Scenes store them: never rename one. Same keys as the Twitch integration.
export const SCENE_TRIGGERS = {
  STREAM_ONLINE: 'stream_online',
  STREAM_OFFLINE: 'stream_offline',
  CATEGORY_CHANGED: 'category_changed',
};

// A live stream left out of one answer (a cache, a hiccup) must not end it:
// a channel is only declared offline once it is missing from this many
// answers in a row, or a scene would announce the end of a stream that never
// stopped, and its start again two minutes later.
export const OFFLINE_CONFIRMATIONS = 2;

// A stable value is re-sent every hour, so it stays recently dated in Gladys
// (the front shows "no recent value" after 48 hours).
const STATE_HEARTBEAT_MS = 60 * 60 * 1000;

// A live thumbnail changes during the stream, while the core caches a widget
// image one hour by key: the key changes every 15 minutes.
const THUMBNAIL_PERIOD_MS = 15 * 60 * 1000;

export const STATUS_MESSAGES = {
  noCredentials: {
    en: 'Enter the Client ID and Client Secret of your Kick application.',
    fr: 'Saisissez le Client ID et le Client Secret de votre application Kick.',
    de: 'Gib die Client-ID und das Client-Secret deiner Kick-Anwendung ein.',
    es: 'Introduzca el Client ID y el Client Secret de su aplicación de Kick.',
  },
  authRefused: {
    en: 'Kick refused the Client ID or Client Secret.',
    fr: 'Kick a refusé le Client ID ou le Client Secret.',
    de: 'Kick hat die Client-ID oder das Client-Secret abgelehnt.',
    es: 'Kick ha rechazado el Client ID o el Client Secret.',
  },
  rateLimited: {
    en: 'Kick limits the requests for now (429): reading again in a few minutes.',
    fr: 'Kick limite les requêtes pour le moment (429) : nouvelle lecture dans quelques minutes.',
    de: 'Kick begrenzt gerade die Anfragen (429): neuer Versuch in ein paar Minuten.',
    es: 'Kick limita las solicitudes por ahora (429): nueva lectura en unos minutos.',
  },
  unreachable: {
    en: 'Kick cannot be reached, retrying at the next refresh.',
    fr: 'Kick est injoignable, nouvel essai au prochain rafraîchissement.',
    de: 'Kick ist nicht erreichbar, neuer Versuch bei der nächsten Aktualisierung.',
    es: 'No se puede acceder a Kick, se reintentará en la próxima actualización.',
  },
};

/** Short, stable hash: the widget image key changes with the image. */
function shortHash(text) {
  return createHash('sha256').update(text).digest('hex').slice(0, 10);
}

/** The status message of an API error. */
export function failureMessage(err) {
  if (err instanceof KickAuthError) {
    return STATUS_MESSAGES.authRefused;
  }
  if (err instanceof KickRateLimitError) {
    return STATUS_MESSAGES.rateLimited;
  }
  return STATUS_MESSAGES.unreachable;
}

/**
 * @param {object} options
 * @param {import('@gladysassistant/integration-sdk').GladysIntegration} options.gladys
 * @param {{ load(): Promise<object>, save(channels: object): Promise<void> }} options.stateStore
 * @param {typeof createKickClient} [options.createClient] injected by the tests
 * @param {() => number} [options.now]
 * @param {string} [options.timeZone] defaults to the `TZ` the supervisor injects
 * @param {() => void} [options.onChange] called when what the widget shows changed
 * @param {(devices: object[]) => Promise<void>} [options.onResolved] called with the
 *   devices when a resolution that had failed finally succeeds during a poll
 */
export function createMonitor({
  gladys,
  stateStore,
  createClient = createKickClient,
  now = () => Date.now(),
  timeZone = process.env.TZ,
  onChange = () => {},
  onResolved = async () => {},
}) {
  let config = null;
  let client = null;
  // Watched channels, by broadcaster id: `{ channel, stream, misses }`.
  let channels = new Map();
  let unknownSlugs = [];
  let invalidEntries = [];
  // Last state seen of every channel, persisted (see stateStore.js).
  let known = null;
  let timer = null;
  let lastStatus = null;
  let lastTransport = null;
  let lastPollAt = null;
  let pausedUntil = 0;
  // The last resolution of the channel list failed (Kick down, 429, network
  // not ready at boot): the polls retry it.
  let needsResolve = false;
  // Bumped by stop(): a poll already running does not re-arm the timer.
  let generation = 0;
  // Whether the last Kick request failed: a failure that repeats is logged
  // once, and once more when Kick answers again.
  let failing = false;
  // One Kick round at a time: a configuration saved during a poll waits for
  // it instead of interleaving two views of the channels.
  let queue = Promise.resolve();

  function exclusive(task) {
    const run = queue.then(task, task);
    queue = run.catch(() => {});
    return run;
  }

  const context = () => ({ now: now(), language: config?.language ?? 'fr', timeZone });

  async function reportStatus(connected, message) {
    const key = connected ? 'ok' : JSON.stringify(message);
    if (key === lastStatus) {
      return;
    }
    try {
      await gladys.setConnectionStatus(connected, message);
      // Remembered once Gladys has it: a failed send is tried again.
      lastStatus = key;
    } catch (err) {
      logger.debug(`setConnectionStatus failed: ${err.message}`);
    }
  }

  async function reportTransport(transport) {
    if (transport === lastTransport || channels.size === 0) {
      return;
    }
    lastTransport = transport;
    const entries = [...channels.keys()].map((id) => ({
      external_id: channelIds(gladys, id).device,
      transport,
    }));
    await gladys
      .publishTransports(entries)
      .catch((err) => logger.debug(`publishTransports failed: ${err.message}`));
  }

  async function reportFailure(err) {
    if (err instanceof KickRateLimitError) {
      pausedUntil = now() + err.retryAfter * 1000;
    }
    if (!failing) {
      failing = true;
      logger.warn(`Kick request failed: ${err.message}`);
    } else {
      logger.debug(`Kick request failed again: ${err.message}`);
    }
    await reportStatus(false, failureMessage(err));
    await reportTransport(DEVICE_TRANSPORTS.UNREACHABLE);
  }

  async function reportSuccess() {
    if (failing) {
      failing = false;
      logger.info('Kick answers again');
    }
    await reportStatus(true);
  }

  async function loadKnown() {
    if (known === null) {
      known = await stateStore.load();
    }
    return known;
  }

  async function publishEvent(key, data) {
    logger.debug(`Scene event ${key} <- ${data.slug}`);
    // A refused event (429, Gladys restarting) must not stop the poll: the
    // states are already published, only that scene run is lost.
    await gladys
      .publishSceneEvent(key, data)
      .catch((err) => logger.warn(`publishSceneEvent ${key} failed: ${err.message}`));
  }

  /** The states of one channel, the last texts included while offline. */
  function statesOf(id, stream) {
    const states = buildChannelStates(gladys, id, stream, context());
    if (!stream) {
      const last = known?.[id] ?? {};
      const ids = channelIds(gladys, id);
      const started = formatStart(last.last_started_at, context().language, timeZone);
      for (const [key, text] of [
        [FEATURES.TITLE, last.title],
        [FEATURES.GAME, last.game],
        [FEATURES.STARTED, started],
      ]) {
        if (text) {
          states.push({ device_feature_external_id: ids.feature(key), text });
        }
      }
    }
    return states;
  }

  /**
   * Compare one channel with what was last seen, and list the events.
   * @returns {boolean} whether the states of the channel are to be published
   */
  function diffChannel(entry, stream, events) {
    const { channel } = entry;
    const previous = known[channel.id];
    const base = {
      channel: channelIds(gladys, channel.id).device,
      channel_name: channel.name || channel.slug,
      slug: channel.slug,
    };

    if (stream) {
      entry.misses = 0;
      const game = stream.category?.name ?? '';
      // A channel seen for the first time (just added to the list) is a
      // baseline, not an event: it did not "just" start streaming. Kick gives
      // livestreams no id: the start time tells two streams apart.
      if (previous && (!previous.live || previous.started_at !== (stream.started_at ?? null))) {
        events.push([
          SCENE_TRIGGERS.STREAM_ONLINE,
          { ...base, title: stream.stream_title ?? '', game, url: channelUrl(channel.slug) },
        ]);
      } else if (previous?.live && previous.game && game && previous.game !== game) {
        events.push([
          SCENE_TRIGGERS.CATEGORY_CHANGED,
          { ...base, game, previous_game: previous.game, title: stream.stream_title ?? '' },
        ]);
      }
      known[channel.id] = {
        live: true,
        started_at: stream.started_at ?? null,
        last_started_at: stream.started_at || previous?.last_started_at || null,
        game: game || previous?.game || '',
        title: stream.stream_title || previous?.title || '',
      };
      entry.stream = stream;
      return true;
    }

    if (previous?.live) {
      entry.misses += 1;
      if (entry.misses < OFFLINE_CONFIRMATIONS) {
        // Not confirmed yet: keep showing the stream as it was (and publish
        // nothing, after a restart the stream is not in memory yet).
        return false;
      }
      events.push([
        SCENE_TRIGGERS.STREAM_OFFLINE,
        { ...base, duration_minutes: uptimeMinutes(previous.started_at, now()) },
      ]);
    }
    entry.misses = 0;
    entry.stream = null;
    known[channel.id] = { ...previous, live: false, started_at: null };
    return true;
  }

  /** What the widget shows, to nudge it only when it changed. */
  function widgetSignature() {
    return JSON.stringify(
      [...channels.values()].map((e) => [e.channel.id, e.stream?.category?.name, !!e.stream]),
    );
  }

  /** The 429 pause still running, as the error to report, or `null`. */
  function pauseError() {
    return now() < pausedUntil
      ? new KickRateLimitError(Math.ceil((pausedUntil - now()) / 1000))
      : null;
  }

  async function pollNow() {
    if (!client) {
      return {};
    }
    const paused = pauseError();
    if (paused) {
      logger.debug('Poll skipped: Kick rate limit pause');
      return { error: paused };
    }
    if (needsResolve) {
      try {
        await resolveNow();
      } catch (err) {
        return { error: err };
      }
      await onResolved(monitor.devices());
    }
    if (channels.size === 0) {
      return {};
    }
    await loadKnown();
    let found;
    try {
      found = await client.getChannelsByIds([...channels.keys()]);
    } catch (err) {
      await reportFailure(err);
      return { error: err };
    }
    const byId = new Map(found.map((raw) => [String(raw.broadcaster_user_id), liveStream(raw)]));
    const before = widgetSignature();
    const states = [];
    const events = [];
    for (const [id, entry] of channels) {
      if (diffChannel(entry, byId.get(id) ?? null, events)) {
        states.push(...statesOf(id, entry.stream));
      }
    }
    lastPollAt = now();
    logger.debug(`Poll: ${[...byId.values()].filter(Boolean).length} of ${channels.size} live`);

    try {
      await gladys.publishChangedStates(states, { heartbeat: STATE_HEARTBEAT_MS });
    } catch (err) {
      // Re-sent by the next poll: publishChangedStates only remembers what
      // Gladys accepted.
      logger.warn(`publishChangedStates failed: ${err.message}`);
    }
    for (const [key, data] of events) {
      await publishEvent(key, data);
    }
    // Forget the channels no longer watched: re-added later, they start from
    // a fresh baseline instead of a stale "live".
    for (const id of Object.keys(known)) {
      if (!channels.has(id)) {
        delete known[id];
      }
    }
    await stateStore.save(known);
    await reportSuccess();
    await reportTransport(DEVICE_TRANSPORTS.CLOUD);
    if (widgetSignature() !== before) {
      onChange();
    }
    return {};
  }

  async function resolveNow() {
    const { slugs, invalid } = parseChannels(config?.channels);
    invalidEntries = invalid;
    if (!client) {
      channels = new Map();
      unknownSlugs = [];
      await reportStatus(false, STATUS_MESSAGES.noCredentials);
      return;
    }
    let found;
    needsResolve = slugs.length > 0;
    try {
      if (slugs.length > 0) {
        found = await client.getChannelsBySlug(slugs);
      } else {
        // No channel yet: still check the credentials, so the status tells
        // the truth before the first channel is added.
        await client.authenticate();
        found = [];
      }
    } catch (err) {
      await reportFailure(err);
      throw err;
    }
    // The names and profile pictures are a nicety: without them the slug
    // names the device and the widget shows no avatar.
    let users = [];
    try {
      users =
        found.length > 0 ? await client.getUsers(found.map((c) => c.broadcaster_user_id)) : [];
    } catch (err) {
      if (err instanceof KickRateLimitError) {
        // The next request would be refused too: pause like any 429.
        await reportFailure(err);
        throw err;
      }
      logger.debug(`Kick users not read: ${err.message}`);
    }
    needsResolve = false;
    const userById = new Map(users.map((user) => [String(user.user_id), user]));
    const resolved = new Set(found.map((c) => String(c.slug).toLowerCase()));
    unknownSlugs = slugs.filter((slug) => !resolved.has(slug));
    if (unknownSlugs.length > 0) {
      logger.warn(`Unknown Kick channels: ${unknownSlugs.join(', ')}`);
    }
    const previous = channels;
    channels = new Map();
    for (const raw of found) {
      const id = String(raw.broadcaster_user_id);
      const user = userById.get(id);
      const before = previous.get(id);
      channels.set(id, {
        channel: {
          id,
          slug: String(raw.slug).toLowerCase(),
          name: user?.name || before?.channel.name || '',
          avatarUrl: user?.profile_picture || before?.channel.avatarUrl || '',
          bannerUrl: raw.banner_picture || '',
        },
        stream: before?.stream ?? null,
        misses: 0,
      });
    }
    // A new channel list needs its badge, whatever the last one was.
    lastTransport = null;
    await reportSuccess();
  }

  function schedule() {
    clearTimeout(timer);
    if (!config) {
      return;
    }
    const armed = generation;
    timer = setTimeout(async () => {
      await exclusive(pollNow).catch((err) => logger.error(`Poll failed: ${err.message}`));
      if (armed === generation) {
        schedule();
      }
    }, config.poll_frequency * 1000);
    // The timer alone must not keep the process alive (tests, shutdown).
    timer.unref?.();
  }

  const monitor = {
    /**
     * Apply a configuration: new credentials, new channel list. Resolves the
     * channels (slug -> broadcaster id) and returns the devices to publish.
     */
    configure(newConfig) {
      return exclusive(async () => {
        const credentialsChanged =
          !config ||
          config.client_id !== newConfig.client_id ||
          config.client_secret !== newConfig.client_secret;
        config = newConfig;
        // A (re)connection or a new configuration: tell Gladys the status
        // again, whatever was last sent.
        lastStatus = null;
        if (credentialsChanged) {
          client = hasCredentials(config)
            ? createClient({
                clientId: config.client_id,
                clientSecret: config.client_secret,
                now,
              })
            : null;
          pausedUntil = 0;
        }
        await resolveNow();
        return monitor.devices();
      });
    },

    /** Discovery payload of the watched channels. */
    devices() {
      return [...channels.values()].map(({ channel }) =>
        buildChannelDevice(gladys, channel, config?.language),
      );
    },

    /**
     * Read the live streams now (also run by the timer). Never throws:
     * resolves `{ error }` when Kick failed (already reported to Gladys).
     */
    poll() {
      return exclusive(pollNow);
    },

    /** Poll unless the timer did it less than half a period ago (onPoll fallback). */
    pollIfDue() {
      const period = (config?.poll_frequency ?? 120) * 1000;
      if (lastPollAt !== null && now() - lastPollAt < period / 2) {
        return Promise.resolve();
      }
      return monitor.poll();
    },

    /**
     * Publish again every state of the channels as last read, without asking
     * Kick: a device just added in Gladys gets its values at once.
     */
    republish() {
      return exclusive(async () => {
        if (channels.size === 0) {
          return;
        }
        await loadKnown();
        const states = [...channels].flatMap(([id, entry]) => statesOf(id, entry.stream));
        await gladys
          .publishChangedStates(states, { heartbeat: STATE_HEARTBEAT_MS })
          .catch((err) => logger.warn(`publishChangedStates failed: ${err.message}`));
      });
    },

    /** Poll now, then every `poll_frequency` seconds. */
    async start() {
      try {
        await monitor.poll();
      } finally {
        // Whatever happened to the first poll, the loop runs.
        schedule();
      }
    },

    stop() {
      generation += 1;
      clearTimeout(timer);
      timer = null;
    },

    /** The 429 pause still running, as a KickRateLimitError, or `null`. */
    pauseError,

    /** The Kick client of the current credentials, `null` without them. */
    client() {
      return client;
    },

    /**
     * What the widget and the actions read: every watched channel, live ones
     * first (most viewers first), then the others by name.
     */
    snapshot() {
      const list = [...channels.values()].map(({ channel, stream }) => ({
        id: channel.id,
        slug: channel.slug,
        name: channel.name || channel.slug,
        externalId: channelIds(gladys, channel.id).device,
        live: Boolean(stream),
        viewers: Math.max(0, Math.round(Number(stream?.viewer_count) || 0)),
        game: stream?.category?.name || known?.[channel.id]?.game || '',
        title: stream?.stream_title || known?.[channel.id]?.title || '',
        uptime: stream ? uptimeMinutes(stream.started_at, now()) : 0,
        // Live: the stream thumbnail; offline: the profile picture, else the banner.
        imageUrl: (stream && stream.thumbnail) || channel.avatarUrl || channel.bannerUrl || '',
      }));
      list.sort((a, b) => b.live - a.live || b.viewers - a.viewers || a.name.localeCompare(b.name));
      return {
        channels: list,
        unknownSlugs: [...unknownSlugs],
        invalidEntries: [...invalidEntries],
        lastPollAt,
        configured: client !== null,
      };
    },

    /**
     * Image key of a channel for the widget: it changes with the image URL,
     * and every 15 minutes for a live thumbnail, since the core caches an
     * image one hour by key.
     */
    imageKey(entry, at = now()) {
      if (!entry.imageUrl) {
        return null;
      }
      const period = entry.live ? Math.floor(at / THUMBNAIL_PERIOD_MS) : 0;
      return `kick-${entry.id}-${shortHash(`${entry.imageUrl}#${period}`)}`;
    },

    /** The image URL behind a key `imageKey` returned, `null` if unknown. */
    imageUrl(key) {
      // The previous period too: the content may have been built just before
      // the key rolled over.
      const at = now();
      const entry = monitor
        .snapshot()
        .channels.find(
          (c) =>
            monitor.imageKey(c, at) === key ||
            monitor.imageKey(c, at - THUMBNAIL_PERIOD_MS) === key,
        );
      return entry?.imageUrl ?? null;
    },
  };
  return monitor;
}
