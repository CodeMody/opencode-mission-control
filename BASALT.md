# Basalt branch

Everything Basalt-related built on top of Mission Control 1.22.0 (26 Dec 2026).
The plugin files here mirror the versions installed and tested live on the
author's machine (Mission Control 1.25.0), plus the Basalt Server Control
1.2.0 SSH-target extension added on this branch.

## Mission Control (`init.js`, `plugin.toml`) — v1.25.0

- Perf line on the server tile and session bar from Basalt `/v1/status` +
  `/metrics` (live gen/prefill tok/s, best rates, quant/KV, KV capacity,
  hardware fallback).
- Configurable probe interval (foreground/background) persisted in the
  `server` store, scheduled from probe start.
- Session-tab flicker fix: independent memos for the tasks box and status
  panel; dashboard last-good caching so refetches no longer reset the view
  to "Loading activity…".
- API-equivalent $ cost estimate (hypothetical, clearly labelled `≈$… API-equiv.`;
  recorded cost stays `$0`). Rates for Qwen4 / Qwen4 refusals, Muse Glimmer
  1.5, Mistral 5 Nano; reasoning bills as output, cache writes at input rate.
- Offline probe backoff (exponential doubling, cap 30 s).
- Perf/usage history ring buffer (20 samples) on the server tile and session bar,
  persisted in the `perf` store keyed by server URL and restored on restart.
- Five threshold warnings (GPU temp ≥85 °C, VRAM ≥95 %, KV ≥90 %, host RAM ≥90 %,
  queue ≥4 by default; all five editable in Settings) with a one-shot toast per
  crossing, plus a visible VRAM/RAM memory line (fill percentages, flagged
  within 10 points of a threshold) on the session bar and server tile.
- All-models detail dialog from `/v1/models`.
- Model load/unload via `POST /v1/load` / `POST /v1/unload` in the models dialog.
- Basalt web bench ported from `serve/web/bench.js` (conv/struct/prose/prefill
  fixtures, delta vs. previous run, persisted history of last 12 runs).
- Stats dialog: year heatmap, total tokens, best streak / active days /
  sessions, opened from the dashboard header.
- On/off toggles for all of the above in Settings → FEATURES (default on).

The plugin identity is `opencode-mission-control` (`OpenCode Mission Control`);
all `mission-control-*` UI keys were renamed to match, and the telemetry test
expectations were updated accordingly. This rename is canonical on main as of
1.23.0 — the plugin id now matches the repository name.

## Basalt Server Control (`basalt-server-control/`)

Standalone plugin (v1.2.0) extracted from the author's local Mission Control:
a thin bar above the typing bar on draft and in sessions that starts the
server via `D:\Basalt\launchers\start-basalt-all.cmd` while offline and stops
it via `D:\Basalt\stop-basalt.cmd` while online. URL, API key, and both
commands are editable at runtime in its settings dialog. An optional **SSH
target** (`user@host`, plus an optional identity file) makes the launch and
stop commands run on a remote machine through `ssh` instead of locally — for
a server you would otherwise start by logging into another PC. The ssh
invocation uses `BatchMode` and `ConnectTimeout` so a detached launch can
never hang on a prompt, the remote command travels as a single argument so
the remote shell parses it, and ssh exit code 255 surfaces as a targeted
error toast. Capabilities: `network`, `process`.

## Relation to main

Main has since taken this branch's generic feature set: configurable probe
intervals, offline backoff, the dual-memo session bar (with the status-panel
version key covering the hover tooltip, so it is never stale), dashboard
last-good caching, the render error boundary, the perf line, perf history,
threshold warnings, the all-models dialog, the Stats dialog, the FEATURES
toggle mechanism, and the `opencode-mission-control` rename. What stays
branch-only: Basalt-shaped parsing (`/metrics` engine + hardware blocks,
`/v1/status` model/KV-capacity fields, `prefill_tok_s_mean`), API-equivalent
`$` estimates, model load/unload (`POST /v1/load` / `/v1/unload`), the web
benchmark, and the `basalt-server-control` companion plugin. The branch has
since picked up main's post-audit hardening (server-keyed last-good caches,
backoff interval floor + recovery re-arm, record-before-commit ordering,
index-based model-row keys, stats year clamp, tooltip coverage in the
status-panel memo key), so the generic code matches main's audited version.

## Tests

- `tests/mission-control-telemetry.test.cjs` — updated upstream test;
  passes against this branch's `init.js`:
  `node tests/mission-control-telemetry.test.cjs init.js`
- `tests/basalt-server-control.test.cjs` — mocked validation suite for the
  companion plugin (local + SSH spawn specs, SSH target validation, settings
  round-trip, failure toasts):
  `node tests/basalt-server-control.test.cjs basalt-server-control/init.js`
- Additional harnesses used during development (render, features,
  load/bench, flicker, dashboard cache, stats) live outside this repo.
