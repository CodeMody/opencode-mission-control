# opencode-mission-control

[![License: MITNC-1.1](https://img.shields.io/badge/License-MITNC--1.1-red.svg)](https://github.com/the-shop/mitnc/blob/v1.1/LICENSE)

Mission Control is an OpenCode GUI plugin that adds a compact dashboard to the
new-session (draft) screen and Home, and a compact status bar to active
sessions. It reports the status of a generic OpenAI-compatible server, the
active model and agent, workspace git state, and 7-day activity.

> **This `basalt` branch** (Mission Control 1.25.0) adds Basalt-specific
> features on top of the 1.22.0 base: live perf telemetry, API-equivalent `$`
> estimates, threshold warnings, an all-models dialog with load/unload, a
> Basalt web benchmark, and a Stats dialog. See
> [Basalt server features](#basalt-server-features) and
> [BASALT.md](BASALT.md). The branch also ships the standalone
> [Basalt Server Control](basalt-server-control/) companion plugin.

The project folder / repository is named `opencode-mission-control` so the
GitHub repository is obvious. On this branch the OpenCode plugin id is
`opencode-mission-control` (declared in `plugin.toml`); the repository name
and the plugin id are independent.

| | |
|---|---|
| Repository | `opencode-mission-control` |
| Plugin id | `opencode-mission-control` (in `plugin.toml`) |
| Version | 1.25.0 (GUI contract `1.22`) |
| Capabilities | `network`, `process` (see [Capabilities](#capabilities)) |
| Stores | `server` (connection settings), `tasks` (session-bar UI state), `bench` (benchmark run history), `perf` (persisted perf-history samples) |
| Dependencies | none — the host provides `@opencode/plugin` and `@opencode/ui` |

The plugin is mostly display-only: it never sends prompts, proxies chat
requests, or changes model/server configuration. The only writes it makes are
the Basalt-specific `POST /v1/load` / `POST /v1/unload` requests from the
All models dialog and the benchmark requests from the Benchmark dialog (both
opt-out via [FEATURES](#feature-toggles)).

## Screenshots

The dashboard on the new-session (draft) screen — four tiles for server, model,
workspace, and activity:

![Mission Control dashboard](docs/images/mission-control-dashboard.png)

The session bar in an active session — the Tasks box and server status above
the composer:

![Mission Control session bar](docs/images/mission-control-session-bar.png)

## What it shows

### Dashboard (draft and Home routes)

Four tiles under a header with a greeting, clock, a **Stats** button, a
settings button, and a refresh button:

| Tile | Contents |
|---|---|
| **OpenAI server** | Health of the configured server (see [Server status](#server-status)): model count, loaded models, context window, slots, KV cache, queue limits, live throughput, and — when the server exposes telemetry — GPU, RAM, and uptime. On Basalt it also shows a live perf line, a recent gen/prefill history sparkline, and threshold warnings (see [Basalt server features](#basalt-server-features)). The tile carries **All models…** and **Benchmark…** buttons. Click to re-check; opens the settings dialog when the URL is invalid. |
| **Model** | The current composer model and agent, context/output limits, aggregated recorded usage for that model (steps, input/output tokens, cache-hit percentage), whether the model is loaded on the server, and — for locally hosted Basalt models — a hypothetical `≈$… API-equiv.` estimate (recorded cost stays `$0`). |
| **Workspace** | The current folder, git branch, working-tree state (clean / N changed / detached HEAD / not a git repository), and `+`/`−` line counts. Click to copy the folder path. |
| **Activity** | A 7-day steps bar chart, today's and the week's totals, a streak badge, token summary (input / output / reasoning / cache), and the top model by steps (with its API-equivalent `$` estimate when applicable). |

Workspace and activity data come from the local OpenCode server
(`/api/vcs`, `/api/vcs/status`, `/api/experimental/session/stats`).

### Session bar and Tasks box

In an active session, Mission Control draws a compact status bar directly
above the composer (its `composer.before` slot). On the draft/new-session
route that bar is replaced by the full dashboard described above.

**The Tasks box is drawn by Mission Control itself** — not by "Subagents
Inspector" or any other plugin. If you are looking for the task checklist or
the running-subagents panel, it is part of this plugin.

The bar is a single row with two panels of equal height:

- **Tasks box (left).** Contains the main session's task checklist (✓ done,
  ● in progress, ○ pending) parsed from `todowrite`-style tool events, plus
  planned steps, the running subagents (with token usage and cost), and the
  most recent active tool. Its header shows a checklist icon, the label
  **Tasks**, a `done/total` count badge, and a chevron.
  - *Expand/collapse:* click the header to toggle. Collapsed, it shows a
    one-line summary such as `3/5 tasks · 2 subagents running` (or `No tasks
    yet`); expanded, it shows the full checklist and one row per running
    subagent.
  - The open/closed state and the selected subagent are persisted in the
    plugin's `tasks` store (`{ expanded, selected }`), so they survive
    re-renders.
- **Server status (right).** The server status line (see [Server
  status](#server-status)) plus the settings and refresh buttons; clicking the
  panel re-checks the server. It also shows a memory line with VRAM and host
  RAM usage and fill percentages, rendered in warning colour once either is
  within 10 points of its threshold.

Session task data is cached and refreshed at most every 4 seconds.

> **About a detached "2 subagents" chip:** Mission Control shows the running
> subagent count *inside* the Tasks box — in the collapsed summary and as
> per-subagent rows — and does not draw a small detached chip near the
> composer. Such a chip is therefore not rendered by this plugin; it may come
> from the OpenCode host UI, which Mission Control neither draws nor controls.

## Basalt server features

These features build on the generic OpenAI-compatible probe and light up when
the configured server exposes Basalt's telemetry endpoints (`/health`,
`/v1/status`, `/metrics`, `/v1/models`). All of them can be turned off
individually in Settings → [FEATURES](#feature-toggles) (all on by default).

### Perf line and history

The server tile and the session bar show a compact perf line from
`/v1/status` and `/metrics`: the running model, live generation and prefill
tokens/s, mean prefill rate, last-request rates, best decode/prefill rates,
quantization and KV type, and KV capacity. Below it, a history line and
sparkline keep the last 20 perf samples (gen/prefill rates) so short bursts
and idle periods are visible at a glance. Samples are persisted in the `perf`
store keyed by server URL and restored on restart, so the history survives a
reload (turning **Perf history** off in Settings discards the saved samples).

### Threshold warnings

When a threshold is crossed, a warning line appears on the server tile and a
single toast is shown per crossing (not repeated while the condition holds):

| Warning | Default threshold |
|---|---|
| GPU temperature | ≥ 85 °C |
| VRAM used | ≥ 95 % of total |
| KV cache used | ≥ 90 % of capacity |
| Host RAM used | ≥ 90 % of total |
| Queued requests | ≥ 4 |

All five thresholds are editable in the settings dialog (GPU 40–100 °C, VRAM/KV/RAM
1–100 %, queue 1–100) and take effect on the next probe.

### All models dialog

The **All models…** button on the server tile opens a dialog listing every
model from `GET /v1/models` with its status, slots, KV type, context window,
and running/queued counts. When the **Model load / unload** feature is on,
each row also gets **Load** / **Unload** buttons that `POST /v1/load` /
`POST /v1/unload` with `{ "model": "<id>" }` and report failures by toast.

### Benchmark

The **Benchmark…** button runs Basalt's web benchmark (ported from Basalt's
`serve/web/bench.js`) against a picked model: four fixtures in fixed order —
`conv`, `struct`, `prose`, `prefill` — scored from the server's `timings`
with a usage-over-wall-clock fallback. Results are compared with the
previous run of the same model, and the last 12 runs are persisted in the
`bench` store.

### API-equivalent `$` estimates

Locally hosted Basalt models are recorded at `$0`. Mission Control can show a
clearly labelled, hypothetical API-equivalent cost (`≈$… API-equiv.`) on the
Model tile and the Activity tile, computed from recorded input / output /
reasoning / cache token counts using per-1M-token rates for Qwen4-35B-A3B
(incl. the refusals variant), Muse Glimmer 1.5, and Mistral 5 Nano
(December 2026 listings). Reasoning bills as output; cache writes bill at the
input rate; models without a known rate are skipped. Recorded cost is never
modified.

### Offline backoff and probe intervals

Probe intervals are configurable in the settings dialog: **Update interval**
(default 2 s, range 1–60) on dashboard/session routes and **Background
update interval** (default 15 s, range 5–300) otherwise; the next probe is
scheduled from the start of the previous one. While the server is
unreachable, the delay doubles each failed probe (exponential backoff, capped
at 30 s) and resets on the first successful probe; turning **Offline
backoff** off keeps the fixed interval.

## Stats dialog

The **Stats** button in the dashboard header opens a year view built from
`/api/experimental/session/stats`: a large total-token count (input + output
+ reasoning + cache reads/writes), a Monday-first week × weekday heatmap of
per-day steps with month labels and per-day tooltips, and footer stats for
best streak, active days, and session count. Data is served from the same
stats resource the Activity tile uses, with last-good caching while a
refetch is in flight.

## Feature toggles

The settings dialog has a **FEATURES** section with one switch per Basalt
addition. Changes apply on Save; turning warnings off also suppresses their
toasts.

| Toggle | Controls |
|---|---|
| API-equivalent `$` estimates | The `≈$… API-equiv.` figures on the Model and Activity tiles. |
| Perf history | The history line and sparkline on the server tile and session bar. |
| Threshold warnings | The GPU temp / VRAM / KV / queue warnings and their toasts. |
| All models button | The **All models…** button on the server tile. |
| Model load / unload | Load/Unload buttons in the All models dialog. |
| Benchmark | The **Benchmark…** button and bench dialog. |
| Offline backoff | Exponential probe delay while the server is unreachable (capped at 30 s). |

## Basalt Server Control (companion plugin)

`basalt-server-control/` is a separate, standalone plugin (v1.2.0) for
starting and stopping the server. It draws a thin bar above the composer on
the draft route and in sessions: **Start** while the server is offline,
**Stop** while it is online (with Starting/Stopping states). Its settings
dialog makes the server URL, API key, launch command (default
`D:\Basalt\launchers\start-basalt-all.cmd`), and close command (default
`D:\Basalt\stop-basalt.cmd`) editable at runtime. Launch/close commands are
validated before saving or spawning: locally an absolute program path is
required and no shell metacharacters (`& | < > ^`) or control characters are
allowed. An optional **SSH target** (`user@host`, plus an optional identity
file) makes those commands run on a remote machine through `ssh` — for a
server you would otherwise start by logging into another PC — using key-based
auth with `BatchMode` and `ConnectTimeout` so a detached launch can never hang
on a prompt. It declares the `network` and `process` capabilities and its own
`settings` store. Install it by copying the folder into
`~/.config/opencode/plugins/` like any other plugin; it is independent of
Mission Control and can be used on its own.

## Installation

This repository is the plugin source. It has no build step and no npm
dependencies; `init.js` is loaded directly by the OpenCode host.

### Install from this repository (local)

Copy the repository folder into OpenCode's plugin directory. The repository
folder and the installed folder can both be named `opencode-mission-control`.
The OpenCode plugin id on this branch is `opencode-mission-control` (it
comes from `plugin.toml`) regardless of the folder name:

```sh
cp -r /path/to/opencode-mission-control ~/.config/opencode/plugins/opencode-mission-control
```

OpenCode discovers the plugin from that directory. Verify with:

```sh
opencode plugin list
# ID                        VERSION  SOURCE
# opencode-mission-control  local    /home/<you>/.config/opencode/plugins/opencode-mission-control
```

To install the companion Basalt Server Control plugin as well, copy
`basalt-server-control/` into the same plugins directory.

Restart OpenCode (or start a new session) if the plugin does not appear.

### Install from a published package

`opencode plugin add <package>` installs a plugin from an npm registry or Git
specifier and adds it to the global configuration. The package entry point is
declared in `package.json` (`"./gui-experimental"` → `./plugin.toml`), which
carries the plugin id, version, contract, capabilities, and store declarations.

## Configuration

Open the settings dialog from the gear button on the dashboard/session bar, or
from OpenCode's settings under **Server connection → Configure…**.

| Field | Purpose |
|---|---|
| **SERVER URL** | Base URL of the OpenAI-compatible API. Default `http://127.0.0.1:8080/v1`. |
| **API KEY** | Optional raw bearer token. Used only when the env-file field is empty. |
| **ENV FILE** | Optional dotenv file at any full path. Takes precedence over the raw API key. |
| **ENV KEY NAME** | Variable to read from the env file. Defaults to `API_KEY`. |
| **UPDATE INTERVAL (SECONDS)** | How often the server is re-probed on the new-session, Home, and session screens. Default `2` (range 1–60). |
| **BACKGROUND UPDATE INTERVAL (SECONDS)** | Probe interval when no dashboard/session route is visible. Default `15` (range 5–300). |
| **FEATURES** | On/off switches for the Basalt features (see [Feature toggles](#feature-toggles)). All on by default. |
| **GPU / VRAM / KV / RAM / QUEUE THRESHOLDS** | Warning thresholds for the threshold warnings (see [Threshold warnings](#threshold-warnings)). Defaults 85 °C, 95 %, 90 %, 90 %, 4. |

Settings are persisted in the plugin's `server` store
(`{ url, apiKey, envFile, envKey, pollIntervalSeconds, pollBackgroundIntervalSeconds, showApiEstimate, showPerfHistory, showWarnings, showModelsButton, showModelControls, showBench, offlineBackoff, gpuTempThresholdC, vramThresholdPercent, kvThresholdPercent, ramThresholdPercent, queueThreshold }`)
in OpenCode's local storage on your machine. Saving re-probes the server
immediately.

### Server URL

- Must be an `http://` or `https://` URL; a missing scheme is prepended as
  `http://`. Spaces are rejected.
- Plain `http://` is only allowed for loopback and private addresses
  (localhost, `127.0.0.0/8`, RFC 1918, link-local, `.local`); any other host
  must use `https://` so the API key is never sent in cleartext over a public
  network. The authority is validated strictly (no backslashes, control
  characters, or ports outside `1–65535`).
- URLs containing userinfo (`user:password@host`) are **rejected** —
  credentials must never be embedded in the URL.
- Trailing slashes and a trailing `/chat/completions` are stripped. An empty
  path is treated as `/v1`.
- The plugin probes `GET <base>/models` (or the base itself when its path
  already ends in `/models`).

### Credentials

**Precedence:** the env file wins over the raw API key. If an env file is
configured but cannot be read, or the variable is missing, Mission Control
reports a credential error ("Check API key") instead of silently falling back
to the raw key.

**Raw API key** — an optional bearer token, entered into a masked field. It is
stored in the plugin store and sent only as an `Authorization: Bearer` header
to the configured server URL. Legacy `{env:NAME}` references are rejected with
a message pointing to the env-file option.

**Env file** — a dotenv-style file at any full path:

- Relative paths and absolute paths inside the workspace are read through the
  workspace API.
- Absolute paths outside the workspace fall back to the host process reader
  (`head -c` on Linux/macOS; a capped PowerShell read on Windows, with the
  path passed through the child environment, never interpolated into a command
  string). This fallback **fails closed**: it is only allowed when the local
  OpenCode Desktop server is confirmed (`Server.IsLocal() === true`) and the
  Process service is available. Otherwise the read fails with an explicit
  error — use a workspace env file or a raw API key instead. A workspace read
  error never suppresses this fallback.
- Reads are bounded: 5-second process timeout and a 1 MiB size cap.
- Parsing is text-only — the file is **not executed** and values are **not
  expanded** (`$VAR`, `$(...)`, backticks are literal). `export` prefixes,
  single/double quotes, and `#` comments are handled; the last occurrence of
  the variable wins.

**Env key name** — the variable to read from the env file. Defaults to
`API_KEY`; must match `[A-Za-z_][A-Za-z0-9_]*`.

Example env file:

```sh
# ~/.secrets/llama.env
API_KEY="sk-..."
```

## Server status

The server tile polls `GET <base>/models` (2-second per-request timeout,
4.5-second overall deadline) and shows one of these states:

| State | Meaning |
|---|---|
| **Online** | Model list received. Shows model count, loaded models, context, and telemetry details. |
| **Checking…** | Initial or in-flight probe. |
| **Offline** | Server unreachable within the deadline. |
| **Check URL** | The URL is invalid, or the server did not return an OpenAI model list. |
| **Auth error** | HTTP 401/403 from the models probe — add or fix the API key / env file. |
| **Error** | Any other HTTP error from the models probe. |
| **Check API key** | The configured credential could not be resolved (env file unreadable or variable missing). |

Polling runs every 2 seconds while a dashboard route is visible and every 15
seconds otherwise (both configurable in the settings dialog; see
[Configuration](#configuration)), scheduled from the start of the previous
probe. While the server is unreachable, the delay doubles each failed probe
up to a 30-second cap when **Offline backoff** is enabled. The UI ticks every
30/60 seconds respectively.

## Telemetry endpoints (optional)

Only after the models probe succeeds, Mission Control fetches three optional
endpoints in parallel to enrich the display. They are pure enrichment:
failures never turn a healthy server offline.

| Endpoint | Auth | Adds |
|---|---|---|
| `GET <origin>/health` | no | service name, vision flag, API-key-required flag, loaded model(s), max context, queue limits, swap/startup state, message |
| `GET <origin>/v1/status` | bearer | uptime, engine version, concurrency (running/queued/serving/preempted), request activity, last-request timings, GPU and RAM |
| `GET <origin>/metrics` | bearer | live state (idle/reading/generating), token throughput, slot usage, KV cache usage, request/token totals, best decode/prefill rates |

`<origin>` is the scheme + authority of the configured URL (independent of any
base path). Field names are matched best-effort across common aliases; unknown
fields are ignored, so servers that do not implement these endpoints simply
show no extra detail.

Each poll commits the models-only result first and the enriched result once
the optional endpoints land. The panel retains the previous enriched
presentation while enrichment is in flight, so delayed telemetry never flashes
a reduced or empty pill; a commit always carries the complete result, and
telemetry the server stops exposing is removed on the next poll.

## Capabilities

Declared in `plugin.toml`:

- **`network`** — outbound HTTP GETs to the configured server URL (models,
  health, status, metrics) and reads from the local OpenCode server API
  (VCS, session stats, session messages) via the host services.
- **`process`** — used *only* to read env files at absolute paths outside the
  workspace (see [Env file](#credentials)). The fallback fails closed when the
  local server or process access is unavailable.

## Limitations

- **OpenAI-compatible servers only.** The plugin probes a model list; it does
  not proxy or validate chat completions.
- **Telemetry is optional and server-specific.** `/health`, `/v1/status`, and
  `/metrics` are conventions, not a standard; missing or differently shaped
  payloads simply contribute no detail.
- **Basalt features assume Basalt endpoints.** Load/unload, the benchmark, and
  the perf line target Basalt's `POST /v1/load`, `POST /v1/unload`, and
  `/v1/status` + `/metrics` shapes; other servers simply show no extra
  controls or detail.
- **API-equivalent `$` rates are hardcoded estimates.** They reflect December
  2026 listings for a few locally hosted models and are shown only as a
  labelled hypothetical; they are not billing data and are not updated
  automatically.
- **Env-file parsing is deliberately minimal.** No execution, no variable
  expansion, no multi-line values. Complex dotenv files may not parse as
  expected; keep secret files simple (`KEY=value`).
- **Absolute-path env reads require the local Desktop server** with allowed
  process access. Remote or headless setups must use a workspace env file or
  the raw API key; the plugin fails closed rather than reading elsewhere.
- **Env-file reads are capped** at 1 MiB with a 5-second timeout.
- **One server at a time.** The settings describe a single URL with a single
  credential source.
- **Workspace/activity data depends on the local OpenCode server API** being
  available; tiles degrade gracefully when it is not.
- **Experimental GUI contract.** The plugin targets contract `1.22` and the
  experimental window API; layout and services may change between OpenCode
  versions.

## Repository layout

```
opencode-mission-control/
├── init.js        # the plugin (CommonJS, loaded by the OpenCode host)
├── plugin.toml    # plugin manifest: id, version, contract, capabilities, stores
├── package.json   # package metadata; exports ./gui-experimental → plugin.toml
├── README.md      # this file
├── BASALT.md      # what this basalt branch adds over 1.22.0
├── LICENSE        # MITNC-1.1 license text (MIT + No Capture)
├── basalt-server-control/   # companion start/stop plugin (v1.2.0)
│   ├── init.js
│   └── plugin.toml
├── docs/
│   ├── images/
│   │   ├── mission-control-dashboard.png
│   │   └── mission-control-session-bar.png
│   └── SECURITY.md
└── tests/
    └── mission-control-telemetry.test.cjs
```

## Development and testing

There is no build step. From the repository root:

```sh
# Syntax-check the plugin
node --check init.js

# Run the mocked telemetry validation (pass the plugin file as the argument)
node tests/mission-control-telemetry.test.cjs init.js
```

The telemetry test loads `init.js`, mocks the OpenCode host services, and
validates the server-probe and telemetry behavior without a running server. On
success it prints `Mission Control telemetry mocked validation passed: <path>`;
a failing assertion exits with a non-zero status.

## GitHub repository

This repository is published on GitHub as
**[CodeMody/opencode-mission-control](https://github.com/CodeMody/opencode-mission-control)**.
The `opencode-` prefix makes the repository obvious.

- **Repository:** [github.com/CodeMody/opencode-mission-control](https://github.com/CodeMody/opencode-mission-control)
- **About (short):** OpenCode GUI plugin: a dashboard for OpenAI-compatible
  server status, the active model and agent, workspace git state, and 7-day
  activity.
- **Description (longer):** Mission Control is an OpenCode GUI plugin that adds
  a dashboard to the new-session and Home screens and a compact status bar to
  active sessions. It probes any OpenAI-compatible server (model list plus
  optional `/health`, `/v1/status`, and `/metrics` telemetry), shows the active
  model and agent, workspace git state, and 7-day activity, and reads
  credentials from a raw API key or a dotenv file at any full path. It is
  read-only: it never proxies chat requests or changes configuration.
- **Topics:** `opencode`, `opencode-plugin`, `gui-plugin`, `mission-control`,
  `openai-compatible`, `dashboard`, `telemetry`, `dotenv`, `local-ai`,
  `developer-tools`

## License

This project is licensed under the **MIT + No Capture License (MITNC-1.1)** —
see [LICENSE](LICENSE). MITNC-1.1 is a **source-available** license, not the
standard MIT license and not OSI-approved open source: it grants MIT-style
rights to use, copy, modify, merge, publish, distribute, sublicense, and sell,
while reserving all text-and-data-mining rights against certain AI labs.
Upstream: [the-shop/mitnc](https://github.com/the-shop/mitnc).

## Security

No real credentials belong in this repository or anywhere in its history.
Connection settings (including the API key and env-file path) live in
OpenCode's local plugin store on your machine, never in repo files. Keep env
files containing secrets outside the repository tree.

See [docs/SECURITY.md](docs/SECURITY.md) for the full security posture: URL
validation, credential handling, env-file read bounds, and the fail-closed
process fallback.