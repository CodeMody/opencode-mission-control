// Security validation for Basalt Server Control: URL userinfo/transport
// rules and launch/stop command validation. Run from the repository root:
//   node basalt-server-control/tests/security.test.cjs basalt-server-control/init.js
const assert = require("assert");
const fs = require("fs");

const pluginPath = process.argv[2];
if (!pluginPath) throw new Error("Usage: node basalt-server-control/tests/security.test.cjs <plugin/init.js>");

function signal() {
    const listeners = [];
    return {
        Connect(l) { listeners.push(l); },
        Disconnect(l) { const i = listeners.indexOf(l); if (i >= 0) listeners.splice(i, 1); },
        Fire(...args) { listeners.slice().forEach((l) => l(...args)); },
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

let source = fs.readFileSync(pluginPath, "utf8");
const closing = source.lastIndexOf("\n});");
assert(closing >= 0, "plugin setup closing not found");
source = source.slice(0, closing) + `
    ctx.__test = { parseServerUrl, serverUrlError, commandError, commandSpec, splitCommand, currentApiKey, apiKeyError, sshKeyPathError, readSettings, settingsStore };
` + source.slice(closing);

const stores = new Map();
const secrets = new Map();
const ui = new Proxy({}, {
    get(_target, name) {
        return (...args) => ({ node: String(name) });
    },
});
const services = {
    App: { Platform: "windows", Route: () => ({ kind: "draft" }), RouteChanged: signal() },
    Dialog: { Open() {}, Close() {}, IsOpen() { return false; } },
    Http: { FetchAsync: async () => ({ ok: false, status: 0, headers: {}, json: null, text: "" }) },
    Process: { Spawn() { return { Exited: signal() }; }, RunAsync: async () => ({ ok: false, stdout: "" }) },
    Secrets: {
        Available: () => true,
        async GetAsync(key) { return secrets.has(key) ? secrets.get(key) : null; },
        async SetAsync(key, value) { secrets.set(key, value); return true; },
        async DeleteAsync(key) { secrets.delete(key); return true; },
    },
    Store: { Value(name, initial) { if (!stores.has(name)) stores.set(name, store(initial)); return stores.get(name); } },
    System: { Now: () => Date.now() },
    Toast: { Error() {}, Info() {}, Success() {}, Warning() {} },
};
const ctx = {
    GetService: (name) => services[name],
    CreateSignal: signal,
    CreateEditor: editor,
    AddSlot() {}, AddDialog() {}, AddSetting() {},
    Disposing: signal(),
};
const moduleUnderTest = { exports: {} };
const plugin = { defineWindow: (setup) => ({ setup }) };
const task = { spawn() { return { cancel() {} }; }, delay() { return { cancel() {} }; } };
new Function("require", "module", "exports", "task", source)(
    (name) => {
        if (name === "@opencode/plugin") return plugin;
        if (name === "@opencode/ui") return ui;
        throw new Error("Unexpected require: " + name);
    },
    moduleUnderTest, moduleUnderTest.exports, task
);
moduleUnderTest.exports.setup(ctx);
const test = ctx.__test;
assert(test, "test hooks missing");

// URL: userinfo must be rejected everywhere, not just hidden from display.
assert.strictEqual(test.parseServerUrl("http://user:pass@127.0.0.1:8080/v1"), null);
assert.strictEqual(test.parseServerUrl("https://user@127.0.0.1/v1"), null);
assert.strictEqual(test.parseServerUrl("user:pass@127.0.0.1:8080/v1"), null);
assert.strictEqual(
    test.serverUrlError("http://user:pass@127.0.0.1:8080/v1"),
    "The server URL cannot contain a username or password"
);
assert.strictEqual(test.parseServerUrl("http://127.0.0.1:8080/v1") !== null, true);
assert.strictEqual(test.parseServerUrl("http://127.0.0.1:8080/v1").host, "127.0.0.1:8080");

// URL: plain http only for loopback/private hosts.
assert.strictEqual(test.parseServerUrl("http://example.test/v1"), null);
assert.strictEqual(test.parseServerUrl("http://8.8.8.8/v1"), null);
assert.strictEqual(test.parseServerUrl("https://example.test/v1") !== null, true);
assert.strictEqual(test.parseServerUrl("http://192.168.1.10:8080/v1") !== null, true);
assert.strictEqual(test.parseServerUrl("http://[::1]:8080/v1") !== null, true);
assert(/https/.test(test.serverUrlError("http://example.test/v1")));

// URL: malformed authorities and dot-dot paths rejected.
assert.strictEqual(test.parseServerUrl("http://127.0.0.1:99999/v1"), null);
assert.strictEqual(test.parseServerUrl("http://127.0.0.1:abc/v1"), null);
assert.strictEqual(test.parseServerUrl("http://127.0.0.1\\@evil.test/v1"), null);
assert.strictEqual(test.parseServerUrl("http://127.0.0.1/../v1"), null);
assert.strictEqual(test.parseServerUrl("http://fe80.example.com/v1"), null);
assert.strictEqual(test.parseServerUrl("http://010.010.010.010/v1"), null);
assert.strictEqual(test.parseServerUrl("http://[fe80::1]:8080/v1") !== null, true);
assert.strictEqual(test.parseServerUrl("http://[febf::1]:8080/v1") !== null, true);
assert.strictEqual(test.parseServerUrl("http://0x7f.0.0.1/v1"), null);
assert.strictEqual(test.parseServerUrl("http://0177.0.0.1/v1"), null);
assert.strictEqual(test.parseServerUrl("http://127.1/v1"), null);
assert.strictEqual(test.parseServerUrl("http://2130706433/v1"), null);

// Commands: legitimate absolute-path batch/exe commands accepted.
assert.strictEqual(test.commandError("D:\\Basalt\\launchers\\start-basalt-all.cmd"), "");
assert.strictEqual(test.commandError("C:\\Tools\\start.exe --flag value"), "");
assert.strictEqual(test.commandError("/usr/local/bin/start-server.sh"), "");
const spec = test.commandSpec("D:\\Basalt\\launchers\\start-basalt-all.cmd");
assert(spec, "batch command builds a spec");
assert.strictEqual(spec.spec.program, "cmd.exe");
assert.deepStrictEqual(spec.spec.args.slice(0, 4), ["/d", "/s", "/c", "start"]);

// Commands: shell metacharacters and control characters rejected, even quoted.
assert(test.commandError("D:\\x.cmd & calc.exe") !== "");
assert(test.commandError("D:\\x.cmd | more") !== "");
assert(test.commandError("D:\\x.cmd > out.txt") !== "");
assert(test.commandError("D:\\x.cmd \"a & b\"") !== "");
assert(test.commandError("D:\\x.cmd\ncalc.exe") !== "");
assert.strictEqual(test.commandSpec("D:\\x.cmd & calc.exe"), null);
assert(test.commandError("D:\\x.cmd %PATH%") !== "");
assert(test.commandError("D:\\x.cmd !VAR!") !== "");
assert.strictEqual(test.commandSpec("D:\\x.cmd %PATH%"), null);
assert(test.commandError("C:\\Windows\\System32\\cmd.exe /c start-server.cmd") !== "");
assert.strictEqual(test.commandSpec("C:\\Windows\\System32\\cmd.exe /c start-server.cmd"), null);

// Commands: bare/relative program names rejected (PATH hijack surface).
assert(test.commandError("start-basalt-all.cmd") !== "");
assert(test.commandError("basalt.exe") !== "");
assert(test.commandError(".\\start.cmd") !== "");
assert(test.commandError("tools\\start.cmd") !== "");
assert.strictEqual(test.commandSpec("basalt.exe"), null);

// Commands: empty is an error at validation level (stopServer allows empty
// separately, before commandSpec is consulted).
assert(test.commandError("") !== "");
assert.strictEqual(test.commandSpec(""), null);

// Commands: remote (ssh) mode only rejects control characters — the remote
// shell legitimately parses metacharacters and bare program names.
assert.strictEqual(test.commandError("bash -lc 'start-server && wait'", true), "");
assert.strictEqual(test.commandError("systemctl start basalt", true), "");
assert(test.commandError("start-server\x01", true) !== "");
const remoteSpec = test.commandSpec("bash -lc 'start-server && wait'", { target: "user@box", keyPath: "" });
assert(remoteSpec && remoteSpec.spec.program === "ssh", "remote command wraps in ssh");
assert.strictEqual(test.commandSpec("bash -lc 'x'", null), null, "bare program rejected locally");

(async () => {
// API keys: keyring first, legacy store key migrated once and cleared.
test.settingsStore.Set({ ...test.readSettings(), apiKey: "synthetic-legacy-key" });
assert.strictEqual(await test.currentApiKey(test.readSettings()), "synthetic-legacy-key");
assert.strictEqual(secrets.get("api-key"), "synthetic-legacy-key");
assert.strictEqual(test.readSettings().apiKey, "", "legacy plaintext key cleared after migration");
secrets.set("api-key", "synthetic-keyring-key");
test.settingsStore.Set({ ...test.readSettings(), apiKey: "synthetic-stale-key" });
assert.strictEqual(await test.currentApiKey(test.readSettings()), "synthetic-keyring-key");

// API key and SSH identity file validation.
assert.strictEqual(test.apiKeyError("sk-valid-key"), "");
assert(test.apiKeyError("sk bad") !== "");
assert(test.apiKeyError("sk\nbad") !== "");
assert.strictEqual(test.sshKeyPathError(""), "");
assert.strictEqual(test.sshKeyPathError("C:\\Users\\me\\.ssh\\id_ed25519"), "");
assert(test.sshKeyPathError("-oProxyCommand=x") !== "");
assert(test.sshKeyPathError("key\x01path") !== "");

console.log("Basalt Server Control security validation passed: " + pluginPath);
})().catch((error) => { console.error(error); process.exitCode = 1; });
