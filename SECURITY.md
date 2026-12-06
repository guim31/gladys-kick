# Security policy

## Reporting a vulnerability

Please do **not** report a security problem in a public issue, pull request or
forum post.

Report it privately through GitHub instead: open the **Security** tab of this
repository, then **Report a vulnerability**.

No such button? Private reporting is not enabled yet: open an issue that only
asks the maintainers for a private contact, without any detail of the problem,
and send the report there.

Include, when you can:

- the version of the integration and of Gladys;
- what an attacker can do, and the steps to reproduce it;
- the log lines that help (remove tokens, passwords and addresses first).

The fix ships as a new version of the integration, and the advisory is
published once users can update.

## Supported versions

Only the latest release receives security fixes: update the integration from
Gladys before reporting a problem.

## Scope

In scope: the code of this repository and the Docker image it publishes.

What the integration handles:

- the Client ID and Client Secret of your Kick app, stored by Gladys in the
  integration configuration (the secret as a secret field) and sent only to
  `id.kick.com` to get an app token; the token stays in memory and is only
  sent to `api.kick.com`;
- `/data/kick-state.json`: the last state seen of each watched channel (live
  or not, start time, category, title), public data only;
- outgoing HTTPS requests to `id.kick.com`, `api.kick.com`, and to Kick's
  image hosts (`*.kick.com`) for the widget thumbnails. Nothing listens on the
  network.

Neither the secret nor the token is ever written to the logs.

Out of scope: Gladys Assistant itself (see its
[security policy](https://github.com/GladysAssistant/Gladys/security/policy)),
and Kick itself.
