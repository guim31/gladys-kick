# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

## [1.0.0] - 2026-12-06

### Added

- Follow up to 50 Kick channels with the official public API (app token from
  a Client ID and Client Secret, no Kick account linked).
- One device per channel: live, viewers, live for (min), stream title,
  category and stream start, read every 2 minutes or more in one request.
- Scene triggers: Kick stream started, ended, category changed (filters on the
  channel and the category).
- Scene actions: check any Kick channel, refresh the watched channels.
- Dashboard widget with the live count and one row per channel, with the
  thumbnail of the live stream, a link to the channel and a Refresh button.
- "Test the connection" button, Kick rate limits (429) honoured, documentation
  in English, French, German and Spanish.

[Unreleased]: https://github.com/guim31/gladys-kick/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/guim31/gladys-kick/releases/tag/v1.0.0
