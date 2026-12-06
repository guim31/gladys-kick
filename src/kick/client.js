// -----------------------------------------------------------------------------
// Kick public API client (https://docs.kick.com).
//
// The integration only reads public data (who is live, what they stream), so
// it authenticates as an APPLICATION: the OAuth client credentials flow on
// id.kick.com, with the Client ID and Client Secret of an app the user creates
// in kick.com/settings/developer. No Kick account to link, no user token.
//
// App tokens expire: the client renews one a minute before it expires, and
// once more when Kick answers 401 to a request (token revoked).
//
// Kick publishes no rate limit. A 429 becomes a `KickRateLimitError` carrying
// the `Retry-After` delay, so the monitor leaves the API alone that long.
//
// Secrets never reach the logs: neither the Client Secret nor the token.
// -----------------------------------------------------------------------------

const TOKEN_URL = 'https://id.kick.com/oauth/token';
const API_URL = 'https://api.kick.com/public/v1/';

// `/channels`, `/livestreams` and `/users` accept up to 50 ids or slugs.
export const MAX_IDS_PER_REQUEST = 50;

const REQUEST_TIMEOUT_MS = 10_000;
const TOKEN_EARLY_RENEWAL_MS = 60_000;
// Kick documents `expires_in` without a value: an hour when it says nothing.
const DEFAULT_TOKEN_LIFETIME_S = 3600;
// Without a usable Retry-After, a 429 pauses the reads this long.
export const DEFAULT_RETRY_AFTER_S = 300;

// The widget images (stream thumbnails, profile pictures) come from Kick's
// own hosts only: the URLs are read from the API answers, never from user
// input, but a fixed host list keeps the image handler from fetching anything
// else.
const IMAGE_HOST = /(^|\.)kick\.com$/;
// What the core accepts for a widget image.
export const MAX_IMAGE_BYTES = 300 * 1024;

export class KickApiError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'KickApiError';
    this.status = status;
  }
}

/** The Client ID / Client Secret pair was refused. */
export class KickAuthError extends KickApiError {
  constructor(status, message) {
    super(status, message);
    this.name = 'KickAuthError';
  }
}

/** Kick answered 429: `retryAfter` seconds to wait. */
export class KickRateLimitError extends KickApiError {
  constructor(retryAfter) {
    super(429, `Kick rate limit reached (retry in ${retryAfter} s)`);
    this.name = 'KickRateLimitError';
    this.retryAfter = retryAfter;
  }
}

/** Seconds of a `Retry-After` header (delay or HTTP date). */
export function parseRetryAfter(header, now) {
  if (header === null || header === undefined || header === '') {
    return DEFAULT_RETRY_AFTER_S;
  }
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.ceil(seconds);
  }
  const date = Date.parse(header);
  if (!Number.isNaN(date)) {
    return Math.max(0, Math.ceil((date - now) / 1000));
  }
  return DEFAULT_RETRY_AFTER_S;
}

function chunk(list, size) {
  const chunks = [];
  for (let i = 0; i < list.length; i += size) {
    chunks.push(list.slice(i, i + size));
  }
  return chunks;
}

/**
 * @param {object} options
 * @param {string} options.clientId
 * @param {string} options.clientSecret
 * @param {typeof fetch} [options.fetch] injected by the tests
 * @param {() => number} [options.now]
 */
export function createKickClient({
  clientId,
  clientSecret,
  fetch = globalThis.fetch,
  now = () => Date.now(),
}) {
  let token = null;
  let tokenExpiresAt = 0;

  async function getToken() {
    if (token && now() < tokenExpiresAt - TOKEN_EARLY_RENEWAL_MS) {
      return token;
    }
    const response = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: clientId,
        client_secret: clientSecret,
      }).toString(),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (response.status === 429) {
      throw new KickRateLimitError(parseRetryAfter(response.headers.get('retry-after'), now()));
    }
    if ([400, 401, 403].includes(response.status)) {
      throw new KickAuthError(response.status, 'Kick refused the Client ID or Client Secret');
    }
    if (!response.ok) {
      throw new KickApiError(response.status, `Kick token request failed (${response.status})`);
    }
    const body = await response.json();
    if (typeof body.access_token !== 'string' || body.access_token === '') {
      throw new KickApiError(response.status, 'Kick returned no access token');
    }
    const lifetime = Number(body.expires_in);
    token = body.access_token;
    tokenExpiresAt =
      now() +
      (Number.isFinite(lifetime) && lifetime > 0 ? lifetime : DEFAULT_TOKEN_LIFETIME_S) * 1000;
    return token;
  }

  async function get(path, params) {
    const url = new URL(path, API_URL);
    for (const [key, value] of params) {
      url.searchParams.append(key, value);
    }
    // Twice at most: the second time with a fresh token, when Kick refused
    // the one it gave (401).
    for (let attempt = 0; ; attempt += 1) {
      const response = await fetch(url, {
        headers: { Authorization: `Bearer ${await getToken()}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (response.status === 401 && attempt === 0) {
        token = null;
        continue;
      }
      if (response.status === 401 || response.status === 403) {
        throw new KickAuthError(response.status, 'Kick refused the application token');
      }
      if (response.status === 429) {
        throw new KickRateLimitError(parseRetryAfter(response.headers.get('retry-after'), now()));
      }
      if (!response.ok) {
        throw new KickApiError(response.status, `Kick API ${path} failed (${response.status})`);
      }
      const body = await response.json();
      return Array.isArray(body?.data) ? body.data : [];
    }
  }

  async function list(path, key, values, extraParams = []) {
    const results = [];
    for (const ids of chunk(values, MAX_IDS_PER_REQUEST)) {
      if (ids.length > 0) {
        results.push(...(await get(path, [...ids.map((id) => [key, id]), ...extraParams])));
      }
    }
    return results;
  }

  return {
    /** Check the credentials: resolves once Kick handed out a token. */
    async authenticate() {
      await getToken();
    },

    /**
     * Channels by slug: `[{ broadcaster_user_id, slug, stream_title,
     * category: { id, name, thumbnail }, stream: { is_live, viewer_count,
     * start_time, thumbnail }, banner_picture, ... }]`. Unknown slugs are
     * simply absent.
     */
    getChannelsBySlug(slugs) {
      return list('channels', 'slug', slugs);
    },

    /** Users by id: `[{ user_id, name, profile_picture }]`. */
    getUsers(ids) {
      return list('users', 'id', ids.map(String));
    },

    /**
     * The live streams of these broadcasters: offline channels are absent.
     * `[{ broadcaster_user_id, slug, stream_title, category, viewer_count,
     * started_at, thumbnail, profile_picture, ... }]`
     */
    getLivestreams(broadcasterIds) {
      return list('livestreams', 'broadcaster_user_id', broadcasterIds.map(String), [
        ['limit', String(MAX_IDS_PER_REQUEST)],
      ]);
    },

    /**
     * Download a Kick image (stream thumbnail, profile picture) for the
     * dashboard widget, as raw base64. Refuses any other host and anything
     * over the size the core accepts.
     */
    async fetchImage(imageUrl) {
      const url = new URL(imageUrl);
      if (url.protocol !== 'https:' || !IMAGE_HOST.test(url.hostname)) {
        throw new Error(`Refusing to fetch an image from ${url.hostname}`);
      }
      const response = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      if (!response.ok) {
        throw new KickApiError(response.status, `Image download failed (${response.status})`);
      }
      const bytes = Buffer.from(await response.arrayBuffer());
      if (bytes.length > MAX_IMAGE_BYTES) {
        throw new Error(`Image too large (${bytes.length} bytes)`);
      }
      return bytes.toString('base64');
    },
  };
}
