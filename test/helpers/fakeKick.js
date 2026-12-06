// -----------------------------------------------------------------------------
// An in-memory Kick: a `fetch` that answers like id.kick.com and the public
// API v1, following the official OpenAPI description
// (https://api.kick.com/swagger/doc.yaml, read on 2026-12-06): same paths,
// same parameters (repeated `slug`, `id`, `broadcaster_user_id`, 50 at most,
// no mixing of slug and id), same `{ data, message }` envelope and field
// names. The tests never touch the network.
//
//   const kick = createFakeKick();
//   kick.addChannel({ id: 1001, slug: 'alice', name: 'Alice' });
//   kick.goLive(1001, { stream_title: 'Hello', category: 'Chess', viewer_count: 12 });
//   createKickClient({ clientId, clientSecret, fetch: kick.fetch });
// -----------------------------------------------------------------------------

export const CLIENT_ID = '01TESTCLIENTID000000000000';
export const CLIENT_SECRET = 'test-client-secret-not-real';

function json(status, body, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

const CATEGORIES = {
  'Just Chatting': 15,
  Chess: 101,
  Slots: 28,
  'Counter-Strike 2': 9,
};

function category(name) {
  return {
    id: CATEGORIES[name] ?? 1,
    name,
    thumbnail: `https://files.kick.com/images/subcategories/${CATEGORIES[name] ?? 1}/banner/b.webp`,
  };
}

export function createFakeKick() {
  const channels = new Map();
  const streams = new Map();
  const images = new Map();
  let tokenCounter = 0;
  const validTokens = new Set();

  const kick = {
    requests: [],
    /** Set to make the next API requests fail: `{ status, headers }`. */
    failWith: null,
    /** Set to make the token endpoint fail: `{ status, headers }`. */
    tokenFailWith: null,
    /** Answers by id that report the live channels offline (a cache, a hiccup). */
    dropStreams: 0,
    /** Token lifetime handed out, in seconds (Kick sends a number). */
    expiresIn: 5_184_000,

    addChannel({ id, slug, name, profile_picture: avatar }) {
      channels.set(String(id), {
        id: Number(id),
        slug,
        name: name ?? slug,
        profile_picture:
          avatar ??
          `https://files.kick.com/images/user/${id}/profile_image/conversion/a-fullsize.webp`,
        banner_picture: `https://files.kick.com/images/channel/${id}/banner_image/b.webp`,
        stream_title: '',
        category: category('Just Chatting'),
      });
    },

    goLive(id, stream = {}) {
      const channel = channels.get(String(id));
      const name = stream.category ?? 'Just Chatting';
      streams.set(String(id), {
        broadcaster_user_id: Number(id),
        channel_id: Number(id) + 500000,
        slug: channel.slug,
        stream_title: 'A stream',
        language: 'en',
        has_mature_content: false,
        custom_tags: [],
        viewer_count: 0,
        started_at: new Date().toISOString(),
        thumbnail: `https://images.kick.com/video_thumbnails/${channel.slug}/AbCdEf/720.webp`,
        profile_picture: channel.profile_picture,
        ...stream,
        category: category(name),
      });
      channel.stream_title = streams.get(String(id)).stream_title;
      channel.category = category(name);
    },

    update(id, changes) {
      const stream = streams.get(String(id));
      Object.assign(stream, changes);
      if (changes.category) {
        stream.category = category(changes.category);
      }
      // /channels reads the title and the category from the channel.
      const channel = channels.get(String(id));
      channel.stream_title = stream.stream_title;
      channel.category = stream.category;
    },

    goOffline(id) {
      streams.delete(String(id));
    },

    setImage(url, bytes) {
      images.set(url, bytes);
    },

    /** Revoke every token handed out so far (Kick answers 401). */
    revokeTokens() {
      validTokens.clear();
    },

    async fetch(input, init = {}) {
      const url = new URL(String(input));
      kick.requests.push({ url: url.toString(), method: init.method ?? 'GET' });

      if (url.hostname === 'id.kick.com') {
        if (url.pathname !== '/oauth/token' || init.method !== 'POST') {
          return json(404, { error: 'Not Found' });
        }
        if (kick.tokenFailWith) {
          const { status, headers } = kick.tokenFailWith;
          return json(status, { error: 'failure' }, headers);
        }
        const body = new URLSearchParams(init.body);
        if (
          body.get('grant_type') !== 'client_credentials' ||
          body.get('client_id') !== CLIENT_ID ||
          body.get('client_secret') !== CLIENT_SECRET
        ) {
          // What id.kick.com really answers to unknown credentials (read on
          // 2026-12-06 with made-up ones).
          return json(401, {
            error: 'invalid_client',
            error_description: 'Client authentication failed',
          });
        }
        tokenCounter += 1;
        const token = `APPTOKEN${tokenCounter}`;
        validTokens.add(token);
        return json(200, { access_token: token, token_type: 'Bearer', expires_in: kick.expiresIn });
      }

      if (url.hostname === 'images.kick.com' || url.hostname === 'files.kick.com') {
        const bytes = images.get(url.toString());
        return bytes ? new Response(bytes, { status: 200 }) : new Response('', { status: 404 });
      }

      if (url.hostname !== 'api.kick.com') {
        throw new Error(`Unexpected request to ${url.hostname}`);
      }
      const token = new Headers(init.headers).get('Authorization')?.replace(/^Bearer /, '');
      if (!validTokens.has(token)) {
        // What api.kick.com really answers without a valid token.
        return json(401, { data: {}, message: 'Unauthorized' });
      }
      if (kick.failWith) {
        const { status, headers } = kick.failWith;
        return json(status, { data: {}, message: 'failure' }, headers);
      }

      if (url.pathname === '/public/v1/channels') {
        const slugs = url.searchParams.getAll('slug');
        const ids = url.searchParams.getAll('broadcaster_user_id');
        if ((slugs.length && ids.length) || slugs.length > 50 || ids.length > 50) {
          return json(400, { data: {}, message: 'Bad Request' });
        }
        // A hiccup leaves the live streams out of an answer by id.
        const drop = ids.length > 0 && kick.dropStreams > 0;
        if (drop) {
          kick.dropStreams -= 1;
        }
        const data = [...channels.values()]
          .filter((c) => slugs.includes(c.slug) || ids.includes(String(c.id)))
          .map((c) => {
            const stream = drop ? undefined : streams.get(String(c.id));
            return {
              broadcaster_user_id: c.id,
              slug: c.slug,
              channel_description: '',
              banner_picture: c.banner_picture,
              stream_title: c.stream_title,
              category: c.category,
              stream: {
                is_live: Boolean(stream),
                is_mature: false,
                language: 'en',
                start_time: stream?.started_at ?? '0001-01-01T00:00:00Z',
                thumbnail: stream?.thumbnail ?? '',
                viewer_count: stream?.viewer_count ?? 0,
                custom_tags: [],
              },
            };
          });
        return json(200, { data, message: 'OK' });
      }
      if (url.pathname === '/public/v1/users') {
        const ids = url.searchParams.getAll('id');
        const data = ids
          .filter((id) => channels.has(id))
          .map((id) => {
            const c = channels.get(id);
            return { user_id: c.id, name: c.name, profile_picture: c.profile_picture };
          });
        return json(200, { data, message: 'OK' });
      }
      // Deprecated in the OpenAPI description: the integration must not use it.
      if (url.pathname === '/public/v1/livestreams') {
        return json(410, { data: {}, message: 'Deprecated endpoint' });
      }
      if (url.pathname === '/public/v1/livestreams-unused') {
        const ids = url.searchParams.getAll('broadcaster_user_id');
        const limit = Number(url.searchParams.get('limit') ?? 25);
        if (ids.length > 50 || limit > 100) {
          return json(400, { data: {}, message: 'Bad Request' });
        }
        const data = ids
          .filter((id) => streams.has(id))
          .map((id) => ({ ...streams.get(id) }))
          .slice(0, limit);
        return json(200, { data, message: 'OK' });
      }
      return json(404, { data: {}, message: 'Not Found' });
    },
  };
  kick.fetch = kick.fetch.bind(kick);
  return kick;
}
