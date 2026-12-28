// Mission Control: a compact dashboard for the new-session (draft) screen and Home.
// Shows generic OpenAI-compatible server status, the selected model and agent,
// workspace git state, and 7-day activity.

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");

const DEFAULT_SERVER_URL = "http://127.0.0.1:8080/v1";
const SETTINGS_STORE = "server";
const SETTINGS_DIALOG_ID = "opencode-mission-control-settings";
const MODELS_DIALOG_ID = "opencode-mission-control-models";
const BENCH_DIALOG_ID = "opencode-mission-control-bench";
const STATS_DIALOG_ID = "opencode-mission-control-stats";
const UPDATES_DIALOG_ID = "opencode-mission-control-updates";
// Basalt updates are GitHub release archives; the server itself has no
// self-update endpoint. The check is a read-only GET of the latest release.
const BASALT_RELEASES_URL = "https://api.github.com/repos/jesdga95/basalt/releases/latest";
const UPDATE_CHECK_TIMEOUT_SECONDS = 10;
const BENCH_HISTORY_MAX = 12;
const LOAD_TIMEOUT_SECONDS = 180;
const BENCH_TIMEOUT_SECONDS = 600;
const OFFLINE_BACKOFF_MAX_SECONDS = 30;
const PERF_HISTORY_MAX = 20;
const DEFAULT_GPU_TEMP_THRESHOLD_C = 85;
const MIN_GPU_TEMP_THRESHOLD_C = 40;
const MAX_GPU_TEMP_THRESHOLD_C = 100;
const DEFAULT_VRAM_THRESHOLD_PERCENT = 95;
const MIN_PERCENT_THRESHOLD = 1;
const MAX_PERCENT_THRESHOLD = 100;
const DEFAULT_KV_THRESHOLD_PERCENT = 90;
const DEFAULT_RAM_THRESHOLD_PERCENT = 90;
const DEFAULT_QUEUE_THRESHOLD = 4;
const MIN_QUEUE_THRESHOLD = 1;
const MAX_QUEUE_THRESHOLD = 100;
// Resolved credentials (env-file reads spawn a bounded process for
// outside-workspace paths) are cached briefly so a 2s probe does not
// re-read the file every time. The cache is keyed by the credential inputs
// and cleared whenever settings change.
const CREDENTIAL_CACHE_TTL_MS = 15000;
// Upper bound on cached session-task entries; the oldest entries are
// evicted so a long session with many children cannot grow the Map
// without limit.
const SESSION_TODOS_CACHE_MAX = 24;
const STATS_PATH = "/api/experimental/session/stats?tools=none";
const DEFAULT_POLL_INTERVAL_SECONDS = 2;
const DEFAULT_POLL_BACKGROUND_INTERVAL_SECONDS = 15;
const MIN_POLL_INTERVAL_SECONDS = 1;
const MAX_POLL_INTERVAL_SECONDS = 60;
const MIN_POLL_BACKGROUND_INTERVAL_SECONDS = 5;
const MAX_POLL_BACKGROUND_INTERVAL_SECONDS = 300;
const TICK_ACTIVE_SECONDS = 30;
const TICK_IDLE_SECONDS = 60;
// While the Stats dialog is open it refetches on this faster cadence than
// the 30 s dashboard tick (which stays slow to avoid tile flicker).
const STATS_REFRESH_SECONDS = 5;
const PICKER_SETTLE_SECONDS = 0.15;
const SERVER_TIMEOUT_SECONDS = 2;
const SERVER_DEADLINE_SECONDS = 4.5;
const WEEK_DAYS = 7;
const DAY_MS = 86400000;
const BAR_MAX_HEIGHT = 17;
const ENV_FILE_PROCESS_TIMEOUT_SECONDS = 5;
const ENV_FILE_MAX_CHARS = 1024 * 1024;
// Server responses are telemetry, not data stores: never parse an unbounded
// body. Oversized text bodies are ignored as if the endpoint failed.
const RESPONSE_TEXT_MAX_CHARS = 8 * 1024 * 1024;

const ROOT = Object.freeze({ w: "full", gap: 9, role: "region", label: "Mission Control" });
const HEADER = Object.freeze({ w: "full", align: "center", justify: "between", gap: 10 });
const HEADER_LEFT = Object.freeze({ align: "center", gap: 8, shrink: true });
const HEADER_RIGHT = Object.freeze({ align: "center", gap: 8, shrink: true });
const ICON_CHIP = Object.freeze({
    w: 24,
    h: 24,
    radius: 7,
    fill: "accent-subtle",
    align: "center",
    justify: "center",
    shrink: false,
});
const TITLE_STYLE = Object.freeze({ size: 13, weight: "semibold", color: "text-strong", noWrap: true });
const GREETING_STYLE = Object.freeze({
    size: 12,
    color: "text-weak",
    noWrap: true,
    truncate: true,
    shrink: true,
});
const CLOCK_STYLE = Object.freeze({
    size: 11.5,
    color: "text-muted",
    noWrap: true,
    tabular: true,
    shrink: true,
});
const TILES = Object.freeze({ w: "full", gap: 8, wrap: true });
const TILE = Object.freeze({
    grow: 1,
    minW: 158,
    fill: "surface-1",
    border: "border-weak",
    radius: 10,
    pad: 11,
    gap: 5,
});
const TILE_HEAD = Object.freeze({ w: "full", align: "center", justify: "between", gap: 6 });
const LABEL_STYLE = Object.freeze({
    size: 10.5,
    weight: "semibold",
    color: "text-muted",
    tracking: 0.7,
    noWrap: true,
    truncate: true,
    shrink: true,
});
const MAIN_STYLE = Object.freeze({
    size: 15,
    weight: "semibold",
    color: "text-strong",
    noWrap: true,
    truncate: true,
});
const MAIN_QUIET_STYLE = Object.freeze({
    size: 15,
    weight: "semibold",
    color: "text-weak",
    noWrap: true,
    truncate: true,
});
const SUB_STYLE = Object.freeze({
    size: 11.5,
    color: "text-weak",
    noWrap: true,
    truncate: true,
});
const DETAIL_STYLE = Object.freeze({
    size: 11,
    color: "text-muted",
    wrap: true,
});
const SESSION_MAIN_STYLE = Object.freeze({
    size: 13,
    weight: "semibold",
    color: "text-strong",
    noWrap: true,
    truncate: true,
});
const SESSION_QUIET_STYLE = Object.freeze({
    size: 13,
    weight: "semibold",
    color: "text-weak",
    noWrap: true,
    truncate: true,
});
const BADGE_GROUP = Object.freeze({ align: "center", gap: 4, shrink: false });
const BARS_STYLE = Object.freeze({ w: "full", h: 20, gap: 3, align: "end" });
const BAR_STYLE = Object.freeze({ grow: 1, minW: 3, radius: 2, fill: "accent" });
const DOT_STYLE = Object.freeze({ w: 8, h: 8, radius: 4, shrink: false });
const SMALL_ICON = Object.freeze({ size: 12, color: "icon-weak" });
const DIALOG_ROOT = Object.freeze({ w: "full" });
const DIALOG_DIVIDER = Object.freeze({ w: "full", h: 1, opacity: 0.5, fill: "border-strong" });
const DIALOG_BODY = Object.freeze({ w: "full", px: 16, pt: 16, pb: 8, gap: 16 });
const DIALOG_FOOTER = Object.freeze({ w: "full", pad: 16, gap: 8 });
const FIELD_GROUP = Object.freeze({ w: "full", gap: 6 });
const FIELD_LABEL = Object.freeze({ size: 12.5, weight: "semibold", color: "text-strong" });
const FIELD_HINT = Object.freeze({ size: 11.5, color: "text-weak", wrap: true });
const FIELD_ERROR = Object.freeze({ size: 11.5, color: "status-danger", wrap: true });

function isRecord(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

function textOf(value) {
    return typeof value === "string" ? value : "";
}

function finite(value) {
    if (typeof value === "number") {
        return Number.isFinite(value) ? value : null;
    }
    if (typeof value === "string" && value !== "") {
        const n = Number(value);
        return Number.isFinite(n) ? n : null;
    }
    return null;
}

function clamp(value, lo, hi) {
    if (value < lo) return lo;
    if (value > hi) return hi;
    return value;
}

function intervalSetting(value, fallback, min, max) {
    const n = finite(value);
    if (n === null) return fallback;
    return clamp(Math.round(n), min, max);
}

function intervalError(raw, min, max) {
    const message = "Enter a number between " + min + " and " + max + " seconds.";
    if (typeof raw !== "string" || raw.trim() === "") return message;
    const n = finite(raw.trim());
    if (n === null || n < min || n > max) return message;
    return "";
}

// First X.Y.Z in a string such as "v0.10.0 (2b6848c5cb)" or "0.10.0";
// null when the string carries no semver.
function parseSemverVersion(raw) {
    const match = /(\d+)\.(\d+)\.(\d+)/.exec(textOf(raw));
    if (!match) return null;
    return [Number(match[1]), Number(match[2]), Number(match[3])];
}

// -1 / 0 / 1 comparing two parsed semver triples.
function compareSemverVersions(a, b) {
    for (let i = 0; i < 3; i += 1) {
        if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
    }
    return 0;
}

function thresholdError(raw, min, max, unit) {
    const message = "Enter a number between " + min + " and " + max + " " + unit + ".";
    if (typeof raw !== "string" || raw.trim() === "") return message;
    const n = finite(raw.trim());
    if (n === null || n < min || n > max) return message;
    return "";
}

function merge(base, extra) {
    const out = {};
    for (const key in base) out[key] = base[key];
    if (extra) {
        for (const key in extra) out[key] = extra[key];
    }
    return out;
}

function pad2(n) {
    return n < 10 ? "0" + String(n) : String(n);
}

function trimNumber(n) {
    return String(Math.round(n * 10) / 10);
}

function compactTokens(n) {
    const value = finite(n);
    if (value === null || value <= 0) return "";
    if (value >= 1000000000) return trimNumber(value / 1000000000) + "B";
    if (value >= 1000000) {
        const m = value / 1000000;
        if (Math.abs(m - Math.round(m)) < 0.05) return String(Math.round(m)) + "M";
        return trimNumber(m) + "M";
    }
    if (value >= 1000) return String(Math.round(value / 1000)) + "K";
    return String(Math.round(value));
}

function fmtMoney(value) {
    const n = finite(value);
    if (n === null || n <= 0) return "";
    if (n >= 1000) return "$" + String(Math.round(n));
    if (n >= 0.005) return "$" + n.toFixed(2);
    return "<$0.01";
}

// Hypothetical API-equivalent rates (per 1M tokens, Dec 2026 listings) for
// the locally hosted Basalt models, which are recorded at $0. Estimates are
// labelled API-equiv. everywhere and never touch recorded cost.
const BASALT_API_RATES = [
    { match: "qwen4-35b-a3b-refusals", input: 0.065, output: 0.75, cacheRead: 0.0325 },
    { match: "qwen4-35b-a3b", input: 0.065, output: 0.75, cacheRead: 0.0325 },
    { match: "muse-glimmer", input: 0.3, output: 1.2, cacheRead: 0.04 },
    { match: "mistral-5", input: 0.105, output: 0.3, cacheRead: 0.0125 },
];

function apiRateFor(modelId) {
    const id = textOf(modelId).toLowerCase();
    if (id === "") return null;
    for (const rate of BASALT_API_RATES) {
        if (id.indexOf(rate.match) >= 0) return rate;
    }
    return null;
}

function apiEquivalentCost(modelId, usage) {
    const rate = apiRateFor(modelId);
    if (!rate || !isRecord(usage)) return null;
    const input = Math.max(0, finite(usage.input) || 0);
    const output = Math.max(0, finite(usage.output) || 0) + Math.max(0, finite(usage.reasoning) || 0);
    const cacheRead = Math.max(0, finite(usage.cacheRead) || 0);
    const cacheWrite = Math.max(0, finite(usage.cacheWrite) || 0);
    if (input + output + cacheRead + cacheWrite <= 0) return null;
    return (input * rate.input + output * rate.output + cacheRead * rate.cacheRead + cacheWrite * rate.input) / 1000000;
}

function apiEstimateText(modelId, usage) {
    const cost = apiEquivalentCost(modelId, usage);
    if (cost === null || cost <= 0) return "";
    return "≈" + fmtMoney(cost) + " API-equiv.";
}

function fmtDuration(seconds) {
    const value = finite(seconds);
    if (value === null || value < 0) return "";
    const s = Math.round(value);
    if (s < 60) return s + "s";
    const m = Math.floor(s / 60);
    if (m < 60) return m + "m";
    const h = Math.floor(m / 60);
    if (h < 24) return m % 60 > 0 ? h + "h " + String(m % 60) + "m" : h + "h";
    const d = Math.floor(h / 24);
    return h % 24 > 0 ? d + "d " + String(h % 24) + "h" : d + "d";
}

function fmtAge(seconds) {
    const value = finite(seconds);
    if (value === null || value < 0) return "";
    if (value < 45) return "just now";
    if (value < 3600) return Math.round(value / 60) + "m ago";
    if (value < 86400) {
        const h = Math.round(value / 3600);
        return h + (h === 1 ? " hour ago" : " hours ago");
    }
    const d = Math.round(value / 86400);
    return d + (d === 1 ? " day ago" : " days ago");
}

function fmtGb(mib) {
    const value = finite(mib);
    if (value === null) return "";
    return trimNumber(value / 1024) + " GB";
}

function basename(path) {
    if (typeof path !== "string" || path === "") return "";
    let end = path.length;
    while (end > 1 && (path[end - 1] === "/" || path[end - 1] === "\\")) end -= 1;
    const trimmed = path.slice(0, end);
    let cut = -1;
    for (let i = trimmed.length - 1; i >= 0; i -= 1) {
        const ch = trimmed[i];
        if (ch === "/" || ch === "\\") {
            cut = i;
            break;
        }
    }
    const base = cut >= 0 ? trimmed.slice(cut + 1) : trimmed;
    return base !== "" ? base : trimmed;
}

function plural(count, singular, many) {
    return count === 1 ? singular : many;
}

function messageOf(err) {
    if (!err) return "Unknown error";
    if (typeof err === "string") return err;
    if (typeof err.message === "string" && err.message !== "") return err.message;
    return String(err);
}

function normalizeBaseUrl(raw) {
    let value = textOf(raw).trim();
    if (value === "") return "";
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(value)) value = "http://" + value;
    value = value.replace(/\/+$/, "");
    return value.replace(/\/chat\/completions$/i, "");
}

// True when an http(s) URL authority carries userinfo (user[:password]@host).
function urlHasUserinfo(raw) {
    const normalized = normalizeBaseUrl(raw);
    if (normalized === "") return false;
    const match = /^https?:\/\/([^\/?#\s]*)/i.exec(normalized);
    return match !== null && match[1].indexOf("@") >= 0;
}

// True when the host is loopback, RFC 1918 private, link-local, an mDNS
// (.local) name, or localhost. Plain http is only acceptable for such hosts:
// credentials and telemetry must never cross a public network unencrypted.
function isLoopbackOrPrivateHost(host) {
    const h = textOf(host).toLowerCase();
    if (h === "localhost" || h.endsWith(".localhost") || h.endsWith(".local")) return true;
    if (h === "::1") return true;
    // Link-local only for actual IPv6 literals: a hostname such as
    // fe80.example.com must never be treated as an address.
    if (h.indexOf(":") >= 0 && /^[0-9a-f:]+$/.test(h)) {
        const first = /^([0-9a-f]{1,4}):/.exec(h);
        if (first) {
            const value = parseInt(first[1], 16);
            if (value >= 0xfe80 && value <= 0xfebf) return true;
        }
    }
    const parts = h.split(".");
    // Reject leading-zero IPv4 components: URL parsers read them as octal
    // (010 -> 8), so 010.010.010.010 is not 10.10.10.10.
    if (parts.length === 4 && parts.every((p) => /^(0|[1-9]\d{0,2})$/.test(p))) {
        const nums = parts.map(Number);
        if (nums.some((n) => n > 255)) return false;
        const [a, b] = nums;
        if (a === 10 || a === 127) return true;
        if (a === 172 && b >= 16 && b <= 31) return true;
        if (a === 192 && b === 168) return true;
        if (a === 169 && b === 254) return true;
    }
    return false;
}

// Validates an authority (host[:port] or [ipv6][:port]) strictly: no userinfo,
// no backslashes or control characters, numeric port in 1..65535, non-empty host.
function parseAuthority(authority) {
    if (typeof authority !== "string" || authority === "") return null;
    if (authority.indexOf("@") >= 0) return null;
    if (/[\\\u0000-\u001f\u007f]/.test(authority)) return null;
    let host = authority;
    let port = "";
    if (host.charAt(0) === "[") {
        const close = host.indexOf("]");
        if (close < 0) return null;
        const rest = authority.slice(close + 1);
        host = host.slice(1, close);
        if (rest !== "") {
            if (rest.charAt(0) !== ":") return null;
            port = rest.slice(1);
            if (port === "") return null;
        }
    } else {
        // Unbracketed hosts may carry at most one colon (host:port). A second
        // colon is an unbracketed IPv6 literal (e.g. ::1), which must be
        // written [::1]; accepting it here would build an invalid origin.
        const colon = host.indexOf(":");
        if (colon >= 0) {
            if (colon !== host.lastIndexOf(":")) return null;
            port = host.slice(colon + 1);
            host = host.slice(0, colon);
            if (port === "") return null;
        }
    }
    if (host === "") return null;
    // IP-like hosts must be canonical dotted-decimal quads with no leading
    // zeros. URL parsers also accept hex (0x7f.0.0.1), octal (0177.0.0.1),
    // shortened (127.1) and single-number (2130706433) forms, which would
    // make the plugin's private-host verdict disagree with the request.
    if (/^(0[xX]|\d)[0-9a-fA-FxX.]*$/.test(host) &&
        !/^(0|[1-9]\d{0,2})(\.(0|[1-9]\d{0,2})){3}$/.test(host)) return null;
    if (port !== "") {
        if (!/^\d+$/.test(port)) return null;
        const n = Number(port);
        if (!Number.isInteger(n) || n < 1 || n > 65535) return null;
    }
    return { host: host, port: port };
}

// Parses an OpenAI-compatible base URL. An empty path is treated as /v1 for /models probing.
// URLs with userinfo (user[:password]@host) are rejected: credentials must never be
// persisted, probed, or shown in status help. Plain http is accepted only for
// loopback/private hosts; anything else must use https so the API key and
// telemetry are never sent in cleartext over a public network.
function parseServerUrl(raw) {
    const normalized = normalizeBaseUrl(raw);
    if (normalized === "") return null;
    const match = /^(https?):\/\/([^\/?#\s]+)([^?#\s]*)$/i.exec(normalized);
    if (!match) return null;
    const scheme = match[1].toLowerCase();
    const authority = match[2];
    const parsed = parseAuthority(authority);
    if (!parsed) return null;
    if (scheme === "http" && !isLoopbackOrPrivateHost(parsed.host)) return null;
    const displayHost = authority;
    let path = match[3] || "";
    while (path.length > 1 && path.charAt(path.length - 1) === "/") path = path.slice(0, -1);
    path = path.replace(/\/chat\/completions$/i, "");
    if (path === "/") path = "";
    if (path.split("/").some((segment) => segment === "..")) return null;
    const base = scheme + "://" + authority + path;
    const origin = scheme + "://" + authority;
    const apiRoot = path === "" || path === "/" ? base + "/v1" : base;
    // Write endpoints live beside the API root, not under a trailing
    // /models segment: a base ending in /models must map to /v1/load,
    // not /v1/models/load.
    const apiBase = /\/models$/i.test(apiRoot) ? apiRoot.replace(/\/models$/i, "") : apiRoot;
    const modelsUrl = /\/models$/i.test(apiRoot) ? apiRoot : apiRoot + "/models";
    return {
        raw: normalized,
        base: base,
        host: displayHost,
        origin: origin,
        apiUrl: apiRoot,
        modelsUrl: modelsUrl,
        healthUrl: origin + "/health",
        statusUrl: origin + "/v1/status",
        metricsUrl: origin + "/metrics",
        loadUrl: apiBase + "/load",
        unloadUrl: apiBase + "/unload",
        chatUrl: apiBase + "/chat/completions",
    };
}

function serverUrlError(raw) {
    const text = textOf(raw).trim();
    if (text === "") return "Enter the server URL, for example http://127.0.0.1:8080/v1";
    if (/\s/.test(text)) return "The URL cannot contain spaces";
    if (urlHasUserinfo(text)) return "The server URL cannot contain a username or password";
    const endpoint = parseServerUrl(text);
    if (endpoint !== null) return "";
    // Give a specific reason when the only problem is plain http to a public host.
    const schemeMatch = /^http:\/\/([^\/?#\s]+)/i.exec(normalizeBaseUrl(text));
    if (schemeMatch && parseAuthority(schemeMatch[1]) && !isLoopbackOrPrivateHost(parseAuthority(schemeMatch[1]).host)) {
        return "Use https:// for servers outside your local network; plain http is only allowed for loopback and private addresses";
    }
    return "Use an http:// or https:// URL, for example http://127.0.0.1:8080/v1";
}

function envKeyError(raw) {
    const text = textOf(raw).trim();
    if (text === "") return "";
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(text)) return "Use a variable name such as API_KEY";
    return "";
}

// Reads a variable from a dotenv-style file without executing or expanding its contents.
function parseEnvFile(text, variableName) {
    const wanted = textOf(variableName).trim();
    if (wanted === "") return "";
    const lines = String(text || "").split(/\r?\n/);
    let found = null;
    for (let i = 0; i < lines.length; i += 1) {
        let line = lines[i].trim();
        if (line === "" || line.charAt(0) === "#") continue;
        if (line.indexOf("export ") === 0) line = line.slice(7).trim();
        const match = /^([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
        if (!match || match[1] !== wanted) continue;
        let value = match[2].trim();
        if (value.length >= 2) {
            const first = value.charAt(0);
            const last = value.charAt(value.length - 1);
            if ((first === "\"" && last === "\"") || (first === "'" && last === "'")) {
                value = value.slice(1, -1);
            } else {
                value = value.replace(/\s+#.*$/, "").trim();
            }
        }
        found = value;
    }
    return found === null ? "" : found;
}

module.exports = plugin.defineWindow((ctx) => {
    const App = ctx.GetService("App");
    const Composer = ctx.GetService("Composer");
    const Dialog = ctx.GetService("Dialog");
    const Http = ctx.GetService("Http");
    const I18n = ctx.GetService("I18n");
    const Models = ctx.GetService("Models");
    const Sessions = ctx.GetService("Sessions");
    const Server = ctx.GetService("Server");
    const Store = ctx.GetService("Store");
    const System = ctx.GetService("System");
    const Theme = ctx.GetService("Theme");
    const Toast = ctx.GetService("Toast");
    const Workspace = ctx.GetService("Workspace");

    const changed = ctx.CreateSignal();
    const dialogChanged = ctx.CreateSignal();
    const benchChanged = ctx.CreateSignal();
    const updateChanged = ctx.CreateSignal();
    const statsChanged = ctx.CreateSignal();
    const tick = ctx.CreateSignal();

    const urlEditor = ctx.CreateEditor(DEFAULT_SERVER_URL);
    const apiKeyEditor = ctx.CreateEditor("");
    const envFileEditor = ctx.CreateEditor("");
    const envKeyEditor = ctx.CreateEditor("API_KEY");
    const pollIntervalEditor = ctx.CreateEditor(String(DEFAULT_POLL_INTERVAL_SECONDS));
    const pollBackgroundIntervalEditor = ctx.CreateEditor(String(DEFAULT_POLL_BACKGROUND_INTERVAL_SECONDS));
    const gpuTempThresholdEditor = ctx.CreateEditor(String(DEFAULT_GPU_TEMP_THRESHOLD_C));
    const vramThresholdEditor = ctx.CreateEditor(String(DEFAULT_VRAM_THRESHOLD_PERCENT));
    const kvThresholdEditor = ctx.CreateEditor(String(DEFAULT_KV_THRESHOLD_PERCENT));
    const ramThresholdEditor = ctx.CreateEditor(String(DEFAULT_RAM_THRESHOLD_PERCENT));
    const queueThresholdEditor = ctx.CreateEditor(String(DEFAULT_QUEUE_THRESHOLD));
    const tasksStore = Store.Value("tasks", { expanded: false, selected: "" });
    const serverStore = Store.Value(SETTINGS_STORE, {
        url: DEFAULT_SERVER_URL,
        apiKey: "",
        envFile: "",
        envKey: "API_KEY",
        pollIntervalSeconds: DEFAULT_POLL_INTERVAL_SECONDS,
        pollBackgroundIntervalSeconds: DEFAULT_POLL_BACKGROUND_INTERVAL_SECONDS,
        showApiEstimate: true,
        showPerfHistory: true,
        showWarnings: true,
        showModelsButton: true,
        offlineBackoff: true,
        showModelControls: true,
        showBench: true,
        showUpdatesButton: true,
        gpuTempThresholdC: DEFAULT_GPU_TEMP_THRESHOLD_C,
        vramThresholdPercent: DEFAULT_VRAM_THRESHOLD_PERCENT,
        kvThresholdPercent: DEFAULT_KV_THRESHOLD_PERCENT,
        ramThresholdPercent: DEFAULT_RAM_THRESHOLD_PERCENT,
        queueThreshold: DEFAULT_QUEUE_THRESHOLD,
    });
    const benchStore = Store.Value("bench", { runs: [] });
    // Persisted perf-history ring buffer, keyed by server URL so a restore
    // never replays another server's samples. Shape: { url, samples }.
    const perfStore = Store.Value("perf", { url: "", samples: [] });

    let disposed = false;
    let health = { key: "checking", state: "checking" };
    let healthInFlight = false;
    let healthAttempt = 0;
    let healthDeadline = null;
    let healthTimer = null;
    let tickTimer = null;
    let statsRefreshTimer = null;
    let pickerTimer = null;
    let lastCheckedAt = 0;
    // Last good dashboard resource payloads. While a refetch is in flight
    // the tiles render these instead of their loading placeholders, so a
    // refresh transitions cleanly to the newest results. Caches are keyed by
    // the host server identity (and directory for VCS) so a multi-server
    // render never shows another server's data.
    let lastStatsPayload = null; // { serverKey, payload }
    let lastVcsCache = null; // { dir, serverKey, vcs, status }
    let dashboardServerKey = ""; // server identity of the last dashboard render
    let perfHistory = [];
    let perfHistoryUrl = "";
    let credentialCache = null; // { key, value, at } for successful resolves
    let offlineStreak = 0;
    let activeWarningIds = new Set();
    let featureDraft = null;
    let loadState = null; // { id, action: "load" | "unload" } while a control request is in flight
    let benchState = null; // { active, model, rows, msg, result, previous } while/after a bench run
    let updateState = null; // { checking, error, release, currentVersion, currentKnown, updateAvailable } from the last update check
    let benchModel = "";

    function fmtNumber(value, format) {
        const n = finite(value);
        if (n === null) return "";
        try {
            return I18n.Number(n, format);
        } catch (err) {
            return String(Math.round(n));
        }
    }

    function fmtDate(ms, style) {
        try {
            return I18n.Date(ms, style);
        } catch (err) {
            return "";
        }
    }

    function localeId() {
        try {
            const info = I18n.Locale();
            return info && typeof info.id === "string" ? info.id : "";
        } catch (err) {
            return "";
        }
    }

    function themeId() {
        try {
            const info = Theme.Current();
            return info && typeof info.id === "string" ? info.id : "";
        } catch (err) {
            return "";
        }
    }

    function isDashboardRoute() {
        try {
            const route = App.Route();
            const kind = route && typeof route.kind === "string" ? route.kind : "";
            return kind === "draft" || kind === "home" || kind === "session";
        } catch (err) {
            return false;
        }
    }

    function pollSeconds() {
        const settings = readSettings();
        return isDashboardRoute() ? settings.pollIntervalSeconds : settings.pollBackgroundIntervalSeconds;
    }

    function tickSeconds() {
        // The clock tick stays slow on purpose. It is the version key for the
        // stats/vcs resources, so tying it to the fast health probe made the
        // Activity and Workspace tiles refetch (and flash their loading
        // placeholders) on every poll. Server speed/usage still updates at
        // the probe cadence through the changed signal.
        return isDashboardRoute() ? TICK_ACTIVE_SECONDS : TICK_IDLE_SECONDS;
    }

    // ---- OpenAI-compatible server health ---------------------------------------

    function readSettings() {
        let raw = null;
        try {
            raw = serverStore.Get();
        } catch (err) {
            raw = null;
        }
        const obj = isRecord(raw) ? raw : {};
        const url = textOf(obj.url).trim() !== "" ? textOf(obj.url) : DEFAULT_SERVER_URL;
        const apiKey = typeof obj.apiKey === "string" ? obj.apiKey : "";
        const envFile = typeof obj.envFile === "string" ? obj.envFile : "";
        const envKey = textOf(obj.envKey).trim() !== "" ? textOf(obj.envKey) : "API_KEY";
        const pollIntervalSeconds = intervalSetting(
            obj.pollIntervalSeconds,
            DEFAULT_POLL_INTERVAL_SECONDS,
            MIN_POLL_INTERVAL_SECONDS,
            MAX_POLL_INTERVAL_SECONDS
        );
        const pollBackgroundIntervalSeconds = intervalSetting(
            obj.pollBackgroundIntervalSeconds,
            DEFAULT_POLL_BACKGROUND_INTERVAL_SECONDS,
            MIN_POLL_BACKGROUND_INTERVAL_SECONDS,
            MAX_POLL_BACKGROUND_INTERVAL_SECONDS
        );
        return {
            url: url,
            apiKey: apiKey,
            envFile: envFile,
            envKey: envKey,
            pollIntervalSeconds: pollIntervalSeconds,
            pollBackgroundIntervalSeconds: pollBackgroundIntervalSeconds,
            showApiEstimate: obj.showApiEstimate !== false,
            showPerfHistory: obj.showPerfHistory !== false,
            showWarnings: obj.showWarnings !== false,
            showModelsButton: obj.showModelsButton !== false,
            offlineBackoff: obj.offlineBackoff !== false,
            showModelControls: obj.showModelControls !== false,
            showBench: obj.showBench !== false,
            showUpdatesButton: obj.showUpdatesButton !== false,
            gpuTempThresholdC: intervalSetting(
                obj.gpuTempThresholdC,
                DEFAULT_GPU_TEMP_THRESHOLD_C,
                MIN_GPU_TEMP_THRESHOLD_C,
                MAX_GPU_TEMP_THRESHOLD_C
            ),
            vramThresholdPercent: intervalSetting(
                obj.vramThresholdPercent,
                DEFAULT_VRAM_THRESHOLD_PERCENT,
                MIN_PERCENT_THRESHOLD,
                MAX_PERCENT_THRESHOLD
            ),
            kvThresholdPercent: intervalSetting(
                obj.kvThresholdPercent,
                DEFAULT_KV_THRESHOLD_PERCENT,
                MIN_PERCENT_THRESHOLD,
                MAX_PERCENT_THRESHOLD
            ),
            ramThresholdPercent: intervalSetting(
                obj.ramThresholdPercent,
                DEFAULT_RAM_THRESHOLD_PERCENT,
                MIN_PERCENT_THRESHOLD,
                MAX_PERCENT_THRESHOLD
            ),
            queueThreshold: intervalSetting(
                obj.queueThreshold,
                DEFAULT_QUEUE_THRESHOLD,
                MIN_QUEUE_THRESHOLD,
                MAX_QUEUE_THRESHOLD
            ),
        };
    }

    function syncFeatureDraft() {
        const s = readSettings();
        featureDraft = {
            showApiEstimate: s.showApiEstimate,
            showPerfHistory: s.showPerfHistory,
            showWarnings: s.showWarnings,
            showModelsButton: s.showModelsButton,
            offlineBackoff: s.offlineBackoff,
            showModelControls: s.showModelControls,
            showBench: s.showBench,
            showUpdatesButton: s.showUpdatesButton,
        };
    }

    function syncEditors() {
        const s = readSettings();
        if (urlEditor.Text() !== s.url) urlEditor.SetText(s.url);
        if (apiKeyEditor.Text() !== s.apiKey) apiKeyEditor.SetText(s.apiKey);
        if (envFileEditor.Text() !== s.envFile) envFileEditor.SetText(s.envFile);
        if (envKeyEditor.Text() !== s.envKey) envKeyEditor.SetText(s.envKey);
        if (pollIntervalEditor.Text() !== String(s.pollIntervalSeconds)) pollIntervalEditor.SetText(String(s.pollIntervalSeconds));
        if (pollBackgroundIntervalEditor.Text() !== String(s.pollBackgroundIntervalSeconds)) {
            pollBackgroundIntervalEditor.SetText(String(s.pollBackgroundIntervalSeconds));
        }
        if (gpuTempThresholdEditor.Text() !== String(s.gpuTempThresholdC)) {
            gpuTempThresholdEditor.SetText(String(s.gpuTempThresholdC));
        }
        if (vramThresholdEditor.Text() !== String(s.vramThresholdPercent)) {
            vramThresholdEditor.SetText(String(s.vramThresholdPercent));
        }
        if (kvThresholdEditor.Text() !== String(s.kvThresholdPercent)) {
            kvThresholdEditor.SetText(String(s.kvThresholdPercent));
        }
        if (ramThresholdEditor.Text() !== String(s.ramThresholdPercent)) {
            ramThresholdEditor.SetText(String(s.ramThresholdPercent));
        }
        if (queueThresholdEditor.Text() !== String(s.queueThreshold)) {
            queueThresholdEditor.SetText(String(s.queueThreshold));
        }
    }

    // The raw key lives in the OS keyring, not the store, so load it into
    // the editor asynchronously when the dialog opens.
    async function loadApiKeyIntoEditor() {
        const secret = await readSecretApiKey();
        if (secret.error === "" && secret.value !== null && secret.value !== apiKeyEditor.Text()) {
            apiKeyEditor.SetText(secret.value);
        }
    }

    function openSettingsDialog() {
        if (disposed) return;
        syncEditors();
        syncFeatureDraft();
        loadApiKeyIntoEditor().catch(() => {});
        dialogChanged.Fire();
        try {
            Dialog.Open(SETTINGS_DIALOG_ID);
        } catch (err) {
            Toast.Error("Mission Control", messageOf(err));
        }
    }

    async function saveSettings() {
        const rawUrl = urlEditor.Text();
        const rawEnvKey = envKeyEditor.Text();
        const envFile = envFileEditor.Text().trim();
        const pollIntervalRaw = pollIntervalEditor.Text();
        const pollBackgroundIntervalRaw = pollBackgroundIntervalEditor.Text();
        const gpuTempThresholdRaw = gpuTempThresholdEditor.Text();
        const vramThresholdRaw = vramThresholdEditor.Text();
        const kvThresholdRaw = kvThresholdEditor.Text();
        const ramThresholdRaw = ramThresholdEditor.Text();
        const queueThresholdRaw = queueThresholdEditor.Text();
        const keyError = envFile !== "" ? envKeyError(rawEnvKey) : apiKeyError(apiKeyEditor.Text().trim());
        const pollIntervalErrorText = intervalError(pollIntervalRaw, MIN_POLL_INTERVAL_SECONDS, MAX_POLL_INTERVAL_SECONDS);
        const pollBackgroundIntervalErrorText = intervalError(
            pollBackgroundIntervalRaw,
            MIN_POLL_BACKGROUND_INTERVAL_SECONDS,
            MAX_POLL_BACKGROUND_INTERVAL_SECONDS
        );
        const gpuTempThresholdErrorText = thresholdError(
            gpuTempThresholdRaw,
            MIN_GPU_TEMP_THRESHOLD_C,
            MAX_GPU_TEMP_THRESHOLD_C,
            "°C"
        );
        const vramThresholdErrorText = thresholdError(vramThresholdRaw, MIN_PERCENT_THRESHOLD, MAX_PERCENT_THRESHOLD, "%");
        const kvThresholdErrorText = thresholdError(kvThresholdRaw, MIN_PERCENT_THRESHOLD, MAX_PERCENT_THRESHOLD, "%");
        const ramThresholdErrorText = thresholdError(ramThresholdRaw, MIN_PERCENT_THRESHOLD, MAX_PERCENT_THRESHOLD, "%");
        const queueThresholdErrorText = thresholdError(queueThresholdRaw, MIN_QUEUE_THRESHOLD, MAX_QUEUE_THRESHOLD, "queued requests");
        if (
            serverUrlError(rawUrl) !== "" ||
            keyError !== "" ||
            pollIntervalErrorText !== "" ||
            pollBackgroundIntervalErrorText !== "" ||
            gpuTempThresholdErrorText !== "" ||
            vramThresholdErrorText !== "" ||
            kvThresholdErrorText !== "" ||
            ramThresholdErrorText !== "" ||
            queueThresholdErrorText !== ""
        ) {
            dialogChanged.Fire();
            return false;
        }
        const apiKey = apiKeyEditor.Text().trim();
        const next = {
            url: normalizeBaseUrl(rawUrl),
            // The key itself goes to the OS keyring when one exists; the
            // plaintext store field is only a fallback for keyring-less hosts.
            apiKey: secretsAvailable() ? "" : apiKey,
            envFile: envFile,
            envKey: rawEnvKey.trim() !== "" ? rawEnvKey.trim() : "API_KEY",
            pollIntervalSeconds: intervalSetting(
                pollIntervalRaw,
                DEFAULT_POLL_INTERVAL_SECONDS,
                MIN_POLL_INTERVAL_SECONDS,
                MAX_POLL_INTERVAL_SECONDS
            ),
            pollBackgroundIntervalSeconds: intervalSetting(
                pollBackgroundIntervalRaw,
                DEFAULT_POLL_BACKGROUND_INTERVAL_SECONDS,
                MIN_POLL_BACKGROUND_INTERVAL_SECONDS,
                MAX_POLL_BACKGROUND_INTERVAL_SECONDS
            ),
            showApiEstimate: !featureDraft || featureDraft.showApiEstimate !== false,
            showPerfHistory: !featureDraft || featureDraft.showPerfHistory !== false,
            showWarnings: !featureDraft || featureDraft.showWarnings !== false,
            showModelsButton: !featureDraft || featureDraft.showModelsButton !== false,
            offlineBackoff: !featureDraft || featureDraft.offlineBackoff !== false,
            showModelControls: !featureDraft || featureDraft.showModelControls !== false,
            showBench: !featureDraft || featureDraft.showBench !== false,
            showUpdatesButton: !featureDraft || featureDraft.showUpdatesButton !== false,
            gpuTempThresholdC: intervalSetting(
                gpuTempThresholdRaw,
                DEFAULT_GPU_TEMP_THRESHOLD_C,
                MIN_GPU_TEMP_THRESHOLD_C,
                MAX_GPU_TEMP_THRESHOLD_C
            ),
            vramThresholdPercent: intervalSetting(
                vramThresholdRaw,
                DEFAULT_VRAM_THRESHOLD_PERCENT,
                MIN_PERCENT_THRESHOLD,
                MAX_PERCENT_THRESHOLD
            ),
            kvThresholdPercent: intervalSetting(
                kvThresholdRaw,
                DEFAULT_KV_THRESHOLD_PERCENT,
                MIN_PERCENT_THRESHOLD,
                MAX_PERCENT_THRESHOLD
            ),
            ramThresholdPercent: intervalSetting(
                ramThresholdRaw,
                DEFAULT_RAM_THRESHOLD_PERCENT,
                MIN_PERCENT_THRESHOLD,
                MAX_PERCENT_THRESHOLD
            ),
            queueThreshold: intervalSetting(
                queueThresholdRaw,
                DEFAULT_QUEUE_THRESHOLD,
                MIN_QUEUE_THRESHOLD,
                MAX_QUEUE_THRESHOLD
            ),
        };
        const previous = readSettings();
        const same =
            previous.url === next.url &&
            previous.envFile === next.envFile &&
            previous.envKey === next.envKey &&
            previous.pollIntervalSeconds === next.pollIntervalSeconds &&
            previous.pollBackgroundIntervalSeconds === next.pollBackgroundIntervalSeconds &&
            previous.showApiEstimate === next.showApiEstimate &&
            previous.showPerfHistory === next.showPerfHistory &&
            previous.showWarnings === next.showWarnings &&
            previous.showModelsButton === next.showModelsButton &&
            previous.offlineBackoff === next.offlineBackoff &&
            previous.showModelControls === next.showModelControls &&
            previous.showBench === next.showBench &&
            previous.showUpdatesButton === next.showUpdatesButton &&
            previous.gpuTempThresholdC === next.gpuTempThresholdC &&
            previous.vramThresholdPercent === next.vramThresholdPercent &&
            previous.kvThresholdPercent === next.kvThresholdPercent &&
            previous.ramThresholdPercent === next.ramThresholdPercent &&
            previous.queueThreshold === next.queueThreshold;
        // Update the keyring BEFORE committing the store: Store.Set fires
        // Changed and can start a health probe immediately, and a probe
        // must never see the new URL with the old credential (or no
        // credential) because the secret write failed. On secret failure
        // nothing is committed and the dialog stays open for correction.
        if (secretsAvailable()) {
            if (apiKey === "") {
                if (!(await deleteSecretApiKey())) {
                    Toast.Error("Could not save API key", "The OS keyring rejected deleting the key; settings were not saved");
                    return false;
                }
            } else if (!(await writeSecretApiKey(apiKey))) {
                // Fail closed: the key was not stored anywhere.
                Toast.Error("Could not save API key", "The OS keyring rejected the key; it was not stored");
                return false;
            }
        }
        try {
            Dialog.Close();
        } catch (err) {
            // The dialog may already be closed.
        }
        try {
            serverStore.Set(next);
        } catch (err) {
            Toast.Error("Could not save settings", messageOf(err));
            return false;
        }
        if (!next.showPerfHistory) {
            // Turning perf history off discards the persisted samples too,
            // so re-enabling it later starts from fresh data.
            perfHistory = [];
            perfHistoryUrl = "";
            try {
                perfStore.Set({ url: next.url, samples: [] });
            } catch (err) { /* persisted history is best-effort */ }
        }
        const endpoint = parseServerUrl(next.url);
        Toast.Success("Server settings saved", endpoint ? endpoint.host : next.url);
        // Store.Set with an identical value writes nothing and fires no
        // Changed event, so refresh both timers explicitly in that case.
        // A changed value is handled by the serverStore.Changed listener.
        if (same) {
            requestHealth();
            scheduleTick();
        }
        return true;
    }

    function trySaveSettingsFromEditor() {
        try {
            if (!Dialog.IsOpen(SETTINGS_DIALOG_ID)) return;
        } catch (err) {
            return;
        }
        saveSettings();
    }

    // True when the committed presentation already shows an online server.
    function isOnlineHealth() {
        return isRecord(health) && health.state === "online";
    }

    function setHealth(next) {
        if (disposed) return;
        const key = JSON.stringify(next);
        // Commit a snapshot, never the caller's object. The in-flight probe
        // result is mutated in place by the optional telemetry enrichment;
        // if health aliased it, the enrichment would silently change the
        // committed presentation without a redraw, and the key comparison
        // below would compare health against its own mutation (health.key
        // was just updated), swallowing the enriched commit entirely.
        const snapshot = merge(next, { key: key });
        if (health.key === key) return;
        health = snapshot;
        changed.Fire();
    }

    function parseJsonBody(res) {
        if (!res) return null;
        if (res.json !== undefined && res.json !== null) return res.json;
        if (typeof res.text === "string" && res.text !== "") {
            if (res.text.length > RESPONSE_TEXT_MAX_CHARS) return null;
            try {
                return JSON.parse(res.text);
            } catch (err) {
                return null;
            }
        }
        return null;
    }

    async function fetchJson(url, headers, timeoutSeconds) {
        const request = { url: url, method: "GET", timeout: timeoutSeconds || SERVER_TIMEOUT_SECONDS };
        if (headers) request.headers = headers;
        try {
            const res = await Http.FetchAsync(request);
            if (res && typeof res === "object") return res;
            return { ok: false, status: 0, headers: {}, text: "" };
        } catch (err) {
            return { ok: false, status: 0, headers: {}, text: "", error: messageOf(err) };
        }
    }

    async function postJson(url, body, headers, timeoutSeconds) {
        const request = { url: url, method: "POST", json: body, timeout: timeoutSeconds || 30 };
        if (headers) request.headers = headers;
        try {
            const res = await Http.FetchAsync(request);
            if (res && typeof res === "object") return res;
            return { ok: false, status: 0, headers: {}, text: "", error: "no response" };
        } catch (err) {
            return { ok: false, status: 0, headers: {}, text: "", error: messageOf(err) };
        }
    }

    function responseErrorMessage(res) {
        const data = parseJsonBody(res);
        if (isRecord(data) && isRecord(data.error) && textOf(data.error.message) !== "") return textOf(data.error.message);
        if (isRecord(data) && textOf(data.message) !== "") return textOf(data.message);
        if (typeof res.text === "string" && res.text.trim() !== "") return res.text.trim().slice(0, 200);
        if (res.error) return res.error;
        return "HTTP " + (res.status || 0);
    }

    function modelDetailSources(item) {
        const sources = [item];
        if (!isRecord(item)) return sources;
        for (const key of Object.keys(item)) {
            if (isRecord(item[key])) sources.push(item[key]);
        }
        return sources;
    }

    function modelDetailNumber(sources, key) {
        for (const source of sources) {
            const value = finite(source[key]);
            if (value !== null) return value;
        }
        return null;
    }

    function modelDetailText(sources, key) {
        for (const source of sources) {
            const value = textOf(source[key]);
            if (value !== "") return value;
        }
        return "";
    }

    function interpretModels(res) {
        if (!res || res.status === 0) return { state: "offline" };
        const data = parseJsonBody(res);
        if (res.ok) {
            let list = null;
            if (isRecord(data) && Array.isArray(data.data)) list = data.data;
            else if (Array.isArray(data)) list = data;
            if (list !== null) {
                const names = [];
                const details = [];
                const loaded = [];
                let modelStatusKnown = false;
                for (let i = 0; i < list.length; i += 1) {
                    const item = list[i];
                    let id = "";
                    if (isRecord(item)) id = textOf(item.id) || textOf(item.name) || textOf(item.model);
                    else if (typeof item === "string") id = item;
                    if (id === "") continue;
                    names.push(id);
                    if (!isRecord(item)) continue;
                    const statusValue =
                        isRecord(item.status) && typeof item.status.value === "string"
                            ? item.status.value.toLowerCase()
                            : typeof item.status === "string"
                              ? item.status.toLowerCase()
                              : "";
                    const stateValue = typeof item.state === "string" ? item.state.toLowerCase() : "";
                    if (
                        statusValue !== "" ||
                        stateValue !== "" ||
                        typeof item.loaded === "boolean" ||
                        item.asleep === true
                    ) {
                        modelStatusKnown = true;
                    }
                    if (statusValue === "loaded" || stateValue === "loaded" || item.loaded === true) {
                        loaded.push(id);
                    }
                    const sources = modelDetailSources(item);
                    let ctx = modelDetailNumber(sources, "context_length");
                    if (ctx === null) ctx = modelDetailNumber(sources, "max_context");
                    if (ctx === null) ctx = modelDetailNumber(sources, "contextLength");
                    if (ctx === null) ctx = modelDetailNumber(sources, "n_ctx");
                    const slots = modelDetailNumber(sources, "slots");
                    const kv = modelDetailText(sources, "kv");
                    let vision = item.vision === true;
                    for (const source of sources) {
                        if (source.video === true || source.vision === true) vision = true;
                    }
                    details.push({
                        id: id,
                        status: statusValue || stateValue,
                        ctx: ctx,
                        slots: slots,
                        kv: kv,
                        running: modelDetailNumber(sources, "running"),
                        queued: modelDetailNumber(sources, "queued"),
                        parkedMib: modelDetailNumber(sources, "parked_mib"),
                        asleep: item.asleep === true,
                        vision: vision,
                    });
                }
                const count = list.length;
                let summary = "API reachable";
                if (count === 1) summary = names.length > 0 ? names[0] : "1 model";
                else if (count > 1) summary = String(count) + " models";
                const out = {
                    state: "online",
                    summary: summary,
                    modelCount: count,
                    modelNames: names,
                    probe: "/v1/models",
                };
                if (loaded.length > 0) out.loadedNames = loaded;
                if (modelStatusKnown) out.modelStatusKnown = true;
                if (details.length > 0) out.modelDetails = details;
                return out;
            }
            return { state: "invalid", kind: "api", probe: "/v1/models" };
        }
        if (res.status === 401 || res.status === 403) return { state: "auth", code: res.status, probe: "/v1/models" };
        return { state: "error", code: res.status, probe: "/v1/models" };
    }

    function isHealthPayload(data) {
        if (!isRecord(data)) return false;
        if (typeof data.model === "string" || typeof data.loaded === "boolean") return true;
        if (Array.isArray(data.loaded_models) || finite(data.max_context) !== null) return true;
        return (
            data.loading === true ||
            data.paused === true ||
            isRecord(data.startup) ||
            isRecord(data.swap) ||
            isRecord(data.queue_limits)
        );
    }

    function healthExtras(data) {
        const extras = {};
        const service = textOf(data && data.service);
        if (service !== "") extras.service = service;
        if (data && data.images === true) extras.vision = true;
        if (data && data.api_key === true) extras.apiKeyRequired = true;
        if (typeof data.loaded === "boolean") {
            extras.loaded = data.loaded;
            extras.modelStatusKnown = true;
        }
        if (Array.isArray(data.loaded_models)) {
            const loaded = [];
            for (let i = 0; i < data.loaded_models.length; i += 1) {
                const name = textOf(data.loaded_models[i]);
                if (name !== "") loaded.push(name);
            }
            extras.loadedModels = loaded;
            extras.modelStatusKnown = true;
        }
        if (isRecord(data.queue_limits)) {
            const queue = {};
            const max = finite(data.queue_limits.max);
            const waiting = finite(data.queue_limits.waiting);
            const timeout = finite(data.queue_limits.timeout_s);
            if (max !== null) queue.max = max;
            if (waiting !== null) queue.waiting = waiting;
            if (timeout !== null) queue.timeout = timeout;
            if (Object.keys(queue).length > 0) extras.queue = queue;
        }
        if (isRecord(data.swap)) {
            const elapsed = finite(data.swap.elapsed_s);
            const waiting = finite(data.swap.waiting);
            if (elapsed !== null) extras.swapElapsed = elapsed;
            if (waiting !== null) extras.swapWaiting = waiting;
        }
        if (isRecord(data.startup) && typeof data.startup.state === "string" && data.startup.state !== "") {
            extras.startupState = data.startup.state;
        }
        if (typeof data.message === "string" && data.message !== "") extras.message = data.message;
        return extras;
    }

    function isStatusPayload(data) {
        if (!isRecord(data)) return false;
        if (
            finite(data.uptime_s) !== null ||
            finite(data.uptime) !== null ||
            textOf(data.engine) !== "" ||
            textOf(data.engine_version) !== "" ||
            textOf(data.engineVersion) !== ""
        ) return true;
        return (
            isRecord(data.concurrency) ||
            isRecord(data.activity) ||
            isRecord(data.last_timings) ||
            isRecord(data.machine) ||
            isRecord(data.gpu) ||
            isRecord(data.ram) ||
            isRecord(data.engine)
        );
    }

    function isMetricsPayload(data) {
        if (!isRecord(data)) return false;
        if (
            isRecord(data.live) ||
            isRecord(data.slots) ||
            isRecord(data.kv) ||
            isRecord(data.totals) ||
            isRecord(data.best) ||
            isRecord(data.engine) ||
            isRecord(data.hardware) ||
            textOf(data.state) !== ""
        ) return true;
        return false;
    }

    function applyStatusFields(result, data) {
        if (!isRecord(result) || !isRecord(data)) return;
        if (textOf(data.model) !== "") result.runningModel = textOf(data.model);
        let kvCapacity = finite(data.cache_max_tokens);
        if (kvCapacity === null && isRecord(data.context)) kvCapacity = finite(data.context.max_positions);
        if (kvCapacity !== null && kvCapacity > 0 && result.kvCapacity === undefined) result.kvCapacity = kvCapacity;
        let uptime = finite(data.uptime_s);
        if (uptime === null) uptime = finite(data.uptime);
        if (uptime !== null) result.uptimeSeconds = uptime;
        let engine = textOf(data.engine) || textOf(data.engine_version) || textOf(data.engineVersion);
        if (engine === "" && isRecord(data.engine)) engine = textOf(data.engine.version);
        if (engine !== "") result.engineVersion = engine;
        const conc = isRecord(data.concurrency) ? data.concurrency : null;
        if (conc) {
            const running = finite(conc.running);
            const queued = finite(conc.queued);
            const serving = finite(conc.serving);
            const preempted = finite(conc.preempted);
            if (running !== null) result.concurrencyRunning = running;
            if (queued !== null) result.concurrencyQueued = queued;
            if (serving !== null) result.concurrencyServing = serving;
            if (preempted !== null) result.concurrencyPreempted = preempted;
        }
        const activity = isRecord(data.activity) ? data.activity : null;
        if (activity) {
            const requests = finite(activity.requests);
            const inFlight = finite(activity.in_flight);
            const lastAt = finite(activity.last_request_at);
            if (requests !== null) result.activityRequests = requests;
            if (inFlight !== null) result.activityInFlight = inFlight;
            if (lastAt !== null) result.lastRequestAt = lastAt;
        }
        const timings = isRecord(data.last_timings) ? data.last_timings : isRecord(data.lastTimings) ? data.lastTimings : null;
        if (timings) {
            const promptN = finite(timings.prompt_n);
            const cacheN = finite(timings.cache_n);
            const predictedN = finite(timings.predicted_n);
            const promptPerSecond = finite(timings.prompt_per_second);
            const predictedPerSecond = finite(timings.predicted_per_second);
            if (promptN !== null || cacheN !== null || predictedN !== null || promptPerSecond !== null || predictedPerSecond !== null) {
                result.lastTimings = {
                    promptN: promptN,
                    cacheN: cacheN,
                    predictedN: predictedN,
                    promptPerSecond: promptPerSecond,
                    predictedPerSecond: predictedPerSecond,
                };
            }
        }
        const machine = isRecord(data.machine) ? data.machine : {};
        const gpu = isRecord(machine.gpu) ? machine.gpu : isRecord(data.gpu) ? data.gpu : null;
        if (gpu) {
            let usedMib = finite(gpu.used_mib);
            if (usedMib === null) usedMib = finite(gpu.used_memory_mib);
            let totalMib = finite(gpu.total_mib);
            if (totalMib === null) totalMib = finite(gpu.total_memory_mib);
            result.gpu = {
                name: textOf(gpu.name) || textOf(gpu.model),
                utilPct: finite(gpu.util_pct) !== null ? finite(gpu.util_pct) : finite(gpu.utilization_pct),
                tempC: finite(gpu.temp_c) !== null ? finite(gpu.temp_c) : finite(gpu.temperature_c),
                powerW: finite(gpu.power_w) !== null ? finite(gpu.power_w) : finite(gpu.power),
                usedMib: usedMib,
                totalMib: totalMib,
            };
        }
        const ram = isRecord(machine.ram) ? machine.ram : isRecord(data.ram) ? data.ram : null;
        if (ram) {
            let usedGib = finite(ram.used_gib);
            if (usedGib === null) {
                const usedMib = finite(ram.used_mib);
                if (usedMib !== null) usedGib = usedMib / 1024;
            }
            let totalGib = finite(ram.total_gib);
            if (totalGib === null) {
                const totalMib = finite(ram.total_mib);
                if (totalMib !== null) totalGib = totalMib / 1024;
            }
            result.ram = { usedGib: usedGib, totalGib: totalGib };
        }
    }

    function applyMetricsFields(result, data) {
        if (!isRecord(result) || !isRecord(data)) return;
        const live = isRecord(data.live) ? data.live : {};
        const state = (textOf(live.state) || textOf(data.state)).toLowerCase();
        if (state !== "") result.liveState = state;
        const tokS = finite(live.tok_s);
        const promptTokens = finite(live.prompt_tokens);
        const generated = finite(live.generated);
        const elapsed = finite(live.elapsed_s);
        const phase = textOf(live.phase);
        const promptTokS = finite(live.prompt_tok_s) !== null ? finite(live.prompt_tok_s) : finite(live.prefill_tok_s) !== null ? finite(live.prefill_tok_s) : finite(live.prefill_tok_s_mean);
        const generationTokS = finite(live.generation_tok_s) !== null ? finite(live.generation_tok_s) : finite(live.decode_tok_s);
        if (tokS !== null) result.liveTokS = tokS;
        if (promptTokS !== null) result.livePromptTokS = promptTokS;
        if (generationTokS !== null) result.liveGenerationTokS = generationTokS;
        if (promptTokens !== null) result.livePromptTokens = promptTokens;
        if (generated !== null) result.liveGenerated = generated;
        if (elapsed !== null) result.liveElapsedS = elapsed;
        if (phase !== "") result.livePhase = phase;
        const slots = isRecord(live.slots) ? live.slots : isRecord(data.slots) ? data.slots : null;
        if (slots) {
            let total = finite(slots.total);
            if (total === null) total = finite(slots.capacity);
            let active = finite(slots.active);
            if (active === null) active = finite(slots.running);
            let queued = finite(slots.queue_depth);
            if (queued === null) queued = finite(slots.queued);
            if (total !== null) result.slotsTotal = total;
            if (active !== null) result.slotsActive = active;
            if (queued !== null) result.slotsQueued = queued;
        }
        const kv = isRecord(live.kv) ? live.kv : isRecord(data.kv) ? data.kv : null;
        if (kv) {
            let used = finite(kv.used_tokens);
            if (used === null) used = finite(kv.used);
            let capacity = finite(kv.capacity_tokens);
            if (capacity === null) capacity = finite(kv.capacity);
            if (capacity === null) capacity = finite(kv.total_tokens);
            if (used !== null) result.kvUsed = used;
            if (capacity !== null) result.kvCapacity = capacity;
        }
        const totals = isRecord(data.totals) ? data.totals : isRecord(live.totals) ? live.totals : null;
        if (totals) {
            const requests = finite(totals.requests) !== null ? finite(totals.requests) : finite(totals.request_count);
            const prompt = finite(totals.prompt) !== null ? finite(totals.prompt) : finite(totals.prompt_tokens);
            const reused = finite(totals.reused) !== null ? finite(totals.reused) : finite(totals.cache_read);
            const written = finite(totals.written) !== null ? finite(totals.written) : finite(totals.generated);
            if (requests !== null || prompt !== null || reused !== null || written !== null) {
                result.totals = { requests: requests, prompt: prompt, reused: reused, written: written };
            }
        }
        const best = isRecord(data.best) ? data.best : null;
        if (best) {
            const decode = isRecord(best.decode) ? finite(best.decode.tok_s) : finite(best.decode);
            const prefill = isRecord(best.prefill) ? finite(best.prefill.tok_s) : finite(best.prefill);
            if (decode !== null || prefill !== null) result.best = { decode: decode, prefill: prefill };
        }
        // Basalt /metrics engine block: the loaded model, quant, KV type and
        // slot count the server UI shows.
        const engine = isRecord(data.engine) ? data.engine : null;
        if (engine) {
            if (textOf(engine.model) !== "") result.runningModel = textOf(engine.model);
            if (textOf(engine.quant) !== "") result.quant = textOf(engine.quant);
            if (textOf(engine.kv) !== "") result.kvType = textOf(engine.kv);
            const batchSlots = finite(engine.batch_slots);
            if (batchSlots !== null && batchSlots > 0) result.batchSlots = batchSlots;
        }
        // Basalt /metrics hardware block as a fallback when /v1/status has no
        // machine section: GPU util/temp/power/VRAM and host RAM.
        if (!isRecord(result.gpu) && isRecord(data.hardware) && Array.isArray(data.hardware.gpus) && data.hardware.gpus.length > 0) {
            const g = data.hardware.gpus[0];
            const staticGpu = isRecord(data.hardware_static) && Array.isArray(data.hardware_static.gpus) && data.hardware_static.gpus.length > 0
                ? data.hardware_static.gpus[0] : null;
            const usedMib = finite(g.mem_used) !== null ? finite(g.mem_used) / 1048576 : null;
            const totalMib = finite(g.mem_total) !== null ? finite(g.mem_total) / 1048576 : null;
            result.gpu = {
                name: staticGpu ? textOf(staticGpu.name) : "",
                utilPct: finite(g.util),
                tempC: finite(g.temp),
                powerW: finite(g.power),
                usedMib: usedMib,
                totalMib: totalMib,
            };
        }
        if (!isRecord(result.ram) && isRecord(data.hardware)) {
            const usedGib = finite(data.hardware.ram_used) !== null ? finite(data.hardware.ram_used) / 1073741824 : null;
            const totalGib = finite(data.hardware.ram_total) !== null ? finite(data.hardware.ram_total) / 1073741824 : null;
            if (usedGib !== null || totalGib !== null) result.ram = { usedGib: usedGib, totalGib: totalGib };
        }
    }

    function getProcessService() {
        try {
            return ctx.GetService("Process");
        } catch (err) {
            return null;
        }
    }

    // Raw API keys belong in the OS-backed Secrets service (Keychain /
    // Credential Manager / Secret Service), never in the plaintext plugin
    // store. The plaintext store field is only a legacy fallback for hosts
    // without a keyring backend; a legacy key is migrated to the keyring on
    // first use and the store field is cleared. Fail closed: when a keyring
    // exists but a write fails, the key is not persisted anywhere.
    const API_KEY_SECRET_KEY = "api-key";

    function getSecretsService() {
        try {
            return ctx.GetService("Secrets");
        } catch (err) {
            return null;
        }
    }

    function secretsAvailable() {
        const svc = getSecretsService();
        return !!svc && typeof svc.Available === "function" && svc.Available() === true &&
            typeof svc.GetAsync === "function" && typeof svc.SetAsync === "function" &&
            typeof svc.DeleteAsync === "function";
    }

    // Returns { value, error }: value is the stored key, or null when no
    // key is stored. A keyring failure is reported via error instead of
    // being collapsed into null, so callers fail closed rather than falling
    // back to a stale legacy plaintext key.
    async function readSecretApiKey() {
        if (!secretsAvailable()) return { value: null, error: "" };
        try {
            const value = await getSecretsService().GetAsync(API_KEY_SECRET_KEY);
            return { value: typeof value === "string" ? value : null, error: "" };
        } catch (err) {
            return { value: null, error: "Could not read the saved API key from the OS keyring" };
        }
    }

    async function writeSecretApiKey(value) {
        if (!secretsAvailable()) return false;
        try {
            return (await getSecretsService().SetAsync(API_KEY_SECRET_KEY, value)) === true;
        } catch (err) {
            return false;
        }
    }

    async function deleteSecretApiKey() {
        if (!secretsAvailable()) return true;
        try {
            return (await getSecretsService().DeleteAsync(API_KEY_SECRET_KEY)) !== false;
        } catch (err) {
            return false;
        }
    }

    // API keys must not carry whitespace or control characters: they would
    // corrupt the Authorization header and can hide what is actually sent.
    function apiKeyError(raw) {
        const value = textOf(raw);
        if (/[\s\u0000-\u001f\u007f]/.test(value)) {
            return "The API key cannot contain spaces or control characters";
        }
        return "";
    }

    function isAbsoluteEnvPath(path) {
        return path.charAt(0) === "/" || path.charAt(0) === "\\" || /^[A-Za-z]:[\\/]/.test(path);
    }

    // The host ProcessSpec has no output cap, so the child command itself must stop
    // at ENV_FILE_MAX_CHARS + 1 characters: a huge or nonterminating env file can
    // then never exhaust memory in the host's stdout buffer. The path is passed as
    // an argument or through the child environment, never interpolated into a
    // command string; only the numeric limit is embedded.
    function envFileProcessSpec(path) {
        const platform = App.Platform;
        const limit = ENV_FILE_MAX_CHARS + 1;
        if (platform === "windows") {
            return {
                program: "powershell.exe",
                args: [
                    "-NoProfile",
                    "-NonInteractive",
                    "-Command",
                    "$ErrorActionPreference = 'Stop'; " +
                        "$reader = [System.IO.File]::OpenText($env:MISSION_CONTROL_ENV_FILE); " +
                        "try { " +
                        "$limit = " + limit + "; " +
                        "$buffer = [char[]]::new(8192); " +
                        "$total = 0; " +
                        "while ($total -lt $limit) { " +
                        "$count = $reader.Read($buffer, 0, [Math]::Min($buffer.Length, $limit - $total)); " +
                        "if ($count -le 0) { break } " +
                        "[Console]::Out.Write($buffer, 0, $count); " +
                        "$total += $count " +
                        "} " +
                        "} finally { $reader.Dispose() }",
                ],
                // Pass the path through the child environment, never through a command string.
                env: { MISSION_CONTROL_ENV_FILE: path },
                timeout: ENV_FILE_PROCESS_TIMEOUT_SECONDS,
                encoding: "utf8",
            };
        }
        if (platform === "linux" || platform === "macos") {
            return {
                // head -c stops at the limit, so the child never streams more than
                // ENV_FILE_MAX_CHARS + 1 bytes (at most that many UTF-8 characters).
                program: "head",
                args: ["-c", String(limit), path],
                timeout: ENV_FILE_PROCESS_TIMEOUT_SECONDS,
                encoding: "utf8",
            };
        }
        return null;
    }

    // Fail closed: the outside-workspace process fallback is only allowed when
    // Server.IsLocal is a function that explicitly returns true. A missing or
    // throwing IsLocal never grants the fallback.
    function isLocalServer() {
        try {
            if (typeof Server.IsLocal !== "function") return false;
            return Server.IsLocal() === true;
        } catch (err) {
            return false;
        }
    }

    async function readEnvFileWithProcess(path) {
        const spec = envFileProcessSpec(path);
        if (spec === null) {
            return {
                text: "",
                error:
                    "Absolute env files outside the workspace require OpenCode Desktop process access; use a workspace env file or raw API key",
            };
        }
        if (!isLocalServer()) {
            return {
                text: "",
                error: "Absolute env files outside the workspace require the local OpenCode Desktop server",
            };
        }
        const Process = getProcessService();
        if (!Process || typeof Process.RunAsync !== "function") {
            return { text: "", error: "Could not read env file " + path + ": process access is unavailable" };
        }
        try {
            const result = await Process.RunAsync(spec);
            if (!result || !result.ok || typeof result.stdout !== "string") {
                return { text: "", error: "Could not read env file " + path + " with the host process API" };
            }
            if (result.stdout.length > ENV_FILE_MAX_CHARS) {
                return { text: "", error: "Env file is too large to read: " + path };
            }
            return { text: result.stdout, error: "" };
        } catch (err) {
            return {
                text: "",
                error: "Could not read env file " + path + ". Absolute paths require allowed process access",
            };
        }
    }

    async function readEnvFileText(path) {
        if (isAbsoluteEnvPath(path)) {
            // Prefer the bounded process reader when it is available: it
            // stops at ENV_FILE_MAX_CHARS + 1 inside the child, whereas
            // Workspace.ReadFileAsync materializes the whole file before
            // the plugin can check its length. Fall back to the workspace
            // read (with the same post-return length check) when the
            // process reader cannot run.
            const bounded = await readEnvFileWithProcess(path);
            if (bounded.error === "") return bounded;
            try {
                const result = await Workspace.ReadFileAsync(path);
                // Any result.error is a failure, even when text is present.
                if (result && typeof result.text === "string" && !result.error) {
                    if (result.text.length > ENV_FILE_MAX_CHARS) {
                        return { text: "", error: "Env file is too large to read: " + path };
                    }
                    return { text: result.text, error: "" };
                }
            } catch (err) {
                // The bounded reader's error is more specific.
            }
            return bounded;
        }
        try {
            const result = await Workspace.ReadFileAsync(path);
            if (!result || typeof result.text !== "string" || result.error) {
                return { text: "", error: "Could not read env file " + path };
            }
            if (result.text.length > ENV_FILE_MAX_CHARS) {
                return { text: "", error: "Env file is too large to read: " + path };
            }
            return { text: result.text, error: "" };
        } catch (err) {
            return { text: "", error: "Could not read env file " + path };
        }
    }

    async function resolveApiKey(settings) {
        // Successful resolves only: errors are not cached, so a transient
        // env-file or keyring failure is retried on the next probe.
        const cacheKey = JSON.stringify([
            textOf(settings.url),
            textOf(settings.envFile),
            textOf(settings.envKey),
            textOf(settings.apiKey),
        ]);
        if (
            credentialCache &&
            credentialCache.key === cacheKey &&
            Date.now() - credentialCache.at <= CREDENTIAL_CACHE_TTL_MS
        ) {
            return { value: credentialCache.value, error: "" };
        }
        let resolved;
        if (textOf(settings.envFile).trim() !== "") {
            const path = textOf(settings.envFile).trim();
            try {
                const file = await readEnvFileText(path);
                if (file.error !== "") return { value: "", error: file.error };
                const value = parseEnvFile(file.text, settings.envKey);
                if (value === "") {
                    return { value: "", error: "Variable " + settings.envKey + " was not found in " + path };
                }
                resolved = { value: value, error: "" };
            } catch (err) {
                return { value: "", error: "Could not read env file " + path };
            }
        } else {
            const secret = await readSecretApiKey();
            if (secret.error !== "") {
                // Fail closed: a keyring failure must not silently fall
                // back to a stale legacy plaintext key.
                return { value: "", error: secret.error };
            }
            let raw;
            if (secret.value !== null) {
                raw = secret.value.trim();
            } else {
                raw = textOf(settings.apiKey).trim();
                // One-time migration: a legacy plaintext store key moves to
                // the keyring and the store field is cleared.
                if (raw !== "" && secretsAvailable()) {
                    try {
                        if (await writeSecretApiKey(raw)) {
                            serverStore.Set(Object.assign({}, readSettings(), { apiKey: "" }));
                        }
                    } catch (err) {
                        // Keep using the legacy value for this probe.
                    }
                }
            }
            if (/^\{env:[A-Za-z_][A-Za-z0-9_]*\}$/.test(raw)) {
                return { value: "", error: "Replace the old environment-variable reference with an env file or raw API key" };
            }
            resolved = { value: raw, error: "" };
        }
        credentialCache = { key: cacheKey, value: resolved.value, at: Date.now() };
        return resolved;
    }

    function applyHealthFields(result, data) {
        if (!isRecord(result) || !isHealthPayload(data)) return;
        const hasLoadedNames = Array.isArray(result.loadedNames) && result.loadedNames.length > 0;
        const extras = healthExtras(data);
        for (const key in extras) {
            if (key === "loadedModels" && hasLoadedNames) continue;
            if (result[key] === undefined || result[key] === null || result[key] === "") result[key] = extras[key];
        }
        if (Array.isArray(extras.loadedModels) && extras.loadedModels.length > 0 && !hasLoadedNames) {
            result.loadedNames = extras.loadedModels;
            result.modelStatusKnown = true;
        }
        const model = textOf(data.model);
        if (model !== "" && !result.healthModel) result.healthModel = model;
        if (model !== "" && data.loaded === true && !hasLoadedNames) {
            result.loadedNames = [model];
            result.modelStatusKnown = true;
        }
        const context = finite(data.max_context);
        if (context !== null && result.healthContext === undefined) result.healthContext = context;
    }

    async function probeServer(endpoint, apiKey, onBaseline) {
        if (!endpoint) return { state: "invalid", kind: "api", probe: "/v1/models" };
        const headers = apiKey !== "" ? { Authorization: "Bearer " + apiKey } : null;
        const modelsRes = await fetchJson(endpoint.modelsUrl, headers);
        const result = interpretModels(modelsRes);
        if (typeof onBaseline === "function") onBaseline(result);
        // The authenticated model list remains the authoritative server status.
        // Optional endpoints only add details after that probe has succeeded,
        // and are fetched in parallel with each other.
        if (!result || result.state !== "online") return result;
        try {
            const responses = await Promise.all([
                fetchJson(endpoint.healthUrl),
                fetchJson(endpoint.statusUrl, headers),
                fetchJson(endpoint.metricsUrl, headers),
            ]);
            const healthRes = responses[0];
            const statusRes = responses[1];
            const metricsRes = responses[2];
            if (healthRes && healthRes.ok) {
                const data = parseJsonBody(healthRes);
                if (isHealthPayload(data)) applyHealthFields(result, data);
            }
            if (statusRes && statusRes.ok) {
                const data = parseJsonBody(statusRes);
                if (isStatusPayload(data)) applyStatusFields(result, data);
            }
            if (metricsRes && metricsRes.ok) {
                const data = parseJsonBody(metricsRes);
                if (isMetricsPayload(data)) applyMetricsFields(result, data);
            }
        } catch (err) {
            // Telemetry is enrichment only; never turn a healthy model probe offline.
        }
        return result;
    }

    // ---- Basalt bench fixtures -------------------------------------------------
    // Ported from Basalt's web bench (serve/web/bench.js): four fixtures in a
    // fixed order (the drafter's proposal width carries state across requests,
    // so reordering or running a single fixture is not comparable). Each
    // fixture is an ordinary /v1/chat/completions call; scoring reads the
    // server's `timings` when present, else usage over the wall clock.
    const BENCH_ORDER = ["conv", "struct", "prose", "prefill"];
    const BENCH_PROMPTS = {
        conv: "Explain how a B-tree differs from an LSM tree, with a worked example of each. About 600 words.",
        struct:
            'Output a JSON array of 200 objects, no prose, no fence. Keys in order: "id" (1..200), "name" ("item_"+id), "category" (cycle alpha,beta,gamma,delta), "value" (id*7), "active" (true if id even), "tags" (["t1","t2"]). Start with [ end with ].',
        prose: "Write an essay on the Odyssey.",
    };
    const BENCH_PARAMS = { conv: [1200, 0.6], struct: [8192, 0], prose: [1200, 0.6] };
    const BENCH_FILLER_CHARS = 32700;

    function benchPayload(id, model) {
        return {
            model: model,
            messages: [{ role: "user", content: BENCH_PROMPTS[id] }],
            max_tokens: BENCH_PARAMS[id][0],
            temperature: BENCH_PARAMS[id][1],
            chat_template_kwargs: { enable_thinking: false },
        };
    }

    function benchFiller(chars) {
        const size = chars || BENCH_FILLER_CHARS;
        let a = 20260910;
        const rnd = () => {
            a |= 0;
            a = (a + 0x6d2b79f5) | 0;
            let t = Math.imul(a ^ (a >>> 15), 1 | a);
            t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
            return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
        const pick = (l) => l[Math.floor(rnd() * l.length)];
        const syl = ["ba", "ko", "ne", "tri", "su", "mx", "dh", "ra", "qu", "li", "vo", "ze", "pro", "net", "sync", "dat", "mon", "gw", "ssl", "rpc", "ftp", "smt", "ldap", "ntp", "x11"];
        const words = ["service", "gateway", "remote", "control", "protocol", "server", "agent", "daemon", "transfer", "session", "monitor", "relay", "name", "mail", "port", "bridge", "access", "message", "registry", "channel"];
        let out = "";
        while (out.length < size) {
            let name = "";
            for (let i = 0, n = 3 + Math.floor(rnd() * 3); i < n; i += 1) name += pick(syl);
            const port = 1 + Math.floor(rnd() * 65535);
            const proto = rnd() < 0.5 ? "tcp" : "udp";
            out += name + "\t\t" + port + "/" + proto + "\t\t# " + pick(words) + (rnd() < 0.5 ? " " + pick(words) : "") + "\n";
        }
        return out.slice(0, size);
    }

    function benchPrefillPayload(model, nonce) {
        return {
            model: model,
            messages: [
                {
                    role: "user",
                    content: "Document " + nonce + ":\n" + benchFiller() + "\n\nIn one sentence, what is this document?",
                },
            ],
            max_tokens: 32,
            temperature: 0,
            chat_template_kwargs: { enable_thinking: false },
        };
    }

    function benchBody(id, model, nonce) {
        return id === "prefill" ? benchPrefillPayload(model, nonce) : benchPayload(id, model);
    }

    function benchSpec(n, draftN, accepted) {
        if (!(draftN > 0) || !(n > accepted)) return null;
        return { acc: (100 * accepted) / draftN, len: n / (n - accepted) };
    }

    function benchTimings(resp, wallMs) {
        const t = (resp && resp.timings) || {};
        const u = (resp && resp.usage) || {};
        const ok = (v) => typeof v === "number" && Number.isFinite(v) && v > 0;
        const s = wallMs / 1000;
        let est = false;
        const take = (v, fb) => {
            if (ok(v)) return v;
            est = true;
            return fb;
        };
        const n = ok(t.predicted_n) ? t.predicted_n : ok(u.completion_tokens) ? u.completion_tokens : 0;
        const promptN = ok(t.prompt_n) ? t.prompt_n : ok(u.prompt_tokens) ? u.prompt_tokens : 0;
        if (!n && !promptN) return null;
        const tps = take(t.predicted_per_second, n && s > 0 ? n / s : 0);
        const promptTps = take(t.prompt_per_second, promptN && s > 0 ? promptN / s : 0);
        const dn = ok(t.draft_n) ? t.draft_n : 0;
        const da = typeof t.draft_n_accepted === "number" ? t.draft_n_accepted : 0;
        return { n, tps, promptN, promptTps, draftN: dn, accepted: da, spec: benchSpec(n, dn, da), est: est || !resp.timings };
    }

    function benchRow(id, T) {
        return id === "prefill"
            ? { tps: T.promptTps, n: T.promptN, est: T.est }
            : { tps: T.tps, n: T.n, acc: T.spec ? T.spec.acc : null, len: T.spec ? T.spec.len : null, est: T.est };
    }

    function benchHistory() {
        try {
            const raw = benchStore.Get();
            return isRecord(raw) && Array.isArray(raw.runs) ? raw.runs : [];
        } catch (err) {
            return [];
        }
    }

    function benchDeltaPct(current, previous) {
        if (finite(current) === null || finite(previous) === null || finite(previous) <= 0) return null;
        return ((finite(current) - finite(previous)) / finite(previous)) * 100;
    }

    function benchSummary(run) {
        if (!isRecord(run) || !isRecord(run.rows)) return "";
        const parts = [];
        for (const id of BENCH_ORDER) {
            const row = run.rows[id];
            if (isRecord(row) && finite(row.tps) !== null) parts.push(id + " " + trimNumber(finite(row.tps)) + " tok/s");
        }
        return parts.join(" · ");
    }

    // ---- Model load / unload ---------------------------------------------------

    async function controlModel(modelId, action) {
        if (disposed || loadState || !modelId) return;
        const settings = readSettings();
        const endpoint = parseServerUrl(settings.url);
        if (!endpoint) {
            Toast.Error("Mission Control", "Server URL is not valid");
            return;
        }
        // Claim the in-flight slot before the first await: credential
        // resolution can be slow (env-file read), and a second click during
        // it must not issue a duplicate load/unload POST.
        loadState = { id: modelId, action: action };
        changed.Fire();
        try {
            const resolved = await resolveApiKey(settings);
            if (disposed) return;
            if (resolved.error !== "") {
                Toast.Error("Mission Control", resolved.error);
                return;
            }
            const res = await postJson(action === "unload" ? endpoint.unloadUrl : endpoint.loadUrl, { model: modelId }, resolved.value !== "" ? { Authorization: "Bearer " + resolved.value } : null, LOAD_TIMEOUT_SECONDS);
            if (!res.ok) {
                Toast.Error("Mission Control", (action === "unload" ? "Unload" : "Load") + " failed for " + modelId + ": " + responseErrorMessage(res));
            } else {
                Toast.Success("Mission Control", modelId + (action === "unload" ? " unloaded" : " loaded"));
                requestHealth();
            }
        } catch (err) {
            Toast.Error("Mission Control", messageOf(err));
        } finally {
            loadState = null;
            changed.Fire();
        }
    }

    async function runBench(modelId) {
        if (disposed || (benchState && benchState.active)) return;
        const id = textOf(modelId);
        if (id === "") return;
        const settings = readSettings();
        const endpoint = parseServerUrl(settings.url);
        if (!endpoint) {
            Toast.Error("Mission Control", "Server URL is not valid");
            return;
        }
        // Claim the active slot before the first await, as in controlModel.
        const pendingRows = {};
        for (const fixture of BENCH_ORDER) pendingRows[fixture] = { state: "pending" };
        benchState = { active: true, model: id, rows: pendingRows, msg: "", result: null, previous: null };
        benchChanged.Fire();
        const resolved = await resolveApiKey(settings);
        if (disposed) {
            benchState.active = false;
            benchChanged.Fire();
            return;
        }
        if (resolved.error !== "") {
            benchState = { active: false, model: id, rows: pendingRows, msg: resolved.error, result: null, previous: null };
            benchChanged.Fire();
            Toast.Error("Mission Control", resolved.error);
            return;
        }
        const headers = resolved.value !== "" ? { Authorization: "Bearer " + resolved.value } : null;
        const nonce = System.Now();
        for (const fixture of BENCH_ORDER) {
            benchState.rows[fixture] = { state: "running" };
            benchChanged.Fire();
            try {
                const started = System.Now();
                const res = await postJson(endpoint.chatUrl, benchBody(fixture, id, nonce), headers, BENCH_TIMEOUT_SECONDS);
                if (!res.ok) throw new Error(responseErrorMessage(res));
                const data = parseJsonBody(res);
                const timings = benchTimings(data, System.Now() - started);
                if (!timings) throw new Error("empty response");
                benchState.rows[fixture] = { state: "done", r: benchRow(fixture, timings) };
            } catch (err) {
                benchState.active = false;
                benchState.msg = messageOf(err);
                benchState.rows = {};
                for (const fixtureId of BENCH_ORDER) benchState.rows[fixtureId] = { state: "pending" };
                benchChanged.Fire();
                return;
            }
        }
        const results = {};
        for (const fixture of BENCH_ORDER) results[fixture] = benchState.rows[fixture].r;
        const run = {
            at: System.Now(),
            model: id,
            gpu: isRecord(health) && isRecord(health.gpu) ? textOf(health.gpu.name) : "",
            rows: results,
        };
        const previous = benchHistory().filter((r) => isRecord(r) && r.model === id)[0] || null;
        try {
            benchStore.Set({ runs: [run].concat(benchHistory()).slice(0, BENCH_HISTORY_MAX) });
        } catch (err) {
            // History is best-effort; the run still shows.
        }
        benchState = { active: false, model: id, rows: benchState.rows, msg: "", result: run, previous: previous };
        benchChanged.Fire();
    }

    function registerUnreachable() {
        setHealth({ state: "offline" });
    }

    // Toast once when a warning first appears, not on every poll.
    function checkWarnings(result) {
        if (!readSettings().showWarnings) {
            activeWarningIds = new Set();
            return;
        }
        const warnings = healthWarnings(result);
        const nextIds = new Set(warnings.map((w) => w.id));
        for (const warning of warnings) {
            if (activeWarningIds.has(warning.id)) continue;
            const message = "Server warning: " + warning.text;
            try {
                if (typeof Toast.Warning === "function") Toast.Warning("Mission Control", message);
                else if (typeof Toast.Info === "function") Toast.Info("Mission Control", message);
            } catch (err) { /* toast is best-effort */ }
        }
        activeWarningIds = nextIds;
    }

    function clearHealthDeadline() {
        if (healthDeadline) {
            healthDeadline.cancel();
            healthDeadline = null;
        }
    }

    function effectivePollSeconds() {
        // Back off while the server is unreachable so a dead server is not
        // hammered at the live interval; reset on the first success. The
        // configured interval is a floor: backoff never polls faster than
        // the user asked for.
        if (!readSettings().offlineBackoff || offlineStreak <= 0) return pollSeconds();
        const backedOff = pollSeconds() * Math.pow(2, Math.min(offlineStreak, 4));
        return Math.max(pollSeconds(), Math.min(OFFLINE_BACKOFF_MAX_SECONDS, backedOff));
    }

    function scheduleHealth() {
        if (disposed) return;
        if (healthTimer) {
            healthTimer.cancel();
            healthTimer = null;
        }
        healthTimer = task.delay(effectivePollSeconds(), () => {
            healthTimer = null;
            task.spawn(pollHealth);
        });
    }

    function scheduleNextHealthFrom(startedAt) {
        // Measure the interval from the start of the probe, not from when it
        // finishes, so a 2s request does not turn a 2s setting into 4s.
        if (disposed) return;
        if (healthTimer) {
            healthTimer.cancel();
            healthTimer = null;
        }
        const elapsed = Math.max(0, (System.Now() - startedAt) / 1000);
        const delaySeconds = Math.max(0.25, effectivePollSeconds() - elapsed);
        healthTimer = task.delay(delaySeconds, () => {
            healthTimer = null;
            task.spawn(pollHealth);
        });
    }

    async function pollHealth(force) {
        if (disposed) return;
        if (healthInFlight && force !== true) {
            // A timer fired while a probe is still running. Keep the cadence
            // alive instead of dropping the next update entirely.
            scheduleHealth();
            return;
        }
        const startedAt = System.Now();
        healthInFlight = true;
        healthAttempt += 1;
        const attempt = healthAttempt;
        let baselineResult = null;
        scheduleNextHealthFrom(startedAt);
        clearHealthDeadline();
        healthDeadline = task.delay(SERVER_DEADLINE_SECONDS, () => {
            healthDeadline = null;
            if (disposed || healthAttempt !== attempt) return;
            healthAttempt += 1;
            healthInFlight = false;
            lastCheckedAt = System.Now();
            if (baselineResult && baselineResult.state === "online") {
                // Same retention rule as the baseline callback: never flash
                // the telemetry-less baseline over an existing online panel.
                if (!isOnlineHealth()) setHealth(baselineResult);
            } else {
                offlineStreak += 1;
                registerUnreachable();
            }
            // Re-arm from the probe start with the updated streak, as in
            // the normal offline branch below.
            scheduleNextHealthFrom(startedAt);
        });
        const current = readSettings();
        const endpoint = parseServerUrl(current.url);
        let result = null;
        if (endpoint === null) {
            result = { state: "invalid" };
        } else {
            try {
                const resolved = await resolveApiKey(current);
                if (resolved.error !== "") {
                    result = { state: "apiKey", message: resolved.error };
                } else {
                    result = await probeServer(endpoint, resolved.value, (baseline) => {
                        baselineResult = baseline;
                        if (baseline && baseline.state === "online" && !disposed && healthAttempt === attempt) {
                            // The baseline is the models-only result; the
                            // optional /health, /v1/status and /metrics
                            // enrichment lands moments later. When the
                            // committed presentation already shows an online
                            // server, retain it: rendering the telemetry-less
                            // baseline would shrink the pill and drop the
                            // activity/hardware lines until enrichment
                            // arrives. The final commit below always renders
                            // the complete result, so nothing stays stale.
                            if (!isOnlineHealth()) setHealth(baseline);
                        }
                    });
                }
            } catch (err) {
                result = { state: "offline" };
            }
        }
        if (disposed) return;
        if (healthAttempt !== attempt) return;
        clearHealthDeadline();
        healthInFlight = false;
        lastCheckedAt = System.Now();
        if (!result || typeof result !== "object") result = { state: "offline" };
        if (result.state === "offline") {
            offlineStreak += 1;
            activeWarningIds = new Set();
            registerUnreachable();
            // The timer armed at probe start used the previous streak, so
            // re-arm from the probe start with the new backoff delay;
            // otherwise every backoff step lags one probe behind.
            scheduleNextHealthFrom(startedAt);
        } else {
            // Record the sample and the warnings BEFORE committing health:
            // the commit fires changed, and a render must never observe
            // health without the matching history sample.
            const recovered = offlineStreak > 0;
            offlineStreak = 0;
            if (result.state === "online") {
                recordPerfSample(result);
                checkWarnings(result);
            } else {
                activeWarningIds = new Set();
            }
            setHealth(result);
            // The next probe was already scheduled from startedAt above; do
            // not re-arm here or the configured interval would restart after
            // every request instead of counting from the probe start. The one
            // exception is the recovery transition: the armed timer was
            // computed from the offline streak, so re-arm it at the plain
            // interval instead of waiting out a stale backoff delay.
            if (recovered) scheduleHealth();
        }
    }

    function requestHealth() {
        if (disposed) return;
        if (healthTimer) {
            healthTimer.cancel();
            healthTimer = null;
        }
        task.spawn(pollHealth, true);
    }

    function scheduleTick() {
        if (disposed) return;
        if (tickTimer) {
            tickTimer.cancel();
            tickTimer = null;
        }
        tickTimer = task.delay(tickSeconds(), () => {
            tickTimer = null;
            if (disposed) return;
            if (isDashboardRoute()) tick.Fire();
            scheduleTick();
        });
    }

    function refreshAll() {
        tick.Fire();
        requestHealth();
    }

    urlEditor.Changed.Connect(() => {
        if (!disposed) dialogChanged.Fire();
    });
    apiKeyEditor.Changed.Connect(() => {
        if (!disposed) dialogChanged.Fire();
    });
    envFileEditor.Changed.Connect(() => {
        if (!disposed) dialogChanged.Fire();
    });
    envKeyEditor.Changed.Connect(() => {
        if (!disposed) dialogChanged.Fire();
    });
    pollIntervalEditor.Changed.Connect(() => {
        if (!disposed) dialogChanged.Fire();
    });
    pollBackgroundIntervalEditor.Changed.Connect(() => {
        if (!disposed) dialogChanged.Fire();
    });
    gpuTempThresholdEditor.Changed.Connect(() => {
        if (!disposed) dialogChanged.Fire();
    });
    vramThresholdEditor.Changed.Connect(() => {
        if (!disposed) dialogChanged.Fire();
    });
    kvThresholdEditor.Changed.Connect(() => {
        if (!disposed) dialogChanged.Fire();
    });
    ramThresholdEditor.Changed.Connect(() => {
        if (!disposed) dialogChanged.Fire();
    });
    queueThresholdEditor.Changed.Connect(() => {
        if (!disposed) dialogChanged.Fire();
    });
    urlEditor.Submitted.Connect(() => trySaveSettingsFromEditor());
    apiKeyEditor.Submitted.Connect(() => trySaveSettingsFromEditor());
    envFileEditor.Submitted.Connect(() => trySaveSettingsFromEditor());
    envKeyEditor.Submitted.Connect(() => trySaveSettingsFromEditor());
    pollIntervalEditor.Submitted.Connect(() => trySaveSettingsFromEditor());
    pollBackgroundIntervalEditor.Submitted.Connect(() => trySaveSettingsFromEditor());
    gpuTempThresholdEditor.Submitted.Connect(() => trySaveSettingsFromEditor());
    vramThresholdEditor.Submitted.Connect(() => trySaveSettingsFromEditor());
    kvThresholdEditor.Submitted.Connect(() => trySaveSettingsFromEditor());
    ramThresholdEditor.Submitted.Connect(() => trySaveSettingsFromEditor());
    queueThresholdEditor.Submitted.Connect(() => trySaveSettingsFromEditor());

    serverStore.Changed.Connect(() => {
        if (disposed) return;
        credentialCache = null;
        offlineStreak = 0;
        healthAttempt += 1;
        healthInFlight = false;
        clearHealthDeadline();
        health = { key: "checking", state: "checking" };
        changed.Fire();
        requestHealth();
        scheduleTick();
    });

    Composer.PickerChanged.Connect(() => {
        if (disposed) return;
        if (pickerTimer) {
            pickerTimer.cancel();
            pickerTimer = null;
        }
        pickerTimer = task.delay(PICKER_SETTLE_SECONDS, () => {
            pickerTimer = null;
            if (!disposed) changed.Fire();
        });
    });

    Models.Changed.Connect(() => {
        if (!disposed) changed.Fire();
    });

    App.RouteChanged.Connect((route) => {
        if (disposed) return;
        const kind = route && typeof route.kind === "string" ? route.kind : "";
        if (kind === "draft" || kind === "home" || kind === "session") {
            tick.Fire();
            requestHealth();
            scheduleTick();
        }
        changed.Fire();
    });

    ctx.Disposing.Connect(() => {
        disposed = true;
        if (healthTimer) {
            healthTimer.cancel();
            healthTimer = null;
        }
        if (tickTimer) {
            tickTimer.cancel();
            tickTimer = null;
        }
        if (pickerTimer) {
            pickerTimer.cancel();
            pickerTimer = null;
        }
        clearHealthDeadline();
    });

    restorePerfHistory();
    task.spawn(pollHealth);
    scheduleTick();

    function modelTelemetryParts(h) {
        const parts = [];
        let contextShown = false;
        // The model count already appears as the tile's sub line, so the
        // detail line carries only the loaded model's shape.
        const loadedNames =
            Array.isArray(h.loadedNames) && h.loadedNames.length > 0
                ? h.loadedNames
                : Array.isArray(h.loadedModels)
                  ? h.loadedModels
                  : [];
        if (loadedNames.length > 0) {
            parts.push(String(loadedNames.length) + " loaded");
            if (loadedNames.length === 1 && Array.isArray(h.modelDetails)) {
                const detail = h.modelDetails.find((item) => item && item.id === loadedNames[0]);
                if (detail) {
                    let context = finite(detail.ctx);
                    if (context === null) context = finite(h.healthContext);
                    if (context !== null && context > 0) {
                        parts.push(compactTokens(context) + " ctx");
                        contextShown = true;
                    }
                    if (finite(detail.slots) !== null && finite(detail.slots) > 0) {
                        parts.push(trimNumber(finite(detail.slots)) + " slots");
                    }
                    if (textOf(detail.kv) !== "") parts.push("KV " + detail.kv);
                    if (finite(detail.parkedMib) !== null && finite(detail.parkedMib) > 0) {
                        parts.push(trimNumber(finite(detail.parkedMib) / 1024) + " GB parked");
                    }
                }
            }
        } else if (h.modelStatusKnown === true && typeof h.modelCount === "number" && h.modelCount > 0) {
            parts.push("none loaded");
        }
        if (!contextShown && finite(h.healthContext) !== null && finite(h.healthContext) > 0) {
            parts.push(compactTokens(finite(h.healthContext)) + " ctx");
        }
        return parts;
    }

    // Five threshold warnings, computed from fields the probe already parses.
    // Thresholds come from settings; defaults are 85 °C / 95 % VRAM / 90 % KV /
    // 90 % RAM / 4 queued.
    function healthWarnings(h) {
        if (!isRecord(h) || h.state !== "online") return [];
        const thresholds = readSettings();
        const warnings = [];
        const gpu = isRecord(h.gpu) ? h.gpu : null;
        const tempC = gpu ? finite(gpu.tempC) : null;
        if (tempC !== null && tempC >= thresholds.gpuTempThresholdC) {
            warnings.push({ id: "gpu-temp", text: "GPU " + trimNumber(tempC) + "°C" });
        }
        const usedMib = gpu ? finite(gpu.usedMib) : null;
        const totalMib = gpu ? finite(gpu.totalMib) : null;
        if (usedMib !== null && totalMib !== null && totalMib > 0 && usedMib / totalMib >= thresholds.vramThresholdPercent / 100) {
            warnings.push({ id: "vram", text: "VRAM " + Math.round((usedMib / totalMib) * 100) + "% full" });
        }
        const kvUsed = finite(h.kvUsed);
        const kvCapacity = finite(h.kvCapacity);
        if (kvUsed !== null && kvCapacity !== null && kvCapacity > 0 && kvUsed / kvCapacity >= thresholds.kvThresholdPercent / 100) {
            warnings.push({ id: "kv", text: "KV " + Math.round((kvUsed / kvCapacity) * 100) + "% full" });
        }
        const queued = finite(h.concurrencyQueued) !== null ? finite(h.concurrencyQueued) : finite(h.slotsQueued);
        if (queued !== null && queued >= thresholds.queueThreshold) {
            warnings.push({ id: "queue", text: queued + " queued" });
        }
        const ram = isRecord(h.ram) ? h.ram : null;
        const ramUsed = ram ? finite(ram.usedGib) : null;
        const ramTotal = ram ? finite(ram.totalGib) : null;
        if (ramUsed !== null && ramTotal !== null && ramTotal > 0 && ramUsed / ramTotal >= thresholds.ramThresholdPercent / 100) {
            warnings.push({ id: "ram", text: "RAM " + Math.round((ramUsed / ramTotal) * 100) + "% full" });
        }
        return warnings;
    }

    function persistPerfHistory() {
        if (!readSettings().showPerfHistory) return;
        perfHistoryUrl = readSettings().url;
        try {
            perfStore.Set({ url: perfHistoryUrl, samples: perfHistory.slice(-PERF_HISTORY_MAX) });
        } catch (err) { /* persisted history is best-effort */ }
    }

    // Restore the persisted ring buffer for the current server. Samples for
    // another URL, malformed entries, and anything beyond the cap are dropped.
    function restorePerfHistory() {
        let raw = null;
        try {
            raw = perfStore.Get();
        } catch (err) {
            return;
        }
        if (!isRecord(raw) || !Array.isArray(raw.samples)) return;
        const url = textOf(raw.url);
        if (url !== "" && url !== readSettings().url) return;
        const fields = ["gen", "prefill", "read", "genLast", "requests", "prompt", "reused", "written", "kvUsed", "kvCapacity"];
        const restored = [];
        for (const entry of raw.samples) {
            if (!isRecord(entry)) continue;
            const at = finite(entry.at);
            if (at === null || at <= 0) continue;
            const sample = { at: at };
            for (const field of fields) sample[field] = finite(entry[field]);
            restored.push(sample);
        }
        perfHistory = restored.slice(-PERF_HISTORY_MAX);
        perfHistoryUrl = url !== "" ? url : readSettings().url;
    }

    function recordPerfSample(result) {
        if (!isRecord(result) || result.state !== "online") return;
        const currentUrl = readSettings().url;
        if (perfHistoryUrl !== "" && perfHistoryUrl !== currentUrl) {
            // The configured server changed since the last sample; a new
            // server's history must not be appended to the old one's.
            perfHistory = [];
            perfHistoryUrl = "";
        }
        const lastTimings = isRecord(result.lastTimings) ? result.lastTimings : null;
        const totals = isRecord(result.totals) ? result.totals : null;
        const sample = {
            at: System.Now(),
            gen: finite(result.liveTokS) !== null ? finite(result.liveTokS) : finite(result.liveGenerationTokS),
            prefill: finite(result.livePromptTokS),
            read: lastTimings ? finite(lastTimings.promptPerSecond) : null,
            genLast: lastTimings ? finite(lastTimings.predictedPerSecond) : null,
            requests: totals ? finite(totals.requests) : finite(result.activityRequests),
            prompt: totals ? finite(totals.prompt) : null,
            reused: totals ? finite(totals.reused) : null,
            written: totals ? finite(totals.written) : null,
            kvUsed: finite(result.kvUsed),
            kvCapacity: finite(result.kvCapacity),
        };
        const last = perfHistory.length > 0 ? perfHistory[perfHistory.length - 1] : null;
        if (
            last &&
            last.gen === sample.gen &&
            last.prefill === sample.prefill &&
            last.requests === sample.requests &&
            last.prompt === sample.prompt &&
            last.reused === sample.reused &&
            last.written === sample.written &&
            last.kvUsed === sample.kvUsed
        ) {
            return;
        }
        perfHistory.push(sample);
        while (perfHistory.length > PERF_HISTORY_MAX) perfHistory.shift();
        persistPerfHistory();
    }

    function historyLine() {
        if (perfHistory.length < 2) return "";
        const last = perfHistory[perfHistory.length - 1];
        const parts = ["History " + perfHistory.length + " samples"];
        if (last.prefill !== null && last.prefill > 0) parts.push("prefill " + trimNumber(last.prefill) + " tok/s");
        else if (last.read !== null && last.read > 0) parts.push("last read " + trimNumber(last.read) + " tok/s");
        if (last.gen !== null && last.gen > 0) parts.push("gen " + trimNumber(last.gen) + " tok/s");
        else if (last.genLast !== null && last.genLast > 0) parts.push("last gen " + trimNumber(last.genLast) + " tok/s");
        // Lifetime token totals already show on the activity line; the
        // history line is only about recent rates.
        return parts.join(" · ");
    }

    function perfHistoryBars() {
        const samples = perfHistory.slice(-12).filter((s) => s.gen !== null && s.gen > 0);
        if (samples.length < 2) return [];
        const max = Math.max.apply(null, samples.map((s) => s.gen));
        return samples.map((s, i) => {
            const last = i === samples.length - 1;
            return ui.box(
                merge(BAR_STYLE, {
                    key: "opencode-mission-control-perf-bar-" + i,
                    h: Math.max(3, Math.round((s.gen / Math.max(1, max)) * BAR_MAX_HEIGHT)),
                    opacity: last ? 1 : 0.45,
                    help: "gen " + trimNumber(s.gen) + " tok/s",
                })
            );
        });
    }

    function healthPresentationBase(h, endpoint) {
        const host = endpoint ? endpoint.host : "";
        const url = endpoint ? endpoint.raw : "";
        const state = h.state;

        function checkedText() {
            if (lastCheckedAt <= 0) return "";
            const text = fmtDate(lastCheckedAt, "time");
            return text !== "" ? "checked " + text : "";
        }

        function baseDetail(parts) {
            const out = [];
            if (host !== "") out.push(host);
            for (const part of parts || []) if (part !== "") out.push(part);
            const checked = checkedText();
            if (checked !== "") out.push(checked);
            return out.join(" · ");
        }

        function modelDetail() {
            return modelTelemetryParts(h).join(" · ");
        }

        if (state === "online") {
            const summary = textOf(h.summary);
            let help = "OpenAI-compatible server is online" + (url !== "" ? " at " + url : "");
            if (summary !== "") help += " · " + summary;
            if (Array.isArray(h.modelNames) && h.modelNames.length > 0) {
                help += " · models: " + h.modelNames.join(", ");
                if (typeof h.modelCount === "number" && h.modelCount > h.modelNames.length) {
                    help += ", … (+" + String(h.modelCount - h.modelNames.length) + ")";
                }
            }
            help += " · click to re-check";
            return {
                label: "Online",
                dot: "status-success",
                quiet: false,
                sub: summary !== "" ? summary : host !== "" ? host : "API reachable",
                // Host + loaded shape only; the "checked" time is noise on a
                // tile that polls every few seconds.
                detail: [host, modelDetail()].filter((part) => part !== "").join(" · "),
                help: help,
                progress: null,
            };
        }
        if (state === "apiKey") {
            return {
                label: "Check API key",
                dot: "status-warning",
                quiet: false,
                sub: "Credential unavailable",
                detail: baseDetail([]),
                help: h.message || "Check the API key or env file in Mission Control settings",
                progress: null,
            };
        }
        if (state === "auth") {
            const code = finite(h.code);
            const codeText = String(code !== null ? code : "?");
            return {
                label: "Auth error",
                dot: "status-danger",
                quiet: false,
                sub: "HTTP " + codeText + (host !== "" ? " · " + host : ""),
                detail: baseDetail([h.probe || ""]),
                help:
                    "Server refused the request" +
                    (endpoint ? " at " + endpoint.modelsUrl : url !== "" ? " at " + url : "") +
                    " (HTTP " + codeText + ") · add or fix the API key or env file in Mission Control settings",
                progress: null,
            };
        }
        if (state === "error") {
            const code = finite(h.code);
            const codeText = String(code !== null ? code : "?");
            return {
                label: "Error",
                dot: "status-danger",
                quiet: false,
                sub: "HTTP " + codeText + (host !== "" ? " · " + host : ""),
                detail: baseDetail([h.probe || ""]),
                help:
                    "Server answered with an error" +
                    (url !== "" ? " at " + url : "") +
                    " (HTTP " + codeText + ") · check the URL in Mission Control settings · click to re-check",
                progress: null,
            };
        }
        if (state === "invalid") {
            if (h.kind === "api") {
                return {
                    label: "Check URL",
                    dot: "status-danger",
                    quiet: true,
                    sub: "Not an OpenAI-compatible API",
                    detail: baseDetail([h.probe || ""]),
                    help:
                        "The server answered" +
                        (url !== "" ? " at " + url : "") +
                        " but did not return an OpenAI model list · check the URL in Mission Control settings",
                    progress: null,
                };
            }
            return {
                label: "Check URL",
                dot: "status-danger",
                quiet: true,
                sub: "Set server URL in settings",
                detail: baseDetail([]),
                help: "The server URL is not valid · click to open Mission Control settings",
                progress: null,
            };
        }
        if (state === "checking") {
            return {
                label: "Checking…",
                dot: "text-muted",
                quiet: true,
                sub: host !== "" ? host : "No server URL",
                detail: baseDetail([]),
                help: "Checking server" + (url !== "" ? " at " + url : "") + " · click to re-check",
                progress: null,
            };
        }
        return {
            label: "Offline",
            dot: "text-muted",
            quiet: true,
            sub: host !== "" ? host : "No server URL",
            detail: baseDetail([]),
            help:
                "Server is not reachable" +
                (url !== "" ? " at " + url : "") +
                " · click to re-check or open Mission Control settings",
            progress: null,
        };
    }

    function healthPresentation(h, endpoint) {
        const out = healthPresentationBase(h, endpoint);
        if (!out || typeof out !== "object" || !isRecord(h) || h.state !== "online") return out;

        const activityParts = [];
        // Facts that stay available in the tile tooltip but would clutter
        // the visible lines (slots and KV already show in the detail line).
        const hiddenHelp = [];
        const liveState = textOf(h.liveState).toLowerCase();
        if (liveState === "idle") {
            activityParts.push("Idle");
        } else if (liveState === "reading") {
            const promptTokens = finite(h.livePromptTokens);
            activityParts.push(
                promptTokens !== null && promptTokens > 0
                    ? compactTokens(promptTokens) + " prompt tokens"
                    : "reading prompt…"
            );
        } else if (liveState === "generating") {
            const generated = finite(h.liveGenerated);
            activityParts.push(
                generated !== null && generated > 0
                    ? compactTokens(generated) + " generated"
                    : "generating"
            );
        } else if (liveState !== "") {
            activityParts.push(liveState);
        }
        const running = finite(h.concurrencyRunning);
        const serving = finite(h.concurrencyServing);
        if (running !== null && running > 0) activityParts.push(trimNumber(running) + " running");
        if (serving !== null && serving > 0) hiddenHelp.push(trimNumber(serving) + " serving");
        const queued =
            finite(h.concurrencyQueued) !== null
                ? finite(h.concurrencyQueued)
                : finite(h.slotsQueued);
        if (queued !== null && queued > 0) activityParts.push(trimNumber(queued) + " queued");
        const slotsTotal = finite(h.slotsTotal);
        const slotsActive = finite(h.slotsActive);
        if (slotsTotal !== null && slotsTotal > 0) {
            hiddenHelp.push(
                (slotsActive !== null ? trimNumber(slotsActive) + "/" : "") + trimNumber(slotsTotal) + " slots"
            );
        }
        const kvUsed = finite(h.kvUsed);
        const kvCapacity = finite(h.kvCapacity);
        if (kvUsed !== null && kvUsed > 0) {
            activityParts.push(
                "KV " + compactTokens(kvUsed) + (kvCapacity !== null && kvCapacity > 0 ? "/" + compactTokens(kvCapacity) : "")
            );
        } else if (kvCapacity !== null && kvCapacity > 0) {
            hiddenHelp.push("KV 0/" + compactTokens(kvCapacity));
        }
        if (isRecord(h.totals)) {
            const requests = finite(h.totals.requests);
            const prompt = finite(h.totals.prompt);
            const reused = finite(h.totals.reused);
            const written = finite(h.totals.written);
            if (requests !== null && requests > 0) activityParts.push(fmtNumber(requests) + " reqs");
            if (prompt !== null && prompt > 0) activityParts.push(compactTokens(prompt) + " tokens");
            if (prompt !== null && prompt > 0 && reused !== null && reused > 0) {
                activityParts.push(Math.round((reused / prompt) * 100) + "% cache");
            }
            if (written !== null && written > 0) hiddenHelp.push(compactTokens(written) + " written");
        } else {
            const requests = finite(h.activityRequests);
            if (requests !== null && requests > 0) activityParts.push(fmtNumber(requests) + " reqs");
        }
        if (activityParts.length > 0) out.activity = activityParts.join(" · ");

        const extraHelp = [];
        if (isRecord(h.best)) {
            const bestParts = [];
            if (finite(h.best.decode) !== null && finite(h.best.decode) > 0) {
                bestParts.push("best " + trimNumber(finite(h.best.decode)) + " gen tok/s");
            }
            if (finite(h.best.prefill) !== null && finite(h.best.prefill) > 0) {
                bestParts.push(trimNumber(finite(h.best.prefill)) + " prefill tok/s");
            }
            if (bestParts.length > 0) extraHelp.push(bestParts.join(" · "));
        }
        if (finite(h.livePromptTokS) !== null && finite(h.livePromptTokS) > 0) {
            extraHelp.push(trimNumber(finite(h.livePromptTokS)) + " prompt tok/s");
        }
        if (finite(h.liveGenerationTokS) !== null && finite(h.liveGenerationTokS) > 0) {
            extraHelp.push(trimNumber(finite(h.liveGenerationTokS)) + " generation tok/s");
        }
        if (isRecord(h.lastTimings)) {
            const timings = h.lastTimings;
            const promptN = finite(timings.promptN);
            const cacheN = finite(timings.cacheN);
            const predictedN = finite(timings.predictedN);
            const promptPerSecond = finite(timings.promptPerSecond);
            const predictedPerSecond = finite(timings.predictedPerSecond);
            const contextTokens = (promptN !== null ? promptN : 0) + (cacheN !== null ? cacheN : 0);
            if (
                contextTokens > 0 ||
                (predictedN !== null && predictedN > 0) ||
                (promptPerSecond !== null && promptPerSecond > 0) ||
                (predictedPerSecond !== null && predictedPerSecond > 0)
            ) {
                let last = "last request";
                if (contextTokens > 0) last += " " + compactTokens(contextTokens) + " ctx";
                if (predictedN !== null && predictedN > 0) last += " · " + compactTokens(predictedN) + " out";
                if (promptPerSecond !== null && promptPerSecond > 0) {
                    last += " · " + trimNumber(promptPerSecond) + " tok/s read";
                }
                if (predictedPerSecond !== null && predictedPerSecond > 0) {
                    last += " · " + trimNumber(predictedPerSecond) + " tok/s gen";
                }
                const lastAt = finite(h.lastRequestAt);
                if (lastAt !== null && lastAt > 0) {
                    const age = System.Now() / 1000 - lastAt;
                    if (age >= 0) {
                        const text = fmtAge(age);
                        if (text !== "") last += " · " + text;
                    }
                }
                extraHelp.push(last);
            }
        }
        if (textOf(h.engineVersion) !== "") extraHelp.push("engine " + h.engineVersion);
        if (textOf(h.quant) !== "" || textOf(h.kvType) !== "") {
            extraHelp.push([textOf(h.quant), textOf(h.kvType) !== "" ? "KV " + textOf(h.kvType) : ""].filter((part) => part !== "").join(" · "));
        }
        function appendHelp(parts) {
            if (!parts || parts.length === 0 || typeof out.help !== "string" || out.help === "") return;
            const marker = " · click to re-check";
            const at = out.help.indexOf(marker);
            const extra = " · " + parts.join(" · ");
            out.help = at >= 0 ? out.help.slice(0, at) + extra + out.help.slice(at) : out.help + extra;
        }
        appendHelp(extraHelp);

        // Visible hardware is just the GPU at a glance: name, temperature,
        // VRAM. Uptime, utilisation, power and host RAM live in the tooltip.
        const hardwareParts = [];
        if (isRecord(h.gpu)) {
            const gpu = h.gpu;
            const parts = [];
            if (textOf(gpu.name) !== "") parts.push(gpu.name);
            if (finite(gpu.tempC) !== null) parts.push(trimNumber(finite(gpu.tempC)) + "°C");
            if (finite(gpu.usedMib) !== null && finite(gpu.totalMib) !== null) {
                parts.push(fmtGb(finite(gpu.usedMib)) + "/" + fmtGb(finite(gpu.totalMib)) + " VRAM");
            }
            if (parts.length > 0) hardwareParts.push(parts.join(" · "));
            if (finite(gpu.utilPct) !== null) hiddenHelp.push(trimNumber(finite(gpu.utilPct)) + "% GPU");
            if (finite(gpu.powerW) !== null) hiddenHelp.push(trimNumber(finite(gpu.powerW)) + "W");
        }
        const uptime = fmtDuration(h.uptimeSeconds);
        if (uptime !== "") hiddenHelp.push("up " + uptime);
        // Dedicated memory line (visible in the session panel and the
        // dashboard tile, not tooltip-only): VRAM and host RAM with their
        // fill percentages, flagged once either is within 10 points of
        // its warning threshold so a near-limit state is visible before
        // the threshold warning itself fires.
        const memoryThresholds = readSettings();
        const memoryParts = [];
        let memoryNearLimit = false;
        if (isRecord(h.gpu)) {
            const usedMib = finite(h.gpu.usedMib);
            const totalMib = finite(h.gpu.totalMib);
            if (usedMib !== null && totalMib !== null && totalMib > 0) {
                const pct = Math.round((usedMib / totalMib) * 100);
                memoryParts.push("VRAM " + fmtGb(usedMib) + "/" + fmtGb(totalMib) + " (" + pct + "%)");
                if (pct >= memoryThresholds.vramThresholdPercent - 10) memoryNearLimit = true;
            }
        }
        if (isRecord(h.ram)) {
            const used = finite(h.ram.usedGib);
            const total = finite(h.ram.totalGib);
            if (used !== null && total !== null && total > 0) {
                const pct = Math.round((used / total) * 100);
                memoryParts.push("RAM " + trimNumber(used) + "/" + trimNumber(total) + " GiB (" + pct + "%)");
                if (pct >= memoryThresholds.ramThresholdPercent - 10) memoryNearLimit = true;
            } else if (used !== null || total !== null) {
                memoryParts.push(
                    "RAM " + (used !== null ? trimNumber(used) : "?") + "/" + (total !== null ? trimNumber(total) : "?") + " GiB"
                );
            }
        }
        if (memoryParts.length > 0) {
            out.memory = memoryParts.join(" · ");
            if (memoryNearLimit) out.memoryNearLimit = true;
        }
        if (hardwareParts.length > 0) out.hardware = hardwareParts.join(" · ");
        appendHelp(hiddenHelp);

        // Visible performance line: which model is running, live generation
        // and prefill rates, last-request rates when idle, and best rates.
        const perfParts = [];
        const runningModel = textOf(h.runningModel) || textOf(h.healthModel);
        if (runningModel !== "") perfParts.push(runningModel);
        const liveGen = finite(h.liveTokS) !== null && finite(h.liveTokS) > 0
            ? finite(h.liveTokS)
            : finite(h.liveGenerationTokS);
        if (liveGen !== null && liveGen > 0) perfParts.push(trimNumber(liveGen) + " tok/s gen");
        const livePrefill = finite(h.livePromptTokS);
        if (livePrefill !== null && livePrefill > 0) perfParts.push(trimNumber(livePrefill) + " tok/s prefill");
        if (perfParts.length <= 1 && isRecord(h.lastTimings)) {
            const readRate = finite(h.lastTimings.promptPerSecond);
            const genRate = finite(h.lastTimings.predictedPerSecond);
            if ((readRate !== null && readRate > 0) || (genRate !== null && genRate > 0)) {
                const lastParts = [];
                if (readRate !== null && readRate > 0) lastParts.push(trimNumber(readRate) + " tok/s read");
                if (genRate !== null && genRate > 0) lastParts.push(trimNumber(genRate) + " tok/s gen");
                perfParts.push("last: " + lastParts.join(" · "));
            }
        }
        // Best rates and quant/KV format stay in the tooltip (extraHelp);
        // the visible line is just which model and its current/last rates.
        if (perfParts.length >= 2) out.perf = perfParts.join(" · ");

        const featureSettings = readSettings();
        if (featureSettings.showWarnings) {
            const warnings = healthWarnings(h);
            if (warnings.length > 0) out.warnings = warnings.map((w) => w.text).join(" · ");
        }
        if (featureSettings.showPerfHistory) {
            const hist = historyLine();
            if (hist !== "") out.history = hist;
        }

        if (out.label === "Online" && liveState === "generating") {
            const tokS = finite(h.liveTokS);
            out.sub = "generating" + (tokS !== null && tokS > 0 ? " · " + trimNumber(tokS) + " tok/s" : "");
        } else if (out.label === "Online" && liveState === "reading") {
            out.sub = "reading prompt…";
        }
        return out;
    }

    function localDayNumber(ms, offsetSeconds) {
        const local = ms + offsetSeconds * 1000;
        const d = new Date(local);
        return Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / DAY_MS);
    }

    function dayKey(dayNumber) {
        const d = new Date(dayNumber * DAY_MS);
        return String(d.getUTCFullYear()) + "-" + pad2(d.getUTCMonth() + 1) + "-" + pad2(d.getUTCDate());
    }

    function dayNoonMs(dayNumber, offsetSeconds) {
        return dayNumber * DAY_MS + 12 * 3600000 - offsetSeconds * 1000;
    }

    function greetingForHour(hour) {
        if (hour < 5) return "Working late";
        if (hour < 12) return "Good morning";
        if (hour < 18) return "Good afternoon";
        return "Good evening";
    }

    // ---- Data access ----------------------------------------------------------

    function currentModel() {
        try {
            const m = Composer.Model();
            return m && typeof m === "object" ? m : null;
        } catch (err) {
            return null;
        }
    }

    function currentAgent() {
        try {
            const a = Composer.Agent();
            return typeof a === "string" ? a : "";
        } catch (err) {
            return "";
        }
    }

    function modelInfoFor(m) {
        if (!m) return null;
        const providerId = textOf(m.providerId);
        const modelId = textOf(m.modelId);
        if (providerId === "" || modelId === "") return null;
        try {
            const info = Models.Get(providerId, modelId);
            return info && typeof info === "object" ? info : null;
        } catch (err) {
            return null;
        }
    }

    function resolveDirectory(props, route) {
        const fromProps = props && typeof props.directory === "string" ? props.directory : "";
        if (fromProps !== "") return fromProps;
        let fromComposer = "";
        try {
            fromComposer = textOf(Composer.Directory());
        } catch (err) {
            fromComposer = "";
        }
        if (fromComposer !== "") return fromComposer;
        return route && typeof route.directory === "string" ? route.directory : "";
    }

    function safeResource(path, version, serverKey) {
        try {
            if (serverKey !== "") return Server.Resource(path, version, false, { server: serverKey });
            return Server.Resource(path, version, false);
        } catch (err) {
            return null;
        }
    }

    function resourceJson(res) {
        if (!res) return null;
        if (res.status !== "ready") return null;
        return res.json !== undefined ? res.json : null;
    }

    function resourceGeneration(res) {
        return res && typeof res.generation === "number" ? res.generation : 0;
    }

    function tileProps(key, clickable, onPress, help) {
        const out = merge(TILE, { key: key, help: help });
        if (clickable) {
            out.hover = "surface-2";
            out.press = "surface-3";
            out.cursor = "pointer";
            out.role = "button";
            if (onPress) out.onPress = onPress;
        }
        return out;
    }

    function tileHeader(label, rightNodes) {
        const children = [ui.text(label, LABEL_STYLE)];
        if (rightNodes && rightNodes.length > 0) children.push(ui.row(BADGE_GROUP, rightNodes));
        return ui.row(TILE_HEAD, children);
    }

    // ---- Tiles ----------------------------------------------------------------

    function routerTile(view, endpoint) {
        const h = healthPresentation(health, endpoint);
        const onPress = view.Handler(() => {
            if (health.state === "invalid") openSettingsDialog();
            else requestHealth();
        });
        const headerRight = [ui.box(merge(DOT_STYLE, { fill: h.dot }))];
        const children = [
            tileHeader("OPENAI SERVER", headerRight),
            ui.text(h.label, h.quiet ? MAIN_QUIET_STYLE : MAIN_STYLE),
            ui.text(h.sub, SUB_STYLE),
        ];
        if (h.detail) children.push(ui.text(h.detail, DETAIL_STYLE));
        if (h.activity) children.push(ui.text(h.activity, DETAIL_STYLE));
        if (h.perf) children.push(ui.text(h.perf, DETAIL_STYLE));
        if (h.history) children.push(ui.text(h.history, DETAIL_STYLE));
        if (readSettings().showPerfHistory) {
            const bars = perfHistoryBars();
            if (bars.length > 0) children.push(ui.row(BARS_STYLE, bars));
        }
        if (h.memory) {
            children.push(
                ui.text(h.memory, h.memoryNearLimit ? merge(DETAIL_STYLE, { color: "status-warning" }) : DETAIL_STYLE)
            );
        }
        if (h.warnings) children.push(ui.text("⚠ " + h.warnings, merge(DETAIL_STYLE, { color: "status-warning" })));
        if (h.hardware) children.push(ui.text(h.hardware, DETAIL_STYLE));
        const tileActions = [];
        if (readSettings().showModelsButton) {
            tileActions.push(
                ui.button({
                    key: "opencode-mission-control-models",
                    text: "All models…",
                    variant: "neutral",
                    size: "small",
                    w: "full",
                    onPress: view.Handler(() => openModelsDialog()),
                })
            );
        }
        if (readSettings().showBench) {
            tileActions.push(
                ui.button({
                    key: "opencode-mission-control-bench",
                    text: "Benchmark…",
                    variant: "neutral",
                    size: "small",
                    w: "full",
                    onPress: view.Handler(() => openBenchDialog()),
                })
            );
        }
        if (readSettings().showUpdatesButton && isOnlineHealth()) {
            tileActions.push(
                ui.button({
                    key: "opencode-mission-control-updates",
                    text: "Updates…",
                    variant: "neutral",
                    size: "small",
                    w: "full",
                    onPress: view.Handler(() => openUpdatesDialog()),
                })
            );
        }
        // Stacked vertically: a horizontal row let the buttons paint over
        // each other (grow/wrap/minW are not honoured for buttons here).
        if (tileActions.length > 0) children.push(ui.col({ w: "full", gap: 6 }, tileActions));
        return ui.col(tileProps("opencode-mission-control-router", true, onPress, h.help), children);
    }

    // Aggregates recorded usage for one provider/model across all variants.
    function statsForModel(statsRes, providerId, modelId) {
        if (providerId === "" || modelId === "") return null;
        const payload = resourceJson(statsRes);
        const data = isRecord(payload) && isRecord(payload.data) ? payload.data : null;
        if (!data || !Array.isArray(data.models)) return null;
        const agg = { steps: 0, input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, found: false };
        for (let i = 0; i < data.models.length; i += 1) {
            const entry = data.models[i];
            if (!isRecord(entry) || !isRecord(entry.model)) continue;
            if (textOf(entry.model.providerID) !== providerId || textOf(entry.model.id) !== modelId) continue;
            agg.found = true;
            agg.steps += Math.max(0, finite(entry.steps) || 0);
            const tokens = isRecord(entry.tokens) ? entry.tokens : null;
            if (tokens) {
                agg.input += Math.max(0, finite(tokens.input) || 0);
                agg.output += Math.max(0, finite(tokens.output) || 0);
                agg.reasoning += Math.max(0, finite(tokens.reasoning) || 0);
                if (isRecord(tokens.cache)) {
                    agg.cacheRead += Math.max(0, finite(tokens.cache.read) || 0);
                    agg.cacheWrite += Math.max(0, finite(tokens.cache.write) || 0);
                }
            }
        }
        return agg.found ? agg : null;
    }

    function modelTile(model, info, agent, statsRes) {
        const badges = [];
        if (model) {
            const variant = textOf(model.variant);
            if (variant !== "") {
                badges.push(
                    ui.badge({
                        key: "opencode-mission-control-variant",
                        text: variant,
                        variant: "neutral",
                        highContrast: true,
                    })
                );
            }
        }
        let main = "No model selected";
        let mainStyle = MAIN_QUIET_STYLE;
        let sub = "Start a new session to pick a model";
        let detail = "No composer model is active";
        let help = "No composer model is active";
        if (model) {
            main = textOf(model.name) || textOf(model.modelId) || "Model";
            mainStyle = MAIN_STYLE;
            const modelId = textOf(model.modelId);
            const providerId = textOf(model.providerId);
            const limit = info ? finite(info.contextLimit) : null;
            const parts = [];
            if (limit !== null && limit > 0) parts.push(compactTokens(limit) + " ctx");
            if (agent !== "") parts.push(agent + " agent");
            sub = parts.join(" · ");
            if (sub === "") {
                if (modelId !== "") sub = modelId;
                else if (providerId !== "") sub = providerId;
                else sub = "model";
            }
            const helpParts = [providerId + "/" + modelId];
            if (limit !== null && limit > 0) helpParts.push(fmtNumber(limit) + " token context");
            const outLimit = info ? finite(info.outputLimit) : null;
            if (outLimit !== null && outLimit > 0) helpParts.push(fmtNumber(outLimit) + " output");
            helpParts.push(agent !== "" ? "agent " + agent : "no agent selected");
            help = helpParts.join(" · ");
            const detailParts = [];
            const usage = statsForModel(statsRes, providerId, modelId);
            if (usage) {
                if (usage.steps > 0) detailParts.push(fmtNumber(usage.steps) + " steps");
                if (usage.input > 0) detailParts.push(compactTokens(usage.input) + " in");
                if (usage.output > 0) detailParts.push(compactTokens(usage.output) + " out");
                const cacheDenom = usage.input + usage.cacheRead;
                if (cacheDenom > 0 && usage.cacheRead > 0) {
                    detailParts.push(Math.round((usage.cacheRead / cacheDenom) * 100) + "% cache");
                }
                if (readSettings().showApiEstimate) {
                    const estimate = apiEstimateText(modelId, usage);
                    if (estimate !== "") detailParts.push(estimate);
                }
            } else {
                if (providerId !== "" || modelId !== "") {
                    detailParts.push(providerId !== "" && modelId !== "" ? providerId + "/" + modelId : providerId || modelId);
                }
                if (outLimit !== null && outLimit > 0) detailParts.push(fmtNumber(outLimit) + " output");
            }
            const loadedNames =
                Array.isArray(health.loadedNames) && health.loadedNames.length > 0
                    ? health.loadedNames
                    : Array.isArray(health.loadedModels)
                      ? health.loadedModels
                      : [];
            if (loadedNames.indexOf(modelId) >= 0) {
                detailParts.push("loaded on server");
            } else if (
                health.modelStatusKnown === true &&
                Array.isArray(health.modelNames) &&
                health.modelNames.indexOf(modelId) >= 0
            ) {
                detailParts.push("unloaded on server");
            }
            detail = detailParts.join(" · ");
        }
        return ui.col(tileProps("opencode-mission-control-model", false, null, help), [
            tileHeader("MODEL", badges),
            ui.text(main, mainStyle),
            ui.text(sub, SUB_STYLE),
            ui.text(detail, DETAIL_STYLE),
        ]);
    }

    function workspaceTile(view, dir, vcsRes, statusRes) {
        if (dir === "") {
            return ui.col(tileProps("opencode-mission-control-workspace", false, null, "No workspace folder is selected"), [
                tileHeader("WORKSPACE", []),
                ui.text("No workspace", MAIN_QUIET_STYLE),
                ui.text("No folder selected", SUB_STYLE),
            ]);
        }
        const name = basename(dir);
        const vcsData = resourceJson(vcsRes);
        const statusData = resourceJson(statusRes);
        const branchObj =
            isRecord(vcsData) && isRecord(vcsData.data) && isRecord(vcsData.data.branch) ? vcsData.data.branch : null;
        const branch = branchObj ? textOf(branchObj.current) : "";

        let entries = null;
        if (isRecord(statusData) && Array.isArray(statusData.data)) entries = statusData.data;
        else if (Array.isArray(statusData)) entries = statusData;

        let dirtyCount = null;
        let additions = 0;
        let deletions = 0;
        if (entries !== null) {
            dirtyCount = entries.length;
            for (let i = 0; i < entries.length; i += 1) {
                const item = entries[i];
                if (!isRecord(item)) continue;
                const add = finite(item.additions);
                const del = finite(item.deletions);
                if (add !== null && add > 0) additions += add;
                if (del !== null && del > 0) deletions += del;
            }
        }

        let sub = "";
        if (branch !== "") {
            if (dirtyCount === null) {
                if (statusRes && statusRes.status === "error") sub = branch + " · status unavailable";
                else sub = branch + " · checking changes…";
            } else if (dirtyCount === 0) {
                sub = branch + " · clean";
            } else {
                sub = branch + " · " + String(dirtyCount) + " changed";
            }
        } else if (vcsRes && vcsRes.status === "error") {
            sub =
                dirtyCount !== null && dirtyCount > 0
                    ? "not git · " + String(dirtyCount) + " changed"
                    : "Not a git repository";
        } else if (vcsData !== null) {
            if (branchObj !== null) {
                if (dirtyCount === null || dirtyCount === 0) sub = "detached HEAD";
                else sub = "detached HEAD · " + String(dirtyCount) + " changed";
            } else {
                sub =
                    dirtyCount !== null && dirtyCount > 0
                        ? "not git · " + String(dirtyCount) + " changed"
                        : "Not a git repository";
            }
        } else {
            sub = "Reading git state…";
        }

        const helpParts = [dir];
        if (branch !== "") helpParts.push("branch " + branch);
        const defaultBranch = branchObj ? textOf(branchObj.default) : "";
        if (defaultBranch !== "" && defaultBranch !== branch) helpParts.push("default " + defaultBranch);
        if (dirtyCount !== null) {
            if (dirtyCount === 0) {
                helpParts.push("working tree clean");
            } else {
                let diff = String(dirtyCount) + " " + plural(dirtyCount, "file", "files") + " changed";
                if (additions > 0 || deletions > 0) {
                    diff += " (+" + String(additions) + " -" + String(deletions) + ")";
                }
                helpParts.push(diff);
            }
        }
        helpParts.push("click to copy path");
        const help = helpParts.join(" · ");

        const onPress = view.Handler(() => {
            System.CopyText(dir);
            Toast.Info("Copied workspace path", dir);
        });

        const detailParts = [dir];
        if (additions > 0 || deletions > 0) detailParts.push("+" + String(additions) + " −" + String(deletions));
        if (defaultBranch !== "" && defaultBranch !== branch) detailParts.push("default " + defaultBranch);
        const detail = detailParts.join(" · ");

        return ui.col(tileProps("opencode-mission-control-workspace", true, onPress, help), [
            tileHeader("WORKSPACE", []),
            ui.text(name !== "" ? name : dir, MAIN_STYLE),
            ui.text(sub, SUB_STYLE),
            ui.text(detail, DETAIL_STYLE),
        ]);
    }

    function activityTile(view, statsRes, now, offsetSeconds) {
        const payload = resourceJson(statsRes);
        const data = isRecord(payload) && isRecord(payload.data) ? payload.data : null;
        const loaded = isRecord(data);
        const statsLoading = !loaded && (!statsRes || statsRes.status !== "error");

        const todayNum = localDayNumber(now, offsetSeconds);
        const stepsByDay = {};
        if (loaded && Array.isArray(data.activity)) {
            for (let i = 0; i < data.activity.length; i += 1) {
                const item = data.activity[i];
                if (!isRecord(item)) continue;
                const key = textOf(item.date).slice(0, 10);
                if (key.length !== 10) continue;
                const stepValue = finite(item.steps);
                if (stepValue === null) continue;
                const prev = finite(stepsByDay[key]);
                stepsByDay[key] = (prev !== null ? prev : 0) + Math.max(0, stepValue);
            }
        }

        const days = [];
        let maxSteps = 0;
        let weekSteps = 0;
        for (let i = WEEK_DAYS - 1; i >= 0; i -= 1) {
            const dayNum = todayNum - i;
            const key = dayKey(dayNum);
            const value = finite(stepsByDay[key]);
            const count = value !== null ? value : 0;
            if (count > maxSteps) maxSteps = count;
            weekSteps += count;
            days.push({ dayNum: dayNum, key: key, steps: count, age: i });
        }
        const todaySteps = days[days.length - 1].steps;

        const bars = [];
        if (loaded) {
            for (let i = 0; i < days.length; i += 1) {
                const day = days[i];
                const isToday = i === days.length - 1;
                const h =
                    day.steps > 0
                        ? Math.max(3, Math.round((day.steps / Math.max(1, maxSteps)) * BAR_MAX_HEIGHT))
                        : 2;
                const noon = dayNoonMs(day.dayNum, offsetSeconds);
                const dateLabel = fmtDate(noon, "monthDay");
                let rel = null;
                try {
                    rel = I18n.RelativeDay(-day.age);
                } catch (err) {
                    rel = null;
                }
                let label = dateLabel !== "" ? dateLabel : day.key;
                if (rel && rel !== "") label += " (" + rel + ")";
                const tip =
                    label + " — " + fmtNumber(day.steps) + " " + plural(day.steps, "step", "steps");
                bars.push(
                    ui.box(
                        merge(BAR_STYLE, {
                            key: "opencode-mission-control-bar-" + day.key,
                            h: h,
                            opacity: isToday ? 1 : 0.4,
                            help: tip,
                        })
                    )
                );
            }
        } else {
            for (let i = 0; i < WEEK_DAYS; i += 1) {
                const dayNum = todayNum - (WEEK_DAYS - 1 - i);
                bars.push(
                    ui.box({
                        key: "opencode-mission-control-bar-" + dayKey(dayNum),
                        grow: 1,
                        minW: 3,
                        h: 2,
                        radius: 2,
                        fill: "surface-4",
                        help: statsLoading ? "Loading activity…" : "Activity unavailable",
                    })
                );
            }
        }

        const badges = [];
        const streakValue = loaded ? finite(data.streak) : null;
        if (streakValue !== null && streakValue > 0) {
            badges.push(
                ui.badge({
                    key: "opencode-mission-control-streak",
                    text: String(Math.round(streakValue)) + "d streak",
                    variant: "subtle",
                })
            );
        }

        let main = "—";
        let mainStyle = MAIN_QUIET_STYLE;
        let sub = statsLoading ? "Loading activity…" : "Activity unavailable";
        let detail2 = "";
        let detail3 = "";
        let help = statsLoading ? "Reading recorded activity" : "Activity stats could not be loaded";
        if (loaded) {
            main = fmtNumber(todaySteps) + " today";
            mainStyle = MAIN_STYLE;
            const compactWeek = fmtNumber(weekSteps, { notation: "compact", maxFraction: 1 }) || compactTokens(weekSteps);
            sub = compactWeek + " " + plural(weekSteps, "step", "steps") + " · 7d";
            const helpParts = [];
            const sessions = finite(data.sessions);
            const prompts = finite(data.prompts);
            const activeDays = finite(data.activeDays);
            const totalSteps = finite(data.steps);
            const cost = finite(data.cost);
            if (sessions !== null) {
                helpParts.push(fmtNumber(sessions) + " " + plural(sessions, "session", "sessions"));
            }
            if (prompts !== null) {
                helpParts.push(fmtNumber(prompts) + " " + plural(prompts, "prompt", "prompts"));
            }
            if (activeDays !== null) {
                helpParts.push(fmtNumber(activeDays) + " active " + plural(activeDays, "day", "days"));
            }
            if (streakValue !== null) {
                helpParts.push(fmtNumber(streakValue) + " day streak");
            }
            if (totalSteps !== null) {
                helpParts.push(fmtNumber(totalSteps) + " steps total");
            }
            if (cost !== null && cost > 0) {
                helpParts.push("$" + cost.toFixed(2) + " recorded");
            }
            let totalEstimate = 0;
            if (readSettings().showApiEstimate && Array.isArray(data.models)) {
                for (const entry of data.models) {
                    if (!isRecord(entry) || !isRecord(entry.model) || !isRecord(entry.tokens)) continue;
                    const cost = apiEquivalentCost(textOf(entry.model.id), {
                        input: finite(entry.tokens.input),
                        output: finite(entry.tokens.output),
                        reasoning: finite(entry.tokens.reasoning),
                        cacheRead: isRecord(entry.tokens.cache) ? finite(entry.tokens.cache.read) : null,
                        cacheWrite: isRecord(entry.tokens.cache) ? finite(entry.tokens.cache.write) : null,
                    });
                    if (cost !== null && cost > 0) totalEstimate += cost;
                }
            }
            if (totalEstimate > 0) {
                helpParts.push("≈" + fmtMoney(totalEstimate) + " API-equiv. total (hypothetical)");
            }
            helpParts.push(fmtNumber(weekSteps) + " steps in the last 7 days");
            help = "Recorded activity: " + helpParts.join(" · ");
            const tokens = isRecord(data.tokens) ? data.tokens : null;
            if (tokens) {
                const tokenParts = [];
                const input = finite(tokens.input);
                const output = finite(tokens.output);
                const reasoning = finite(tokens.reasoning);
                if (input !== null && input > 0) tokenParts.push(compactTokens(input) + " in");
                if (output !== null && output > 0) tokenParts.push(compactTokens(output) + " out");
                if (reasoning !== null && reasoning > 0) tokenParts.push(compactTokens(reasoning) + " reasoning");
                if (isRecord(tokens.cache)) {
                    const read = finite(tokens.cache.read);
                    if (read !== null && read > 0) {
                        let hit = compactTokens(read) + " cache";
                        if (input !== null && input + read > 0) {
                            hit += " · " + Math.round((read / (input + read)) * 100) + "%";
                        }
                        tokenParts.push(hit);
                    }
                }
                if (tokenParts.length > 0) detail2 = tokenParts.join(" · ");
            }
            if (Array.isArray(data.models)) {
                const byModel = {};
                for (let i = 0; i < data.models.length; i += 1) {
                    const entry = data.models[i];
                    if (!isRecord(entry) || !isRecord(entry.model)) continue;
                    const key = textOf(entry.model.providerID) + "/" + textOf(entry.model.id);
                    if (key === "/") continue;
                    const bucket = byModel[key] || (byModel[key] = { steps: 0, input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 });
                    bucket.steps += Math.max(0, finite(entry.steps) || 0);
                    if (isRecord(entry.tokens)) {
                        bucket.input += Math.max(0, finite(entry.tokens.input) || 0);
                        bucket.output += Math.max(0, finite(entry.tokens.output) || 0);
                        bucket.reasoning += Math.max(0, finite(entry.tokens.reasoning) || 0);
                        if (isRecord(entry.tokens.cache)) {
                            bucket.cacheRead += Math.max(0, finite(entry.tokens.cache.read) || 0);
                            bucket.cacheWrite += Math.max(0, finite(entry.tokens.cache.write) || 0);
                        }
                    }
                }
                let topKey = "";
                let top = null;
                for (const key in byModel) {
                    if (!top || byModel[key].steps > top.steps) {
                        top = byModel[key];
                        topKey = key;
                    }
                }
                if (top && top.steps > 0) {
                    const topParts = ["Top · " + topKey, fmtNumber(top.steps) + " steps"];
                    if (top.input > 0) topParts.push(compactTokens(top.input) + " in");
                    if (top.output > 0) topParts.push(compactTokens(top.output) + " out");
                    if (top.cacheRead > 0) topParts.push(compactTokens(top.cacheRead) + " cache");
                    const topId = topKey.indexOf("/") >= 0 ? topKey.slice(topKey.indexOf("/") + 1) : topKey;
                    if (readSettings().showApiEstimate) {
                        const topEstimate = apiEstimateText(topId, top);
                        if (topEstimate !== "") topParts.push(topEstimate);
                    }
                    detail3 = topParts.join(" · ");
                }
            }
        }

        const children = [
            tileHeader("ACTIVITY", badges),
            ui.text(main, mainStyle),
            ui.text(sub, SUB_STYLE),
            ui.row(BARS_STYLE, bars),
        ];
        if (detail2) children.push(ui.text(detail2, DETAIL_STYLE));
        if (detail3) children.push(ui.text(detail3, DETAIL_STYLE));
        return ui.col(tileProps("opencode-mission-control-activity", false, null, help), children);
    }

    // ---- Slot render ----------------------------------------------------------

    // Task lists (todowrite) for the session bar's Tasks box: the main
    // session's checklist plus each running subagent's. Cached and refreshed
    // at most every 4s.
    const sessionTodosCache = new Map();
    const sessionTodosPending = new Set();

    function parseSessionTasks(messages) {
        const ordered = (Array.isArray(messages) ? messages.slice() : []).sort((a, b) => {
            const ta = isRecord(a) && isRecord(a.time) ? finite(a.time.created) || 0 : 0;
            const tb = isRecord(b) && isRecord(b.time) ? finite(b.time.created) || 0 : 0;
            return ta - tb;
        });
        const order = [];
        const latest = new Map();
        const subagents = [];
        const seenSubagents = new Set();
        const toolEvents = [];
        let lastText = '';
        let firstUserText = '';
        let firstMessageText = '';
        for (const message of ordered) {
            const parts = isRecord(message) ? (Array.isArray(message.parts) ? message.parts : (Array.isArray(message.content) ? message.content : [])) : [];
            let messageText = '';
            for (const part of parts) {
                if (!isRecord(part)) continue;
                if (textOf(part.type) === 'text') {
                    const text = textOf(part.text) || (isRecord(part.state) ? textOf(part.state.text) : '');
                    if (text.trim() !== '') { lastText = snippetText(text, 80); messageText += (messageText ? '\n' : '') + text; }
                    continue;
                }
                if (textOf(part.type) !== 'tool') continue;
                const state = isRecord(part.state) ? part.state : part;
                const name = textOf(part.name) || textOf(part.tool);
                const input = isRecord(state.input) ? state.input : {};
                let rawLabel = textOf(input.description) || textOf(input.prompt) || textOf(input.command) || textOf(input.filePath) || textOf(input.pattern) || textOf(input.query) || textOf(input.path);
                const fp = textOf(input.filePath) || textOf(input.path);
                if (fp && rawLabel === fp) rawLabel = fp.split(/[\\/]/).pop() || fp;
                const label = snippetText(rawLabel, 40);
                let inputText = '';
                try { inputText = JSON.stringify(state.input || {}); } catch (err) { inputText = ''; }
                toolEvents.push({ name, status: textOf(state.status), label, inputText });
                if (name === 'todowrite') {
                    const input = parseMaybeJson(state.input);
                    const output = parseMaybeJson(state.output);
                    const list = (isRecord(state.metadata) && Array.isArray(state.metadata.todos) && state.metadata.todos)
                        || (isRecord(input) && Array.isArray(input.todos) ? input.todos : null)
                        || (isRecord(output) && Array.isArray(output.todos) ? output.todos : null)
                        || (isRecord(part.metadata) && Array.isArray(part.metadata.todos) ? part.metadata.todos : null)
                        || (isRecord(part.output) && Array.isArray(part.output.todos) ? part.output.todos : null);
                    if (!Array.isArray(list)) continue;
                    for (const t of list) {
                        if (!isRecord(t) || typeof t.content !== 'string') continue;
                        if (!latest.has(t.content)) order.push(t.content);
                        latest.set(t.content, { content: t.content, status: textOf(t.status) || 'pending' });
                    }
                } else if ((name === 'task' || name === 'agent') && textOf(state.status) === 'running') {
                    const input = isRecord(state.input) ? state.input : {};
                    const type = textOf(input.subagent_type) || name;
                    const description = snippetText(textOf(input.description) || textOf(input.prompt), 48);
                    const key = type + '\n' + description;
                    if (!seenSubagents.has(key)) {
                        seenSubagents.add(key);
                        subagents.push({ type, description });
                    }
                }
            }
            if (firstUserText === '' && textOf(message.role) === 'user') firstUserText = messageText;
            if (firstMessageText === '' && messageText !== '') firstMessageText = messageText;
        }
        const activeTools = [];
        const seenTools = new Set();
        for (const ev of toolEvents) {
            if (ev.status === 'running' && ev.name !== '') {
                const key = ev.name + '\n' + ev.label;
                if (!seenTools.has(key)) { seenTools.add(key); activeTools.push({ name: ev.name, label: ev.label }); }
            }
        }
        const steps = [];
        for (const ev of toolEvents) {
            if (ev.name === '') continue;
            const prev = steps[steps.length - 1];
            if (!prev || prev.name !== ev.name || prev.label !== ev.label || prev.status !== ev.status) steps.push({ name: ev.name, label: ev.label, status: ev.status });
        }
        const planned = assignPlannedStatuses(parsePlannedInstructions(firstUserText || firstMessageText), toolEvents);
        return { todos: order.map((key) => latest.get(key)), subagents: subagents.slice(-3), activeTools: activeTools.slice(-2), steps, planned, lastText };
    }

    // Subagents have no todowrite tool, so their planned checklist comes from
    // the numbered instruction list in their first user message. Progress is
    // tracked from tool history: a step is completed when a matching tool
    // completes, the next one is in progress while a tool is running.
    function parsePlannedInstructions(text) {
        const items = [];
        for (const rawLine of String(text || '').split(/\n+/)) {
            const m = rawLine.match(/^\s*(?:\(?\d+\)?[\.)])\s+(.+)$/);
            if (!m) continue;
            const num = parseInt(rawLine.match(/\d+/)[0], 10);
            if (items.length > 0 && num !== items.length + 1) continue;
            if (items.length === 0 && num !== 1) continue;
            const body = m[1].trim();
            const quoted = body.match(/^"([^"]+)"\s*(?:—|-)?\s*(.*)$/) || body.match(/^'([^']+)'\s*(?:—|-)?\s*(.*)$/);
            const title = (quoted ? quoted[1] : body.split(/\s+—\s+|\s+-\s+/)[0]).trim().replace(/[.。]+$/, '');
            if (title.length < 3) continue;
            items.push({ title, detail: quoted && quoted[2] ? quoted[2] : body });
        }
        return items.length >= 2 ? items : [];
    }

    const PLANNED_COMMON = new Set(['users', 'desktop', 'software', 'oledscreensaver', 'config', 'opencode', 'plugins', 'mission', 'control', 'inspector', 'init', 'json', 'txt', 'cmd', 'the', 'and', 'for', 'with', 'this', 'that', 'from', 'into', 'each', 'step', 'steps', 'task', 'tasks', 'work', 'then', 'after', 'before', 'using', 'use', 'all', 'any']);
    function plannedTokens(text) {
        const out = new Set();
        for (const tok of String(text).toLowerCase().match(/[a-z0-9][a-z0-9._-]{2,}/g) || []) {
            if (tok.indexOf('.') >= 0 || (tok.length >= 5 && !PLANNED_COMMON.has(tok))) out.add(tok);
        }
        return out;
    }
    function plannedScore(item, ev) {
        const a = plannedTokens(item.title + ' ' + item.detail);
        const b = plannedTokens(ev.name + ' ' + ev.label + ' ' + ev.inputText);
        let score = 0;
        for (const t of a) if (b.has(t)) score += t.indexOf('.') >= 0 ? 3 : 1;
        return score;
    }
    function assignPlannedStatuses(planned, toolEvents) {
        if (planned.length === 0) return [];
        const statuses = planned.map(() => 'pending');
        let pointer = 0;
        for (const ev of toolEvents) {
            if (ev.name === '' || ev.name === 'todowrite' || ev.name === 'task' || ev.name === 'agent') continue;
            if (ev.status === 'running') { if (pointer < planned.length) statuses[pointer] = 'in_progress'; break; }
            if (ev.status !== 'completed') continue;
            let matched = -1;
            for (let i = pointer; i < planned.length; i++) { if (plannedScore(planned[i], ev) >= 2) { matched = i; break; } }
            if (matched >= 0) { for (let i = pointer; i <= matched; i++) statuses[i] = 'completed'; pointer = matched + 1; }
            else if (pointer < planned.length) { statuses[pointer] = 'completed'; pointer++; }
        }
        return planned.map((item, i) => ({ content: item.title, status: statuses[i] }));
    }
    function snippetText(text, max) {
        const clean = text.replace(/\s+/g, " ").trim();
        return clean.length <= max ? clean : clean.slice(0, Math.max(1, max - 3)) + "...";
    }

    function parseMaybeJson(value) {
        if (typeof value === "string") {
            try {
                return JSON.parse(value);
            } catch (err) {
                return null;
            }
        }
        return value;
    }

    // Content signature of a cached session-task entry. Two fetches with the
    // same signature must not trigger a redraw: the bar only rebuilds when
    // what it shows actually changed.
    function todosContentSig(entry) {
        if (!isRecord(entry)) return "";
        try {
            return JSON.stringify([
                entry.todos || [],
                entry.subagents || [],
                entry.activeTools || [],
                entry.steps || [],
                entry.planned || [],
                entry.lastText || "",
            ]);
        } catch (err) {
            return String(entry.fetchedAt || 0);
        }
    }

    function sessionTodos(sessionId) {
        if (!sessionId || typeof Server.RequestAsync !== "function") return { todos: [], subagents: [], activeTools: [], steps: [], planned: [], lastText: "" };
        const entry = sessionTodosCache.get(sessionId);
        if ((!entry || Date.now() - entry.fetchedAt > 4000) && !sessionTodosPending.has(sessionId)) {
            sessionTodosPending.add(sessionId);
            task.spawn(async () => {
                try {
                    const res = await Server.RequestAsync("GET", "/api/session/" + Server.EncodeUri(sessionId) + "/message");
                    const list = res && res.ok
                        ? (Array.isArray(res.json) ? res.json : (Array.isArray(res.json && res.json.data) ? res.json.data : null))
                        : null;
                    if (list) {
                        const parsed = parseSessionTasks(list);
                        const previous = sessionTodosCache.get(sessionId);
                        const next = {
                            todos: parsed.todos,
                            subagents: parsed.subagents,
                            activeTools: parsed.activeTools,
                            steps: parsed.steps,
                            planned: parsed.planned,
                            lastText: parsed.lastText,
                            fetchedAt: Date.now(),
                        };
                        next.sig = todosContentSig(next);
                        // Map preserves insertion order: evict the oldest
                        // entries once the cache would exceed its cap.
                        while (sessionTodosCache.size >= SESSION_TODOS_CACHE_MAX) {
                            const oldest = sessionTodosCache.keys().next().value;
                            if (oldest === undefined) break;
                            sessionTodosCache.delete(oldest);
                        }
                        sessionTodosCache.set(sessionId, next);
                        // Fire only on a real content change. An identical
                        // refetch used to fire the global changed signal
                        // every 4s per session, redrawing the whole window
                        // and rebuilding the bar even though nothing moved.
                        if (!previous || previous.sig !== next.sig) changed.Fire();
                    }
                } catch (err) {
                    // keep the previous cache; the next render retries
                } finally {
                    sessionTodosPending.delete(sessionId);
                }
            });
        }
        return entry
            ? { todos: entry.todos, subagents: entry.subagents, activeTools: entry.activeTools || [], steps: entry.steps || [], planned: entry.planned || [], lastText: entry.lastText || "" }
            : { todos: [], subagents: [], activeTools: [], steps: [], planned: [], lastText: "" };
    }

    // The session bar is two independent memos. The Tasks box rebuilds only
    // when task content, subagent versions, or its expanded/selected state
    // change; the status panel rebuilds only when the text it displays
    // changes. Keying the whole bar on the raw health.key rebuilt the Tasks
    // box on every poll, because uptimeSeconds, live tok/s and GPU jitter
    // change health.key even when nothing the user reads has moved — that
    // rebuild is what made the session tab flicker and reset.
    // Child session ids of the visible session (its running subagents).
    function childSessionIds(sessionId) {
        const ids = [];
        if (sessionId === "") return ids;
        try {
            const all = typeof Sessions.List === "function" ? Sessions.List() : [];
            if (Array.isArray(all)) {
                for (const child of all) {
                    if (child && child.parentId === sessionId && typeof child.id === "string" && child.id !== "") {
                        ids.push(child.id);
                    }
                }
            }
        } catch (err) { /* session list unavailable */ }
        return ids;
    }

    function tasksBoxVersion(props, sessionId) {
        // Only the visible session and its children can affect this box;
        // serializing every cached session made each version key O(cache)
        // and rebuilt the memo on unrelated sessions' changes.
        const relevant = sessionId === "" ? [] : [sessionId].concat(childSessionIds(sessionId));
        const todoParts = [];
        for (const sid of relevant) {
            const entry = sessionTodosCache.get(sid);
            todoParts.push(sid + "=" + (isRecord(entry) && typeof entry.sig === "string" ? entry.sig : ""));
        }
        const childParts = [];
        try {
            const all = typeof Sessions.List === "function" ? Sessions.List() : [];
            if (sessionId !== "" && Array.isArray(all)) {
                for (const child of all) {
                    if (child && child.parentId === sessionId) {
                        childParts.push(textOf(child.id) + "=" + (typeof child.version === "number" ? String(child.version) : ""));
                    }
                }
            }
        } catch (err) { /* session list unavailable */ }
        return [
            "mc-tasks-v1",
            String(tasksStore.Version()),
            localeId(),
            themeId(),
            textOf(props && props.sessionId),
            sessionId,
            todoParts.join(";"),
            childParts.join(";"),
        ].join("|");
    }

    function statusPanelVersion(props, sessionId) {
        // Exactly the fields the status panel renders — the hover tooltip
        // (help) included, so the panel is never stale. Health data that
        // reaches none of them must not invalidate the memo.
        let h = { label: "", sub: "", activity: "", perf: "", memory: "", memoryNearLimit: false, dot: "", quiet: false, help: "" };
        try {
            const settings = readSettings();
            const endpoint = parseServerUrl(settings.url);
            h = healthPresentation(health, endpoint);
        } catch (err) { /* fall back to an empty presentation */ }
        return [
            "mc-status-v1",
            String(serverStore.Version()),
            localeId(),
            themeId(),
            textOf(props && props.sessionId),
            sessionId,
            h.label || "",
            h.sub || "",
            h.activity || "",
            h.perf || "",
            h.warnings || "",
            h.history || "",
            h.memory || "",
            h.memoryNearLimit ? "near-limit" : "",
            h.dot || "",
            h.quiet ? "quiet" : "loud",
            h.help || "",
        ].join("|");
    }

    // Kick off stale task refetches without rebuilding anything. Memoized
    // builders only run when their version changes, so without this the
    // 4s task cache would never refresh while health polls keep the bar
    // otherwise unchanged.
    function kickTaskRefresh(sessionId) {
        if (!sessionId) return;
        try {
            sessionTodos(sessionId);
            // Child messages are only rendered when the box is expanded;
            // fetching every child while collapsed wasted local API calls.
            if (!(isRecord(tasksStore.Get()) && tasksStore.Get().expanded === true)) return;
            for (const childId of childSessionIds(sessionId)) {
                sessionTodos(childId);
            }
        } catch (err) { /* task refresh is best-effort */ }
    }

    // Compact status bar for active sessions: a task checklist on the left
    // (main session only), server state on the right, plus settings/refresh
    // actions. The full dashboard stays on the draft route.
    function renderSessionBar(view, props) {
        let sessionId = props && typeof props.sessionId === "string" ? props.sessionId : "";
        if (sessionId === "" && typeof Sessions.Routed === "function") {
            try {
                const routed = Sessions.Routed();
                if (routed && typeof routed.id === "string") sessionId = routed.id;
            } catch (err) { /* no routed session */ }
        }
        kickTaskRefresh(sessionId);
        return ui.row({ w: "full", gap: 8, align: "stretch" }, [
            view.Memo("opencode-mission-control-tasks-box", tasksBoxVersion(props, sessionId), () => buildTasksBox(view, props, sessionId)),
            view.Memo("opencode-mission-control-status-panel", statusPanelVersion(props, sessionId), () => buildStatusPanel(view, props, sessionId)),
        ]);
    }

    function buildStatusPanel(view, props, sessionId) {
        const settings = readSettings();
        const endpoint = parseServerUrl(settings.url);
        const h = healthPresentation(health, endpoint);
        const onPress = view.Handler(() => {
            if (health.state === "invalid") openSettingsDialog();
            else requestHealth();
        });
        const right = [];
        right.push(
            ui.iconButton({
                key: "opencode-mission-control-settings",
                icon: "settings-gear",
                label: "Mission Control settings",
                help: "Change server URL, API key, env file, or update interval",
                variant: "ghost",
                size: "small",
                onPress: view.Handler(() => {
                    openSettingsDialog();
                }),
            })
        );
        right.push(
            ui.iconButton({
                key: "opencode-mission-control-refresh",
                icon: "refresh",
                label: "Refresh Mission Control",
                help: "Refresh server status, workspace state and activity",
                variant: "ghost",
                size: "small",
                onPress: view.Handler(() => {
                    refreshAll();
                }),
            })
        );
        // Two rows: status + actions on top, activity below (wrapping rather
        // than truncating, so long live lines stay readable). Every sibling
        // carries a stable key so the host updates nodes in place across
        // redraws instead of recreating them (recreation is what flickered).
        const topRow = [
            ui.box(merge(DOT_STYLE, { fill: h.dot, key: "opencode-mission-control-status-dot" })),
            ui.text(h.label, h.quiet ? SESSION_QUIET_STYLE : SESSION_MAIN_STYLE, { key: "opencode-mission-control-status-label" }),
            ui.text(h.sub, merge(SUB_STYLE, { shrink: true, key: "opencode-mission-control-status-sub" })),
            ui.spacer({ key: "opencode-mission-control-status-spacer" }),
        ];
        for (const node of right) topRow.push(node);
        const rightChildren = [ui.row({ w: "full", align: "center", gap: 8, key: "opencode-mission-control-status-top" }, topRow)];
        if (h.activity) {
            rightChildren.push(
                ui.text(
                    h.activity,
                    merge(SUB_STYLE, { color: "text-muted", noWrap: false, truncate: false, wrap: true, key: "opencode-mission-control-status-activity" })
                )
            );
        }
        if (h.perf) {
            rightChildren.push(
                ui.text(
                    h.perf,
                    merge(SUB_STYLE, { color: "text-muted", noWrap: false, truncate: false, wrap: true, key: "opencode-mission-control-status-perf" })
                )
            );
        }
        if (h.history) {
            rightChildren.push(
                ui.text(
                    h.history,
                    merge(SUB_STYLE, { color: "text-muted", noWrap: false, truncate: false, wrap: true, key: "opencode-mission-control-status-history" })
                )
            );
        }
        if (h.memory) {
            rightChildren.push(
                ui.text(
                    h.memory,
                    merge(SUB_STYLE, {
                        color: h.memoryNearLimit ? "status-warning" : "text-muted",
                        noWrap: false,
                        truncate: false,
                        wrap: true,
                        key: "opencode-mission-control-status-memory",
                    })
                )
            );
        }
        if (h.warnings) {
            rightChildren.push(
                ui.text(
                    "⚠ " + h.warnings,
                    merge(SUB_STYLE, { color: "status-warning", noWrap: false, truncate: false, wrap: true, key: "opencode-mission-control-status-warnings" })
                )
            );
        }
        const propsOut = {
            key: "opencode-mission-control-session",
            grow: 1,
            gap: 4,
            pad: 8,
            fill: "surface-1",
            border: "border-weak",
            radius: 10,
            hover: "surface-2",
            press: "surface-3",
            cursor: "pointer",
            role: "button",
            help: h.help,
            onPress: onPress,
        };
        return ui.col(propsOut, rightChildren);
    }

    function buildTasksBox(view, props, sessionId) {
        // Left column: the main session's task checklist (✓ done, ● current,
        // ○ pending) plus its running subagents, capped so the bar stays
        // compact.
        const tasksExpanded = isRecord(tasksStore.Get()) && tasksStore.Get().expanded === true;
        const sessionData = sessionTodos(sessionId);
        const todos = sessionData.todos.length > 0 ? sessionData.todos : (sessionData.planned || []);
        // Running subagents: prefer the session list (parentId link, the
        // reliable source), fall back to running task calls in the messages.
        const liveSubagents = [];
        try {
            const all = typeof Sessions.List === "function" ? Sessions.List() : [];
            if (sessionId !== "" && Array.isArray(all)) {
                for (const child of all) {
                    if (child && child.parentId === sessionId && (child.busy === true || child.status === "busy")) {
                        const type = textOf(child.agent) || "subagent";
                        const description = snippetText(textOf(child.title), 48);
                        if (!liveSubagents.some((s) => s.sessionId === child.id)) {
                            liveSubagents.push({
                                type, description, sessionId: child.id, usage: child.usage, cost: child.cost,
                                model: [textOf(child.providerId), textOf(child.modelId)].filter(Boolean).join("/"),
                                variant: textOf(child.variant),
                            });
                        }
                    }
                }
            }
        } catch (err) { /* session list unavailable */ }
        const subagents = liveSubagents.length > 0 ? liveSubagents : sessionData.subagents;
        const taskDone = todos.filter((t) => t.status === "completed").length;
        // Image-2 style checklist rows: filled circle check for done,
        // filled dot for current, empty ring for pending.
        function checklistRow(status, text, key) {
            const done = status === 'completed';
            const active = status === 'in_progress' || status === 'running';
            const icon = done
                ? ui.col({ key: key + "-icon", w: 16, h: 16, radius: 8, fill: 'status-success', align: 'center', center: true }, [
                    ui.text('✓', { key: key + "-icon-glyph", size: 10, weight: 'bold', color: 'bg-base', noWrap: true }),
                ])
                : ui.text(status === 'error' ? '✕' : active ? '●' : '○', {
                    key: key + "-icon",
                    size: 12,
                    color: status === 'error' ? 'status-danger' : active ? 'status-info' : 'text-weaker',
                    noWrap: true,
                });
            return ui.row(
                {
                    key: key,
                    w: 'full', gap: 8, align: 'center',
                    px: active ? 6 : 2, py: active ? 4 : 2, radius: 5,
                    fill: active ? 'accent-subtle' : undefined,
                },
                [
                    icon,
                    ui.text(text, {
                        key: key + "-label",
                        size: 12,
                        weight: active ? 'medium' : 'regular',
                        color: done ? 'text-weaker' : 'text-base',
                        truncate: true,
                    }),
                ]
            );
        }
        const taskRows = todos.slice(0, 8).map((t, i) => checklistRow(t.status, t.content, "opencode-mission-control-task-" + i));
        if (todos.length > 8) {
            taskRows.push(ui.text('+' + (todos.length - 8) + ' more', { key: "opencode-mission-control-task-more", size: 10, color: 'text-faint', noWrap: true }));
        }
        const selectedSubagent = isRecord(tasksStore.Get()) && typeof tasksStore.Get().selected === 'string' ? tasksStore.Get().selected : '';
        // Collapsed shows only the one-line summary, so do not fetch child
        // messages to build rows that will be discarded.
        const subagentRows = tasksExpanded ? subagents.map((sub, idx) => {
            const detailed = selectedSubagent ? sub.sessionId === selectedSubagent : idx === 0;
            const subKey = typeof sub.sessionId === 'string' && sub.sessionId !== '' ? sub.sessionId : 'idx-' + idx;
            const headerKey = 'opencode-mission-control-subagent-' + subKey;
            const header = ui.row(
                {
                    key: headerKey,
                    w: 'full', gap: 7, align: 'center', cursor: 'pointer',
                    onPress: view.Handler(() => {
                        if (typeof sub.sessionId === 'string' && sub.sessionId !== '') {
                            const current = isRecord(tasksStore.Get()) ? tasksStore.Get() : {};
                            tasksStore.Set({ expanded: current.expanded === true, selected: sub.sessionId });
                            changed.Fire();
                        }
                    }),
                },
                [
                    ui.text('◐', { key: headerKey + '-glyph', size: 11, color: 'status-info', noWrap: true }),
                    ui.text(sub.type, { key: headerKey + '-type', size: 11, weight: 'semibold', color: 'text-base', noWrap: true }),
                    ui.text('— ' + sub.description, { key: headerKey + '-desc', size: 11, color: 'text-weak', truncate: true }),
                    ui.col({ key: headerKey + '-grow', grow: 1 }),
                    ui.icon(detailed ? 'chevron-down' : 'chevron-right', { key: headerKey + '-chevron', size: 12, color: 'text-muted' }),
                ]
            );
            const rows = [header];
            if (typeof sub.model === 'string' && sub.model !== '') {
                rows.push(ui.text(sub.model + (sub.variant ? ' · ' + sub.variant : ''), { key: 'opencode-mission-control-sub-model-' + subKey, size: 10, color: 'text-faint', truncate: true }));
            }
            if (typeof sub.sessionId !== 'string' || sub.sessionId === '') return ui.col({ w: 'full', gap: 4, key: 'opencode-mission-control-subagent-row-' + subKey }, rows);
            const childData = sessionTodos(sub.sessionId);
            const planned = childData.todos.length > 0 ? childData.todos : (childData.planned || []);
            const steps = childData.steps || [];
            if (!detailed) {
                // Compact: one status line (live tool, else step progress).
                if (childData.activeTools.length > 0) {
                    const tool = childData.activeTools[childData.activeTools.length - 1];
                    rows.push(ui.text('◐ ' + tool.name + (tool.label ? ' — ' + tool.label : ''), { key: 'opencode-mission-control-sub-tool-' + subKey, size: 10, color: 'status-info', truncate: true }));
                } else if (planned.length > 0) {
                    const doneCount = planned.filter((t) => t.status === 'completed').length;
                    rows.push(ui.text('Step ' + (doneCount + 1) + ' of ' + planned.length, { key: 'opencode-mission-control-sub-plan-' + subKey, size: 10, weight: 'semibold', color: 'text-muted', noWrap: true }));
                } else if (steps.length > 0) {
                    rows.push(ui.text(steps.filter((s) => s.status === 'completed').length + '/' + steps.length + ' steps', { key: 'opencode-mission-control-sub-steps-' + subKey, size: 10, weight: 'semibold', color: 'text-muted', noWrap: true }));
                } else if (childData.lastText) {
                    rows.push(ui.text('“' + childData.lastText + '”', { key: 'opencode-mission-control-sub-last-' + subKey, size: 10, color: 'text-weak', truncate: true }));
                }
                return ui.col({ w: 'full', gap: 4, key: 'opencode-mission-control-subagent-row-' + subKey }, rows);
            }
            if (planned.length > 0) {
                const doneCount = planned.filter((t) => t.status === 'completed').length;
                const current = planned.find((t) => t.status === 'in_progress') || planned.find((t) => t.status !== 'completed');
                rows.push(ui.text('Step ' + (doneCount + 1) + ' of ' + planned.length + (current ? ' · ' + current.content : ' · done'), { key: 'opencode-mission-control-sub-plan-' + subKey, size: 10, weight: 'semibold', color: 'text-muted', truncate: true }));
                planned.slice(0, 8).forEach((t, i) => rows.push(checklistRow(t.status, t.content, 'opencode-mission-control-subtask-' + subKey + '-' + i)));
                if (planned.length > 8) rows.push(ui.text('+' + (planned.length - 8) + ' more', { key: 'opencode-mission-control-subtask-more-' + subKey, size: 10, color: 'text-faint', noWrap: true }));
            } else if (steps.length > 0) {
                const doneCount = steps.filter((s) => s.status === 'completed').length;
                rows.push(ui.text(doneCount + '/' + steps.length + ' steps', { key: 'opencode-mission-control-sub-steps-' + subKey, size: 10, weight: 'semibold', color: 'text-muted', noWrap: true }));
                steps.slice(-8).forEach((step, i) => rows.push(checklistRow(step.status, step.name + (step.label ? ' — ' + step.label : ''), 'opencode-mission-control-substep-' + subKey + '-' + i)));
                if (steps.length > 8) rows.push(ui.text('+' + (steps.length - 8) + ' earlier', { key: 'opencode-mission-control-substeps-more-' + subKey, size: 10, color: 'text-faint', noWrap: true }));
            } else if (childData.lastText) {
                rows.push(ui.text('“' + childData.lastText + '”', { key: 'opencode-mission-control-sub-last-' + subKey, size: 11, color: 'text-weak', truncate: true }));
            }
            if (childData.activeTools.length > 0) {
                const tool = childData.activeTools[childData.activeTools.length - 1];
                rows.push(ui.text('◐ ' + tool.name + (tool.label ? ' — ' + tool.label : ''), { key: 'opencode-mission-control-sub-tool-' + subKey, size: 10, color: 'status-info', truncate: true }));
            }
            if (isRecord(sub.usage)) {
                const parts = [];
                if (finite(sub.usage.inputTokens) > 0) parts.push(compactTokens(sub.usage.inputTokens) + ' in');
                if (finite(sub.usage.outputTokens) > 0) parts.push(compactTokens(sub.usage.outputTokens) + ' out');
                if (finite(sub.cost) > 0) parts.push(fmtMoney(sub.cost));
                if (parts.length > 0) rows.push(ui.text(parts.join(' · '), { key: 'opencode-mission-control-sub-usage-' + subKey, size: 10, color: 'text-weak', truncate: true }));
            }
            return ui.col({ w: 'full', gap: 4, key: 'opencode-mission-control-subagent-row-' + subKey }, rows);
        }) : [];
        const leftBody = [];
        if (todos.length > 0) leftBody.push(...taskRows);
        else if (subagents.length === 0) leftBody.push(ui.text('No tasks yet', { key: "opencode-mission-control-tasks-empty", size: 11, color: 'text-weaker', noWrap: true }));
        leftBody.push(...subagentRows);
        // Tasks get their own box on the far left, beside the status bar.
        // Clicking its header expands it to show up to 8 planned-task rows
        // per checklist (or all of them when fewer are planned).
        const summaryParts = [];
        if (todos.length > 0) summaryParts.push(taskDone + "/" + todos.length + " tasks");
        if (subagents.length > 0) summaryParts.push(subagents.length + " subagent" + (subagents.length === 1 ? "" : "s") + " running");
        const collapsedBody = [
            ui.text(summaryParts.length > 0 ? summaryParts.join(" · ") : "No tasks yet", {
                key: "opencode-mission-control-tasks-summary",
                size: 11, color: "text-weaker", truncate: true,
            }),
        ];
        const tasksBox = ui.col(
            {
                key: "opencode-mission-control-tasks",
                w: 380,
                gap: 4,
                pad: 8,
                fill: "surface-1",
                border: "border-weak",
                radius: 10,
                shrink: true,
            },
            [
                ui.row(
                    {
                        key: "opencode-mission-control-tasks-header",
                        w: "full", gap: 6, align: "center",
                        cursor: "pointer",
                        onPress: view.Handler(() => {
                            const current = isRecord(tasksStore.Get()) ? tasksStore.Get() : {};
                            // Preserve the selected subagent: Set replaces the
                            // whole store value, so omitting it reset the
                            // detailed subagent back to the first one.
                            tasksStore.Set({
                                expanded: current.expanded !== true,
                                selected: typeof current.selected === "string" ? current.selected : "",
                            });
                            changed.Fire();
                        }),
                    },
                    [
                        ui.icon("checklist", { key: "opencode-mission-control-tasks-header-icon", size: 12, color: "text-muted" }),
                        ui.text("Tasks", { key: "opencode-mission-control-tasks-header-label", size: 11, weight: "semibold", color: "text-muted" }),
                        todos.length > 0
                            ? ui.badge({ key: "opencode-mission-control-tasks-header-badge", text: taskDone + "/" + todos.length, variant: taskDone === todos.length ? "success" : "accent" })
                            : null,
                        ui.col({ key: "opencode-mission-control-tasks-header-grow", grow: 1 }),
                        ui.icon(tasksExpanded ? "chevron-down" : "chevron-right", { key: "opencode-mission-control-tasks-header-chevron", size: 12, color: "text-muted" }),
                    ]
                ),
                ...(tasksExpanded ? leftBody : collapsedBody),
            ]
        );
        return tasksBox;
    }

    // composer.before draws the compact bar only in active sessions; the draft
    // route keeps the full dashboard below the composer instead. Fall back to
    // the current route when the host does not pass the draft flag.
    function renderSessionSlot(view, props) {
        let draft = props && typeof props.draft === "boolean" ? props.draft : null;
        if (draft === null) {
            try {
                draft = App.Route().kind === "draft";
            } catch (err) {
                draft = false;
            }
        }
        if (draft) return null;
        return renderSessionBar(view, props);
    }

    function renderDashboard(view, props) {
        const p = props || {};
        let route = null;
        try {
            route = App.Route();
        } catch (err) {
            route = null;
        }
        const dir = resolveDirectory(p, route);
        const serverKey = textOf(p.server);
        dashboardServerKey = serverKey;
        const model = currentModel();
        const agent = currentAgent();
        const info = modelInfoFor(model);
        const settings = readSettings();
        const endpoint = parseServerUrl(settings.url);

        let encodedDir = "";
        if (dir !== "") {
            try {
                encodedDir = textOf(Server.EncodeUri(dir));
            } catch (err) {
                encodedDir = "";
            }
        }
        const resVersion = String(tick.Version()) + ":" + dir;
        const vcsRes =
            dir !== "" && encodedDir !== ""
                ? safeResource("/api/vcs?location[directory]=" + encodedDir, resVersion, serverKey)
                : null;
        const statusRes =
            dir !== "" && encodedDir !== ""
                ? safeResource("/api/vcs/status?location[directory]=" + encodedDir, resVersion, serverKey)
                : null;
        const statsRes = safeResource(STATS_PATH, String(tick.Version()), serverKey);

        // Render last-good payloads while a refetch is in flight instead of
        // flashing "Loading activity…" / "Reading git state…" placeholders.
        // An errored resource is never masked with stale data, and a cached
        // payload never crosses host servers or directories.
        const statsPayload = resourceJson(statsRes);
        if (statsPayload) lastStatsPayload = { serverKey: serverKey, payload: statsPayload };
        const statsStale =
            !statsPayload &&
            lastStatsPayload &&
            lastStatsPayload.serverKey === serverKey &&
            (!statsRes || statsRes.status !== "error");
        const displayStatsRes = statsStale ? { status: "ready", json: lastStatsPayload.payload } : statsRes;
        const vcsPayload = resourceJson(vcsRes);
        const statusPayload = resourceJson(statusRes);
        if (dir !== "") {
            const prev =
                lastVcsCache && lastVcsCache.dir === dir && lastVcsCache.serverKey === serverKey
                    ? lastVcsCache
                    : null;
            if (vcsPayload || statusPayload) {
                lastVcsCache = {
                    dir: dir,
                    serverKey: serverKey,
                    vcs: vcsPayload || (prev ? prev.vcs : null),
                    status: statusPayload || (prev ? prev.status : null),
                };
            }
        }
        const vcsStale =
            !vcsPayload &&
            lastVcsCache &&
            lastVcsCache.dir === dir &&
            lastVcsCache.serverKey === serverKey &&
            !!lastVcsCache.vcs &&
            (!vcsRes || vcsRes.status !== "error");
        const displayVcsRes = vcsStale ? { status: "ready", json: lastVcsCache.vcs } : vcsRes;
        const statusStale =
            !statusPayload &&
            lastVcsCache &&
            lastVcsCache.dir === dir &&
            lastVcsCache.serverKey === serverKey &&
            !!lastVcsCache.status &&
            (!statusRes || statusRes.status !== "error");
        const displayStatusRes = statusStale ? { status: "ready", json: lastVcsCache.status } : statusRes;

        const modelKey = model
            ? textOf(model.providerId) +
              "/" +
              textOf(model.modelId) +
              "/" +
              textOf(model.name) +
              "/" +
              textOf(model.variant)
            : "";
        let infoKey = "";
        if (info) {
            const limit = finite(info.contextLimit);
            infoKey = limit !== null ? String(limit) : "";
        }

        const version = [
            "mc8",
            String(changed.Version()),
            String(tick.Version()),
            String(serverStore.Version()),
            String(resourceGeneration(vcsRes)),
            String(resourceGeneration(statusRes)),
            String(resourceGeneration(statsRes)),
            themeId(),
            localeId(),
            dir,
            serverKey,
            modelKey,
            infoKey,
            agent,
        ].join("|");

        return view.Memo("opencode-mission-control-dashboard", version, () => {
            try {
                return buildDashboardBody(view, dir, model, agent, info, endpoint, displayStatsRes, displayVcsRes, displayStatusRes);
            } catch (err) {
                // Never let a tile error blank the whole dashboard slot: show
                // the failure instead so it can be diagnosed in the app.
                return ui.col(ROOT, [
                    ui.text("Mission Control", TITLE_STYLE),
                    ui.text("Dashboard failed to render: " + messageOf(err), { size: 12, color: "status-danger", wrap: true }),
                ]);
            }
        });
    }

    function buildDashboardBody(view, dir, model, agent, info, endpoint, displayStatsRes, displayVcsRes, displayStatusRes) {
            const now = System.Now();
            let offsetSeconds = 0;
            try {
                offsetSeconds = finite(System.UtcOffset(now));
                if (offsetSeconds === null) offsetSeconds = 0;
            } catch (err) {
                offsetSeconds = 0;
            }
            const localDate = new Date(now + offsetSeconds * 1000);
            const hour = localDate.getUTCHours();
            const greeting = greetingForHour(hour);
            const clockText = fmtDate(now, "time");
            const greetingText = clockText !== "" ? greeting + " · " + clockText : greeting;

            const headerLeft = ui.row(HEADER_LEFT, [
                ui.row(ICON_CHIP, [ui.icon("window-analytics", { size: 14, color: "accent" })]),
                ui.text("Mission Control", TITLE_STYLE),
            ]);
            const headerRight = ui.row(HEADER_RIGHT, [
                ui.text(greetingText, GREETING_STYLE),
                ui.button({
                    key: "opencode-mission-control-stats-open",
                    text: "Stats",
                    variant: "ghost",
                    size: "small",
                    onPress: view.Handler(() => openStatsDialog()),
                }),
                ui.iconButton({
                    key: "opencode-mission-control-settings",
                    icon: "settings-gear",
                    label: "Mission Control settings",
                    help: "Change server URL, API key, env file, or update interval",
                    variant: "ghost",
                    size: "small",
                    onPress: view.Handler(() => {
                        openSettingsDialog();
                    }),
                }),
                ui.iconButton({
                    key: "opencode-mission-control-refresh",
                    icon: "refresh",
                    label: "Refresh Mission Control",
                    help: "Refresh server status, workspace state and activity",
                    variant: "ghost",
                    size: "small",
                    onPress: view.Handler(() => {
                        refreshAll();
                    }),
                }),
            ]);

            return ui.col(ROOT, [
                ui.row(HEADER, [headerLeft, headerRight]),
                ui.row(TILES, [
                    routerTile(view, endpoint),
                    modelTile(model, info, agent, displayStatsRes),
                    workspaceTile(view, dir, displayVcsRes, displayStatusRes),
                    activityTile(view, displayStatsRes, now, offsetSeconds),
                ]),
            ]);
    }

    // ---- Settings dialog ------------------------------------------------------

    function fieldGroup(label, control, hint, isError) {
        const children = [ui.text(label, FIELD_LABEL), control];
        if (hint) children.push(ui.text(hint, isError ? FIELD_ERROR : FIELD_HINT));
        return ui.col(FIELD_GROUP, children);
    }

    function renderSettingsDialog(view) {
        const version = [
            "mc-settings-v5",
            String(serverStore.Version()),
            String(dialogChanged.Version()),
            String(urlEditor.Version()),
            String(apiKeyEditor.Version()),
            String(envFileEditor.Version()),
            String(envKeyEditor.Version()),
            String(pollIntervalEditor.Version()),
            String(pollBackgroundIntervalEditor.Version()),
            String(gpuTempThresholdEditor.Version()),
            String(vramThresholdEditor.Version()),
            String(kvThresholdEditor.Version()),
            String(ramThresholdEditor.Version()),
            String(queueThresholdEditor.Version()),
            themeId(),
            localeId(),
        ].join("|");
        return view.Memo("opencode-mission-control-settings", version, () => {
            if (!featureDraft) syncFeatureDraft();
            function featureCheckbox(key, label, description) {
                // A switch beside a wrapping label/description column: the
                // checkbox control does not wrap long descriptions, so they
                // ran off the edge of the dialog.
                return ui.row(
                    { key: "opencode-mission-control-settings-toggle-" + key, w: "full", gap: 8, align: "start" },
                    [
                        ui.switch({
                            key: "opencode-mission-control-settings-toggle-" + key + "-switch",
                            shrink: false,
                            checked: featureDraft[key] === true,
                            onChange: view.Handler((event) => {
                                if (!featureDraft) featureDraft = {};
                                featureDraft[key] = !!(event && event.checked === true);
                                dialogChanged.Fire();
                            }),
                        }),
                        ui.col({ key: "opencode-mission-control-settings-toggle-" + key + "-text", grow: 1, minW: 0, gap: 2 }, [
                            ui.text(label, { key: "opencode-mission-control-settings-toggle-" + key + "-label", size: 12.5, weight: "semibold", color: "text-strong", wrap: true }),
                            ui.text(description, { key: "opencode-mission-control-settings-toggle-" + key + "-desc", size: 11.5, color: "text-weak", wrap: true }),
                        ]),
                    ]
                );
            }
            const err = serverUrlError(urlEditor.Text());
            // Mirrors saveSettings: with an env file the env-key name is
            // validated; without one the raw API key is. Both must be
            // visible here and block Save, not fail silently on save.
            const keyErr =
                envFileEditor.Text().trim() !== ""
                    ? envKeyError(envKeyEditor.Text())
                    : apiKeyError(apiKeyEditor.Text().trim());
            const pollIntervalErr = intervalError(pollIntervalEditor.Text(), MIN_POLL_INTERVAL_SECONDS, MAX_POLL_INTERVAL_SECONDS);
            const pollBackgroundIntervalErr = intervalError(
                pollBackgroundIntervalEditor.Text(),
                MIN_POLL_BACKGROUND_INTERVAL_SECONDS,
                MAX_POLL_BACKGROUND_INTERVAL_SECONDS
            );
            const gpuTempThresholdErr = thresholdError(
                gpuTempThresholdEditor.Text(),
                MIN_GPU_TEMP_THRESHOLD_C,
                MAX_GPU_TEMP_THRESHOLD_C,
                "°C"
            );
            const vramThresholdErr = thresholdError(vramThresholdEditor.Text(), MIN_PERCENT_THRESHOLD, MAX_PERCENT_THRESHOLD, "%");
            const kvThresholdErr = thresholdError(kvThresholdEditor.Text(), MIN_PERCENT_THRESHOLD, MAX_PERCENT_THRESHOLD, "%");
            const ramThresholdErr = thresholdError(ramThresholdEditor.Text(), MIN_PERCENT_THRESHOLD, MAX_PERCENT_THRESHOLD, "%");
            const queueThresholdErr = thresholdError(
                queueThresholdEditor.Text(),
                MIN_QUEUE_THRESHOLD,
                MAX_QUEUE_THRESHOLD,
                "queued requests"
            );
            return ui.col(DIALOG_ROOT, [
                ui.dialogHeader({
                    title: "Mission Control",
                    description: "Generic OpenAI-compatible server connection, credentials, and update interval",
                }),
                ui.box(DIALOG_DIVIDER),
                ui.col(DIALOG_BODY, [
                    fieldGroup(
                        "SERVER URL",
                        ui.field({
                            key: "opencode-mission-control-settings-url",
                            editor: urlEditor,
                            w: "full",
                            size: "normal",
                            dir: "ltr",
                            mono: true,
                            icon: "globe",
                            placeholder: DEFAULT_SERVER_URL,
                            invalid: err !== "",
                        }),
                        err !== ""
                            ? err
                            : "Base URL of an OpenAI-compatible API. Mission Control probes /v1/models.",
                        err !== ""
                    ),
                    fieldGroup(
                        "API KEY",
                        ui.field({
                            key: "opencode-mission-control-settings-key",
                            editor: apiKeyEditor,
                            w: "full",
                            size: "normal",
                            dir: "ltr",
                            secure: true,
                            icon: "lock",
                            placeholder: "Optional raw bearer token",
                            invalid: envFileEditor.Text().trim() === "" && keyErr !== "",
                        }),
                        envFileEditor.Text().trim() === "" && keyErr !== ""
                            ? keyErr
                            : "Optional raw bearer token. Used when the env file field is empty.",
                        envFileEditor.Text().trim() === "" && keyErr !== ""
                    ),
                    fieldGroup(
                        "ENV FILE",
                        ui.field({
                            key: "opencode-mission-control-settings-env-file",
                            editor: envFileEditor,
                            w: "full",
                            size: "normal",
                            dir: "ltr",
                            mono: true,
                            placeholder: "/home/.secrets/name.env",
                        }),
                        "Optional dotenv file at any full path, including outside the workspace. Absolute paths outside it require Desktop process access. When set, this takes precedence over the raw API key."
                    ),
                    fieldGroup(
                        "ENV KEY NAME",
                        ui.field({
                            key: "opencode-mission-control-settings-env-key",
                            editor: envKeyEditor,
                            w: "full",
                            size: "normal",
                            dir: "ltr",
                            mono: true,
                            placeholder: "API_KEY",
                            invalid: envFileEditor.Text().trim() !== "" && keyErr !== "",
                        }),
                        envFileEditor.Text().trim() !== "" && keyErr !== ""
                            ? keyErr
                            : "Variable to read from the env file. Defaults to API_KEY.",
                        envFileEditor.Text().trim() !== "" && keyErr !== ""
                    ),
                    fieldGroup(
                        "UPDATE INTERVAL (SECONDS)",
                        ui.field({
                            key: "opencode-mission-control-settings-poll-interval",
                            editor: pollIntervalEditor,
                            w: "full",
                            size: "normal",
                            dir: "ltr",
                            mono: true,
                            icon: "refresh",
                            placeholder: String(DEFAULT_POLL_INTERVAL_SECONDS),
                            invalid: pollIntervalErr !== "",
                        }),
                        pollIntervalErr !== ""
                            ? pollIntervalErr
                            : "How often /v1/models, /v1/status and /metrics are re-probed on the new-session, Home and session screens. Use 1–2 for near real-time speed and usage; higher values reduce server load.",
                        pollIntervalErr !== ""
                    ),
                    fieldGroup(
                        "BACKGROUND UPDATE INTERVAL (SECONDS)",
                        ui.field({
                            key: "opencode-mission-control-settings-poll-background-interval",
                            editor: pollBackgroundIntervalEditor,
                            w: "full",
                            size: "normal",
                            dir: "ltr",
                            mono: true,
                            placeholder: String(DEFAULT_POLL_BACKGROUND_INTERVAL_SECONDS),
                            invalid: pollBackgroundIntervalErr !== "",
                        }),
                        pollBackgroundIntervalErr !== ""
                            ? pollBackgroundIntervalErr
                            : "Used when Mission Control is not on a visible dashboard route. Use 5–300 seconds.",
                        pollBackgroundIntervalErr !== ""
                    ),
                    fieldGroup(
                        "GPU TEMPERATURE THRESHOLD (°C)",
                        ui.field({
                            key: "opencode-mission-control-settings-gpu-temp-threshold",
                            editor: gpuTempThresholdEditor,
                            w: "full",
                            size: "normal",
                            dir: "ltr",
                            mono: true,
                            placeholder: String(DEFAULT_GPU_TEMP_THRESHOLD_C),
                            invalid: gpuTempThresholdErr !== "",
                        }),
                        gpuTempThresholdErr !== ""
                            ? gpuTempThresholdErr
                            : "Warn when the GPU reaches this temperature. Default 85. Applies when Threshold warnings is on.",
                        gpuTempThresholdErr !== ""
                    ),
                    fieldGroup(
                        "VRAM THRESHOLD (%)",
                        ui.field({
                            key: "opencode-mission-control-settings-vram-threshold",
                            editor: vramThresholdEditor,
                            w: "full",
                            size: "normal",
                            dir: "ltr",
                            mono: true,
                            placeholder: String(DEFAULT_VRAM_THRESHOLD_PERCENT),
                            invalid: vramThresholdErr !== "",
                        }),
                        vramThresholdErr !== ""
                            ? vramThresholdErr
                            : "Warn when VRAM used reaches this percentage of total. Default 95.",
                        vramThresholdErr !== ""
                    ),
                    fieldGroup(
                        "KV CACHE THRESHOLD (%)",
                        ui.field({
                            key: "opencode-mission-control-settings-kv-threshold",
                            editor: kvThresholdEditor,
                            w: "full",
                            size: "normal",
                            dir: "ltr",
                            mono: true,
                            placeholder: String(DEFAULT_KV_THRESHOLD_PERCENT),
                            invalid: kvThresholdErr !== "",
                        }),
                        kvThresholdErr !== ""
                            ? kvThresholdErr
                            : "Warn when the KV cache reaches this percentage of capacity. Default 90.",
                        kvThresholdErr !== ""
                    ),
                    fieldGroup(
                        "RAM THRESHOLD (%)",
                        ui.field({
                            key: "opencode-mission-control-settings-ram-threshold",
                            editor: ramThresholdEditor,
                            w: "full",
                            size: "normal",
                            dir: "ltr",
                            mono: true,
                            placeholder: String(DEFAULT_RAM_THRESHOLD_PERCENT),
                            invalid: ramThresholdErr !== "",
                        }),
                        ramThresholdErr !== ""
                            ? ramThresholdErr
                            : "Warn when host RAM used reaches this percentage of total. Default 90.",
                        ramThresholdErr !== ""
                    ),
                    fieldGroup(
                        "QUEUED REQUESTS THRESHOLD",
                        ui.field({
                            key: "opencode-mission-control-settings-queue-threshold",
                            editor: queueThresholdEditor,
                            w: "full",
                            size: "normal",
                            dir: "ltr",
                            mono: true,
                            placeholder: String(DEFAULT_QUEUE_THRESHOLD),
                            invalid: queueThresholdErr !== "",
                        }),
                        queueThresholdErr !== ""
                            ? queueThresholdErr
                            : "Warn when at least this many requests are queued. Default 4.",
                        queueThresholdErr !== ""
                    ),
                    ui.col(FIELD_GROUP, [
                        ui.text("FEATURES", FIELD_LABEL),
                        featureCheckbox("showApiEstimate", "API-equivalent $ estimates", "Show hypothetical ≈$ API-equiv. costs on the Model and Activity tiles. Recorded cost stays as-is."),
                        featureCheckbox("showPerfHistory", "Perf history", "Show the recent gen/prefill history line and sparkline on the server tile and session bar."),
                        featureCheckbox("showWarnings", "Threshold warnings", "Show GPU temp, VRAM, KV and queue warnings, and toast when one first appears."),
                        featureCheckbox("showModelsButton", "All models button", "Show the “All models…” button on the server tile."),
                        featureCheckbox("showModelControls", "Model load / unload", "Show Load / Unload buttons in the All models dialog (Basalt POST /v1/load and /v1/unload)."),
                        featureCheckbox("showBench", "Benchmark", "Show the Benchmark button on the server tile with Basalt’s four-fixture bench and run history."),
                        featureCheckbox("showUpdatesButton", "Basalt update check", "Show the “Updates…” button on the server tile (online only). It only queries GitHub’s latest release and shows the changelog; installing is done by an agent session."),
                        featureCheckbox("offlineBackoff", "Offline backoff", "Double the probe delay while the server is unreachable (capped at 30s). Off keeps the fixed interval."),
                    ]),
                ]),
                ui.row(DIALOG_FOOTER, [
                    ui.spacer(),
                    ui.button({
                        key: "opencode-mission-control-settings-cancel",
                        text: "Cancel",
                        variant: "neutral",
                        onPress: view.Handler(() => {
                            Dialog.Close();
                        }),
                    }),
                    ui.button({
                        key: "opencode-mission-control-settings-save",
                        text: "Save",
                        variant: "contrast",
                        disabled:
                            err !== "" ||
                            keyErr !== "" ||
                            pollIntervalErr !== "" ||
                            pollBackgroundIntervalErr !== "" ||
                            gpuTempThresholdErr !== "" ||
                            vramThresholdErr !== "" ||
                            kvThresholdErr !== "" ||
                            ramThresholdErr !== "" ||
                            queueThresholdErr !== "",
                        onPress: view.Handler(() => {
                            saveSettings();
                        }),
                    }),
                ]),
            ]);
        });
    }

    function openModelsDialog() {
        if (disposed) return;
        try {
            Dialog.Open(MODELS_DIALOG_ID);
        } catch (err) {
            Toast.Error("Mission Control", messageOf(err));
        }
    }

    function renderModelsDialog(view) {
        return view.Memo("opencode-mission-control-models", String(changed.Version()) + "|" + (isRecord(health) && typeof health.key === "string" ? health.key : ""), () => {
            const details = Array.isArray(health.modelDetails) ? health.modelDetails : [];
            const loadedSet = new Set(Array.isArray(health.loadedNames) ? health.loadedNames : []);
            const rows = details.map((d, rowIndex) => {
                const statusText = textOf(d.status).toLowerCase();
                const isLoaded = loadedSet.has(d.id) || statusText === "loaded";
                const parts = [];
                if (finite(d.ctx) !== null && finite(d.ctx) > 0) parts.push(compactTokens(finite(d.ctx)) + " ctx");
                if (finite(d.slots) !== null && finite(d.slots) > 0) parts.push(finite(d.slots) + " slots");
                if (textOf(d.kv) !== "") parts.push("KV " + textOf(d.kv));
                if (finite(d.running) !== null && finite(d.running) > 0) parts.push(finite(d.running) + " running");
                if (finite(d.queued) !== null && finite(d.queued) > 0) parts.push(finite(d.queued) + " queued");
                if (finite(d.parkedMib) !== null && finite(d.parkedMib) > 0) parts.push(trimNumber(finite(d.parkedMib) / 1024) + " GB parked");
                if (d.asleep === true) parts.push("asleep");
                if (d.vision === true) parts.push("vision");
                // Index-based keys: server-provided model ids can collide when
                // concatenated into keys (id "foo" + "-name" vs id "foo-name");
                // ids are rendered as text only.
                const rowKey = "opencode-mission-control-model-row-" + rowIndex;
                const head = [
                    ui.text(d.id, { key: rowKey + "-name", size: 12.5, weight: "semibold", color: "text-strong", noWrap: true, truncate: true, shrink: true }),
                    ui.col({ key: rowKey + "-grow", grow: 1 }),
                    ui.badge({
                        key: rowKey + "-badge",
                        text: d.asleep === true ? "asleep" : isLoaded ? "loaded" : statusText !== "" ? statusText : "unloaded",
                        variant: isLoaded ? "success" : "neutral",
                    }),
                ];
                if (readSettings().showModelControls) {
                    const busy = loadState && loadState.id === d.id;
                    head.push(
                        ui.button({
                            key: rowKey + "-control",
                            text: busy ? (loadState.action === "unload" ? "Unloading…" : "Loading…") : isLoaded ? "Unload" : "Load",
                            variant: isLoaded ? "neutral" : "contrast",
                            size: "small",
                            shrink: false,
                            disabled: !!busy,
                            onPress: view.Handler(() => controlModel(d.id, isLoaded ? "unload" : "load")),
                        })
                    );
                }
                return ui.col({ key: rowKey, w: "full", gap: 2, pad: 8, fill: "surface-1", border: "border-weak", radius: 8 }, [
                    ui.row({ key: rowKey + "-head", w: "full", align: "center", gap: 8 }, head),
                    ui.text(parts.length > 0 ? parts.join(" · ") : "No runtime details", { key: rowKey + "-detail", size: 11, color: "text-muted", wrap: true }),
                ]);
            });
            const body =
                details.length > 0
                    ? rows
                    : [
                          ui.text(
                              health.state === "online" ? "No per-model details reported by this server." : "No model data yet — the server is being checked.",
                              { key: "opencode-mission-control-models-empty", size: 12, color: "text-muted", wrap: true }
                          ),
                      ];
            return ui.col(DIALOG_ROOT, [
                ui.dialogHeader({
                    title: "Models",
                    description: details.length > 0 ? details.length + " models · " + loadedSet.size + " loaded" : "Server models",
                }),
                ui.box(DIALOG_DIVIDER),
                ui.col(DIALOG_BODY, body),
                ui.row(DIALOG_FOOTER, [
                    ui.spacer(),
                    ui.button({
                        key: "opencode-mission-control-models-close",
                        text: "Close",
                        variant: "contrast",
                        onPress: view.Handler(() => Dialog.Close()),
                    }),
                ]),
            ]);
        });
    }

    // ---- Basalt update check -------------------------------------------------
    // Read-only: queries GitHub's latest-release endpoint and compares it
    // with the engine version reported by /health. The plugin never downloads
    // or installs anything; the dialog hands an agent session a prompt to do
    // the install, then shows the release notes (changelog).
    function updateInstallPrompt(release, currentVersion) {
        return (
            "Update Basalt from " +
            (currentVersion !== "" ? currentVersion : "(unknown)") +
            " to " +
            release.tag +
            ".\n\n" +
            "Release: " +
            release.htmlUrl +
            "\n\n" +
            "1. Follow the upstream installation guide at https://basaltllm.com and the release notes below. Back up the current Basalt installation and its config first.\n" +
            "2. Download and install the " +
            release.tag +
            " release archive for this machine, then restart the Basalt server.\n" +
            "3. Verify the server reports " +
            release.tag +
            " and that a model still loads. Report anything that failed; do not stop the running server until the new build is ready."
        );
    }

    async function checkForBasaltUpdate() {
        if (disposed || (updateState && updateState.checking)) return;
        if (!isOnlineHealth()) {
            Toast.Error("Mission Control", "Basalt is not online, so update checks are unavailable.");
            return;
        }
        updateState = { checking: true, error: "", release: null, currentVersion: "", currentKnown: false, updateAvailable: false };
        updateChanged.Fire();
        const res = await fetchJson(BASALT_RELEASES_URL, { Accept: "application/vnd.github+json" }, UPDATE_CHECK_TIMEOUT_SECONDS);
        if (disposed) return;
        const currentVersion = textOf(health && health.engineVersion);
        const currentParsed = parseSemverVersion(currentVersion);
        if (!res || !res.ok) {
            updateState = {
                checking: false,
                error: "Could not reach GitHub (" + (res && res.status ? "HTTP " + res.status : "no response") + "). Check your internet connection and try again.",
                release: null,
                currentVersion: currentVersion,
                currentKnown: currentParsed !== null,
                updateAvailable: false,
            };
            updateChanged.Fire();
            return;
        }
        const data = parseJsonBody(res);
        const tag = isRecord(data) ? textOf(data.tag_name) : "";
        if (tag === "") {
            updateState = {
                checking: false,
                error: "GitHub returned no release tag. Try again later.",
                release: null,
                currentVersion: currentVersion,
                currentKnown: currentParsed !== null,
                updateAvailable: false,
            };
            updateChanged.Fire();
            return;
        }
        const latestParsed = parseSemverVersion(tag);
        updateState = {
            checking: false,
            error: "",
            release: {
                tag: tag,
                name: textOf(data.name),
                body: textOf(data.body),
                htmlUrl: textOf(data.html_url),
                publishedAt: textOf(data.published_at),
            },
            currentVersion: currentVersion,
            currentKnown: currentParsed !== null,
            updateAvailable: !!(latestParsed && currentParsed && compareSemverVersions(latestParsed, currentParsed) > 0),
        };
        updateChanged.Fire();
    }

    function openUpdatesDialog() {
        if (disposed) return;
        if (!isOnlineHealth()) {
            Toast.Error("Mission Control", "Basalt is not online, so update checks are unavailable.");
            return;
        }
        try {
            Dialog.Open(UPDATES_DIALOG_ID);
        } catch (err) {
            Toast.Error("Mission Control", messageOf(err));
        }
        checkForBasaltUpdate();
    }

    function renderUpdatesDialog(view) {
        return view.Memo(
            "opencode-mission-control-updates",
            String(updateChanged.Version()) + "|" + (isRecord(health) && typeof health.key === "string" ? health.key : ""),
            () => {
                const state = updateState || {};
                const checking = !!state.checking;
                const release = state.release || null;
                const body = [];
                if (checking) {
                    body.push(ui.text("Checking GitHub for the latest Basalt release…", { key: "opencode-mission-control-updates-checking", size: 12.5, color: "text-muted", wrap: true }));
                } else if (state.error) {
                    body.push(ui.text(state.error, { key: "opencode-mission-control-updates-error", size: 12.5, color: "status-danger", wrap: true }));
                } else if (!release) {
                    body.push(ui.text("No update check has run yet.", { key: "opencode-mission-control-updates-idle", size: 12.5, color: "text-muted", wrap: true }));
                } else {
                    const statusText = !state.currentKnown
                        ? "Current engine version unknown — latest release is " + release.tag + "."
                        : state.updateAvailable
                          ? "Update available: " + state.currentVersion + " → " + release.tag + "."
                          : "Up to date: " + state.currentVersion + " is the latest release (" + release.tag + ").";
                    body.push(ui.text(statusText, { key: "opencode-mission-control-updates-status", size: 12.5, weight: "semibold", color: state.updateAvailable ? "status-warning" : "text-strong", wrap: true }));
                    const meta = [];
                    if (release.name !== "" && release.name !== release.tag) meta.push(release.name);
                    if (release.publishedAt !== "") meta.push("Published " + release.publishedAt.slice(0, 10));
                    if (release.htmlUrl !== "") meta.push(release.htmlUrl);
                    if (meta.length > 0) body.push(ui.text(meta.join(" · "), { key: "opencode-mission-control-updates-meta", size: 11.5, color: "text-muted", wrap: true }));
                    body.push(ui.text("CHANGELOG", FIELD_LABEL));
                    const changelog = release.body !== "" ? release.body : "No release notes provided for this release.";
                    const shown = changelog.length > 12000 ? changelog.slice(0, 12000) + "\n… (truncated — see the release page above)" : changelog;
                    body.push(ui.text(shown, { key: "opencode-mission-control-updates-changelog", size: 12.5, color: "text-strong", wrap: true }));
                    if (state.updateAvailable) {
                        body.push(ui.text("INSTALL PROMPT (paste into an agent session)", FIELD_LABEL));
                        body.push(ui.text(updateInstallPrompt(release, state.currentVersion), { key: "opencode-mission-control-updates-prompt", size: 12, color: "text-muted", wrap: true }));
                    }
                }
                return ui.col(DIALOG_ROOT, [
                    ui.dialogHeader({
                        title: "Basalt updates",
                        description: "Read-only check against GitHub releases; installing is left to an agent session.",
                    }),
                    ui.box(DIALOG_DIVIDER),
                    ui.col(DIALOG_BODY, body),
                    ui.row(DIALOG_FOOTER, [
                        ui.spacer(),
                        ui.button({
                            key: "opencode-mission-control-updates-close",
                            text: "Close",
                            variant: "neutral",
                            onPress: view.Handler(() => Dialog.Close()),
                        }),
                        ui.button({
                            key: "opencode-mission-control-updates-check",
                            text: checking ? "Checking…" : "Check again",
                            variant: "contrast",
                            disabled: checking,
                            onPress: view.Handler(() => checkForBasaltUpdate()),
                        }),
                    ]),
                ]);
            }
        );
    }

    function openBenchDialog() {
        if (disposed) return;
        if (!benchModel) {
            if (Array.isArray(health.loadedNames) && health.loadedNames.length > 0) benchModel = health.loadedNames[0];
            else if (textOf(health.healthModel) !== "") benchModel = textOf(health.healthModel);
        }
        try {
            Dialog.Open(BENCH_DIALOG_ID);
        } catch (err) {
            Toast.Error("Mission Control", messageOf(err));
        }
    }

    function renderBenchDialog(view) {
        return view.Memo(
            "opencode-mission-control-bench",
            String(benchChanged.Version()) + "|" + String(changed.Version()) + "|" + benchModel + "|" + (isRecord(health) && typeof health.key === "string" ? health.key : ""),
            () => {
                const details = Array.isArray(health.modelDetails) ? health.modelDetails : [];
                const options = details.map((d) => ({ value: d.id, label: d.id }));
                const loadedSet = new Set(Array.isArray(health.loadedNames) ? health.loadedNames : []);
                if (benchModel === "" && options.length > 0) benchModel = options[0].value;
                const active = !!(benchState && benchState.active);
                const rows = BENCH_ORDER.map((id) => {
                    const state = benchState && benchState.rows ? benchState.rows[id] : null;
                    let value = "pending";
                    let extra = "";
                    let deltaText = "";
                    if (state && state.state === "running") value = "running…";
                    else if (state && state.state === "done" && state.r) {
                        value = trimNumber(finite(state.r.tps)) + " tok/s" + (state.r.est ? " (est.)" : "");
                        if (id === "prefill") {
                            if (finite(state.r.n) !== null) extra = finite(state.r.n) + " prompt tokens";
                        } else {
                            if (state.r.acc !== null && state.r.acc !== undefined) extra = "acceptance " + trimNumber(state.r.acc) + "% · len " + trimNumber(state.r.len);
                            if (finite(state.r.n) !== null) extra += (extra ? " · " : "") + finite(state.r.n) + " tokens";
                        }
                        if (benchState && benchState.previous && isRecord(benchState.previous.rows) && isRecord(benchState.previous.rows[id])) {
                            const pct = benchDeltaPct(state.r.tps, benchState.previous.rows[id].tps);
                            if (pct !== null && pct !== 0) deltaText = (pct > 0 ? "▲ " : "▼ ") + Math.abs(pct).toFixed(1) + "% vs previous";
                        }
                    }
                    const head = [
                        ui.text(id, { key: "opencode-mission-control-bench-row-" + id + "-name", size: 12.5, weight: "semibold", color: "text-strong", noWrap: true }),
                        ui.col({ key: "opencode-mission-control-bench-row-" + id + "-grow", grow: 1 }),
                    ];
                    if (deltaText !== "") {
                        head.push(ui.badge({ key: "opencode-mission-control-bench-row-" + id + "-delta", text: deltaText, variant: "neutral" }));
                    }
                    head.push(ui.text(value, { key: "opencode-mission-control-bench-row-" + id + "-value", size: 12.5, weight: "semibold", color: "text-strong", noWrap: true }));
                    const body = [ui.row({ key: "opencode-mission-control-bench-row-" + id + "-head", w: "full", align: "center", gap: 8 }, head)];
                    if (extra !== "") {
                        body.push(ui.text(extra, { key: "opencode-mission-control-bench-row-" + id + "-extra", size: 11, color: "text-muted", wrap: true }));
                    }
                    return ui.col({ key: "opencode-mission-control-bench-row-" + id, w: "full", gap: 2, pad: 8, fill: "surface-1", border: "border-weak", radius: 8 }, body);
                });
                const history = benchHistory();
                const historySection =
                    history.length > 0
                        ? [
                              ui.text("PREVIOUS RUNS", FIELD_LABEL),
                              ui.col(
                                  { key: "opencode-mission-control-bench-history", w: "full", gap: 6 },
                                  history.slice(0, 6).map((run, i) =>
                                      ui.row({ key: "opencode-mission-control-bench-history-" + i, w: "full", align: "center", gap: 8 }, [
                                          ui.text(textOf(run.model) || "model", { key: "opencode-mission-control-bench-history-" + i + "-model", size: 12, weight: "semibold", color: "text-strong", noWrap: true, truncate: true, shrink: true }),
                                          ui.col({ key: "opencode-mission-control-bench-history-" + i + "-grow", grow: 1 }),
                                          ui.text(fmtDate(finite(run.at) || 0, "short") || "", { key: "opencode-mission-control-bench-history-" + i + "-date", size: 11, color: "text-weak", noWrap: true }),
                                          ui.text(benchSummary(run), { key: "opencode-mission-control-bench-history-" + i + "-summary", size: 11, color: "text-muted", noWrap: true, truncate: true, shrink: true }),
                                      ])
                                  )
                              ),
                          ]
                        : null;
                const benchBodyChildren = [
                    ui.row({ key: "opencode-mission-control-bench-picker-row", w: "full", align: "center", gap: 8 }, [
                        ui.text("Model", { key: "opencode-mission-control-bench-picker-label", size: 12.5, weight: "semibold", color: "text-strong", noWrap: true }),
                        ui.select({
                            key: "opencode-mission-control-bench-picker",
                            value: benchModel,
                            options: options,
                            disabled: active || options.length === 0,
                            onChange: view.Handler((event) => {
                                benchModel = textOf(event && event.value);
                                benchChanged.Fire();
                            }),
                        }),
                    ]),
                ];
                if (benchState && benchState.msg) {
                    benchBodyChildren.push(
                        ui.text(benchState.msg, { key: "opencode-mission-control-bench-msg", size: 12, color: "status-danger", wrap: true })
                    );
                }
                benchBodyChildren.push(ui.col({ key: "opencode-mission-control-bench-rows", w: "full", gap: 8 }, rows));
                if (historySection) benchBodyChildren.push.apply(benchBodyChildren, historySection);
                const runDisabled = active || options.length === 0 || benchModel === "" || !loadedSet.has(benchModel);
                const runHint =
                    !active && benchModel !== "" && !loadedSet.has(benchModel)
                        ? "Load " + benchModel + " from All models… first — the bench runs against the loaded model."
                        : "Four fixtures in a fixed order (conv, struct, prose, prefill). Can take a few minutes.";
                return ui.col(DIALOG_ROOT, [
                    ui.dialogHeader({
                        title: "Benchmark",
                        description: benchState && benchState.result ? benchState.result.model + " · latest run" : "Basalt web bench, run locally",
                    }),
                    ui.box(DIALOG_DIVIDER),
                    ui.col(DIALOG_BODY, benchBodyChildren),
                    ui.row(DIALOG_FOOTER, [
                        ui.text(runHint, { key: "opencode-mission-control-bench-hint", size: 11.5, color: "text-weak", wrap: true, shrink: true, grow: 1 }),
                        ui.button({
                            key: "opencode-mission-control-bench-close",
                            text: "Close",
                            variant: "neutral",
                            onPress: view.Handler(() => Dialog.Close()),
                        }),
                        ui.button({
                            key: "opencode-mission-control-bench-run",
                            text: active ? "Running…" : "Run benchmark",
                            variant: "contrast",
                            disabled: runDisabled,
                            onPress: view.Handler(() => runBench(benchModel)),
                        }),
                    ]),
                ]);
            }
        );
    }

    // Fast refresh only while the Stats dialog is open: each fire bumps the
    // version passed to Server.Resource, so the host refetches. Stops itself
    // once the dialog is closed.
    function startStatsRefresh() {
        if (disposed || statsRefreshTimer) return;
        statsRefreshTimer = task.delay(STATS_REFRESH_SECONDS, () => {
            statsRefreshTimer = null;
            if (disposed) return;
            let open = false;
            try {
                open = Dialog.IsOpen(STATS_DIALOG_ID);
            } catch (err) {
                open = false;
            }
            if (!open) return;
            statsChanged.Fire();
            startStatsRefresh();
        });
    }

    function openStatsDialog() {
        if (disposed) return;
        try {
            Dialog.Open(STATS_DIALOG_ID);
            startStatsRefresh();
        } catch (err) {
            Toast.Error("Mission Control", messageOf(err));
        }
    }

    function renderStatsDialog(view) {
        return view.Memo(
            "opencode-mission-control-stats",
            String(tick.Version()) + "|" + String(statsChanged.Version()) + "|" + themeId() + "|" + localeId() + "|" + dashboardServerKey,
            () => {
                let offsetSeconds = 0;
                try {
                    const off = finite(System.UtcOffset(System.Now()));
                    if (off !== null) offsetSeconds = off;
                } catch (err) {
                    offsetSeconds = 0;
                }
                const now = System.Now();
                const localDate = new Date(now + offsetSeconds * 1000);
                const year = localDate.getUTCFullYear();
                const todayNum = localDayNumber(now, offsetSeconds);
                const statsRes = safeResource(STATS_PATH, String(tick.Version()) + ":" + String(statsChanged.Version()), dashboardServerKey);
                // Same last-good rule as the dashboard: keep showing the
                // cached payload while a refetch is in flight, but never
                // mask an errored resource with stale data.
                const statsPayload = resourceJson(statsRes);
                if (statsPayload) lastStatsPayload = { serverKey: dashboardServerKey, payload: statsPayload };
                const statsStale =
                    !statsPayload &&
                    lastStatsPayload &&
                    lastStatsPayload.serverKey === dashboardServerKey &&
                    (!statsRes || statsRes.status !== "error");
                const displayStatsRes = statsStale ? { status: "ready", json: lastStatsPayload.payload } : statsRes;
                const payload = resourceJson(displayStatsRes);
                const data = isRecord(payload) && isRecord(payload.data) ? payload.data : null;
                if (!data) {
                    const failed = !!statsRes && statsRes.status === "error";
                    return ui.col(DIALOG_ROOT, [
                        ui.dialogHeader({ title: "Stats", description: "opencode usage for " + year }),
                        ui.box(DIALOG_DIVIDER),
                        ui.col(DIALOG_BODY, [
                            ui.text(
                                failed ? "Stats could not be loaded." : "Loading stats…",
                                {
                                    key: failed
                                        ? "opencode-mission-control-stats-error"
                                        : "opencode-mission-control-stats-loading",
                                    size: 12,
                                    color: failed ? "status-danger" : "text-muted",
                                    wrap: true,
                                }
                            ),
                        ]),
                        ui.row(DIALOG_FOOTER, [
                            ui.spacer(),
                            ui.button({
                                key: "opencode-mission-control-stats-close",
                                text: "Close",
                                variant: "contrast",
                                onPress: view.Handler(() => Dialog.Close()),
                            }),
                        ]),
                    ]);
                }
                const stepsByDay = {};
                let maxSteps = 0;
                if (Array.isArray(data.activity)) {
                    for (const item of data.activity) {
                        if (!isRecord(item)) continue;
                        const key = textOf(item.date).slice(0, 10);
                        if (key.length !== 10) continue;
                        const value = finite(item.steps);
                        if (value === null) continue;
                        const sum = Math.max(0, value) + Math.max(0, finite(stepsByDay[key]) || 0);
                        stepsByDay[key] = sum;
                        if (sum > maxSteps) maxSteps = sum;
                    }
                }
                // Monday-first week columns covering Jan 1 .. Dec 31.
                const jan1 = Math.floor(Date.UTC(year, 0, 1) / DAY_MS);
                const jan1Weekday = (new Date(jan1 * DAY_MS).getUTCDay() + 6) % 7;
                const firstDay = jan1 - jan1Weekday;
                const dec31 = Math.floor(Date.UTC(year, 11, 31) / DAY_MS);
                const weeks = [];
                for (let start = firstDay; start <= dec31; start += 7) {
                    const week = [];
                    for (let row = 0; row < 7; row += 1) {
                        const dayNum = start + row;
                        // Days before Jan 1 belong to the previous year's
                        // December; they align the Monday-first grid but must
                        // not render as current-year cells.
                        week.push(dayNum >= jan1 && dayNum <= dec31 ? dayNum : null);
                    }
                    weeks.push(week);
                }
                const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
                const monthColumns = new Array(weeks.length).fill(null);
                for (let w = 0; w < weeks.length; w += 1) {
                    for (const dayNum of weeks[w]) {
                        if (dayNum === null) continue;
                        const d = new Date(dayNum * DAY_MS);
                        if (d.getUTCDate() === 1) monthColumns[w] = monthNames[d.getUTCMonth()];
                    }
                }
                const monthLabels = monthColumns.map((label, w) =>
                    label !== null
                        ? ui.text(label, { key: "opencode-mission-control-stats-month-" + w, size: 11, color: "text-weak", w: 13, noWrap: true })
                        : ui.box({ key: "opencode-mission-control-stats-month-spacer-" + w, w: 13, h: 12 })
                );
                const levelFor = (steps) => {
                    if (!(steps > 0) || maxSteps <= 0) return 0;
                    return Math.min(4, Math.max(1, Math.ceil((steps / maxSteps) * 4)));
                };
                const levelOpacity = [1, 0.25, 0.45, 0.7, 1];
                const weekColumns = weeks.map((week, w) => {
                    const cells = week.map((dayNum, row) => {
                        if (dayNum === null) {
                            return ui.box({ key: "opencode-mission-control-stats-cell-" + w + "-" + row, w: 10, h: 10, radius: 2, opacity: 0 });
                        }
                        const key = dayKey(dayNum);
                        const steps = finite(stepsByDay[key]) || 0;
                        const level = levelFor(steps);
                        const label = fmtDate(dayNoonMs(dayNum, offsetSeconds), "monthDay") || key;
                        return ui.box({
                            key: "opencode-mission-control-stats-cell-" + w + "-" + row,
                            w: 10,
                            h: 10,
                            radius: 2,
                            fill: level > 0 ? "accent" : "surface-4",
                            opacity: levelOpacity[level],
                            help: label + " · " + fmtNumber(steps) + " " + plural(steps, "step", "steps"),
                        });
                    });
                    return ui.col({ key: "opencode-mission-control-stats-week-" + w, gap: 3 }, cells);
                });
                const weekdayLabels = ["M", "T", "W", "T", "F", "S", "S"].map((label, row) =>
                    ui.text(label, { key: "opencode-mission-control-stats-weekday-" + row, size: 11, color: "text-weak", w: 14, noWrap: true })
                );
                const legendCells = [0, 1, 2, 3, 4].map((level) =>
                    ui.box({
                        key: "opencode-mission-control-stats-legend-" + level,
                        w: 10,
                        h: 10,
                        radius: 2,
                        fill: level > 0 ? "accent" : "surface-4",
                        opacity: levelOpacity[level],
                    })
                );
                const tokens = isRecord(data.tokens) ? data.tokens : null;
                let totalTokens = 0;
                if (tokens) {
                    totalTokens += Math.max(0, finite(tokens.input) || 0);
                    totalTokens += Math.max(0, finite(tokens.output) || 0);
                    totalTokens += Math.max(0, finite(tokens.reasoning) || 0);
                    if (isRecord(tokens.cache)) {
                        totalTokens += Math.max(0, finite(tokens.cache.read) || 0);
                        totalTokens += Math.max(0, finite(tokens.cache.write) || 0);
                    }
                }
                const totalText = totalTokens > 0 ? fmtNumber(totalTokens, { notation: "compact", maxFraction: 1 }) || compactTokens(totalTokens) : "—";
                const statColumn = (key, value, label) =>
                    ui.col({ key: "opencode-mission-control-stats-stat-" + key, grow: 1, align: "center", gap: 2 }, [
                        ui.text(value, { key: "opencode-mission-control-stats-stat-" + key + "-value", size: 20, weight: "semibold", color: "text-strong", noWrap: true }),
                        ui.text(label, { key: "opencode-mission-control-stats-stat-" + key + "-label", size: 12, color: "text-weak", noWrap: true }),
                    ]);
                const streak = finite(data.streak);
                const activeDays = finite(data.activeDays);
                const sessions = finite(data.sessions);
                return ui.col(DIALOG_ROOT, [
                    ui.dialogHeader({
                        title: "Stats",
                        description: "opencode / stats",
                    }),
                    ui.box(DIALOG_DIVIDER),
                    ui.col(DIALOG_BODY, [
                        ui.row({ key: "opencode-mission-control-stats-range", w: "full", align: "center", gap: 8 }, [
                            ui.text("opencode / stats", { key: "opencode-mission-control-stats-title", size: 13, weight: "semibold", color: "text-strong", noWrap: true }),
                            ui.col({ key: "opencode-mission-control-stats-range-grow", grow: 1 }),
                            ui.text("Jan – Dec " + year, { key: "opencode-mission-control-stats-year", size: 12, color: "text-weak", noWrap: true }),
                        ]),
                        ui.col({ key: "opencode-mission-control-stats-total", w: "full", align: "center", gap: 2 }, [
                            ui.text(totalText, { key: "opencode-mission-control-stats-total-value", size: 56, weight: "bold", color: "text-strong", noWrap: true }),
                            ui.text("TOKENS", { key: "opencode-mission-control-stats-total-label", size: 12, color: "text-weak", noWrap: true }),
                        ]),
                        ui.row({ key: "opencode-mission-control-stats-months", w: "full", gap: 3 }, [
                            ui.box({ key: "opencode-mission-control-stats-months-gutter", w: 14, h: 12 }),
                            ui.row({ key: "opencode-mission-control-stats-months-row", gap: 3 }, monthLabels),
                        ]),
                        ui.row({ key: "opencode-mission-control-stats-grid", w: "full", gap: 3, align: "start" }, [
                            ui.col({ key: "opencode-mission-control-stats-weekdays", gap: 3 }, weekdayLabels),
                            ui.row({ key: "opencode-mission-control-stats-weeks", gap: 3 }, weekColumns),
                        ]),
                        ui.row({ key: "opencode-mission-control-stats-legend", w: "full", align: "center", gap: 4, justify: "end" }, [
                            ui.text("less", { key: "opencode-mission-control-stats-legend-less", size: 11, color: "text-weak", noWrap: true }),
                            ui.row({ key: "opencode-mission-control-stats-legend-cells", gap: 3 }, legendCells),
                            ui.text("more", { key: "opencode-mission-control-stats-legend-more", size: 11, color: "text-weak", noWrap: true }),
                        ]),
                        ui.row({ key: "opencode-mission-control-stats-stats", w: "full", gap: 12 }, [
                            statColumn("streak", streak !== null ? fmtNumber(streak) : "—", "best streak" + (streak !== null && streak === 1 ? "" : " days")),
                            statColumn("active", activeDays !== null ? fmtNumber(activeDays) : "—", "active days"),
                            statColumn("sessions", sessions !== null ? fmtNumber(sessions) : "—", "sessions"),
                        ]),
                    ]),
                    ui.row(DIALOG_FOOTER, [
                        ui.spacer(),
                        ui.button({
                            key: "opencode-mission-control-stats-close",
                            text: "Close",
                            variant: "contrast",
                            onPress: view.Handler(() => Dialog.Close()),
                        }),
                    ]),
                ]);
            }
        );
    }

    ctx.AddSlot({
        id: "opencode-mission-control-draft",
        at: "new-session.composer.after",
        order: 100,
        render: (view, props) => renderDashboard(view, props),
    });

    ctx.AddSlot({
        id: "opencode-mission-control-composer",
        at: "composer.before",
        order: 100,
        render: (view, props) => renderSessionSlot(view, props),
    });

    ctx.AddSlot({
        id: "opencode-mission-control-home",
        at: "home.main",
        order: 100,
        render: (view, props) => renderDashboard(view, props),
    });

    ctx.AddDialog({
        id: SETTINGS_DIALOG_ID,
        title: "Mission Control",
        size: "normal",
        render: (view) => renderSettingsDialog(view),
    });

    ctx.AddDialog({
        id: MODELS_DIALOG_ID,
        title: "Models",
        size: "normal",
        render: (view) => renderModelsDialog(view),
    });

    ctx.AddDialog({
        id: BENCH_DIALOG_ID,
        title: "Benchmark",
        size: "normal",
        render: (view) => renderBenchDialog(view),
    });

    ctx.AddDialog({
        id: STATS_DIALOG_ID,
        title: "Stats",
        size: "x-large",
        render: (view) => renderStatsDialog(view),
    });

    ctx.AddDialog({
        id: UPDATES_DIALOG_ID,
        title: "Basalt updates",
        size: "normal",
        render: (view) => renderUpdatesDialog(view),
    });

    ctx.AddSetting({
        id: "opencode-mission-control-server-connection",
        title: "Server connection",
        description: "OpenAI-compatible server URL with a raw API key or an env file at any full path",
        keywords: "mission control openai server url api key env file credentials",
        render: (view) =>
            ui.button({
                key: "opencode-mission-control-settings-configure",
                text: "Configure…",
                variant: "outline",
                size: "small",
                onPress: view.Handler(() => {
                    openSettingsDialog();
                }),
            }),
    });
});
