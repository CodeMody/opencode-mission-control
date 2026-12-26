# Security

This document describes Mission Control's security posture: how credentials
are handled, what the plugin is allowed to do, and the bounds placed on its
behavior. It complements the usage documentation in [README.md](../README.md).

## Threat model summary

Mission Control is a read-only dashboard plugin. Its main security-relevant
assets are:

1. **API credentials** (raw API key, or an env file containing one).
2. **The configured server URL** (a credential embedded in the URL would leak
   it into logs, status text, and request targets).
3. **The host process boundary** (reading files outside the workspace).

The plugin therefore: rejects credential-bearing URLs, transmits the key only
to the configured server, bounds and fails closed on out-of-workspace file
reads, and never logs or renders secrets.

## Credentials

### Storage

- Settings (`url`, `apiKey`, `envFile`, `envKey`, probe intervals, feature
  toggles) are persisted in the plugin's `server` store — OpenCode's local
  plugin storage on the user's machine. They are never written into repository
  files.
- The API key field is a masked (secure) input.
- **No real credentials should ever be committed to this repository** or any
  repository: no `.env` files, no keys, no settings dumps containing secrets.
  Keep env files that hold secrets outside the repository tree.

### Transmission

- The resolved key is sent only as an `Authorization: Bearer <key>` header,
  and only to the configured server URL:
  - `GET <base>/models` (health probe) — always with the key when one exists.
  - `GET <origin>/v1/status` and `GET <origin>/metrics` (telemetry) — with the
    key when one exists.
  - `GET <origin>/health` is fetched without authentication.
- The key is never logged, never placed in UI text (status labels show states
  and hostnames only), and never included in error messages. Error messages
  reference env-file *paths* and variable *names*, not values.

### Resolution rules

- The env file takes precedence over the raw API key. If the env file is
  configured but unreadable, or the variable is missing, the plugin reports a
  credential error instead of silently falling back to the raw key.
- Legacy `{env:NAME}` references in the API key field are rejected; the user
  is pointed to the env-file option or a raw key.

## URL validation

- Only `http://` and `https://` URLs are accepted. A missing scheme is
  prepended as `http://`.
- URLs containing whitespace are rejected.
- **URLs containing userinfo (`user[:password]@host`) are rejected** — both at
  validation time ("The server URL cannot contain a username or password") and
  at parse time (`parseServerUrl` returns `null`). Credentials must never be
  persisted, probed, or shown in status help.
- Trailing slashes and a trailing `/chat/completions` are stripped; an empty
  path is treated as `/v1`.

## Env-file handling

### Parsing

- The file is parsed as text only. It is **never executed**, and values are
  **never expanded**: `$VAR`, `$(command)`, and backticks are treated as
  literal characters.
- Supported syntax: `NAME=value`, optional `export ` prefix, single/double
  quoted values, `#` comments. The last occurrence of the variable wins.
- The env key name must match `[A-Za-z_][A-Za-z0-9_]*`.

### Read bounds

- Process reads have a 5-second timeout.
- Output is capped at 1 MiB (`ENV_FILE_MAX_CHARS`). On Linux/macOS the reader
  is `head -c <limit+1> <path>` so the child itself stops at the cap; on
  Windows the PowerShell reader streams in chunks and stops at the same cap.
  The returned stdout is length-checked again before use.
- The file path is passed as a command argument (Linux/macOS) or through the
  child environment variable `MISSION_CONTROL_ENV_FILE` (Windows) — never
  interpolated into a command string, so there is no shell-injection surface.

### Out-of-workspace fallback fails closed

Reading an absolute path outside the workspace requires the host process
reader. The fallback is only attempted when **all** of the following hold:

1. The path is absolute (`/...`, `\...`, or `X:\...`).
2. The local OpenCode Desktop server is confirmed: `Server.IsLocal` exists as
   a function and returns exactly `true`. A missing, throwing, or non-`true`
   result never grants the fallback.
3. The host `Process` service is available (`RunAsync`).

If any condition fails, the read fails with an explicit error message telling
the user to use a workspace env file or a raw API key. There is no silent
success path and no alternative read route.

A workspace read error (a thrown exception or a result carrying `error`, even
when text is present) never suppresses the bounded process fallback for
absolute paths: a denied workspace read is treated as a failure, not as
permission to accept partial content.

## Network scope

Outbound requests are limited to:

- The configured server URL: `<base>/models`, `<origin>/health`,
  `<origin>/v1/status`, `<origin>/metrics` — plain `GET`s with a 2-second
  per-request timeout and a 4.5-second overall probe deadline.
- The local OpenCode server API (VCS state, session stats, session messages)
  through the host `Server` service.

Telemetry endpoints are enrichment only: their failures are swallowed and
never change the health verdict. No data is collected, reported, or sent
anywhere else.

## Process scope

The only process usage is the env-file reader described above (a bounded
`head`/PowerShell file read). The plugin does not spawn shells, does not
execute file contents, and does not run any other commands.

## Repository hygiene

- The repository contains no credentials, no `.env` files, and no settings
  exports.
- Connection settings (including secrets) live only in the user's local
  OpenCode plugin store.
- When reporting issues, do not paste API keys, env-file contents, or full
  settings dumps; redact them.