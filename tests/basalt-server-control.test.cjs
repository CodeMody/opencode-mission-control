const assert = require("assert");
const fs = require("fs");

const pluginPath = process.argv[2];
if (!pluginPath) throw new Error("Usage: node tests/basalt-server-control.test.cjs <basalt-server-control/init.js>");

function signal() {
    const listeners = [];
    return {
        Connect(listener) { listeners.push(listener); },
        Disconnect(listener) {
            const index = listeners.indexOf(listener);
            if (index >= 0) listeners.splice(index, 1);
        },
        Fire(...args) { listeners.forEach((listener) => listener(...args)); },
        Version() { return 0; },
    };
}

function editor(initial) {
    let value = initial;
    return {
        Text() { return value; },
        SetText(next) { value = String(next); },
        Version() { return 0; },
        Changed: signal(),
        Submitted: signal(),
    };
}

function store(initial) {
    let value = initial;
    const result = {
        Get() { return value; },
        Set(next) { value = next; result.Changed.Fire(); },
        Version() { return 0; },
        Changed: signal(),
    };
    return result;
}

function loadPlugin() {
    let source = fs.readFileSync(pluginPath, "utf8");
    const closing = source.lastIndexOf("\n});");
    assert(closing >= 0, "plugin setup closing not found");
    source = source.slice(0, closing) + `
    ctx.__test = {
        splitCommand,
        serverUrlError,
        parseServerUrl,
        sshTargetError,
        remoteMode,
        commandSpec,
        readSettings,
        saveSettings,
        syncEditors,
        launchServer,
        stopServer,
        settingsStore,
        getHealth: () => health,
        urlEditor,
        apiKeyEditor,
        sshTargetEditor,
        sshKeyEditor,
        launchEditor,
        closeEditor,
    };
` + source.slice(closing);

    const requests = [];
    const spawns = [];
    const handles = [];
    const toasts = [];
    const stores = new Map();
    let httpResponder = async () => ({ ok: false, status: 0, headers: {}, text: "" });
    const services = {
        App: { Route: () => ({ kind: "session" }) },
        Dialog: { Open() {}, Close() {}, IsOpen() { return false; } },
        Http: {
            async FetchAsync(request) {
                requests.push(request);
                return httpResponder(request);
            },
        },
        Process: {
            Spawn(spec) {
                spawns.push(spec);
                const handle = { Exited: signal() };
                handles.push(handle);
                return handle;
            },
        },
        Store: {
            Value(name, initial) {
                if (!stores.has(name)) stores.set(name, store(initial));
                return stores.get(name);
            },
        },
        System: { Now: () => 1700000000000 },
        Toast: {
            Error(title, message) { toasts.push({ kind: "error", title, message }); },
            Info(title, message) { toasts.push({ kind: "info", title, message }); },
            Success(title, message) { toasts.push({ kind: "success", title, message }); },
            Warning(title, message) { toasts.push({ kind: "warning", title, message }); },
        },
    };
    const ctx = {
        GetService(name) { return services[name]; },
        CreateSignal: signal,
        CreateEditor: editor,
        AddSlot() {},
        AddDialog() {},
        AddSetting() {},
        Disposing: signal(),
    };
    // task.spawn is a no-op so setup-time polling never races the assertions.
    const task = {
        spawn() { return { cancel() {} }; },
        delay() { return { cancel() {} }; },
    };
    const moduleUnderTest = { exports: {} };
    const plugin = { defineWindow: (setup) => ({ setup }) };
    const ui = new Proxy({}, {
        get() {
            return (...args) => ({ node: "ui" });
        },
    });
    const requireMock = (name) => {
        if (name === "@opencode/plugin") return plugin;
        if (name === "@opencode/ui") return ui;
        throw new Error("Unexpected require: " + name);
    };
    new Function("require", "module", "exports", "task", source)(
        requireMock,
        moduleUnderTest,
        moduleUnderTest.exports,
        task
    );
    moduleUnderTest.exports.setup(ctx);
    assert(ctx.__test, "test hooks were not installed");
    return {
        test: ctx.__test,
        requests,
        spawns,
        handles,
        toasts,
        setHttp(responder) { httpResponder = responder; },
    };
}

async function main() {
    const harness = loadPlugin();
    const { test } = harness;

    // --- Pure helpers ---
    assert.deepStrictEqual(test.splitCommand('ssh user@pc "a b"'), ["ssh", "user@pc", "a b"]);

    // URL userinfo is rejected: credentials must never be embedded in the URL.
    assert.strictEqual(test.serverUrlError("http://127.0.0.1:8080/v1"), "");
    assert.notStrictEqual(test.serverUrlError("http://user:pass@127.0.0.1:8080/v1"), "");
    assert.notStrictEqual(test.serverUrlError("http://user@127.0.0.1:8080/v1"), "");
    assert.strictEqual(test.parseServerUrl("http://user@127.0.0.1:8080/v1"), null);
    assert.notStrictEqual(test.parseServerUrl("http://127.0.0.1:8080/v1"), null);
    assert.strictEqual(test.sshTargetError(""), "");
    assert.strictEqual(test.sshTargetError("  codemody@pc2  "), "");
    assert.notStrictEqual(test.sshTargetError("user@pc two"), "");
    assert.notStrictEqual(test.sshTargetError("-oProxyCommand=x"), "");
    assert.strictEqual(test.remoteMode({ sshTarget: "" }), null);
    assert.deepStrictEqual(
        test.remoteMode({ sshTarget: "u@h", sshKeyPath: " /k " }),
        { target: "u@h", keyPath: "/k" }
    );

    // --- Local spawn specs are unchanged ---
    const localCmd = test.commandSpec("D:\\Basalt\\launchers\\start-basalt-all.cmd", null);
    assert.strictEqual(localCmd.spec.program, "cmd.exe");
    assert.deepStrictEqual(localCmd.spec.args.slice(0, 5), ["/d", "/s", "/c", "start", ""]);
    assert.strictEqual(localCmd.label, "start-basalt-all.cmd");
    const localSh = test.commandSpec("/usr/bin/myserver --port 8080", null);
    assert.strictEqual(localSh.spec.program, "/usr/bin/myserver");
    assert.deepStrictEqual(localSh.spec.args, ["--port", "8080"]);
    assert.strictEqual(test.commandSpec("   ", null), null);

    // --- SSH spawn specs ---
    const sshCmd = test.commandSpec(
        "start-basalt-all",
        test.remoteMode({ sshTarget: "codemody@pc2", sshKeyPath: "" })
    );
    assert.strictEqual(sshCmd.spec.program, "ssh");
    assert.strictEqual(sshCmd.spec.detached, true);
    assert.deepStrictEqual(sshCmd.spec.args, [
        "-o", "BatchMode=yes", "-o", "ConnectTimeout=10",
        "codemody@pc2", "start-basalt-all",
    ]);
    assert.strictEqual(sshCmd.label, "ssh codemody@pc2");
    const sshKeyed = test.commandSpec(
        "stop basalt && echo done",
        test.remoteMode({ sshTarget: "u@h", sshKeyPath: "~/.ssh/id_ed25519" })
    );
    const keyIndex = sshKeyed.spec.args.indexOf("-i");
    assert.strictEqual(sshKeyed.spec.args[keyIndex + 1], "~/.ssh/id_ed25519");
    // The remote command travels as ONE argument so the remote shell parses it.
    assert.strictEqual(sshKeyed.spec.args[sshKeyed.spec.args.length - 1], "stop basalt && echo done");

    // --- Settings defaults + round-trip ---
    const defaults = test.readSettings();
    assert.strictEqual(defaults.sshTarget, "");
    assert.strictEqual(defaults.sshKeyPath, "");
    assert.strictEqual(defaults.url, "http://127.0.0.1:8080/v1");

    test.sshTargetEditor.SetText("codemody@pc2");
    test.sshKeyEditor.SetText("~/.ssh/id_ed25519");
    test.launchEditor.SetText("start-basalt-all");
    test.closeEditor.SetText("stop-basalt");
    assert.strictEqual(test.saveSettings(), true);
    const saved = test.readSettings();
    assert.strictEqual(saved.sshTarget, "codemody@pc2");
    assert.strictEqual(saved.sshKeyPath, "~/.ssh/id_ed25519");
    assert.strictEqual(saved.launch, "start-basalt-all");
    assert.strictEqual(saved.stop, "stop-basalt");

    // An invalid SSH target is rejected and never touches the store.
    test.sshTargetEditor.SetText("bad target");
    assert.strictEqual(test.saveSettings(), false);
    assert.strictEqual(test.readSettings().sshTarget, "codemody@pc2");
    test.sshTargetEditor.SetText("codemody@pc2");
    test.saveSettings();

    // --- launchServer in SSH mode ---
    harness.spawns.length = 0;
    harness.handles.length = 0;
    harness.toasts.length = 0;
    test.launchServer();
    assert.strictEqual(harness.spawns.length, 1);
    const launchSpec = harness.spawns[0];
    assert.strictEqual(launchSpec.program, "ssh");
    assert.strictEqual(launchSpec.args[launchSpec.args.length - 2], "codemody@pc2");
    assert.strictEqual(launchSpec.args[launchSpec.args.length - 1], "start-basalt-all");
    assert.strictEqual(test.getHealth().state, "launching");
    assert.ok(harness.toasts.some((t) => t.kind === "info" && t.title === "Starting server" && t.message === "ssh codemody@pc2"));

    // An SSH failure (exit 255) surfaces a targeted toast and goes offline.
    harness.toasts.length = 0;
    harness.handles[0].Exited.Fire({ code: 255, error: "" });
    assert.strictEqual(test.getHealth().state, "offline");
    const failToast = harness.toasts.find((t) => t.kind === "error");
    assert.ok(failToast, "expected an error toast");
    assert.ok(failToast.message.includes("codemody@pc2"));
    assert.ok(failToast.message.includes("255"));

    // --- launchServer in local mode still uses the plain command ---
    test.sshTargetEditor.SetText("");
    test.saveSettings();
    test.launchEditor.SetText("D:\\Basalt\\launchers\\start-basalt-all.cmd");
    test.saveSettings();
    harness.spawns.length = 0;
    test.launchServer();
    assert.strictEqual(harness.spawns[0].program, "cmd.exe");
    assert.strictEqual(test.readSettings().sshTarget, "");

    // --- stopServer in SSH mode ---
    test.sshTargetEditor.SetText("codemody@pc2");
    test.closeEditor.SetText("stop-basalt");
    test.saveSettings();
    harness.spawns.length = 0;
    harness.handles.length = 0;
    harness.toasts.length = 0;
    test.stopServer();
    const stopSpec = harness.spawns[0];
    assert.strictEqual(stopSpec.program, "ssh");
    assert.strictEqual(stopSpec.args[stopSpec.args.length - 1], "stop-basalt");
    assert.strictEqual(test.getHealth().state, "stopping");
    // A failed remote stop toasts and returns to online.
    harness.toasts.length = 0;
    harness.handles[0].Exited.Fire({ code: 255, error: "" });
    assert.strictEqual(test.getHealth().state, "online");
    const stopFail = harness.toasts.find((t) => t.kind === "error");
    assert.ok(stopFail, "expected a stop error toast");
    assert.ok(stopFail.message.includes("codemody@pc2"));

    console.log("Basalt Server Control mocked validation passed");
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});
