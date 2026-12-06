# Kick

## Overview

This integration follows the [Kick](https://kick.com) channels you choose: is the streamer live, how many viewers, which category, the stream title and when it started. Each channel becomes a Gladys device, scenes can start when a stream begins, ends or changes category, and a dashboard widget lists the channels with the thumbnail of the live stream.

It uses the official Kick public API (read-only, public data). No Kick account is linked.

Developed without a real Kick application: the tests run against a simulated API that follows the official documentation. Feedback welcome.

## Prerequisites

- Gladys 5.3.0 or later.
- A Kick account with two-factor authentication turned on (Kick requires it to open the developer settings).
- A Kick app: on kick.com, **Settings → Developer → Create app**. Any name, any redirect URL (for example `http://localhost`), no scope needed. Keep its **Client ID** and **Client Secret**.

## Configuration

| Field                         | Description                                                                                                   |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------- |
| Client ID                     | Client ID of your Kick app.                                                                                   |
| Client Secret                 | Client Secret of your Kick app (stored as a secret).                                                          |
| Channels                      | Channels to watch, separated by commas: names (`xqc`), `@names` or `kick.com` links. 50 at most.              |
| Refresh interval (s)          | How often Kick is read, from 120 s (default) to 3600 s.                                                       |
| Language of the feature names | Language of the feature names and of the stream start time (French by default). Fixed when a device is added. |

Save, then click **Test the connection**: the message says how many channels are watched and live, and names the channels Kick does not know. Then open the **Discovery** tab and add the channels you want as devices.

## Devices

One device per channel, named "Kick <channel>", all features read-only:

| Feature      | Type           | Value                                                             |
| ------------ | -------------- | ----------------------------------------------------------------- |
| Live         | on/off         | 1 while the channel is streaming                                  |
| Viewers      | counter        | current viewer count, 0 offline                                   |
| Live for     | duration (min) | minutes since the stream started, 0 offline                       |
| Stream title | text           | title of the current (or last) stream                             |
| Category     | text           | category of the current (or last) stream                          |
| Stream start | text           | start of the current (or last) stream, in the time zone of Gladys |

Offline, the title, the category and the start of the last stream stay displayed. A device follows its channel even if the streamer changes their channel name.

## Widget

The **Kick channels** widget shows how many channels are live and one row per channel: thumbnail of the live stream (or profile picture offline), LIVE badge, category and viewers. A tap opens the stream title and a link to the channel. A **Refresh** button reads Kick at once.

Settings: channels shown (all if empty), only live channels, show the live counter, show the thumbnails, show the Refresh button. A channel added in Gladys appears under the name given there. Eight channels are listed at most, the others are counted below the list.

## Scene triggers

| Trigger               | When                                        | Filters               | Variables                                 |
| --------------------- | ------------------------------------------- | --------------------- | ----------------------------------------- |
| Kick stream started   | a watched channel goes live                 | channel, category     | channel, stream title, category, link     |
| Kick stream ended     | a watched channel stops streaming           | channel               | channel, stream duration (min)            |
| Kick category changed | a live channel switches to another category | channel, new category | channel, new and previous category, title |

The category filter compares the exact name shown on Kick (for example `Just Chatting`). A stream already live when the integration starts does not fire "stream started"; one that started while Gladys was off does, at the first read.

## Scene actions

- **Check a Kick channel**: is any public channel (watched or not) live right now? Outputs: live, channel, viewers, stream title, category, live for (min). An unknown channel makes the action fail.
- **Refresh Kick channels**: reads the watched channels at once, so the next actions of the scene see fresh values. Output: number of channels live.

## Configuration action

**Test the connection** checks the Client ID and Client Secret, reads the watched channels and reports in green. A refused key, an unreachable Kick, no channel or an unknown channel name are reported in red.

## Refresh and Kick limits

Every refresh sends one request to `/public/v1/channels` for all the watched channels (up to 50). Kick publishes no request quota; the default two minutes stays far from any reasonable limit. If Kick answers "too many requests" (429), the integration waits for the delay Kick gives (five minutes by default) before reading again, and says so in the configuration screen. The app token is renewed automatically. A stream is declared ended after two reads in a row without it, so "stream ended" arrives one or two intervals after the real end.

Use of the API is subject to the Kick developer terms.

## Troubleshooting

- **"Kick refused the Client ID or Client Secret"**: copy them again from Settings → Developer; a regenerated secret replaces the old one.
- **"Unknown on Kick"**: check the channel name in the address of the channel page (`kick.com/<name>`).
- **"Kick limits the requests"**: wait a few minutes, and raise the refresh interval if it happens often.
- **No value on a new device**: values arrive at once when the device is added, then at every refresh.

## Limits

- Public data only: no chat, followers, subscriptions or events.
- 50 channels at most.
- A stream that starts and ends between two refreshes is not seen.
- Kick does not give livestream ids: two streams are told apart by their start time.
- Not affiliated with or endorsed by Kick.
