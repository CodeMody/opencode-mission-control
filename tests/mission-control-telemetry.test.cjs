const assert = require("assert");
const fs = require("fs");

const pluginPath = process.argv[2];
if (!pluginPath) throw new Error("Usage: node tests/mission-control-telemetry.test.cjs <plugin/init.js>");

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

function response(json, status = 200) {
    return { ok: status >= 200 && status < 300, status, headers: {}, json, text: "" };
}

function textResponse(text, status = 200) {
    return { ok: status >= 200 && status < 300, status, headers: {}, json: null, text };
}

function loadPlugin() {
    let source = fs.readFileSync(pluginPath, "utf8");
    const closing = source.lastIndexOf("\n});");
    assert(closing >= 0, "plugin setup closing not found");
    source = source.slice(0, closing) + `
    ctx.__test = {
        probeServer,
        interpretModels,
        parseServerUrl,
        healthPresentation,
        setHealth,
        resolveApiKey,
        parseEnvFile,
        serverUrlError,
        changed,
        sessionTodos,
        sessionTodosCache,
        sessionTodosPending,
        // Poll-cycle sequencing hooks: run a full poll and observe the
        // committed health object exactly as the render path sees it.
        pollHealth,
        getHealth: () => health,
        // Update-interval hooks: the user-controlled probe cadence.
        readSettings,
        pollSeconds,
        tickSeconds,
        serverStore,
        // Offline-backoff hooks: the effective delay and the streak behind it.
        effectivePollSeconds,
        getOfflineStreak: () => offlineStreak,
        setOfflineStreak: (value) => { offlineStreak = value; },
        // Session-bar state hooks: the minimal/expanded toggle and the
        // auto-collapse countdown.
        expandBar,
        collapseBar,
        toggleBar,
        getBarExpanded: () => barExpanded,
        BAR_COLLAPSE_SECONDS,
    };
` + source.slice(closing);

    const requests = [];
    const reads = [];
    const processCalls = [];
    const dialogOpens = [];
    const slots = [];
    const stores = new Map();
    let httpResponder = async () => response({ error: "not configured" }, 404);
    let workspaceResponder = async () => ({ text: "", error: "not found" });
    let processResponder = async () => ({ ok: true, stdout: "", stderr: "" });
    const services = {
        App: {
            Platform: "linux",
            Route: () => ({ kind: "draft", directory: "/workspace" }),
            RouteChanged: signal(),
        },
        Composer: {
            PickerChanged: signal(),
            Model: () => null,
            Agent: () => "",
            Directory: () => "/workspace",
        },
        Dialog: { Open(id) { dialogOpens.push(id); }, Close() {}, IsOpen() { return false; } },
        Http: {
            async FetchAsync(request) {
                requests.push(request);
                return httpResponder(request);
            },
        },
        I18n: {
            Number: (value) => String(value),
            Date: () => "",
            Locale: () => ({ id: "en" }),
        },
        Models: { Changed: signal(), Get: () => null },
        Process: {
            async RunAsync(spec) {
                processCalls.push(spec);
                return processResponder(spec);
            },
        },
        Sessions: { List: () => [], Routed: () => null },
        Server: {
            IsLocal: () => true,
            EncodeUri: encodeURIComponent,
            Resource: () => null,
            RequestAsync: async () => ({ ok: false }),
        },
        Store: {
            Value(name, initial) {
                if (!stores.has(name)) stores.set(name, store(initial));
                return stores.get(name);
            },
        },
        System: { Now: () => 1700000000000, UtcOffset: () => 0, CopyText() {} },
        Theme: { Current: () => ({ id: "default" }) },
        Toast: { Error() {}, Info() {}, Success() {} },
        Workspace: {
            async ReadFileAsync(path) {
                reads.push(path);
                return workspaceResponder(path);
            },
        },
    };
    // Keep the Disposing signal reachable: the toggle section fires it to
    // verify the cleanup cancels every armed timer.
    const disposing = signal();
    const ctx = {
        GetService(name) { return services[name]; },
        CreateSignal: signal,
        CreateEditor: editor,
        AddSlot(slot) { slots.push(slot); },
        AddDialog() {},
        AddSetting() {},
        Disposing: disposing,
    };
    // task.spawn is a no-op by default so setup-time polling never races the
    // assertions. Tests that need the spawned async work (the session-task
    // fetch) opt in with setSpawnRuns(true) and await flushSpawns().
    // task.delay records every armed timer — { seconds, fn, cancelled } — so
    // the session-bar auto-collapse countdown can be inspected and fired.
    // Setup-time polling also arms delays; assertions filter by
    // seconds === BAR_COLLAPSE_SECONDS.
    let spawnRuns = false;
    const spawned = [];
    const delays = [];
    const task = {
        spawn(fn, ...args) {
            if (spawnRuns) {
                let result;
                try { result = fn(...args); } catch (err) { result = undefined; }
                if (result && typeof result.then === "function") spawned.push(result);
            }
            return { cancel() {} };
        },
        delay(seconds, fn) {
            const entry = { seconds, fn, cancelled: false };
            delays.push(entry);
            return { cancel() { entry.cancelled = true; } };
        },
    };
    const moduleUnderTest = { exports: {} };
    const plugin = { defineWindow: (setup) => ({ setup }) };
    const uiCalls = [];
    const ui = new Proxy({}, {
        get(_target, name) {
            return (...args) => {
                uiCalls.push({ fn: String(name), args });
                return { node: String(name) };
            };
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
        reads,
        processCalls,
        dialogOpens,
        slots,
        services,
        uiCalls,
        delays,
        disposing,
        setHttp(responder) { httpResponder = responder; },
        setWorkspace(responder) { workspaceResponder = responder; },
        setProcess(responder) { processResponder = responder; },
        resetRequests() { requests.length = 0; },
        setSpawnRuns(value) { spawnRuns = value; },
        async flushSpawns() {
            while (spawned.length > 0) {
                const batch = spawned.splice(0);
                await Promise.all(batch);
            }
        },
    };
}

function routeResponder(routes) {
    return async (request) => {
        const path = new URL(request.url).pathname;
        const route = routes[path];
        if (route instanceof Error) throw route;
        return route || response({ error: "not found" }, 404);
    };
}

function authorization(request) {
    return request && request.headers ? request.headers.Authorization || "" : "";
}

async function main() {
    const harness = loadPlugin();
    const { test } = harness;
    const endpoint = test.parseServerUrl("http://example.test/v1");
    assert(endpoint, "server URL should parse");

    // Update interval is user-controlled, defaults to near real-time on
    // visible routes, and is clamped to safe ranges.
    assert.strictEqual(test.readSettings().pollIntervalSeconds, 2);
    assert.strictEqual(test.readSettings().pollBackgroundIntervalSeconds, 15);
    assert.strictEqual(test.pollSeconds(), 2, "draft route uses the active interval");
    assert.strictEqual(test.tickSeconds(), 30, "resource/clock tick stays slow so stats/vcs do not refetch per probe");
    const intervalSettings = test.readSettings();
    test.serverStore.Set({ ...intervalSettings, pollIntervalSeconds: 5, pollBackgroundIntervalSeconds: 30 });
    assert.strictEqual(test.pollSeconds(), 5);
    assert.strictEqual(test.tickSeconds(), 30, "tick is independent of the probe interval");
    test.serverStore.Set({ ...test.readSettings(), pollIntervalSeconds: 0, pollBackgroundIntervalSeconds: 1 });
    assert.strictEqual(test.readSettings().pollIntervalSeconds, 1, "active interval clamps to minimum");
    assert.strictEqual(test.readSettings().pollBackgroundIntervalSeconds, 5, "background interval clamps to minimum");
    test.serverStore.Set({ ...test.readSettings(), pollIntervalSeconds: 999, pollBackgroundIntervalSeconds: 9999 });
    assert.strictEqual(test.readSettings().pollIntervalSeconds, 60, "active interval clamps to maximum");
    assert.strictEqual(test.readSettings().pollBackgroundIntervalSeconds, 300, "background interval clamps to maximum");
    test.serverStore.Set({ ...test.readSettings(), pollIntervalSeconds: 2, pollBackgroundIntervalSeconds: 15 });

    // Offline backoff: doubles per failed probe, capped at 30 s, never faster
    // than the configured interval, and disabled by the toggle.
    assert.strictEqual(test.effectivePollSeconds(), 2, "streak 0 uses the configured interval");
    test.setOfflineStreak(1);
    assert.strictEqual(test.effectivePollSeconds(), 4);
    test.setOfflineStreak(4);
    assert.strictEqual(test.effectivePollSeconds(), 30);
    test.setOfflineStreak(9);
    assert.strictEqual(test.effectivePollSeconds(), 30, "the streak exponent caps at 4");
    test.serverStore.Set({ ...test.readSettings(), pollIntervalSeconds: 60 });
    test.setOfflineStreak(1);
    assert.strictEqual(test.effectivePollSeconds(), 60, "backoff never polls faster than the configured interval");
    test.serverStore.Set({ ...test.readSettings(), offlineBackoff: false });
    assert.strictEqual(test.effectivePollSeconds(), 60, "the toggle disables backoff");
    test.serverStore.Set({ ...test.readSettings(), pollIntervalSeconds: 2, offlineBackoff: true });
    test.setOfflineStreak(0);

    // Available telemetry enriches, but does not replace, the model-list result.
    harness.resetRequests();
    harness.setHttp(routeResponder({
        "/v1/models": response({ data: [
            {
                id: "model-a",
                status: { value: "loaded" },
                context_length: 4096,
                runtime: { slots: 4, kv: "75%" },
                running: 1,
                parked_mib: 2048,
            },
            { id: "model-b", status: { value: "unloaded" } },
        ] }),
        "/health": response({
            model: "model-a",
            loaded: true,
            loaded_models: ["model-a"],
            max_context: 4096,
            images: true,
        }),
        "/v1/status": response({
            uptime_s: 3661,
            engine: "engine-1",
            concurrency: { running: 2, queued: 1, serving: 2, preempted: 0 },
            activity: { requests: 10, in_flight: 2, last_request_at: 1699999990 },
            last_timings: {
                prompt_n: 100,
                cache_n: 20,
                predicted_n: 50,
                prompt_per_second: 200,
                predicted_per_second: 25,
            },
            machine: {
                gpu: {
                    name: "Test GPU",
                    util_pct: 80,
                    temp_c: 65,
                    power_w: 120,
                    used_mib: 2048,
                    total_mib: 8192,
                },
                ram: { used_gib: 12, total_gib: 32 },
            },
        }),
        "/metrics": response({
            live: {
                state: "generating",
                tok_s: 12.5,
                prefill_tok_s: 200,
                generation_tok_s: 12.5,
                prompt_tokens: 100,
                generated: 50,
                elapsed_s: 4,
                phase: "decode",
                slots: { total: 4, active: 2, queue_depth: 1 },
                kv: { used_tokens: 1000, capacity_tokens: 4000 },
            },
            totals: { requests: 10, prompt: 1000, reused: 250, written: 500 },
            best: { decode: { tok_s: 15 }, prefill: { tok_s: 300 } },
        }),
    }));
    const available = await test.probeServer(endpoint, "synthetic-raw-key");
    assert.strictEqual(available.state, "online");
    assert.strictEqual(available.modelCount, 2);
    assert.deepStrictEqual(available.modelNames, ["model-a", "model-b"]);
    assert.deepStrictEqual(available.loadedNames, ["model-a"]);
    assert.strictEqual(available.modelDetails[0].ctx, 4096);
    assert.strictEqual(available.modelDetails[0].slots, 4);
    assert.strictEqual(available.modelDetails[0].kv, "75%");
    assert.strictEqual(available.uptimeSeconds, 3661);
    assert.strictEqual(available.engineVersion, "engine-1");
    assert.strictEqual(available.concurrencyRunning, 2);
    assert.strictEqual(available.activityRequests, 10);
    assert.strictEqual(available.gpu.utilPct, 80);
    assert.strictEqual(available.gpu.usedMib, 2048);
    assert.strictEqual(available.ram.usedGib, 12);
    assert.strictEqual(available.liveState, "generating");
    assert.strictEqual(available.liveTokS, 12.5);
    assert.strictEqual(available.livePromptTokS, 200);
    assert.strictEqual(available.liveGenerationTokS, 12.5);
    assert.strictEqual(available.slotsTotal, 4);
    assert.strictEqual(available.slotsActive, 2);
    assert.strictEqual(available.kvUsed, 1000);
    assert.strictEqual(available.kvCapacity, 4000);
    assert.strictEqual(available.totals.prompt, 1000);
    assert.strictEqual(available.best.decode, 15);
    assert.strictEqual(harness.requests.length, 4);
    assert.deepStrictEqual(harness.requests.map((request) => new URL(request.url).pathname), [
        "/v1/models",
        "/health",
        "/v1/status",
        "/metrics",
    ]);
    for (const request of harness.requests.filter((item) => !item.url.endsWith("/health"))) {
        assert.strictEqual(authorization(request), "Bearer synthetic-raw-key");
    }
    // Security: every probe is a GET to a documented read endpoint — never a
    // write (no /load, /unload, /chat/completions) from this plugin.
    for (const request of harness.requests) {
        assert.strictEqual(request.method, "GET");
        const requestPath = new URL(request.url).pathname;
        assert(!/\/(load|unload|chat)(\/|$)/.test(requestPath), "forbidden endpoint probed: " + requestPath);
    }
    const availablePresentation = test.healthPresentation(available, endpoint);
    assert.strictEqual(availablePresentation.label, "Online");
    assert(availablePresentation.detail.includes("1 loaded"));
    assert(availablePresentation.detail.includes("4K ctx"));
    assert(availablePresentation.detail.includes("4 slots"));
    assert(availablePresentation.detail.includes("KV 75%"));
    assert(availablePresentation.sub.includes("generating"));
    assert(availablePresentation.activity.includes("generated"));
    assert(availablePresentation.activity.includes("2 running"));
    assert(availablePresentation.activity.includes("KV 1K/4K"));
    assert(availablePresentation.help.includes("up 1h 1m"), "uptime lives in the tooltip");
    assert(availablePresentation.hardware.includes("Test GPU"));
    assert(availablePresentation.help.includes("RAM 12/32 GiB"), "RAM lives in the tooltip");
    assert(availablePresentation.help.includes("engine engine-1"));
    assert(availablePresentation.help.includes("best 15 gen tok/s"));
    assert(availablePresentation.help.includes("last request"));
    assert.strictEqual(available.healthModel, "model-a");
    assert.strictEqual(available.livePromptTokS, 200);
    assert(availablePresentation.perf.includes("model-a"), "perf line shows running model");
    assert(availablePresentation.perf.includes("12.5 tok/s gen"), "perf line shows live gen rate");
    assert(availablePresentation.perf.includes("200 tok/s prefill"), "perf line shows live prefill rate");
    assert(availablePresentation.help.includes("best 15 gen"), "best rates live in the tooltip");

    // Missing and failing optional endpoints leave the normal online result intact.
    harness.resetRequests();
    harness.setHttp(routeResponder({
        "/v1/models": response({ data: [{ id: "model-a" }] }),
        "/health": new Error("health unavailable"),
        "/v1/status": response({ error: "missing" }, 404),
        "/metrics": response({ error: "missing" }, 503),
    }));
    const unavailable = await test.probeServer(endpoint, "");
    assert.strictEqual(unavailable.state, "online");
    assert.strictEqual(unavailable.modelCount, 1);
    assert.strictEqual(unavailable.uptimeSeconds, undefined);
    assert.strictEqual(unavailable.liveState, undefined);
    assert.strictEqual(harness.requests.length, 4);
    assert.strictEqual(authorization(harness.requests[0]), "");
    const unavailablePresentation = test.healthPresentation(unavailable, endpoint);
    assert.strictEqual(unavailablePresentation.label, "Online");
    assert.strictEqual(unavailablePresentation.activity, undefined);
    assert.strictEqual(unavailablePresentation.hardware, undefined);

    // Malformed optional payloads are ignored rather than treated as server state.
    harness.resetRequests();
    harness.setHttp(routeResponder({
        "/v1/models": response({ data: [{ id: "model-a" }] }),
        "/health": textResponse("not json"),
        "/v1/status": response({ uptime_s: "not-a-number", concurrency: "bad", machine: "bad" }),
        "/metrics": response({ live: "bad", totals: "bad" }),
    }));
    const malformed = await test.probeServer(endpoint, "");
    assert.strictEqual(malformed.state, "online");
    assert.deepStrictEqual(malformed.modelNames, ["model-a"]);
    assert.strictEqual(malformed.uptimeSeconds, undefined);
    assert.strictEqual(malformed.liveState, undefined);
    assert.strictEqual(malformed.gpu, undefined);

    // A failed authoritative model probe never gets replaced by optional telemetry.
    harness.resetRequests();
    harness.setHttp(routeResponder({
        "/v1/models": response({ error: "unauthorized" }, 401),
        "/health": response({ model: "model-a", loaded: true }),
        "/v1/status": response({ uptime_s: 100 }),
        "/metrics": response({ live: { state: "generating" } }),
    }));
    const auth = await test.probeServer(endpoint, "synthetic-bad-key");
    assert.strictEqual(auth.state, "auth");
    assert.strictEqual(auth.code, 401);
    assert.strictEqual(harness.requests.length, 1);
    assert.strictEqual(new URL(harness.requests[0].url).pathname, "/v1/models");

    // Health can supply loaded-model status when the model list has no status fields.
    harness.resetRequests();
    harness.setHttp(routeResponder({
        "/v1/models": response({ data: ["model-a", "model-b"] }),
        "/health": response({ loaded_models: ["model-a"], max_context: 8192 }),
        "/v1/status": response({ error: "missing" }, 404),
        "/metrics": response({ error: "missing" }, 404),
    }));
    const healthOnly = await test.probeServer(endpoint, "");
    assert.deepStrictEqual(healthOnly.loadedNames, ["model-a"]);
    assert.strictEqual(healthOnly.healthContext, 8192);
    const healthOnlyPresentation = test.healthPresentation(healthOnly, endpoint);
    assert(healthOnlyPresentation.detail.includes("1 loaded"));
    assert(healthOnlyPresentation.detail.includes("8K ctx"));

    // Raw keys remain raw and do not invoke either credential file reader.
    const raw = await test.resolveApiKey({ apiKey: " synthetic-raw-key ", envFile: "", envKey: "API_KEY" });
    assert.deepStrictEqual(raw, { value: "synthetic-raw-key", error: "" });
    assert.strictEqual(harness.reads.length, 0);
    assert.strictEqual(harness.processCalls.length, 0);

    // Workspace dotenv files still take precedence over the raw key.
    harness.setWorkspace(async () => ({ text: "API_KEY=synthetic-workspace-key\n" }));
    const workspace = await test.resolveApiKey({
        apiKey: "synthetic-raw-key",
        envFile: ".env",
        envKey: "API_KEY",
    });
    assert.deepStrictEqual(workspace, { value: "synthetic-workspace-key", error: "" });
    assert.deepStrictEqual(harness.reads, [".env"]);

    // Absolute paths outside the workspace retain the no-shell Process fallback.
    const outside = "/home/.secrets/name.env";
    harness.setWorkspace(async () => { throw new Error("outside workspace"); });
    harness.setProcess(async () => ({ ok: true, stdout: "API_KEY=synthetic-outside-key\n", stderr: "" }));
    const absolute = await test.resolveApiKey({
        apiKey: "synthetic-raw-key",
        envFile: outside,
        envKey: "API_KEY",
    });
    assert.deepStrictEqual(absolute, { value: "synthetic-outside-key", error: "" });
    assert.strictEqual(harness.processCalls.length, 1);
    // The Unix child command is bounded: head -c stops at ENV_FILE_MAX_CHARS + 1.
    assert.strictEqual(harness.processCalls[0].program, "head");
    assert.deepStrictEqual(harness.processCalls[0].args, ["-c", String(1024 * 1024 + 1), outside]);
    assert.strictEqual(harness.processCalls[0].timeout, 5);

    // Windows paths are passed through the child environment, not interpolated.
    harness.services.App.Platform = "windows";
    const windowsPath = "C:\\Users\\test\\.secrets\\name.env";
    harness.setProcess(async () => ({ ok: true, stdout: "API_KEY=synthetic-windows-key\n", stderr: "" }));
    const windows = await test.resolveApiKey({
        apiKey: "synthetic-raw-key",
        envFile: windowsPath,
        envKey: "API_KEY",
    });
    assert.deepStrictEqual(windows, { value: "synthetic-windows-key", error: "" });
    const windowsSpec = harness.processCalls[1];
    assert.strictEqual(windowsSpec.program, "powershell.exe");
    assert.strictEqual(windowsSpec.env.MISSION_CONTROL_ENV_FILE, windowsPath);
    assert(!windowsSpec.args.join(" ").includes(windowsPath));
    // The bounded reader script carries the numeric cap and no path interpolation.
    assert(windowsSpec.args.join(" ").includes(String(1024 * 1024 + 1)));

    // Web and remote servers never fall back to a same-named local file.
    const processCount = harness.processCalls.length;
    harness.services.App.Platform = "web";
    const web = await test.resolveApiKey({
        apiKey: "synthetic-raw-key",
        envFile: outside,
        envKey: "API_KEY",
    });
    assert(web.error.includes("process access") || web.error.includes("Desktop"));
    assert.strictEqual(harness.processCalls.length, processCount);
    harness.services.App.Platform = "linux";
    harness.services.Server.IsLocal = () => false;
    const remote = await test.resolveApiKey({
        apiKey: "synthetic-raw-key",
        envFile: outside,
        envKey: "API_KEY",
    });
    assert(remote.error.includes("local OpenCode Desktop server"));
    assert.strictEqual(harness.processCalls.length, processCount);

    // Regression: isLocalServer fails closed when Server.IsLocal is missing.
    const processCountBeforeLocal = harness.processCalls.length;
    delete harness.services.Server.IsLocal;
    const missingIsLocal = await test.resolveApiKey({
        apiKey: "synthetic-raw-key",
        envFile: outside,
        envKey: "API_KEY",
    });
    assert(missingIsLocal.error.includes("local OpenCode Desktop server"));
    assert.strictEqual(harness.processCalls.length, processCountBeforeLocal);

    // Regression: isLocalServer fails closed when Server.IsLocal throws.
    harness.services.Server.IsLocal = () => {
        throw new Error("IsLocal unavailable");
    };
    const throwingIsLocal = await test.resolveApiKey({
        apiKey: "synthetic-raw-key",
        envFile: outside,
        envKey: "API_KEY",
    });
    assert(throwingIsLocal.error.includes("local OpenCode Desktop server"));
    assert.strictEqual(harness.processCalls.length, processCountBeforeLocal);
    harness.services.Server.IsLocal = () => true;

    // Regression: oversized process output is rejected instead of parsed.
    const envCap = 1024 * 1024;
    harness.setProcess(async () => ({
        ok: true,
        stdout: "API_KEY=synthetic-oversized-key\n" + "z".repeat(envCap),
        stderr: "",
    }));
    const oversized = await test.resolveApiKey({
        apiKey: "synthetic-raw-key",
        envFile: outside,
        envKey: "API_KEY",
    });
    assert.strictEqual(oversized.value, "");
    assert(oversized.error.includes("too large"));

    // Output of exactly ENV_FILE_MAX_CHARS characters is still accepted.
    const capPrefix = "API_KEY=synthetic-cap-key\n";
    harness.setProcess(async () => ({
        ok: true,
        stdout: capPrefix + "z".repeat(envCap - capPrefix.length),
        stderr: "",
    }));
    const atCap = await test.resolveApiKey({
        apiKey: "synthetic-raw-key",
        envFile: outside,
        envKey: "API_KEY",
    });
    assert.deepStrictEqual(atCap, { value: "synthetic-cap-key", error: "" });

    // Regression: nonterminating input cannot exhaust memory. The child command
    // itself carries the cap, so even an endless file yields at most
    // ENV_FILE_MAX_CHARS + 1 characters of stdout, which the plugin rejects.
    harness.setProcess(async (spec) => {
        const limit = Number(spec.args[1]);
        assert(limit === envCap + 1, "child command must carry the output cap");
        return { ok: true, stdout: "z".repeat(limit), stderr: "" };
    });
    const endless = await test.resolveApiKey({
        apiKey: "synthetic-raw-key",
        envFile: outside,
        envKey: "API_KEY",
    });
    assert.strictEqual(endless.value, "");
    assert(endless.error.includes("too large"));
    const boundedSpec = harness.processCalls[harness.processCalls.length - 1];
    assert.strictEqual(boundedSpec.program, "head");
    assert.deepStrictEqual(boundedSpec.args, ["-c", String(envCap + 1), outside]);

    // Regression: URL userinfo is rejected before persistence and presentation.
    assert.strictEqual(test.parseServerUrl("http://user:pass@example.test/v1"), null);
    assert.strictEqual(test.parseServerUrl("https://user@example.test"), null);
    assert.strictEqual(
        test.serverUrlError("http://user:pass@example.test/v1"),
        "The server URL cannot contain a username or password"
    );
    assert.strictEqual(
        test.serverUrlError("user:pass@example.test/v1"),
        "The server URL cannot contain a username or password"
    );
    assert.strictEqual(test.serverUrlError("http://example.test/v1"), "");
    assert.strictEqual(test.serverUrlError("http://example.test:8080/v1"), "");
    const cleanEndpoint = test.parseServerUrl("http://example.test:8080/v1");
    assert(cleanEndpoint !== null);
    assert.strictEqual(cleanEndpoint.host, "example.test:8080");
    assert(!cleanEndpoint.raw.includes("@"));
    assert(!cleanEndpoint.modelsUrl.includes("@"));

    // Already-stored credential URLs cannot leak through status help or details.
    const credentialEndpoint = test.parseServerUrl("http://user:pass@example.test/v1");
    assert.strictEqual(credentialEndpoint, null);
    const credentialStates = [
        { state: "checking" },
        { state: "offline" },
        { state: "invalid" },
        { state: "invalid", kind: "api", probe: "/v1/models" },
        { state: "error", code: 500, probe: "/v1/models" },
        { state: "auth", code: 401, probe: "/v1/models" },
        { state: "apiKey", message: "Credential unavailable" },
        { state: "online" },
    ];
    for (const state of credentialStates) {
        const presentation = test.healthPresentation(state, credentialEndpoint);
        const rendered = [presentation.label, presentation.sub, presentation.detail, presentation.help].join(" ");
        assert(!rendered.includes("user"), "userinfo leaked for state " + state.state);
        assert(!rendered.includes("pass"), "userinfo leaked for state " + state.state);
        assert(!rendered.includes("@example.test"), "userinfo host leaked for state " + state.state);
    }

    // Regression: a workspace read reporting an error fails even when text is
    // present, so absolute paths fall back to the bounded process reader.
    harness.setWorkspace(async () => ({ text: "API_KEY=synthetic-partial-content\n", error: "denied" }));
    harness.setProcess(async () => ({ ok: true, stdout: "API_KEY=synthetic-fallback-key\n", stderr: "" }));
    const deniedAbsolute = await test.resolveApiKey({
        apiKey: "synthetic-raw-key",
        envFile: outside,
        envKey: "API_KEY",
    });
    assert.deepStrictEqual(deniedAbsolute, { value: "synthetic-fallback-key", error: "" });
    assert.strictEqual(harness.processCalls[harness.processCalls.length - 1].program, "head");

    // The same error result fails a relative read instead of accepting empty text.
    const deniedRelative = await test.resolveApiKey({
        apiKey: "synthetic-raw-key",
        envFile: ".env",
        envKey: "API_KEY",
    });
    assert.strictEqual(deniedRelative.value, "");
    assert(deniedRelative.error.includes("Could not read env file"));
    harness.setWorkspace(async () => ({ text: "", error: "not found" }));

    // Render every registered slot with the enriched status to exercise the UI path.
    test.setHealth(available);
    const view = { Handler: (callback) => callback, Memo: (key, version, build) => build() };
    assert.strictEqual(harness.slots.length, 3);
    for (const slot of harness.slots) {
        slot.render(view, { draft: slot.id !== "opencode-mission-control-composer", sessionId: "session-1" });
    }

    // ---- Session bar render-stability regressions --------------------------

    // The bar memoizes on everything it renders. Redraws that change none of
    // its inputs must reuse the cached subtree (no rebuild, no flicker);
    // real telemetry changes must still rebuild. The two-box layout only
    // exists while expanded, so the block runs in the expanded state.
    test.expandBar();
    let barBuilds = 0;
    const memoCache = new Map();
    const memoView = {
        Handler: (callback) => callback,
        Memo(key, version, build) {
            const hit = memoCache.get(key);
            if (hit && hit.version === version) return hit.node;
            barBuilds += 1;
            const node = build();
            memoCache.set(key, { version, node });
            return node;
        },
    };
    const composerSlot = harness.slots.find((slot) => slot.id === "opencode-mission-control-composer");
    assert(composerSlot, "composer slot missing");
    const barProps = { draft: false, sessionId: "session-1" };
    composerSlot.render(memoView, barProps);
    composerSlot.render(memoView, barProps);
    // Two independent memos: the Tasks box and the status panel. Identical
    // redraws must reuse both cached subtrees.
    assert.strictEqual(barBuilds, 2, "identical redraws must reuse the memoized session bar subtrees");
    harness.services.Models.Changed.Fire();
    composerSlot.render(memoView, barProps);
    assert.strictEqual(barBuilds, 2, "unrelated signal fires must not rebuild the session bar");
    test.setHealth({ state: "online", liveTokS: 99.5 });
    composerSlot.render(memoView, barProps);
    assert.strictEqual(barBuilds, 3, "changed telemetry must rebuild only the status panel, not the Tasks box");
    composerSlot.render(memoView, barProps);
    assert.strictEqual(barBuilds, 3, "identical redraws after a rebuild must reuse the subtrees");
    test.collapseBar();

    // Collapsed, the bar is one minimal memo keyed on exactly the fields the
    // compact row renders. Health data that only moves the activity/perf
    // lines — which the collapsed bar does not render — must not rebuild it;
    // a change to a rendered field must.
    composerSlot.render(memoView, barProps);
    const minimalBuilds = barBuilds;
    test.setHealth({ state: "online", concurrencyRunning: 1, liveTokS: 10, healthModel: "model-a" });
    composerSlot.render(memoView, barProps);
    assert.strictEqual(barBuilds, minimalBuilds, "activity/perf-only health changes must not rebuild the minimal bar");
    test.setHealth({ state: "offline" });
    composerSlot.render(memoView, barProps);
    assert.strictEqual(barBuilds, minimalBuilds + 1, "rendered-field health changes must rebuild the minimal bar");

    // The session-task fetch must only fire the global changed signal when
    // the parsed content actually changed. An identical refetch (every 4s per
    // session) used to redraw the whole window and rebuild the bar.
    harness.setSpawnRuns(true);
    let barFires = 0;
    test.changed.Connect(() => { barFires += 1; });
    function todoMessage(content, status, created) {
        return {
            role: "assistant",
            time: { created },
            parts: [{ type: "tool", name: "todowrite", state: { status: "completed", input: { todos: [{ content, status }] } } }],
        };
    }
    harness.services.Server.RequestAsync = async () => ({ ok: true, json: [todoMessage("Write tests", "completed", 1)] });
    // Earlier renders ran with spawn disabled, which left the pending marker
    // set without the fetch ever running. Clear it so the fetch proceeds.
    test.sessionTodosPending.clear();
    test.sessionTodos("session-1");
    await harness.flushSpawns();
    assert.strictEqual(barFires, 1, "first task fetch must fire once");
    const cachedTodos = test.sessionTodosCache.get("session-1");
    assert(cachedTodos && typeof cachedTodos.sig === "string" && cachedTodos.sig !== "", "cache entry must carry a content signature");
    // Identical refetch: the cache refreshes, but nothing redraws.
    cachedTodos.fetchedAt = 0;
    test.sessionTodos("session-1");
    await harness.flushSpawns();
    assert.strictEqual(barFires, 1, "identical refetch must not fire the changed signal");
    // Changed content: one redraw.
    harness.services.Server.RequestAsync = async () => ({ ok: true, json: [todoMessage("Write tests", "completed", 1), todoMessage("Run suite", "pending", 2)] });
    test.sessionTodosCache.get("session-1").fetchedAt = 0;
    test.sessionTodos("session-1");
    await harness.flushSpawns();
    assert.strictEqual(barFires, 2, "changed task content must fire once");
    // A failed fetch keeps the cache and stays quiet; the next render retries.
    harness.services.Server.RequestAsync = async () => ({ ok: false });
    test.sessionTodosCache.get("session-1").fetchedAt = 0;
    test.sessionTodos("session-1");
    await harness.flushSpawns();
    assert.strictEqual(barFires, 2, "failed fetch must not fire the changed signal");
    harness.setSpawnRuns(false);

    // Every session-bar node that can shift position carries a stable key, so
    // the host updates in place instead of recreating nodes across redraws.
    // The two-box layout renders in the expanded state. tasks-summary is not
    // in the expanded list: the mock records every ui call — including nodes
    // the builder discards — so the summary shows up regardless of the
    // checklist state; it is asserted as a minimal-bar key below.
    test.expandBar();
    harness.uiCalls.length = 0;
    test.setHealth({ state: "online", liveState: "generating", liveGenerated: 1000, liveTokS: 123.5 });
    composerSlot.render(memoView, barProps);
    const barKeys = [];
    for (const call of harness.uiCalls) {
        for (const arg of call.args) {
            if (arg && typeof arg === "object" && !Array.isArray(arg) && typeof arg.key === "string") barKeys.push(arg.key);
        }
    }
    for (const expected of [
        "opencode-mission-control-tasks",
        "opencode-mission-control-session",
        "opencode-mission-control-tasks-header",
        "opencode-mission-control-status-dot",
        "opencode-mission-control-status-label",
        "opencode-mission-control-status-sub",
        "opencode-mission-control-status-top",
        "opencode-mission-control-status-activity",
        "opencode-mission-control-settings",
        "opencode-mission-control-refresh",
    ]) {
        assert(barKeys.includes(expected), "session bar node missing stable key: " + expected);
    }
    assert.strictEqual(new Set(barKeys).size, barKeys.length, "session bar keys must be unique");
    // expandBar() forces the tasks checklist open: the header chevron points
    // down. The mock records every ui call — including nodes the builder
    // discards — so key presence/absence cannot show which branch rendered;
    // the chevron icon name can.
    const chevron = harness.uiCalls.find(
        (call) => call.fn === "icon" && call.args[1] && call.args[1].key === "opencode-mission-control-tasks-header-chevron"
    );
    assert(chevron, "tasks header chevron missing");
    assert.strictEqual(chevron.args[0], "chevron-down", "expanding must force the task checklist open");

    // The collapsed state renders one compact row: the shared status keys,
    // the task summary, the spacer and the action buttons — no tasks box, no
    // activity/perf/history/warnings lines.
    test.collapseBar();
    harness.uiCalls.length = 0;
    composerSlot.render(memoView, barProps);
    const minimalKeys = [];
    for (const call of harness.uiCalls) {
        for (const arg of call.args) {
            if (arg && typeof arg === "object" && !Array.isArray(arg) && typeof arg.key === "string") minimalKeys.push(arg.key);
        }
    }
    for (const expected of [
        "opencode-mission-control-minimal",
        "opencode-mission-control-minimal-row",
        "opencode-mission-control-status-dot",
        "opencode-mission-control-status-label",
        "opencode-mission-control-status-sub",
        "opencode-mission-control-tasks-summary",
        "opencode-mission-control-minimal-spacer",
        "opencode-mission-control-settings",
        "opencode-mission-control-refresh",
    ]) {
        assert(minimalKeys.includes(expected), "minimal bar node missing stable key: " + expected);
    }
    assert.strictEqual(new Set(minimalKeys).size, minimalKeys.length, "minimal bar keys must be unique");
    for (const absent of [
        "opencode-mission-control-tasks-header",
        "opencode-mission-control-status-activity",
        "opencode-mission-control-status-perf",
    ]) {
        assert(!minimalKeys.includes(absent), "minimal bar must not render: " + absent);
    }

    // ---- Poll-cycle render sequencing: no telemetry-less flash ------------
    //
    // A normal poll commits the models-only baseline first, then the enriched
    // result once the optional /health, /v1/status and /metrics fetches land.
    // Captured across full poll cycles (committed health object + rendered
    // session-bar node tree per redraw), the UI must never show the
    // telemetry-less intermediate state when the previous presentation was
    // already online: that transient frame shrinks the pill and drops the
    // activity line — the flicker users reported.
    //
    // The activity/perf lines live in the status panel, which only renders
    // in the expanded state, so the sequencing runs expanded.
    test.expandBar();

    const pollModels = response({ data: [
        { id: "model-a", status: { value: "loaded" }, context_length: 4096 },
        { id: "model-b" },
        { id: "model-c" },
    ] });
    harness.setHttp(routeResponder({
        "/v1/models": pollModels,
        "/health": response({ model: "model-a", loaded: true, max_context: 4096 }),
        "/v1/status": response({ uptime_s: 100, concurrency: { running: 1 }, machine: { ram: { used_gib: 8, total_gib: 32 } } }),
        "/metrics": response({ live: { state: "generating", tok_s: 5 }, totals: { requests: 3, prompt: 100 } }),
    }));

    const pollFires = [];
    let pollPhase = "";
    // Reset to the initial state so the first poll reproduces the real
    // checking → online sequence (the preceding sections left health online).
    test.setHealth({ state: "checking" });
    const pollCapture = () => {
        if (pollPhase === "") return;
        // Deep clone: the in-flight result object is mutated in place.
        const snapshot = JSON.parse(JSON.stringify(test.getHealth()));
        harness.uiCalls.length = 0;
        composerSlot.render(memoView, barProps);
        const texts = harness.uiCalls
            .filter((call) => call.fn === "text" && typeof call.args[0] === "string")
            .map((call) => {
                const style = call.args[1];
                const key = style && typeof style === "object" && typeof style.key === "string" ? style.key : "";
                return key ? call.args[0] + " {" + key + "}" : call.args[0];
            })
            .join(" | ");
        pollFires.push({ phase: pollPhase, snapshot, texts });
    };
    test.changed.Connect(pollCapture);

    try {
        // First poll: checking → online. The baseline renders immediately
        // (genuine state change), then the enriched result commits in the
        // same poll — two renders, the second carrying the telemetry lines.
        pollPhase = "initial";
        await test.pollHealth(true);
        assert.strictEqual(pollFires.length, 2, "first poll must render baseline then enriched");
        assert.strictEqual(pollFires[0].snapshot.state, "online");
        assert.strictEqual(pollFires[0].snapshot.uptimeSeconds, undefined, "first render is the models-only baseline");
        assert(pollFires[0].texts.includes("3 models"), "baseline shows the model count");
        assert(!pollFires[0].texts.includes("opencode-mission-control-status-activity"), "baseline has no activity line");
        assert.strictEqual(pollFires[1].snapshot.uptimeSeconds, 100, "enriched result must commit in the same poll");
        assert(pollFires[1].texts.includes("opencode-mission-control-status-activity"), "enriched render includes the activity line");

        // Steady state, identical telemetry: the retained presentation must
        // not be touched at all. Before the fix every poll re-committed the
        // telemetry-less baseline (the enriched commit was swallowed by the
        // aliased key comparison), flashing the smaller/empty pill on every
        // poll cycle.
        pollPhase = "steady-identical";
        await test.pollHealth(true);
        assert.strictEqual(pollFires.length, 2, "steady poll with identical telemetry must not re-render");

        // Steady state, changed telemetry: exactly one commit, carrying the
        // full presentation — no telemetry-less intermediate frame.
        pollPhase = "steady-changed";
        harness.setHttp(routeResponder({
            "/v1/models": pollModels,
            "/health": response({ model: "model-a", loaded: true, max_context: 4096 }),
            "/v1/status": response({ uptime_s: 200, concurrency: { running: 2 }, machine: { ram: { used_gib: 9, total_gib: 32 } } }),
            "/metrics": response({ live: { state: "generating", tok_s: 9 }, totals: { requests: 7, prompt: 300 } }),
        }));
        await test.pollHealth(true);
        assert.strictEqual(pollFires.length, 3, "changed telemetry must commit exactly once");
        assert.strictEqual(pollFires[2].snapshot.uptimeSeconds, 200);
        assert(pollFires[2].texts.includes("opencode-mission-control-status-activity"), "the single commit must include the activity line");

        // Telemetry that disappears from the server is eventually removed,
        // not retained forever: once the optional endpoints stop answering,
        // the next poll's final commit drops the telemetry lines.
        pollPhase = "telemetry-gone";
        harness.setHttp(routeResponder({
            "/v1/models": pollModels,
            "/health": response({ error: "missing" }, 404),
            "/v1/status": response({ error: "missing" }, 404),
            "/metrics": response({ error: "missing" }, 404),
        }));
        await test.pollHealth(true);
        assert.strictEqual(pollFires.length, 4, "telemetry removal must commit once");
        assert.strictEqual(pollFires[3].snapshot.uptimeSeconds, undefined, "stale uptime must be dropped");
        assert.strictEqual(pollFires[3].snapshot.liveState, undefined, "stale live state must be dropped");
        assert(!pollFires[3].texts.includes("opencode-mission-control-status-activity"), "activity line must be removed");

        // The reduced state is stable: identical follow-up polls stay quiet.
        pollPhase = "telemetry-gone-steady";
        await test.pollHealth(true);
        await test.pollHealth(true);
        assert.strictEqual(pollFires.length, 4, "reduced state must be stable across polls");

        // Genuine failure states still render promptly: an auth failure on
        // the models probe commits immediately, unenriched.
        pollPhase = "auth-failure";
        harness.setHttp(routeResponder({ "/v1/models": response({ error: "unauthorized" }, 401) }));
        await test.pollHealth(true);
        assert.strictEqual(pollFires.length, 5, "auth failure must commit immediately");
        assert.strictEqual(pollFires[4].snapshot.state, "auth");
        assert.strictEqual(pollFires[4].snapshot.code, 401);

        // Offline commits promptly too.
        pollPhase = "offline";
        harness.setHttp(async () => { throw new Error("connection refused"); });
        await test.pollHealth(true);
        assert.strictEqual(pollFires.length, 6, "offline must commit immediately");
        assert.strictEqual(pollFires[5].snapshot.state, "offline");
    } finally {
        pollPhase = "";
        test.changed.Disconnect(pollCapture);
    }
    test.collapseBar();

    // ---- Session-bar toggle behavior ---------------------------------------
    //
    // Fresh harness: the sections above left health offline, extra changed
    // listeners and a dirty delay history behind, and this section drives
    // the Disposing signal at the end.
    const toggleHarness = loadPlugin();
    const toggleTest = toggleHarness.test;
    const toggleSlot = toggleHarness.slots.find((slot) => slot.id === "opencode-mission-control-composer");
    assert(toggleSlot, "composer slot missing");
    const toggleProps = { draft: false, sessionId: "session-1" };
    const toggleView = { Handler: (callback) => callback, Memo: (key, version, build) => build() };
    const collapseDelays = () => toggleHarness.delays.filter((entry) => entry.seconds === toggleTest.BAR_COLLAPSE_SECONDS);
    const renderedKeys = () => {
        const keys = [];
        for (const call of toggleHarness.uiCalls) {
            for (const arg of call.args) {
                if (arg && typeof arg === "object" && !Array.isArray(arg) && typeof arg.key === "string") keys.push(arg.key);
            }
        }
        return keys;
    };

    // (a) Default render: one minimal row — no tasks box, no telemetry lines.
    toggleHarness.uiCalls.length = 0;
    toggleSlot.render(toggleView, toggleProps);
    const defaultKeys = renderedKeys();
    for (const expected of [
        "opencode-mission-control-minimal",
        "opencode-mission-control-minimal-row",
        "opencode-mission-control-status-dot",
        "opencode-mission-control-status-label",
        "opencode-mission-control-status-sub",
        "opencode-mission-control-tasks-summary",
        "opencode-mission-control-minimal-spacer",
        "opencode-mission-control-settings",
        "opencode-mission-control-refresh",
    ]) {
        assert(defaultKeys.includes(expected), "default bar must render: " + expected);
    }
    for (const absent of [
        "opencode-mission-control-tasks-header",
        "opencode-mission-control-status-activity",
        "opencode-mission-control-status-perf",
    ]) {
        assert(!defaultKeys.includes(absent), "default bar must not render: " + absent);
    }
    assert.strictEqual(toggleTest.getBarExpanded(), false, "the bar starts collapsed");

    // (b) Toggling expands the two-box layout and arms the auto-collapse.
    toggleTest.toggleBar();
    assert.strictEqual(toggleTest.getBarExpanded(), true);
    toggleHarness.uiCalls.length = 0;
    toggleSlot.render(toggleView, toggleProps);
    const expandedKeys = renderedKeys();
    for (const expected of [
        "opencode-mission-control-tasks",
        "opencode-mission-control-tasks-header",
        "opencode-mission-control-session",
        "opencode-mission-control-status-top",
    ]) {
        assert(expandedKeys.includes(expected), "expanded bar must render: " + expected);
    }
    for (const absent of [
        "opencode-mission-control-minimal",
        "opencode-mission-control-minimal-row",
        "opencode-mission-control-minimal-spacer",
    ]) {
        assert(!expandedKeys.includes(absent), "expanded bar must not render: " + absent);
    }
    const armedDelays = collapseDelays().filter((entry) => !entry.cancelled);
    assert.strictEqual(armedDelays.length, 1, "expanding arms exactly one uncancelled auto-collapse delay");
    assert.strictEqual(armedDelays[0].seconds, toggleTest.BAR_COLLAPSE_SECONDS);

    // (c) The armed callback collapses the bar when the countdown elapses.
    armedDelays[0].fn();
    assert.strictEqual(toggleTest.getBarExpanded(), false, "the elapsed countdown must collapse the bar");
    toggleHarness.uiCalls.length = 0;
    toggleSlot.render(toggleView, toggleProps);
    const elapsedKeys = renderedKeys();
    assert(elapsedKeys.includes("opencode-mission-control-minimal"), "the bar must be minimal again after auto-collapse");
    assert(!elapsedKeys.includes("opencode-mission-control-tasks-header"), "the tasks box must be gone after auto-collapse");

    // (d) Toggling while expanded collapses immediately and cancels the timer.
    toggleTest.expandBar();
    const beforeToggle = collapseDelays();
    const newlyArmed = beforeToggle[beforeToggle.length - 1];
    assert.strictEqual(newlyArmed.cancelled, false, "expanding arms a fresh delay");
    toggleTest.toggleBar();
    assert.strictEqual(toggleTest.getBarExpanded(), false, "toggling while expanded collapses immediately");
    assert.strictEqual(newlyArmed.cancelled, true, "collapsing must cancel the armed countdown");

    // (e) Collapsing while already collapsed is a no-op: no redraw.
    let toggleFires = 0;
    const toggleListener = () => { toggleFires += 1; };
    toggleTest.changed.Connect(toggleListener);
    toggleTest.collapseBar();
    assert.strictEqual(toggleFires, 0, "collapseBar while collapsed must not fire changed");
    toggleTest.changed.Disconnect(toggleListener);

    // (f) Re-expanding arms a NEW delay entry; the previous one stays cancelled.
    toggleTest.expandBar();
    const allCollapseDelays = collapseDelays();
    assert.strictEqual(allCollapseDelays.length, 3, "each expansion arms its own delay entry");
    assert.strictEqual(allCollapseDelays[2].cancelled, false, "the newest delay is armed");
    assert.strictEqual(allCollapseDelays[1].cancelled, true, "the previously cancelled delay stays cancelled");

    // (g) Invalid health: pressing the minimal row opens settings, not the bar.
    toggleTest.collapseBar();
    assert.strictEqual(toggleTest.getBarExpanded(), false);
    toggleTest.setHealth({ state: "invalid" });
    toggleHarness.uiCalls.length = 0;
    toggleSlot.render(toggleView, toggleProps);
    const minimalCall = toggleHarness.uiCalls.find(
        (call) => call.fn === "col" && call.args[0] && call.args[0].key === "opencode-mission-control-minimal"
    );
    assert(minimalCall, "minimal bar container missing for the invalid-state press");
    assert.strictEqual(typeof minimalCall.args[0].onPress, "function");
    minimalCall.args[0].onPress();
    assert.deepStrictEqual(toggleHarness.dialogOpens, ["opencode-mission-control-settings"], "invalid state must open the settings dialog");
    assert.strictEqual(toggleTest.getBarExpanded(), false, "pressing the invalid-state minimal row must not expand");

    // (h) Disposing cleanup cancels an armed collapse timer.
    toggleTest.expandBar();
    const armedForDispose = collapseDelays();
    const disposeEntry = armedForDispose[armedForDispose.length - 1];
    assert.strictEqual(disposeEntry.cancelled, false);
    toggleHarness.disposing.Fire();
    assert.strictEqual(disposeEntry.cancelled, true, "Disposing cleanup must cancel the armed collapse timer");

    console.log("Mission Control telemetry mocked validation passed: " + pluginPath);
}

main().catch((error) => {
    console.error(error && error.stack ? error.stack : error);
    process.exitCode = 1;
});