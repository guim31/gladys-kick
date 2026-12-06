// -----------------------------------------------------------------------------
// Scene actions (Gladys 5.1+), same keys as the Twitch integration.
//
// Declared in the manifest `scene_actions` field, keyed by the same `key`;
// app.js registers each one with `gladys.onSceneAction(key, ...)`. The scene
// TRIGGERS (stream started, stream ended, category changed) are fired by the
// monitor, see src/kick/monitor.js.
//
// The rules that matter:
//   - `fields` arrive RESOLVED (scene variables substituted, defaults applied);
//   - the result is an object of the declared `outputs`, scalars only;
//   - "offline" is an output the scene author gates on, not a failure.
//     Throwing is kept for what the scene author must fix (no credentials, a
//     channel that does not exist) and for Kick failing;
//   - never fire a scene event in answer to an action: a scene bound to that
//     event would loop through the integration.
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';
import { parseChannels } from '../config.js';
import { uptimeMinutes } from '../devices/channel.js';
import { ActionFailure } from '../i18n.js';
import { liveStream } from '../kick/client.js';
import { kickFailure } from './actions.js';

const logger = createLogger({ name: 'scenes' });

export const SCENE_ACTION_KEYS = {
  GET_STREAM_STATUS: 'get_stream_status',
  REFRESH_CHANNELS: 'refresh_channels',
};

export const SCENE_TEXTS = {
  notAChannel: {
    en: 'This is not a Kick channel name.',
    fr: "Ce n'est pas un nom de chaîne Kick.",
    de: 'Das ist kein Kick-Kanalname.',
    es: 'Esto no es un nombre de canal de Kick.',
  },
  noCredentials: {
    en: 'The Kick integration has no Client ID or Client Secret yet.',
    fr: "L'intégration Kick n'a pas encore de Client ID ni de Client Secret.",
    de: 'Die Kick-Integration hat noch keine Client-ID und kein Client-Secret.',
    es: 'La integración de Kick todavía no tiene Client ID ni Client Secret.',
  },
  unknownChannel: {
    en: 'This channel does not exist on Kick.',
    fr: "Cette chaîne n'existe pas sur Kick.",
    de: 'Diesen Kanal gibt es auf Kick nicht.',
    es: 'Este canal no existe en Kick.',
  },
};

export const SCENE_ACTIONS = {
  // Any public channel, watched or not: "is X live right now?".
  async [SCENE_ACTION_KEYS.GET_STREAM_STATUS](monitor, { fields, now = () => Date.now() }) {
    const [slug] = parseChannels(fields.channel).slugs;
    if (!slug) {
      throw new ActionFailure(SCENE_TEXTS.notAChannel);
    }
    const client = monitor.client();
    if (!client) {
      throw new ActionFailure(SCENE_TEXTS.noCredentials);
    }
    logger.info(`Scene action get_stream_status <- ${slug}`);
    // The 429 pause holds for the scenes too: a scene in a loop must not
    // hammer Kick while it asked to be left alone.
    const paused = monitor.pauseError();
    if (paused) {
      throw kickFailure(paused);
    }
    let channel;
    try {
      // One request: the channel answer carries its live stream.
      [channel] = await client.getChannelsBySlug([slug]);
    } catch (err) {
      throw kickFailure(err);
    }
    if (!channel) {
      throw new ActionFailure(SCENE_TEXTS.unknownChannel);
    }
    const stream = liveStream(channel);
    return {
      is_live: Boolean(stream),
      channel_name: channel.slug,
      viewer_count: Math.max(0, Math.round(Number(stream?.viewer_count) || 0)),
      title: channel.stream_title ?? '',
      game: channel.category?.name ?? '',
      uptime_minutes: stream ? uptimeMinutes(stream.started_at, now()) : 0,
    };
  },

  // Read the watched channels now instead of waiting for the next refresh: the
  // following actions of the scene see fresh device states.
  async [SCENE_ACTION_KEYS.REFRESH_CHANNELS](monitor) {
    logger.info('Scene action refresh_channels');
    if (!monitor.client()) {
      throw new ActionFailure(SCENE_TEXTS.noCredentials);
    }
    const { error } = await monitor.poll();
    if (error) {
      throw kickFailure(error);
    }
    const { channels } = monitor.snapshot();
    return { live_count: channels.filter((channel) => channel.live).length };
  },
};
