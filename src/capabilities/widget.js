// -----------------------------------------------------------------------------
// Dashboard widget "Kick channels" (Gladys 5.1+).
//
// Declared in the manifest `widgets` field; app.js registers `get` with
// `gladys.onWidgetGet` and `action` with `gladys.onWidgetAction`. The content
// is declarative — the core renders it with its own theme and dark mode:
//   - a tile: how many of the channels shown are live;
//   - a list: one row per channel (thumbnail of the live stream, or the
//     profile picture offline; LIVE badge; category and viewers; the stream
//     title and a link to the channel in the detail panel);
//   - a "Refresh" button.
//
// Per-instance settings: some channels only (empty: all of them), live
// channels only, and switches to hide the counter, the thumbnails and the
// button.
// A channel added in Gladys is shown under the name given there.
// -----------------------------------------------------------------------------

import { createLogger, WIDGET_COLORS } from '@gladysassistant/integration-sdk';
import { channelUrl } from '../devices/channel.js';
import { ActionFailure, localize, pick } from '../i18n.js';
import { kickFailure } from './actions.js';

const logger = createLogger({ name: 'widget' });

export const CHANNELS_WIDGET = 'kick_channels';

export const WIDGET_ACTIONS = { REFRESH: 'refresh' };

// A `list` card-list holds 8 rows at most.
const MAX_ROWS = 8;

export const TEXTS = {
  liveNow: { en: 'Live now', fr: 'En direct', de: 'Jetzt live', es: 'En directo' },
  live: { en: 'LIVE', fr: 'EN DIRECT', de: 'LIVE', es: 'EN DIRECTO' },
  offline: { en: 'Offline', fr: 'Hors ligne', de: 'Offline', es: 'Desconectado' },
  refresh: { en: 'Refresh', fr: 'Rafraîchir', de: 'Aktualisieren', es: 'Actualizar' },
  watch: {
    en: 'Watch on Kick',
    fr: 'Regarder sur Kick',
    de: 'Auf Kick ansehen',
    es: 'Ver en Kick',
  },
  notConfigured: {
    en: 'Enter the Kick application credentials in the integration configuration.',
    fr: "Saisissez les identifiants de l'application Kick dans la configuration de l'intégration.",
    de: 'Gib die Zugangsdaten der Kick-Anwendung in der Konfiguration der Integration ein.',
    es: 'Introduzca las credenciales de la aplicación de Kick en la configuración de la integración.',
  },
  noChannel: {
    en: 'No channel to show.',
    fr: 'Aucune chaîne à afficher.',
    de: 'Kein Kanal anzuzeigen.',
    es: 'Ningún canal que mostrar.',
  },
  refreshed: {
    en: 'Channels refreshed',
    fr: 'Chaînes rafraîchies',
    de: 'Kanäle aktualisiert',
    es: 'Canales actualizados',
  },
  unknownAction: {
    en: 'Unknown widget action.',
    fr: 'Action de widget inconnue.',
    de: 'Unbekannte Widget-Aktion.',
    es: 'Acción de widget desconocida.',
  },
};

// `n` is the count, `shown` how it is written (1.2k).
export const VIEWERS = {
  en: (n, shown) => `${shown} viewer${n === 1 ? '' : 's'}`,
  fr: (n, shown) => `${shown} spectateur${n > 1 ? 's' : ''}`,
  de: (n, shown) => `${shown} Zuschauer`,
  es: (n, shown) => `${shown} espectador${n === 1 ? '' : 'es'}`,
};

export const MORE = {
  en: (n) => `And ${n} more channel${n === 1 ? '' : 's'}.`,
  fr: (n) => `Et ${n} autre${n > 1 ? 's' : ''} chaîne${n > 1 ? 's' : ''}.`,
  de: (n) => `Und ${n} weitere${n === 1 ? 'r Kanal' : ' Kanäle'}.`,
  es: (n) => `Y ${n} canal${n === 1 ? '' : 'es'} más.`,
};

// Compact counts for a short subtitle: 1234 -> "1.2k" (or "1,2k").
export function formatCount(n, language) {
  if (n < 1000) {
    return String(n);
  }
  const compact = n < 1_000_000 ? `${(n / 1000).toFixed(1)}k` : `${(n / 1_000_000).toFixed(1)}M`;
  return language === 'en' ? compact : compact.replace('.', ',');
}

/** `text` cut to `max` characters, an ellipsis marking the cut. */
export function shorten(text, max) {
  return text.length <= max ? text : `${text.slice(0, Math.max(1, max - 1))}…`;
}

function subtitle(channel) {
  if (!channel.live) {
    return localize((language) =>
      channel.game
        ? `${pick(language, TEXTS.offline)} · ${shorten(channel.game, 45)}`
        : pick(language, TEXTS.offline),
    );
  }
  return localize((language) => {
    const viewers = pick(language, VIEWERS)(
      channel.viewers,
      formatCount(channel.viewers, language),
    );
    // The core cuts a subtitle at 60 characters: shorten the category, never
    // the viewer count.
    return channel.game
      ? `${shorten(channel.game, 60 - viewers.length - 3)} · ${viewers}`
      : viewers;
  });
}

function row(monitor, channel, showImages) {
  const item = {
    title: channel.name.slice(0, 60),
    subtitle: subtitle(channel),
    badge: channel.live
      ? { text: TEXTS.live, color: WIDGET_COLORS.SUCCESS }
      : { text: TEXTS.offline, color: WIDGET_COLORS.NEUTRAL },
    links: [{ url: channelUrl(channel.slug), label: TEXTS.watch }],
  };
  const image = showImages ? monitor.imageKey(channel) : null;
  if (image) {
    item.image = image;
  }
  if (channel.title) {
    item.description = channel.title.slice(0, 2000);
  }
  return item;
}

/** Keep the channels the widget instance asked for, under their Gladys names. */
export function selectChannels(gladys, channels, settings = {}) {
  const chosen = Array.isArray(settings.channels) ? settings.channels : [];
  const names = new Map((gladys.devices ?? []).map((device) => [device.external_id, device.name]));
  return channels
    .filter(
      (channel) =>
        (chosen.length === 0 || chosen.includes(channel.externalId)) &&
        (!settings.only_live || channel.live),
    )
    .map((channel) => ({ ...channel, name: names.get(channel.externalId) || channel.name }));
}

export const WIDGETS = {
  [CHANNELS_WIDGET]: {
    async get(gladys, monitor, { settings = {} }) {
      logger.debug(`onWidgetGet <- ${CHANNELS_WIDGET}`);
      const snapshot = monitor.snapshot();
      if (!snapshot.configured) {
        return {
          ttl_seconds: 300,
          components: [{ type: 'text', variant: 'body', text: TEXTS.notConfigured }],
        };
      }
      const shown = selectChannels(gladys, snapshot.channels, settings);
      const liveCount = shown.filter((channel) => channel.live).length;
      const components = [];
      if (settings.show_counter !== false) {
        components.push({
          type: 'value',
          label: TEXTS.liveNow,
          icon: 'radio',
          value: liveCount,
          color: liveCount > 0 ? WIDGET_COLORS.SUCCESS : WIDGET_COLORS.NEUTRAL,
        });
      }
      if (shown.length === 0) {
        components.push({ type: 'text', variant: 'caption', text: TEXTS.noChannel });
      } else {
        const showImages = settings.show_images !== false;
        components.push({
          type: 'card-list',
          display: 'list',
          items: shown.slice(0, MAX_ROWS).map((channel) => row(monitor, channel, showImages)),
        });
        if (shown.length > MAX_ROWS) {
          const more = shown.length - MAX_ROWS;
          components.push({
            type: 'text',
            variant: 'caption',
            text: localize((language) => pick(language, MORE)(more)),
          });
        }
      }
      if (settings.show_refresh !== false) {
        components.push({
          type: 'button',
          label: TEXTS.refresh,
          icon: 'refresh-cw',
          style: 'secondary',
          action: { key: WIDGET_ACTIONS.REFRESH },
        });
      }
      // The monitor nudges the widget when a channel goes live or offline or
      // changes category; the TTL refreshes the viewer counts.
      return { ttl_seconds: 120, components };
    },

    // After a successful action the core drops its cached content and every
    // open dashboard re-pulls it: no nudge needed.
    async action(monitor, { actionKey }) {
      logger.info(`Widget action ${CHANNELS_WIDGET}.${actionKey}`);
      if (actionKey !== WIDGET_ACTIONS.REFRESH) {
        throw new ActionFailure(TEXTS.unknownAction);
      }
      const { error } = await monitor.poll();
      if (error) {
        throw kickFailure(error);
      }
      return TEXTS.refreshed;
    },
  },
};

// Kick serves its thumbnails in several widths (`.../720.webp`): a list row
// needs no more than 480 px, and a smaller file stays under the 300 KB the
// core accepts.
export function smallerImageUrl(url) {
  return url.replace(/\/(720|1080)\.(webp|jpe?g|png)$/i, '/480.$2');
}

/**
 * The image behind a key of the content, as raw base64. Only the keys the
 * content declared resolve: the URL comes from the Kick API answers.
 */
export async function getWidgetImage(monitor, key) {
  const url = monitor.imageUrl(key);
  const client = monitor.client();
  if (!url || !client) {
    throw new Error(`Unknown widget image: ${key}`);
  }
  const small = smallerImageUrl(url);
  if (small !== url) {
    try {
      return await client.fetchImage(small);
    } catch (err) {
      logger.debug(`Smaller thumbnail not available (${err.message}), using the original`);
    }
  }
  return client.fetchImage(url);
}

/** Ask the core to re-pull every widget now (rate-limited core-side). */
export function refreshWidgets(gladys) {
  for (const key of Object.keys(WIDGETS)) {
    gladys.requestWidgetRefresh(key);
  }
}
