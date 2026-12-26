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

function parseServerUrl(raw) {
    const normalized = normalizeBaseUrl(raw);
    if (normalized === "") return null;
    const match = /^(https?):\/\/([^\/?#\s]+)([^?#\s]*)$/i.exec(normalized);
    if (!match) return null;
    const scheme = match[1].toLowerCase();
    const authority = match[2];
    // Credentials must never be embedded in the URL: reject userinfo instead
    // of hiding it from the display host (matches Mission Control's policy).
    if (authority.indexOf("@") >= 0) return null;
    const displayHost = authority;
    let path = match[3] || "";
    while (path.length > 1 && path.charAt(path.length - 1) === "/") path = path.slice(0, -1);
    path = path.replace(/\/chat\/completions$/i, "");
    if (path === "/") path = "";
    const base = scheme + "://" + authority + path;
    const origin = scheme + "://" + authority;
    const apiRoot = path === "" || path === "/" ? base + "/v1" : base;
    const modelsUrl = /\/models$/i.test(apiRoot) ? apiRoot : apiRoot + "/models";
    return { raw: normalized, base: base, host: displayHost, origin: origin, apiUrl: apiRoot, modelsUrl: modelsUrl, healthUrl: origin + "/health" };
}

function serverUrlError(raw) {
    const text = textOf(raw).trim();
    if (text === "") return "Enter the server URL, for example http://127.0.0.1:8080/v1";
    if (/\s/.test(text)) return "The URL cannot contain spaces";
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\/[^\/?#\s]*@/.test(text)) {
        return "The server URL cannot contain a username or password";
    }
    if (parseServerUrl(text) === null) return "Use an http:// or https:// URL, for example http://127.0.0.1:8080/v1";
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

    function openSettingsDialog() {
        if (disposed) return;
        syncEditors();
        dialogChanged.Fire();
        try {
            Dialog.Open(SETTINGS_DIALOG_ID);
        } catch (err) {
            Toast.Error("Basalt Server Control", messageOf(err));
        }
    }

    function saveSettings() {
        const rawUrl = urlEditor.Text();
        if (serverUrlError(rawUrl) !== "" || sshTargetError(sshTargetEditor.Text()) !== "") { dialogChanged.Fire(); return false; }
        const next = {
            url: normalizeBaseUrl(rawUrl),
            apiKey: apiKeyEditor.Text().trim(),
            sshTarget: sshTargetEditor.Text().trim(),
            sshKeyPath: sshKeyEditor.Text().trim(),
            launch: launchEditor.Text().trim(),
            stop: closeEditor.Text().trim(),
        };
        const previous = readSettings();
        const same = previous.url === next.url && previous.apiKey === next.apiKey &&
            previous.sshTarget === next.sshTarget && previous.sshKeyPath === next.sshKeyPath &&
            previous.launch === next.launch && previous.stop === next.stop;
        if (!same) {
            try { settingsStore.Set(next); } catch (err) { /* keep going; re-probe below */ }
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
                result = await probeServer(endpoint, current.apiKey);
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
        if (remote !== null) {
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
            Toast.Error("Could not start server", "The launch command is empty");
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
            Toast.Error("Could not stop server", "The close command is empty");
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
            const remoteActive = sshTargetEditor.Text().trim() !== "";
            const remoteLabel = sshTargetEditor.Text().trim();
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
                        "Optional bearer token sent to /models. Stored locally in OpenCode's plugin store."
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
                        }),
                        "Optional path to an SSH private key, used only when an SSH target is set. Leave empty to use your ssh-agent and default keys."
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
                        }),
                        remoteActive
                            ? "Runs on " + remoteLabel + " through SSH when you click Start server. It should start the server and return (service or backgrounded) so the SSH session does not stay open."
                            : "Runs when you click Start server while it is offline. .cmd and .bat files open in their own window."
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
                        }),
                        remoteActive
                            ? "Runs on " + remoteLabel + " through SSH from the stop button while the server is up. Leave empty to disable stopping."
                            : "Runs from the stop button while the server is up. .cmd and .bat files open in their own window. Leave empty to disable stopping."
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
                        disabled: err !== "" || targetErr !== "",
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
