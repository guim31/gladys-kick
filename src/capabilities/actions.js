// -----------------------------------------------------------------------------
// Configuration screen actions (manifest `actions`).
//
// "Test the connection": checks the credentials and the channel list against
// Kick, and says in the user's words what is wrong. Gladys shows in green what
// the handler returns and in red what it throws: every failure throws an
// ActionFailure, only a real success is returned.
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';
import { ActionFailure, localize, pick } from '../i18n.js';
import { KickAuthError, KickRateLimitError } from '../kick/client.js';

const logger = createLogger({ name: 'actions' });

export const ACTION_KEYS = { TEST_CONNECTION: 'test_connection' };

export const PARTS = {
  noCredentials: {
    en: 'Enter the Client ID and Client Secret of your Kick application, then save.',
    fr: 'Saisissez le Client ID et le Client Secret de votre application Kick, puis enregistrez.',
    de: 'Gib die Client-ID und das Client-Secret deiner Kick-Anwendung ein und speichere.',
    es: 'Introduzca el Client ID y el Client Secret de su aplicación de Kick y guarde.',
  },
  authRefused: {
    en: 'Kick refused the Client ID or Client Secret: copy them again from kick.com/settings/developer.',
    fr: 'Kick a refusé le Client ID ou le Client Secret : recopiez-les depuis kick.com/settings/developer.',
    de: 'Kick hat die Client-ID oder das Client-Secret abgelehnt: kopiere sie erneut von kick.com/settings/developer.',
    es: 'Kick ha rechazado el Client ID o el Client Secret: cópielos de nuevo desde kick.com/settings/developer.',
  },
  rateLimited: {
    en: 'Kick limits the requests for now (429): try again in a few minutes.',
    fr: 'Kick limite les requêtes pour le moment (429) : réessayez dans quelques minutes.',
    de: 'Kick begrenzt gerade die Anfragen (429): versuch es in ein paar Minuten erneut.',
    es: 'Kick limita las solicitudes por ahora (429): inténtelo de nuevo en unos minutos.',
  },
  unreachable: {
    en: 'Kick cannot be reached, try again later.',
    fr: 'Kick est injoignable, réessayez plus tard.',
    de: 'Kick ist nicht erreichbar, versuch es später erneut.',
    es: 'No se puede acceder a Kick, inténtelo más tarde.',
  },
  connected: {
    en: 'Connected to Kick.',
    fr: 'Connecté à Kick.',
    de: 'Mit Kick verbunden.',
    es: 'Conectado a Kick.',
  },
  noChannel: {
    en: 'Connected to Kick, but no channel to watch yet: add some in the "Channels" field.',
    fr: 'Connecté à Kick, mais aucune chaîne suivie : ajoutez-en dans le champ « Chaînes ».',
    de: 'Mit Kick verbunden, aber noch kein Kanal: füge welche im Feld „Kanäle“ hinzu.',
    es: 'Conectado a Kick, pero todavía ningún canal: añada alguno en el campo «Canales».',
  },
};

export const WATCHED = {
  en: (n, live) => `${n} channel${n === 1 ? '' : 's'} watched, ${live} live.`,
  fr: (n, live) => `${n} chaîne${n > 1 ? 's' : ''} suivie${n > 1 ? 's' : ''}, ${live} en direct.`,
  de: (n, live) => `${n} ${n === 1 ? 'Kanal' : 'Kanäle'} beobachtet, ${live} live.`,
  es: (n, live) =>
    `${n} canal${n === 1 ? '' : 'es'} seguido${n === 1 ? '' : 's'}, ${live} en directo.`,
};

export const UNKNOWN = {
  en: (list) => `Unknown on Kick: ${list}.`,
  fr: (list) => `Introuvable sur Kick : ${list}.`,
  de: (list) => `Auf Kick nicht gefunden: ${list}.`,
  es: (list) => `No encontrado en Kick: ${list}.`,
};

export const INVALID = {
  en: (list) => `Not a channel name: ${list}.`,
  fr: (list) => `Pas un nom de chaîne : ${list}.`,
  de: (list) => `Kein Kanalname: ${list}.`,
  es: (list) => `No es un nombre de canal: ${list}.`,
};

/** The failure of a Kick call, as the error the action throws. */
export function kickFailure(err) {
  if (err instanceof KickAuthError) {
    return new ActionFailure(PARTS.authRefused);
  }
  if (err instanceof KickRateLimitError) {
    return new ActionFailure(PARTS.rateLimited);
  }
  // The technical detail is in English: logged, while the user reads a
  // sentence in their language, with the HTTP status when there is one.
  logger.warn(`Kick request failed: ${err.message}`);
  const detail = err.status ? ` HTTP ${err.status}.` : '';
  return new ActionFailure(localize((language) => `${pick(language, PARTS.unreachable)}${detail}`));
}

/**
 * Run the connection test with the CURRENT configuration (the one saved):
 * re-resolve the channels, read their streams, and report.
 */
async function testConnection(monitor, { config }) {
  logger.info('Action test_connection');
  try {
    await monitor.configure(config);
  } catch (err) {
    throw kickFailure(err);
  }
  const client = monitor.client();
  if (!client) {
    throw new ActionFailure(PARTS.noCredentials);
  }
  // configure() already checked the credentials (token, channel list).
  const { error } = await monitor.poll();
  if (error) {
    throw kickFailure(error);
  }
  const { channels, unknownSlugs, invalidEntries } = monitor.snapshot();
  const problems = (language) => [
    ...(unknownSlugs.length > 0 ? [pick(language, UNKNOWN)(unknownSlugs.join(', '))] : []),
    ...(invalidEntries.length > 0 ? [pick(language, INVALID)(invalidEntries.join(', '))] : []),
  ];
  if (channels.length === 0) {
    // Nothing to watch is not a success: the user has something to fix.
    throw new ActionFailure(
      localize((language) => [pick(language, PARTS.noChannel), ...problems(language)].join(' ')),
    );
  }
  const live = channels.filter((channel) => channel.live).length;
  const report = localize((language) =>
    [
      pick(language, PARTS.connected),
      pick(language, WATCHED)(channels.length, live),
      ...problems(language),
    ].join(' '),
  );
  if (unknownSlugs.length > 0 || invalidEntries.length > 0) {
    // Some channels are watched, others could not be: shown in red, so the
    // mistyped names are not missed.
    throw new ActionFailure(report);
  }
  return report;
}

export const ACTIONS = {
  [ACTION_KEYS.TEST_CONNECTION]: testConnection,
};
