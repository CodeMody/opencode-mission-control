# AGENTS.md

Guidance for coding agents working in this repository. Every statement below
was verified against the code; `init.js` is the source of truth.

## Project identity

- **Mission Control** is an OpenCode GUI plugin: a read-only dashboard (new-session
  and Home routes) plus a compact status bar (active sessions).
- The repository folder is `opencode-mission-control`; the OpenCode plugin id in
  `plugin.toml` is `opencode-mission-control` — the two match since 1.23.0 (the
  old `mission-control` id was a holdover; the aligned id is canonical, do not
  revert it).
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

## Render-stability invariants (flicker fixes)

- `setHealth()` commits a JSON snapshot and never aliases the caller's object:
  the in-flight probe result is mutated in place by telemetry enrichment, so
  aliasing it would silently change the committed presentation and swallow the
  enriched commit.
- Never replace an online panel with the telemetry-less baseline during steady
  polls (`if (!isOnlineHealth()) setHealth(baseline)`).
- The session bar defaults to a minimal single-line memo
  (`opencode-mission-control-minimal-bar`); the two-box layout renders only
  while `barExpanded`. `expandBar`/`collapseBar`/`toggleBar` own that state —
  no other code path may set it. `expandBar` forces the tasks-store
  checklist open so the checklist is visible, and when `health.state ===
  "invalid"` a minimal-bar click opens the settings dialog instead of
  expanding.
- The 5-second auto-collapse uses `task.delay(BAR_COLLAPSE_SECONDS, ...)`
  (the plugin's `task.delay` timer pattern): cancel the pending handle on
  every re-toggle and in the `ctx.Disposing` cleanup; each expand restarts
  the countdown, and clicking the expanded bar collapses immediately.
- The minimal bar's memo key (`minimalBarVersion`) covers exactly the fields
  the minimal line renders — dot/label/sub/quiet/help/task summary — and
  excludes activity/perf/history/warnings; those must never rebuild it.
- The expanded bar is two `view.Memo` subtrees: the **Tasks box** (keyed by
  task-content signatures, tasks-store version, locale, theme, and
  session/child versions — never health) and the **status panel** (keyed by
  server-store version, locale, theme, session id, and exactly the fields it
  renders: label/sub/activity/perf/warnings/history/dot/quiet/help). Health
  jitter must never rebuild the Tasks box; the status panel's key covers the
  hover tooltip (`help`) so the panel is never stale.
- Dashboard tiles render last-good payloads (stats/VCS/git) while a refetch is
  in flight — an errored resource is never masked with stale data, and a
  cached payload never crosses host servers (`serverKey`) or directories. The
  dashboard render sits behind an error boundary: a tile error shows a message
  instead of blanking the slot.
- The perf sample and threshold warnings are recorded BEFORE `setHealth()`
  commits: the commit fires `changed`, and a render must never observe health
  without the matching history sample.
- Sibling nodes need stable unique keys (e.g. `opencode-mission-control-subagent-row-<key>`).
  Keys built from server-provided ids (model rows) use indices instead — ids
  can collide when concatenated; render them as text only.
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
