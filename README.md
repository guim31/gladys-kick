# Kick for Gladys Assistant

External integration for [Gladys Assistant](https://gladysassistant.com) that
follows **Kick** channels: live status, viewers, uptime, title, category and
stream start as Gladys devices, scene triggers when a stream starts, ends or
changes category, scene actions, and a dashboard widget with the stream
thumbnails.

- **Type**: `device`, one device per watched channel.
- **Transport**: `cloud` (the official Kick public API, read-only, public data).
- **Gladys**: 5.3.0 or later.
- **Languages**: English, French, German, Spanish.

User documentation: [English](docs/en.md) · [Français](docs/fr.md) ·
[Deutsch](docs/de.md) · [Español](docs/es.md).

> Developed without a real Kick application: the tests run against a simulated
> API that follows the official documentation. Feedback welcome.

## Features

The device features and the scene keys are the ones of
[prohand/gladys-twitch](https://github.com/prohand/gladys-twitch), so a user of
both finds the same names.

| Surface              | Key                        | What it does                                                   |
| -------------------- | -------------------------- | -------------------------------------------------------------- |
| Device (per channel) | `channel:<broadcaster id>` | `live`, `viewers`, `uptime` (min), `title`, `game`, `started`  |
| Scene trigger        | `stream_online`            | A watched channel goes live (filters: channel, category)       |
| Scene trigger        | `stream_offline`           | A watched channel stops streaming (variable: duration)         |
| Scene trigger        | `category_changed`         | A live channel switches category (filters: channel, category)  |
| Scene action         | `get_stream_status`        | Is any public channel live? (outputs: live, viewers, title…)   |
| Scene action         | `refresh_channels`         | Read the watched channels now (output: live count)             |
| Dashboard widget     | `kick_channels`            | Live count, one row per channel with thumbnail, refresh button |
| Configuration button | `test_connection`          | Checks the credentials and the channel list                    |

## Prerequisites

A Kick account with two-factor authentication, and a Kick app created in
**Settings → Developer** on kick.com (any redirect URL, no scope). Its Client
ID and Client Secret go into the integration configuration: the integration
uses the OAuth client credentials flow (app token), no Kick account is linked.

## Installation

In Gladys: **Integrations → Install from GitHub**, then paste
`https://github.com/guim31/gladys-kick`. Once published in the store, it is
also listed under the Leisure category.

## How it works

```
             every poll_frequency s (default 120, minimum 120)
 Gladys  <--  monitor  -- 1 request / 50 channels -->  api.kick.com/public/v1/channels
   ^            |
   |            +-- publishChangedStates   (device features, changes only)
   |            +-- publishSceneEvent      (start / end / category, on transitions)
   |            +-- setConnectionStatus    (Configuration screen)
   |            +-- publishTransports      (cloud / unreachable badge)
   |            +-- requestWidgetRefresh   (when the widget would change)
   |
   +-- /data/kick-state.json  (last state per channel, survives restarts)
```

The channel slugs are resolved to broadcaster ids with `/public/v1/channels`
(and names, profile pictures with `/public/v1/users`) when the configuration
is saved. Each poll reads `/public/v1/channels` by broadcaster id, whose
answer carries the live stream (`/public/v1/livestreams` is deprecated in the
OpenAPI description). A channel is declared offline after two answers without its stream,
and two streams are told apart by their start time (Kick gives livestreams no
id). A 429 pauses the reads for the `Retry-After` delay.

## Limits

- Public data only: no chat, followers, subscriptions or webhooks.
- 50 channels at most, read every 2 minutes at the fastest.
- A stream shorter than the refresh interval may be missed.

## Project structure

```
.
├─ index.js                          # SDK bootstrap + shutdown
├─ src/
│  ├─ app.js                         # wiring of the SDK handlers (shared with the tests)
│  ├─ config.js                      # defaults, normalization, channel list parser
│  ├─ i18n.js                        # en / fr / de / es helpers, ActionFailure
│  ├─ kick/client.js                 # Kick API client (app token, channels, users, images)
│  ├─ kick/monitor.js                # poll loop, states, scene triggers, status, 429 pause
│  ├─ kick/stateStore.js             # last states in /data
│  ├─ devices/channel.js             # the channel device
│  └─ capabilities/                  # actions.js, scenes.js, widget.js
├─ docs/{en,fr,de,es}.md             # user documentation (re-hosted by Gladys)
├─ test/                             # node --test, fake Gladys (SDK) + fake Kick
└─ gladys-assistant-integration.json # manifest
```

## Development

```bash
npm install
npm test                 # unit tests, no network
npm run lint             # ESLint
npm run format:check     # Prettier
npx github:GladysAssistant/integration-store .   # store admission checks
```

The tests run against the fake Gladys of the SDK and `test/helpers/fakeKick.js`,
an in-memory Kick written from the official OpenAPI description
(`https://api.kick.com/swagger/doc.yaml`): wrong credentials, revoked token,
429 with `Retry-After`, a stream missing from one answer, restarts.

## Release

Describe the changes under `## [Unreleased]` in [`CHANGELOG.md`](CHANGELOG.md),
then **Actions → Release → Run workflow**.

## Credits

- [prohand/gladys-twitch](https://github.com/prohand/gladys-twitch) (Apache-2.0):
  the model for the device, trigger and widget names and for the monitor.
- [Kick developer documentation](https://github.com/KickEngineering/KickDevDocs).
- Cover: Kick wordmark from
  [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:Kick_logo.svg)
  (public domain, by Kick.com).

## License

Apache-2.0. Kick is a trademark of its owner; this project is not affiliated
with or endorsed by Kick.
