"use strict";

// Basalt Server Control: a standalone launcher for an OpenAI-compatible
// server (Basalt by default). It polls the server health and, in active
// sessions, draws a thin bar above the composer with a Start button while
// the server is offline and a Stop button while it is up. The launch and
// stop commands run on this machine, or on a remote host through SSH when
// an SSH target is configured. Display-only dashboards live in the separate
// OpenCode Mission Control plugin; this plugin only starts and stops the
// server.

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");

const DEFAULT_SERVER_URL = "http://127.0.0.1:8080/v1";
const DEFAULT_LAUNCH_COMMAND = "D:\\Basalt\\launchers\\start-basalt-all.cmd";
const DEFAULT_STOP_COMMAND = "D:\\Basalt\\stop-basalt.cmd";
const SETTINGS_STORE = "settings";
const SETTINGS_DIALOG_ID = "basalt-server-control-settings";

const POLL_ACTIVE_SECONDS = 5;
const POLL_IDLE_SECONDS = 30;
const LAUNCH_POLL_SECONDS = 2;
const SERVER_TIMEOUT_SECONDS = 2;
const SERVER_DEADLINE_SECONDS = 4.5;
const LAUNCH_WINDOW_MS = 90000;
const STOP_WINDOW_MS = 30000;
const LAUNCH_FAILURE_WINDOW_MS = 8000;
const SSH_CONNECT_TIMEOUT_SECONDS = 10;
const SSH_FAILURE_EXIT_CODE = 255;

const DIALOG_ROOT = Object.freeze({ w: "full" });
const DIALOG_DIVIDER = Object.freeze({ w: "full", h: 1, opacity: 0.5, fill: "border-strong" });
const DIALOG_BODY = Object.freeze({ w: "full", px: 16, pt: 16, pb: 8, gap: 16 });
const DIALOG_FOOTER = Object.freeze({ w: "full", pad: 16, gap: 8 });
const FIELD_LABEL = Object.freeze({ size: 11, weight: "semibold", color: "text-muted", noWrap: true });
const FIELD_HINT = Object.freeze({ size: 11, color: "text-weaker", wrap: true });
const FIELD_ERROR = Object.freeze({ size: 11, color: "status-danger", wrap: true });
const FIELD_GROUP = Object.freeze({ w: "full", gap: 4 });

function isRecord(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}
function textOf(value) {
    return typeof value === "string" ? value : "";
}
function finite(value) {
    if (typeof value === "number") return Number.isFinite(value) ? value : null;
    if (typeof value === "string" && value !== "") {
        const n = Number(value);
        return Number.isFinite(n) ? n : null;
    }
    return null;
}
function basename(path) {
    const parts = textOf(path).split(/[\\/]/);
    return parts[parts.length - 1] || "";
}
function messageOf(err) {
    if (err && typeof err.message === "string" && err.message !== "") return err.message;
    return String(err);
}

// Splits a command line into program and arguments, honoring quotes.
function splitCommand(text) {
    const tokens = [];
    const source = textOf(text);
    let current = "";
    let quote = "";
    let hasToken = false;
    for (let i = 0; i < source.length; i += 1) {
        const ch = source[i];
        if (quote !== "") {
            if (ch === quote) { quote = ""; continue; }
            if (ch === "\\" && quote === '"' && i + 1 < source.length && source[i + 1] === '"') {
                current += '"'; i += 1; continue;
            }
            current += ch; continue;
        }
        if (ch === '"' || ch === "'") { quote = ch; hasToken = true; continue; }
        if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
            if (hasToken || current !== "") { tokens.push(current); current = ""; hasToken = false; }
            continue;
        }
        current += ch;
    }
    if (hasToken || current !== "") tokens.push(current);
    return tokens;
}

function normalizeBaseUrl(raw) {
    let value = textOf(raw).trim();
    if (value === "") return "";
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(value)) value = "http://" + value;
    value = value.replace(/\/+$/, "");
    return value.replace(/\/chat\/completions$/i, "");
}

// True when the host is loopback, RFC 1918 private, link-local, an mDNS
// (.local) name, or localhost. Plain http is only acceptable for such hosts:
// credentials must never cross a public network unencrypted.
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
        }
    } else {
        const colon = host.lastIndexOf(":");
        if (colon >= 0) {
            port = host.slice(colon + 1);
            host = host.slice(0, colon);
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

function urlHasUserinfo(raw) {
    const normalized = normalizeBaseUrl(raw);
    if (normalized === "") return false;
    const match = /^https?:\/\/([^\/?#\s]*)/i.exec(normalized);
    return match !== null && match[1].indexOf("@") >= 0;
}

// URLs with userinfo (user[:password]@host) are rejected: credentials must never
// be persisted or probed. Plain http is accepted only for loopback/private hosts.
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
    let path = match[3] || "";
    while (path.length > 1 && path.charAt(path.length - 1) === "/") path = path.slice(0, -1);
    path = path.replace(/\/chat\/completions$/i, "");
    if (path === "/") path = "";
    if (path.split("/").some((segment) => segment === "..")) return null;
    const base = scheme + "://" + authority + path;
    const origin = scheme + "://" + authority;
    const apiRoot = path === "" || path === "/" ? base + "/v1" : base;
    const modelsUrl = /\/models$/i.test(apiRoot) ? apiRoot : apiRoot + "/models";
    return { raw: normalized, base: base, host: authority, origin: origin, apiUrl: apiRoot, modelsUrl: modelsUrl, healthUrl: origin + "/health" };
}

function serverUrlError(raw) {
    const text = textOf(raw).trim();
    if (text === "") return "Enter the server URL, for example http://127.0.0.1:8080/v1";
    if (/\s/.test(text)) return "The URL cannot contain spaces";
    if (urlHasUserinfo(text)) return "The server URL cannot contain a username or password";
    if (parseServerUrl(text) !== null) return "";
    const schemeMatch = /^http:\/\/([^\/?#\s]+)/i.exec(normalizeBaseUrl(text));
    if (schemeMatch && parseAuthority(schemeMatch[1]) && !isLoopbackOrPrivateHost(parseAuthority(schemeMatch[1]).host)) {
        return "Use https:// for servers outside your local network; plain http is only allowed for loopback and private addresses";
    }
    return "Use an http:// or https:// URL, for example http://127.0.0.1:8080/v1";
}

// Launch/stop commands are spawned detached. Locally, batch files go through
// `cmd.exe start`, so the command text must not smuggle extra commands: no
// shell metacharacters or control characters anywhere, and the program must
// be an absolute path so a bare name can never resolve through a hijacked
// PATH. Remotely the command travels as a single ssh argument and is parsed
// by the remote shell, so only control characters other than tab/newline
// are rejected there.
function commandError(command, remote) {
    const text = textOf(command).trim();
    if (text === "") return "The command is empty";
    if (remote) {
        if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text)) {
            return "The remote command cannot contain control characters";
        }
        return "";
    }
    // %...% and !...! are cmd.exe expansion syntax: expansion happens before
    // `start` parses its arguments, so they can smuggle extra commands.
    if (/[\u0000-\u001f\u007f&|<>^%!]/.test(text)) {
        return "The command cannot contain shell metacharacters (& | < > ^ % !) or control characters";
    }
    const tokens = splitCommand(text);
    if (tokens.length === 0) return "The command is empty";
    const program = tokens[0];
    if (!/^[A-Za-z]:[\\/]/.test(program) && !program.startsWith("\\\\") && !program.startsWith("/")) {
        return "The command program must be an absolute path (for example D:\\Basalt\\launchers\\start-basalt-all.cmd)";
    }
    // Batch files already go through `start`; a shell as the program itself
    // would reintroduce the command-string parsing this validation removes.
    const programName = program.split(/[\\/]/).pop().toLowerCase();
    if (programName === "cmd.exe" || programName === "command.com") {
        return "Shell interpreters (cmd.exe, command.com) cannot be the launch or stop program; use the script or executable directly";
    }
    return "";
}

// The SSH target is passed to ssh as a single argument, so it must be a bare
// user@host: no spaces, and no leading dash that ssh could read as one of
// its own options.
function sshTargetError(raw) {
    const text = textOf(raw).trim();
    if (text === "") return "";
    if (/\s/.test(text)) return "The SSH target cannot contain spaces — use user@host";
    if (text.charAt(0) === "-") return "The SSH target cannot start with a dash";
    return "";
}

// Remote mode: when an SSH target is configured, the launch and stop
// commands run on that host through ssh instead of on this machine.
function remoteMode(settings) {
    const target = textOf(settings.sshTarget).trim();
    if (target === "") return null;
    return { target: target, keyPath: textOf(settings.sshKeyPath).trim() };
}

module.exports = plugin.defineWindow((ctx) => {
    const App = ctx.GetService("App");
    const Dialog = ctx.GetService("Dialog");
    const Http = ctx.GetService("Http");
    const Process = ctx.GetService("Process");
    const Store = ctx.GetService("Store");
    const System = ctx.GetService("System");
    const Toast = ctx.GetService("Toast");

    const changed = ctx.CreateSignal();
    const dialogChanged = ctx.CreateSignal();

    const urlEditor = ctx.CreateEditor(DEFAULT_SERVER_URL);
    const apiKeyEditor = ctx.CreateEditor("");
    const sshTargetEditor = ctx.CreateEditor("");
    const sshKeyEditor = ctx.CreateEditor("");
    const launchEditor = ctx.CreateEditor(DEFAULT_LAUNCH_COMMAND);
    const closeEditor = ctx.CreateEditor(DEFAULT_STOP_COMMAND);
    const settingsStore = Store.Value(SETTINGS_STORE, {
        url: DEFAULT_SERVER_URL,
        apiKey: "",
        sshTarget: "",
        sshKeyPath: "",
        launch: DEFAULT_LAUNCH_COMMAND,
        stop: DEFAULT_STOP_COMMAND,
    });

    let disposed = false;
    let health = { key: "checking", state: "checking" };
    let healthInFlight = false;
    let healthAttempt = 0;
    let healthTimer = null;
    let healthDeadline = null;
    let launchUntil = 0;
    let stopUntil = 0;

    function isSessionRoute() {
        try {
            const route = App.Route();
            return route && route.kind === "session";
        } catch (err) {
            return false;
        }
    }

    // Raw API keys belong in the OS-backed Secrets service, never in the
    // plaintext plugin store. The plaintext store field is only a legacy
    // fallback for hosts without a keyring backend; a legacy key is migrated
    // to the keyring on first use and the store field is cleared. Fail
    // closed: when a keyring exists but a write fails, the key is not
    // persisted anywhere.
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

    async function readSecretApiKey() {
        if (!secretsAvailable()) return null;
        try {
            const value = await getSecretsService().GetAsync(API_KEY_SECRET_KEY);
            return typeof value === "string" ? value : null;
        } catch (err) {
            return null;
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
        if (!secretsAvailable()) return;
        try {
            await getSecretsService().DeleteAsync(API_KEY_SECRET_KEY);
        } catch (err) {
            // Best effort: a stale keyring entry is overwritten on next save.
        }
    }

    function apiKeyError(raw) {
        const value = textOf(raw);
        if (/[\s\u0000-\u001f\u007f]/.test(value)) {
            return "The API key cannot contain spaces or control characters";
        }
        return "";
    }

    // The identity file is passed to ssh as the `-i` argument; it must never
    // look like an option (leading dash) or carry control characters.
    function sshKeyPathError(raw) {
        const text = textOf(raw).trim();
        if (text === "") return "";
        if (text.charAt(0) === "-") return "The SSH identity file path cannot start with a dash";
        if (/[\u0000-\u001f\u007f]/.test(text)) return "The SSH identity file path cannot contain control characters";
        return "";
    }

    function readSettings() {
        let raw = null;
        try { raw = settingsStore.Get(); } catch (err) { raw = null; }
        const obj = isRecord(raw) ? raw : {};
        const url = textOf(obj.url).trim() !== "" ? textOf(obj.url) : DEFAULT_SERVER_URL;
        const apiKey = typeof obj.apiKey === "string" ? obj.apiKey : "";
        const sshTarget = typeof obj.sshTarget === "string" ? obj.sshTarget.trim() : "";
        const sshKeyPath = typeof obj.sshKeyPath === "string" ? obj.sshKeyPath.trim() : "";
        const launch = typeof obj.launch === "string" ? obj.launch : DEFAULT_LAUNCH_COMMAND;
        const stop = typeof obj.stop === "string" ? obj.stop : DEFAULT_STOP_COMMAND;
        return { url: url, apiKey: apiKey, sshTarget: sshTarget, sshKeyPath: sshKeyPath, launch: launch, stop: stop };
    }

    function syncEditors() {
        const s = readSettings();
        if (urlEditor.Text() !== s.url) urlEditor.SetText(s.url);
        if (apiKeyEditor.Text() !== s.apiKey) apiKeyEditor.SetText(s.apiKey);
        if (sshTargetEditor.Text() !== s.sshTarget) sshTargetEditor.SetText(s.sshTarget);
        if (sshKeyEditor.Text() !== s.sshKeyPath) sshKeyEditor.SetText(s.sshKeyPath);
        if (launchEditor.Text() !== s.launch) launchEditor.SetText(s.launch);
        if (closeEditor.Text() !== s.stop) closeEditor.SetText(s.stop);
    }

    // The raw key lives in the OS keyring, not the store, so load it into
    // the editor asynchronously when the dialog opens.
    async function loadApiKeyIntoEditor() {
        const value = await readSecretApiKey();
        if (value !== null && value !== apiKeyEditor.Text()) apiKeyEditor.SetText(value);
    }

    function openSettingsDialog() {
        if (disposed) return;
        syncEditors();
        loadApiKeyIntoEditor().catch(() => {});
        dialogChanged.Fire();
        try {
            Dialog.Open(SETTINGS_DIALOG_ID);
        } catch (err) {
            Toast.Error("Basalt Server Control", messageOf(err));
        }
    }

    // Resolves the API key for a probe: keyring first, legacy plaintext
    // store field as fallback (migrated to the keyring on first use).
    async function currentApiKey(settings) {
        const secret = await readSecretApiKey();
        if (secret !== null) return secret.trim();
        const legacy = textOf(settings.apiKey).trim();
        if (legacy !== "" && secretsAvailable()) {
            try {
                if (await writeSecretApiKey(legacy)) {
                    settingsStore.Set(Object.assign({}, readSettings(), { apiKey: "" }));
                }
            } catch (err) {
                // Keep using the legacy value for this probe.
            }
        }
        return legacy;
    }

    async function saveSettings() {
        const rawUrl = urlEditor.Text();
        const remote = sshTargetEditor.Text().trim() !== "";
        if (serverUrlError(rawUrl) !== "" || sshTargetError(sshTargetEditor.Text()) !== "" ||
            sshKeyPathError(sshKeyEditor.Text()) !== "" ||
            apiKeyError(apiKeyEditor.Text().trim()) !== "" ||
            commandError(launchEditor.Text(), remote) !== "" ||
            (closeEditor.Text().trim() !== "" && commandError(closeEditor.Text(), remote) !== "")) {
            dialogChanged.Fire();
            return false;
        }
        const apiKey = apiKeyEditor.Text().trim();
        const next = {
            url: normalizeBaseUrl(rawUrl),
            // The key itself goes to the OS keyring when one exists; the
            // plaintext store field is only a fallback for keyring-less hosts.
            apiKey: secretsAvailable() ? "" : apiKey,
            sshTarget: sshTargetEditor.Text().trim(),
            sshKeyPath: sshKeyEditor.Text().trim(),
            launch: launchEditor.Text().trim(),
            stop: closeEditor.Text().trim(),
        };
        const previous = readSettings();
        // The key counts toward `same` only on keyring-less hosts, where it
        // is stored in the plaintext store field; with a keyring the key is
        // written separately above regardless.
        const same = previous.url === next.url &&
            (secretsAvailable() || previous.apiKey === next.apiKey) &&
            previous.sshTarget === next.sshTarget && previous.sshKeyPath === next.sshKeyPath &&
            previous.launch === next.launch && previous.stop === next.stop;
        if (!same) {
            try { settingsStore.Set(next); } catch (err) { /* keep going; re-probe below */ }
        }
        if (secretsAvailable()) {
            if (apiKey === "") {
                await deleteSecretApiKey();
            } else if (!(await writeSecretApiKey(apiKey))) {
                // Fail closed: the key was not stored anywhere.
                Toast.Error("Could not save API key", "The OS keyring rejected the key; it was not stored");
                return false;
            }
        }
        dialogChanged.Fire();
        requestHealth();
        return true;
    }

    function setHealth(next) {
        if (disposed) return;
        next.key = JSON.stringify(next);
        if (health.key === next.key) return;
        health = next;
        changed.Fire();
    }

    async function fetchJson(url, headers) {
        const request = { url: url, method: "GET", timeout: SERVER_TIMEOUT_SECONDS };
        if (headers) request.headers = headers;
        try {
            const res = await Http.FetchAsync(request);
            if (res && typeof res === "object") return res;
            return { ok: false, status: 0, headers: {}, text: "" };
        } catch (err) {
            return { ok: false, status: 0, headers: {}, text: "", error: messageOf(err) };
        }
    }

    // Online when /health answers (Basalt-style) or /v1/models answers with a
    // model list. Anything unreachable or erroring counts as offline.
    async function probeServer(endpoint, apiKey) {
        const healthRes = await fetchJson(endpoint.healthUrl);
        if (healthRes.status === 0) return { state: "offline" };
        if (healthRes.ok) return { state: "online" };
        const headers = apiKey !== "" ? { Authorization: "Bearer " + apiKey } : null;
        const modelsRes = await fetchJson(endpoint.modelsUrl, headers);
        if (modelsRes.ok) return { state: "online" };
        return { state: "offline" };
    }

    function launchActive() {
        return launchUntil > 0 && System.Now() < launchUntil;
    }

    function registerUnreachable() {
        if (launchUntil > 0 && System.Now() >= launchUntil) launchUntil = 0;
        if (stopUntil > 0 && System.Now() >= stopUntil) stopUntil = 0;
        if (launchUntil > 0) setHealth({ state: "launching" });
        else if (stopUntil > 0) setHealth({ state: "stopping" });
        else setHealth({ state: "offline" });
    }

    function clearHealthDeadline() {
        if (healthDeadline) { healthDeadline.cancel(); healthDeadline = null; }
    }

    function pollSeconds() {
        if ((launchUntil > 0 && System.Now() < launchUntil) || (stopUntil > 0 && System.Now() < stopUntil)) {
            return LAUNCH_POLL_SECONDS;
        }
        return isSessionRoute() ? POLL_ACTIVE_SECONDS : POLL_IDLE_SECONDS;
    }

    function scheduleHealth() {
        if (disposed) return;
        if (healthTimer) { healthTimer.cancel(); healthTimer = null; }
        healthTimer = task.delay(pollSeconds(), () => {
            healthTimer = null;
            task.spawn(pollHealth);
        });
    }

    async function pollHealth(force) {
        if (disposed) return;
        if (healthInFlight && force !== true) return;
        healthInFlight = true;
        healthAttempt += 1;
        const attempt = healthAttempt;
        clearHealthDeadline();
        healthDeadline = task.delay(SERVER_DEADLINE_SECONDS, () => {
            healthDeadline = null;
            if (disposed || healthAttempt !== attempt) return;
            healthAttempt += 1;
            healthInFlight = false;
            registerUnreachable();
            scheduleHealth();
        });
        const current = readSettings();
        const endpoint = parseServerUrl(current.url);
        let result = null;
        if (endpoint === null) {
            result = { state: "invalid" };
        } else {
            try {
                result = await probeServer(endpoint, await currentApiKey(current));
            } catch (err) {
                result = { state: "offline" };
            }
        }
        if (disposed || healthAttempt !== attempt) return;
        clearHealthDeadline();
        healthInFlight = false;
        if (!result || typeof result !== "object") result = { state: "offline" };
        if (result.state === "offline") {
            stopUntil = 0;
            registerUnreachable();
        } else if (stopUntil > 0 && System.Now() < stopUntil) {
            setHealth({ state: "stopping" });
        } else {
            stopUntil = 0;
            launchUntil = 0;
            setHealth(result);
        }
        scheduleHealth();
    }

    function requestHealth() {
        if (disposed) return;
        if (healthTimer) { healthTimer.cancel(); healthTimer = null; }
        task.spawn(pollHealth, true);
    }

    // Human-readable failure for a spawn that exited non-zero. SSH failures
    // (exit 255) get a pointer at the usual causes: unreachable host, key
    // auth, or an unaccepted host key.
    function failureMessage(remote, exit, errText) {
        if (errText !== "") return errText;
        if (remote !== null && exit && typeof exit.code === "number" && exit.code === SSH_FAILURE_EXIT_CODE) {
            return "SSH to " + remote.target + " failed (code 255). Check the target and identity file, that the host is reachable, and that you accepted its host key with a manual ssh.";
        }
        return "Exited with code " + String(exit && typeof exit.code === "number" ? exit.code : "");
    }

    // Detached spawn spec for a command line. In remote mode the command is
    // wrapped in ssh and travels as a single argument so the remote shell
    // parses it; BatchMode keeps ssh from hanging on a prompt (a detached
    // process has no terminal) and ConnectTimeout bounds an unreachable
    // host. Locally, batch files go through `start` so they get their own
    // console window and other programs run directly.
    function commandSpec(command, remote) {
        const isRemote = remote !== null && remote !== undefined;
        if (commandError(command, isRemote) !== "") return null;
        if (isRemote) {
            const args = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=" + SSH_CONNECT_TIMEOUT_SECONDS];
            if (remote.keyPath !== "") args.push("-i", remote.keyPath);
            args.push(remote.target, command);
            return { spec: { program: "ssh", args: args, detached: true }, label: "ssh " + remote.target };
        }
        const tokens = splitCommand(command);
        if (tokens.length === 0) return null;
        const program = tokens[0];
        const rest = tokens.slice(1);
        const isBatch = /\.(cmd|bat)$/i.test(program);
        const spec = isBatch
            ? { program: "cmd.exe", args: ["/d", "/s", "/c", "start", "", program].concat(rest), detached: true }
            : { program: program, args: rest, detached: true };
        return { spec: spec, label: basename(program) || program };
    }

    function launchServer() {
        const s = readSettings();
        const command = s.launch.trim();
        if (command === "") { requestHealth(); return; }
        const remote = remoteMode(s);
        const built = commandSpec(command, remote);
        if (!built) {
            Toast.Error("Could not start server", commandError(command, remote !== null));
            requestHealth();
            return;
        }
        const spec = built.spec;
        const startedAt = System.Now();
        let handle = null;
        try {
            handle = Process.Spawn(spec);
        } catch (err) {
            launchUntil = 0;
            Toast.Error("Could not start server", messageOf(err));
            requestHealth();
            return;
        }
        launchUntil = System.Now() + LAUNCH_WINDOW_MS;
        stopUntil = 0;
        setHealth({ state: "launching" });
        if (handle && handle.Exited && typeof handle.Exited.Connect === "function") {
            handle.Exited.Connect((exit) => {
                if (disposed || !exit) return;
                if (!launchActive()) return;
                if (System.Now() - startedAt > LAUNCH_FAILURE_WINDOW_MS) return;
                const errText = typeof exit.error === "string" ? exit.error : "";
                const badCode = typeof exit.code === "number" && exit.code !== 0;
                if (errText === "" && !badCode) return;
                launchUntil = 0;
                Toast.Error("Could not start server", failureMessage(remote, exit, errText));
                setHealth({ state: "offline" });
            });
        }
        Toast.Info("Starting server", built.label);
        requestHealth();
    }

    function stopServer() {
        const s = readSettings();
        const command = s.stop.trim();
        if (command === "") {
            Toast.Error("No close command configured", "Set a close command in Basalt Server Control settings");
            requestHealth();
            return;
        }
        const remote = remoteMode(s);
        const built = commandSpec(command, remote);
        if (!built) {
            Toast.Error("Could not stop server", commandError(command, remote !== null));
            requestHealth();
            return;
        }
        const spec = built.spec;
        const startedAt = System.Now();
        let handle = null;
        try {
            handle = Process.Spawn(spec);
        } catch (err) {
            stopUntil = 0;
            Toast.Error("Could not stop server", messageOf(err));
            requestHealth();
            return;
        }
        stopUntil = System.Now() + STOP_WINDOW_MS;
        launchUntil = 0;
        setHealth({ state: "stopping" });
        if (handle && handle.Exited && typeof handle.Exited.Connect === "function") {
            handle.Exited.Connect((exit) => {
                if (disposed || !exit) return;
                if (stopUntil === 0 || System.Now() >= stopUntil) return;
                if (System.Now() - startedAt > LAUNCH_FAILURE_WINDOW_MS) return;
                const errText = typeof exit.error === "string" ? exit.error : "";
                const badCode = typeof exit.code === "number" && exit.code !== 0;
                if (errText === "" && !badCode) return;
                stopUntil = 0;
                Toast.Error("Could not stop server", failureMessage(remote, exit, errText));
                setHealth({ state: "online" });
            });
        }
        Toast.Info("Stopping server", built.label);
        requestHealth();
    }

    function renderBar(view) {
        const s = readSettings();
        const endpoint = parseServerUrl(s.url);
        const host = endpoint ? endpoint.host : s.url;
        const actions = [
            ui.iconButton({
                key: "basalt-server-control-settings",
                icon: "settings-gear",
                label: "Basalt Server Control settings",
                help: "Change server URL, API key, SSH target, and the launch and stop commands",
                variant: "ghost",
                size: "small",
                onPress: view.Handler(() => { openSettingsDialog(); }),
            }),
            ui.iconButton({
                key: "basalt-server-control-refresh",
                icon: "refresh",
                label: "Re-check server",
                help: "Re-check whether the server is up",
                variant: "ghost",
                size: "small",
                onPress: view.Handler(() => { requestHealth(); }),
            }),
        ];
        let dotColor = "text-muted";
        let label = "Checking server…";
        let detail = null;
        if (health.state === "invalid") {
            dotColor = "status-danger";
            label = "Check server URL";
        } else if (health.state === "offline") {
            dotColor = "status-danger";
            label = "Server offline — " + host;
            if (s.launch.trim() !== "") {
                actions.unshift(ui.button({
                    key: "basalt-server-control-start",
                    text: "Start server",
                    variant: "contrast",
                    size: "small",
                    onPress: view.Handler(() => { launchServer(); }),
                }));
            } else {
                detail = "No launch command configured — open settings to set one.";
            }
        } else if (health.state === "launching") {
            dotColor = "status-info";
            label = "Starting server — " + host;
        } else if (health.state === "stopping") {
            dotColor = "status-info";
            label = "Stopping server — " + host;
        } else {
            dotColor = "status-success";
            label = "Server online — " + host;
            if (s.stop.trim() !== "") {
                const remote = remoteMode(s);
                actions.unshift(ui.iconButton({
                    key: "basalt-server-control-stop",
                    icon: "stop",
                    label: "Stop server",
                    help: remote !== null ? "Stop the server on " + remote.target + " through SSH" : "Stop the server with " + s.stop,
                    variant: "ghost",
                    size: "small",
                    onPress: view.Handler(() => { stopServer(); }),
                }));
            }
        }
        const rowChildren = [
            ui.text("●", { size: 11, color: dotColor, noWrap: true }),
            ui.text(label, { size: 12, weight: "semibold", color: "text-base", truncate: true }),
            ui.spacer(),
        ];
        for (const node of actions) rowChildren.push(node);
        const children = [ui.row({ w: "full", align: "center", gap: 8 }, rowChildren)];
        if (detail) children.push(ui.text(detail, { size: 11, color: "text-weaker", truncate: true }));
        return ui.col(
            {
                key: "basalt-server-control",
                w: "full",
                gap: 4,
                pad: 8,
                fill: "surface-1",
                border: "border-weak",
                radius: 10,
            },
            children
        );
    }

    // composer.before draws above the composer on both the draft
    // (new-session) typing bar and active sessions, so the Start/Stop
    // control is always in reach.
    function renderSessionSlot(view, props) {
        return renderBar(view);
    }

    function fieldGroup(label, control, hint, isError) {
        const children = [ui.text(label, FIELD_LABEL), control];
        if (hint) children.push(ui.text(hint, isError ? FIELD_ERROR : FIELD_HINT));
        return ui.col(FIELD_GROUP, children);
    }

    function renderSettingsDialog(view) {
        const version = [
            "bsc-settings-v2",
            String(settingsStore.Version()),
            String(dialogChanged.Version()),
            String(urlEditor.Version()),
            String(apiKeyEditor.Version()),
            String(sshTargetEditor.Version()),
            String(sshKeyEditor.Version()),
            String(launchEditor.Version()),
            String(closeEditor.Version()),
        ].join("|");
        return view.Memo("basalt-server-control-settings", version, () => {
            const err = serverUrlError(urlEditor.Text());
            const targetErr = sshTargetError(sshTargetEditor.Text());
            const keyPathErr = sshKeyPathError(sshKeyEditor.Text());
            const remoteActive = sshTargetEditor.Text().trim() !== "";
            const remoteLabel = sshTargetEditor.Text().trim();
            const launchErr = commandError(launchEditor.Text(), remoteActive);
            const closeErr = closeEditor.Text().trim() === "" ? "" : commandError(closeEditor.Text(), remoteActive);
            return ui.col(DIALOG_ROOT, [
                ui.dialogHeader({
                    title: "Basalt Server Control",
                    description: "Server URL, optional API key, optional SSH target, and the commands that start and stop it",
                }),
                ui.box(DIALOG_DIVIDER),
                ui.col(DIALOG_BODY, [
                    fieldGroup(
                        "SERVER URL",
                        ui.field({
                            key: "basalt-server-control-settings-url",
                            editor: urlEditor,
                            w: "full",
                            size: "normal",
                            dir: "ltr",
                            mono: true,
                            icon: "globe",
                            placeholder: DEFAULT_SERVER_URL,
                            invalid: err !== "",
                        }),
                        err !== "" ? err : "Base URL of an OpenAI-compatible API. Health is probed at /health, then /models.",
                        err !== ""
                    ),
                    fieldGroup(
                        "API KEY",
                        ui.field({
                            key: "basalt-server-control-settings-key",
                            editor: apiKeyEditor,
                            w: "full",
                            size: "normal",
                            dir: "ltr",
                            secure: true,
                            icon: "lock",
                            placeholder: "Optional",
                        }),
                        "Optional bearer token sent to /models. Stored in the OS keyring (Secrets service) when available."
                    ),
                    fieldGroup(
                        "SSH TARGET",
                        ui.field({
                            key: "basalt-server-control-settings-ssh-target",
                            editor: sshTargetEditor,
                            w: "full",
                            size: "normal",
                            dir: "ltr",
                            mono: true,
                            icon: "globe",
                            placeholder: "user@hostname",
                            invalid: targetErr !== "",
                        }),
                        targetErr !== "" ? targetErr : (remoteActive
                            ? "The launch and stop commands below run on this host through SSH instead of locally. Key-based auth only (ssh-agent or an identity file); run ssh manually once to accept a new host's key."
                            : "Optional. Set user@host to run the launch and stop commands on a remote machine through SSH — for a server you would otherwise start by logging into another PC."),
                        targetErr !== ""
                    ),
                    fieldGroup(
                        "SSH IDENTITY FILE",
                        ui.field({
                            key: "basalt-server-control-settings-ssh-key",
                            editor: sshKeyEditor,
                            w: "full",
                            size: "normal",
                            dir: "ltr",
                            mono: true,
                            icon: "lock",
                            placeholder: "~/.ssh/id_ed25519",
                            invalid: keyPathErr !== "",
                        }),
                        keyPathErr !== "" ? keyPathErr : "Optional path to an SSH private key, used only when an SSH target is set. Leave empty to use your ssh-agent and default keys.",
                        keyPathErr !== ""
                    ),
                    fieldGroup(
                        "LAUNCH COMMAND",
                        ui.field({
                            key: "basalt-server-control-settings-launch",
                            editor: launchEditor,
                            w: "full",
                            size: "normal",
                            dir: "ltr",
                            mono: true,
                            icon: "terminal",
                            placeholder: remoteActive ? "start-basalt-all" : "C:\\path\\to\\start-server.cmd",
                            invalid: launchErr !== "",
                        }),
                        launchErr !== "" ? launchErr : remoteActive
                            ? "Runs on " + remoteLabel + " through SSH when you click Start server. It should start the server and return (service or backgrounded) so the SSH session does not stay open."
                            : "Runs when you click Start server while it is offline. .cmd and .bat files open in their own window. Absolute path required; no shell metacharacters.",
                        launchErr !== ""
                    ),
                    fieldGroup(
                        "CLOSE COMMAND",
                        ui.field({
                            key: "basalt-server-control-settings-close",
                            editor: closeEditor,
                            w: "full",
                            size: "normal",
                            dir: "ltr",
                            mono: true,
                            icon: "stop",
                            placeholder: remoteActive ? "stop-basalt" : "C:\\path\\to\\stop-server.cmd",
                            invalid: closeErr !== "",
                        }),
                        closeErr !== "" ? closeErr : remoteActive
                            ? "Runs on " + remoteLabel + " through SSH from the stop button while the server is up. Leave empty to disable stopping."
                            : "Runs from the stop button while the server is up. .cmd and .bat files open in their own window. Leave empty to disable stopping.",
                        closeErr !== ""
                    ),
                ]),
                ui.row(DIALOG_FOOTER, [
                    ui.spacer(),
                    ui.button({
                        key: "basalt-server-control-settings-cancel",
                        text: "Cancel",
                        variant: "neutral",
                        onPress: view.Handler(() => { Dialog.Close(); }),
                    }),
                    ui.button({
                        key: "basalt-server-control-settings-save",
                        text: "Save",
                        variant: "contrast",
                        disabled: err !== "" || targetErr !== "" || keyPathErr !== "" || launchErr !== "" || closeErr !== "",
                        onPress: view.Handler(() => { saveSettings(); }),
                    }),
                ]),
            ]);
        });
    }

    ctx.AddSlot({
        id: "basalt-server-control-bar",
        at: "composer.before",
        order: 90,
        render: (view, props) => renderSessionSlot(view, props),
    });

    ctx.AddDialog({
        id: SETTINGS_DIALOG_ID,
        title: "Basalt Server Control",
        size: "normal",
        render: (view) => renderSettingsDialog(view),
    });

    ctx.AddSetting({
        id: "basalt-server-control",
        title: "Basalt server control",
        description: "Server URL, optional API key, optional SSH target, and the commands that start and stop the server locally or on a remote host when it is offline or up",
        keywords: "basalt server launch stop start close url api key ssh remote",
        render: (view) =>
            ui.button({
                key: "basalt-server-control-configure",
                text: "Configure…",
                variant: "outline",
                size: "small",
                onPress: view.Handler(() => { openSettingsDialog(); }),
            }),
    });

    ctx.Disposing.Connect(() => {
        disposed = true;
        if (healthTimer) { healthTimer.cancel(); healthTimer = null; }
        clearHealthDeadline();
    });

    task.spawn(pollHealth);
});
