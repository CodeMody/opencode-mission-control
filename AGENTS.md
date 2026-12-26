# AGENTS.md

Guidance for coding agents working in this repository. Every statement below
was verified against the code; `init.js` is the source of truth.

## Project identity

- **Mission Control** is an OpenCode GUI plugin: a read-only dashboard (new-session
  and Home routes) plus a compact status bar (active sessions).
- The repository folder is `opencode-mission-control`; the OpenCode plugin id in
  `plugin.toml` is `opencode-mission-control`. The rename from `mission-control`
  to match the repository name was made canonical on `main` in 1.23.0 — do not
  rename the plugin id back without updating `BASALT.md` and the README first.
- On a user machine the plugin is installed at
  `~/.config/opencode/plugins/opencode-mission-control` (folder name follows the
  repository; the id still comes from `plugin.toml`).

## Layout

- `init.js` — the entire plugin: one CommonJS file loaded by the OpenCode host.
  No build step, no npm dependencies.
- `plugin.toml` — manifest: id, version, contract, capabilities, stores.
- `package.json` — only exports `./gui-experimental` → `plugin.toml`.
- `tests/mission-control-telemetry.test.cjs` — mocked validation suite.
- `docs/` — `SECURITY.md` (threat model) and `images/` (README screenshots).

## Development commands

From the repository root:

```sh
node --check init.js
node tests/mission-control-telemetry.test.cjs init.js
```

The plugin path argument is required. The suite mocks the OpenCode host
services; it needs no running server and no real credentials.

## Security invariants (do not regress)

Full threat model: `docs/SECURITY.md`. These review fixes must survive any edit:

- `isLocalServer()` fails closed: `Server.IsLocal` must be a function that
  explicitly returns `true`. Missing, throwing, or non-`true` never grants the
  out-of-workspace process fallback.
- Env-file process reads are bounded at `ENV_FILE_MAX_CHARS + 1` (`head -c` on
  Linux/macOS; chunked PowerShell on Windows). The path is passed as a command
  argument or via the `MISSION_CONTROL_ENV_FILE` child env var — never
  interpolated into a command string. Returned stdout is length-checked again.
- URLs with userinfo (`user[:password]@host`) are rejected at validation and at
  parse time (`parseServerUrl` returns `null`).
- Any `ReadFileAsync` result carrying `error` is a failure before its text is
  accepted; a denied read never becomes partial content.
- `saveSettings()` writes/deletes the OS keyring entry **before**
  `serverStore.Set()`: a failed secret operation aborts the save with nothing
  committed, so a probe never sees a new URL with a stale credential.
- `resolveApiKey()` caches successful resolves for 15 s keyed by
  url/envFile/envKey/apiKey, cleared on any `serverStore` change; errors are
  never cached, and a keyring read error fails closed instead of falling back
  to a legacy plaintext key.
- Warning thresholds come from `readSettings()` (defaults 85 °C / 95 % /
  90 % / 4), never hardcoded in `healthWarnings()`.
- `sessionTodosCache` is capped (oldest evicted) and `tasksBoxVersion()` keys
  only the visible session plus its children.

## Render-stability invariants (flicker fixes)

- `setHealth()` commits a JSON snapshot and never aliases the caller's object:
  the in-flight probe result is mutated in place by telemetry enrichment, so
  aliasing it would silently change the committed presentation and swallow the
  enriched commit.
- Never replace an online panel with the telemetry-less baseline during steady
  polls (`if (!isOnlineHealth()) setHealth(baseline)`).
- The session bar is wrapped in `view.Memo` keyed by `sessionBarVersion()`,
  which covers everything the bar renders (health key, store versions, locale,
  theme, session/child versions, task-content signatures).
- Sibling nodes need stable unique keys (e.g. `mission-control-subagent-row-<key>`).
- `changed.Fire()` on task refetch fires only when cached task content actually
  changes (`previous.sig !== next.sig`); identical refetches must not redraw.

## License

- **MITNC-1.1** (MIT + No Capture): source-available, **not** standard MIT and
  not OSI open source. Do not replace, relicense, or "fix" it. See `LICENSE`.

## Credentials hygiene

- Never commit `.env` files or real API keys; `.gitignore` already covers
  `.env` / `.env.*`.
- Settings (`url`, `apiKey`, `envFile`, `envKey`) live in the plugin's `server`
  store (OpenCode local plugin storage on the user's machine), never in repo
  files.

## Scope rules

- Work in this repository only unless explicitly asked.
- Do not modify the user's installed plugin copy
  (`~/.config/opencode/plugins/opencode-mission-control`) or any other project
  without being asked.
- Do not restart OpenCode.
- Do not commit real secrets.
