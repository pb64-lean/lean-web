import type {} from "./main.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { browserTools, serveFiles } from "../../runtime/Test/browser.mjs";

declare global {
  var originalControl: HTMLTextAreaElement;
  var originalTable: HTMLTableElement;
  var delayedIsland: ReturnType<typeof hydrationExample.islands.register>;
}

const tools = await browserTools();
for (const engine of ["chromium", "firefox", "webkit"] as const) {
  test(`${engine}: a failed island releases its ID when its host is removed`, async () => {
    const server = await serveFiles(new URL("../../", import.meta.url));
    const browser = await tools[engine].launch({headless: true});
    try {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(server.url + "/integration/HydrationFixture/");
      await page.locator('body[data-ready="true"]').waitFor();
      const result = await page.evaluate(async () => {
        const {createIslandManager} = await (import("/runtime/islands.mjs" as string) as Promise<typeof import("../../runtime/islands.mjs")>);
        const manager = createIslandManager(document);
        const failures: string[] = [];
        let releases = 0, mounts = 0, disposals = 0;
        const host = document.createElement("div");
        host.id = "replace-failed-island";
        document.body.append(host);
        const failed = manager.register(host, {
          strategy: "manual", mount: async () => {throw new Error("missing island chunk");},
          release: () => {releases++;}, onError: error => failures.push(String(error)),
        });
        const initial = await failed.activate();
        const failedStatus = failed.status;
        host.remove();
        await new Promise(resolve => setTimeout(resolve, 0));
        const removedStatus = failed.status;
        const afterRemoval = manager.inspect();
        const replacement = document.createElement("div");
        replacement.id = host.id;
        document.body.append(replacement);
        const fresh = manager.register(replacement, {
          strategy: "manual", mount: () => {mounts++; return {status: "running", dispose: () => {disposals++;}};},
          release: () => {releases++;}, onError: error => failures.push(String(error)),
        });
        const mounted = await fresh.activate();
        const running = fresh.status;
        await manager.dispose();
        replacement.remove();
        return {initial, failedStatus, removedStatus, afterRemoval, running, mounted: mounted !== null,
          releases, mounts, disposals, failures, remaining: manager.inspect()};
      });
      assert.deepEqual(result, {initial: null, failedStatus: "failed", removedStatus: "disposed", afterRemoval: [],
        running: "running", mounted: true, releases: 2, mounts: 1, disposals: 1,
        failures: ["Error: missing island chunk"], remaining: []});
      assert.deepEqual(errors, []);
    } finally { await browser.close(); await server.close(); }
  });

  test(`${engine}: concurrent island disposal waits for resource and application cleanup`, async () => {
    const server = await serveFiles(new URL("../../", import.meta.url));
    const browser = await tools[engine].launch({headless: true});
    try {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(server.url + "/integration/HydrationFixture/");
      await page.locator('body[data-ready="true"]').waitFor();
      const result = await page.evaluate(async () => {
        const {createIslandManager} = await (import("/runtime/islands.mjs" as string) as Promise<typeof import("../../runtime/islands.mjs")>);
        const manager = createIslandManager(document);
        const host = document.createElement("div"); host.id = "slow-island-cleanup"; document.body.append(host);
        const failures: string[] = [];
        let finishApp!: () => void, finishResources!: () => void;
        const appDone = new Promise<void>(resolve => {finishApp = resolve;});
        const resourcesDone = new Promise<void>(resolve => {finishResources = resolve;});
        let releases = 0, disposals = 0, aborted = false, closing: Promise<void> | undefined;
        const application = {dispose() {
          if (closing) return closing;
          disposals++;
          closing = appDone;
          return closing;
        }};
        const handle = manager.register(host, {
          strategy: "manual",
          mount(signal) {
            signal.addEventListener("abort", () => {aborted = true; void application.dispose();}, {once: true});
            return application;
          },
          release() {releases++; return resourcesDone;}, onError: error => failures.push(String(error)),
        });
        await handle.activate();
        const managerFirst = manager.dispose(), managerSecond = manager.dispose();
        const first = handle.dispose(), second = handle.dispose();
        let settled = false;
        const done = Promise.all([first, second, managerFirst, managerSecond]).then(() => {settled = true;});
        await new Promise(resolve => setTimeout(resolve, 0));
        const beforeRelease = settled;
        finishResources();
        await new Promise(resolve => setTimeout(resolve, 0));
        const beforeApp = settled;
        finishApp();
        await done;
        const afterDispose = await handle.activate();
        host.remove();
        return {sameHandlePromise: first === second, sameManagerPromise: managerFirst === managerSecond,
          beforeRelease, beforeApp, settled, afterDispose: afterDispose === null,
          aborted, releases, disposals, failures, remaining: manager.inspect()};
      });
      assert.deepEqual(result, {sameHandlePromise: true, sameManagerPromise: true, beforeRelease: false,
        beforeApp: false, settled: true, afterDispose: true, aborted: true, releases: 1, disposals: 1,
        failures: [], remaining: []});
      assert.deepEqual(errors, []);
    } finally { await browser.close(); await server.close(); }
  });

  test(`${engine}: typed server markup adopts live drafts and activates once`, async () => {
    const server = await serveFiles(new URL("../../", import.meta.url));
    const browser = await tools[engine].launch({ headless: true });
    try {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(server.url + "/integration/HydrationFixture/");
      await page.locator('body[data-ready="true"]').waitFor();
      assert.equal(await page.locator("#first textarea").inputValue(), "\nserver <&> 🦊");
      assert.equal(await page.locator("#first pre").textContent(), "\nfirst\rsecond");
      assert.deepEqual(await page.evaluate(() => hydrationExample.activations), []);
      assert.equal(await page.evaluate(() => hydrationExample.api.renderValues("first", 0)[1] === hydrationExample.text("first")), true,
        "Native and generated browser serializers agree on the typed envelope");
      await page.locator("#first textarea").fill("client 🦊 draft");
      await page.evaluate(() => {
        globalThis.originalControl = document.querySelector<HTMLTextAreaElement>("#first textarea")!;
        globalThis.originalTable = document.querySelector<HTMLTableElement>("#first table")!;
        originalControl.setSelectionRange(2, 10, "backward");
        hydrationExample.hydrate("first");
      });
      await page.locator("#first [data-summary]").filter({ hasText: "0:1:1" }).waitFor();
      assert.deepEqual(await page.evaluate(() => ({
        same: originalControl === document.querySelector<HTMLTextAreaElement>("#first textarea")!,
        table: originalTable === document.querySelector<HTMLTableElement>("#first table")!,
        value: hydrationExample.api.draftText(hydrationExample.roots.first.state),
        selection: [originalControl.selectionStart, originalControl.selectionEnd, originalControl.selectionDirection],
        focused: document.activeElement === originalControl,
        composition: hydrationExample.api.composition(hydrationExample.roots.first.state),
      })), { same: true, table: true, value: "client 🦊 draft", selection: [2, 10, "backward"], focused: true, composition: "uncertain" });
      await page.locator("#first [data-click]").click();
      assert.equal(await page.locator("#first [data-summary]").textContent(), "1:1:1");
      await page.locator("#first textarea").fill("changed");
      await page.locator('#first button[type="reset"]').click();
      await page.waitForFunction(() =>
        hydrationExample.api.draftText(hydrationExample.roots.first.state) === "\nserver <&> 🦊");
      assert.equal(await page.locator("#first textarea").inputValue(), "\nserver <&> 🦊");
      assert.equal(await page.evaluate(() => hydrationExample.api.draftText(hydrationExample.roots.first.state)), "\nserver <&> 🦊");
      const restore = await page.evaluate(() => {
        const ex = hydrationExample;
        let init = 0, restore = 0, activate = 0;
        ex.hydrate("second", {}, { ...ex.api, appInit(...args: Parameters<typeof ex.api.appInit>) { init++; return ex.api.appInit(...args); },
          appRestore(...args: Parameters<typeof ex.api.appRestore>) { restore++; return ex.api.appRestore(...args); },
          appActivate(...args: Parameters<typeof ex.api.appActivate>) { activate++; return ex.api.appActivate(...args); } });
        return { init, restore, activate };
      });
      assert.deepEqual(restore, { init: 0, restore: 1, activate: 1 });
      await page.locator("#second [data-summary]").filter({ hasText: "0:1:1" }).waitFor();
      assert.equal(await page.locator("#second textarea").inputValue(), "restored snapshot");
      assert.deepEqual(await page.evaluate(() => hydrationExample.activations), ["first", "second"]);
      const disposal = await page.evaluate(() => {
        hydrationExample.roots.first.dispose();
        originalControl.dispatchEvent(new InputEvent("input", { bubbles: true }));
        return hydrationExample.roots.first.renderer.inspectResources();
      });
      assert.ok(Object.values(disposal).every(value => value === 0));
      await page.locator("#second [data-click]").click();
      assert.equal(await page.locator("#second [data-summary]").textContent(), "1:1:1");
      assert.deepEqual(await page.evaluate(() => hydrationExample.errors), []);
      assert.deepEqual(errors, []);
    } finally { await browser.close(); await server.close(); }
  });

  test(`${engine}: immediate submission after reset keeps composition inactive in the Lean model`, async t => {
    const server = await serveFiles(new URL("../../", import.meta.url));
    t.after(() => server.close());
    const browser = await tools[engine].launch({headless: true});
    t.after(() => browser.close());
    const page = await browser.newPage();
    await page.goto(server.url + "/integration/HydrationFixture/");
    await page.locator('body[data-ready="true"]').waitFor();
    const states = await page.evaluate(() => {
      const {api} = hydrationExample;
      const pending: unknown[] = [];
      let defer = false;
      const app = hydrationExample.hydrate("first", {}, {...api,
        formMessages(...args: Parameters<typeof api.formMessages>) {
          const messages = api.formMessages(...args);
          if (!defer) return messages;
          pending.push(...messages);
          return [];
        },
      });
      const input = document.querySelector<HTMLTextAreaElement>("#first textarea")!;
      input.dispatchEvent(new CompositionEvent("compositionstart", {bubbles: true}));
      const acknowledged = api.composition(app.state);
      defer = true;
      input.form!.reset();
      input.form!.requestSubmit();
      return [acknowledged, ...pending.map(message => {
        app.send(message);
        return api.composition(app.state);
      })];
    });
    assert.deepEqual(states, ["active", "inactive", "inactive"]);
    assert.deepEqual(await page.evaluate(() => hydrationExample.errors), []);
  });

  test(`${engine}: mismatches preserve the complete static root and release ownership`, async () => {
    const server = await serveFiles(new URL("../../", import.meta.url));
    const browser = await tools[engine].launch({ headless: true });
    try {
      const page = await browser.newPage();
      await page.goto(server.url + "/integration/HydrationFixture/");
      await page.locator('body[data-ready="true"]').waitFor();
      const failures = await page.evaluate(async () => {
        const { hydrateComponent } = await (import("/runtime/hydrate.mjs" as string) as Promise<typeof import("../../runtime/hydrate.mjs")>);
        const ex = hydrationExample, host = document.getElementById("first")!, original = host.firstChild;
        const before = host.innerHTML;
        const results = [];
        const duplicate = document.createElement("div"); duplicate.id = "first"; document.body.append(duplicate);
        try { hydrateComponent(host, ex.api, ex.text("first"), ex.options); throw new Error("Duplicate identity was accepted"); }
        catch (error) { if ((error as {code: string}).code !== "duplicate-root-id") throw error; }
        duplicate.remove();
        for (const field of ["build", "abi", "protocol", "schema", "root", "template", "view"]) {
          const payload = JSON.parse(ex.text("first"));
          payload.identity[field] = "999";
          try { hydrateComponent(host, ex.api, JSON.stringify(payload), ex.options); results.push("accepted"); }
          catch (error) { results.push((error as {code: string}).code); }
          if (host.firstChild !== original || host.innerHTML !== before) throw new Error("Payload failure changed static content");
        }
        const payload = JSON.parse(ex.text("first"));
        payload.paths = [];
        const paths = hydrateComponent(host, ex.api, JSON.stringify(payload), ex.options);
        results.push(paths.status);
        if (host.firstChild !== original || host.innerHTML !== before) throw new Error("Path mismatch changed static content");
        const wrong = { ...ex.api, appView(_state: unknown) { return ex.api.appView(ex.api.appInit("wrong-root")); } };
        const failed = hydrateComponent(host, wrong, ex.text("first"), ex.options);
        results.push(failed.status);
        if (host.firstChild !== original || host.innerHTML !== before) throw new Error("Element mismatch changed static content");
        host.querySelector<HTMLElement>("[data-click]")!.click();
        if (ex.activations.length) throw new Error("A failed preparation started browser work");
        ex.hydrate("first");
        return results;
      });
      assert.deepEqual(failures, [...Array(7).fill("payload"), "failed", "failed"]);
      await page.locator("#first [data-summary]").filter({ hasText: "0:1:1" }).waitFor();
      assert.deepEqual(await page.evaluate(() => hydrationExample.activations), ["first"]);
    } finally { await browser.close(); await server.close(); }
  });

  test(`${engine}: delayed islands retain composition, foreign state, and independent lifetimes`, async () => {
    const server = await serveFiles(new URL("../../", import.meta.url));
    const browser = await tools[engine].launch({ headless: true });
    try {
      const page = await browser.newPage();
      await page.goto(server.url + "/integration/HydrationFixture/");
      await page.locator('body[data-ready="true"]').waitFor();
      await page.evaluate(() => {
        const ex = hydrationExample;
        globalThis.delayedIsland = ex.islands.register(document.getElementById("delayed")!, {
          strategy: "manual", load: () => ex.api, envelope: () => ex.text("delayed"),
        });
      });
      await page.locator("#delayed textarea").focus();
      const composition = await page.evaluate(async () => {
        const node = document.querySelector<HTMLTextAreaElement>("#delayed textarea")!;
        node.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "" }));
        node.value = "未確定";
        node.dispatchEvent(new InputEvent("input", { bubbles: true, data: "定", isComposing: true, inputType: "insertCompositionText" }));
        const first = delayedIsland.activate();
        const second = delayedIsland.activate();
        const app = (await first)!;
        return { samePromise: first === second, sameNode: node === document.querySelector<HTMLTextAreaElement>("#delayed textarea")!,
          value: hydrationExample.api.draftText(app.state), composition: hydrationExample.api.composition(app.state) };
      });
      assert.deepEqual(composition, { samePromise: true, sameNode: true, value: "未確定", composition: "active" });
      await page.evaluate(() => {
        const node = document.querySelector<HTMLTextAreaElement>("#delayed textarea")!;
        node.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "未確定" }));
        node.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: "未確定" }));
      });
      assert.equal(await page.evaluate(() => hydrationExample.api.composition(delayedIsland.application!.state)), "inactive");
      const handoff = await page.evaluate(() => {
        const node = document.querySelector("#foreign [data-widget]")!;
        const child = document.createElement("strong"); child.textContent = "widget-owned"; node.append(child);
        hydrationExample.foreign.onHydrate = element => element.closest("section")!.querySelector<HTMLElement>("[data-click]")!.click();
        const app = hydrationExample.hydrate("foreign");
        return { status: app.status, sameChild: node.firstChild === child, hydrations: hydrationExample.foreign.hydrations,
          mounts: hydrationExample.foreign.mounts, summaries: hydrationExample.foreign.summaries };
      });
      assert.deepEqual(handoff, { status: "running", sameChild: true, hydrations: 2, mounts: 0, summaries: ["0:1:0", "0:1:0"] });
      const late = await page.evaluate(async () => {
        const ex = hydrationExample;
        let resolve!: (value: typeof ex.api) => void;
        const island = ex.islands.register(document.getElementById("first")!, { strategy: "manual", envelope: ex.text("first"),
          load: () => new Promise<typeof ex.api>(done => { resolve = done; }) });
        const before = document.getElementById("first")!.innerHTML;
        const pending = island.activate();
        await Promise.resolve();
        island.dispose(); resolve(ex.api); await pending;
        const failed = ex.islands.register(document.getElementById("second")!, { strategy: "manual", envelope: ex.text("second"),
          load() { throw new Error("missing chunk"); } });
        await failed.activate();
        let finish!: (value: typeof ex.api) => void;
        const removedHost = document.getElementById("first")!;
        const removed = ex.islands.register(removedHost, { strategy: "manual", envelope: ex.text("first"),
          load: () => new Promise<typeof ex.api>(done => { finish = done; }) });
        const waiting = removed.activate();
        await Promise.resolve(); removedHost.remove(); await Promise.resolve(); finish(ex.api); await waiting;
        if (removed.status !== "disposed") throw new Error("A removed pending island must be disposed");
        return { disposed: island.status, unchanged: before === removedHost.innerHTML,
          failed: failed.status, active: delayedIsland.status, activations: ex.activations };
      });
      assert.deepEqual(late, { disposed: "disposed", unchanged: true, failed: "failed", active: "running", activations: ["delayed", "foreign"] });
      await page.evaluate(() => delayedIsland.dispose());
      await page.locator("#foreign [data-click]").click();
      assert.equal(await page.locator("#foreign [data-summary]").textContent(), "2:1:1");
    } finally { await browser.close(); await server.close(); }
  });

  test(`${engine}: preparation is inert and explicit recovery uses validated startup data`, async () => {
    const server = await serveFiles(new URL("../../", import.meta.url));
    const browser = await tools[engine].launch({ headless: true });
    try {
      const page = await browser.newPage();
      await page.goto(server.url + "/integration/HydrationFixture/");
      await page.locator('body[data-ready="true"]').waitFor();
      const preparation = await page.evaluate(async () => {
        const { createRenderer } = await (import("/runtime/dom.mjs" as string) as Promise<typeof import("../../runtime/dom.mjs")>);
        const host = document.createElement("div"); document.body.append(host);
        host.innerHTML = '<button><!--web:text-->Static</button>';
        const node = host.firstChild as HTMLButtonElement;
        let delivered = 0;
        const renderer = createRenderer(host, { enqueue() { delivered++; } });
        const view = { kind: "element" as const, tag: "button", events: [{ type: "click", handler: () => 0 }], children: [{ kind: "text" as const, value: "Static" }] };
        const token = renderer.preflightHydration(view);
        const prepared = renderer.prepareHydration(token, view);
        node.click();
        if (delivered || renderer.inspectResources().eventBindings) throw new Error("Preparation attached routing");
        node.setAttribute("title", "external change");
        let code;
        try { renderer.commitHydration(prepared); } catch (error) { code = (error as {code: string}).code; }
        renderer.dispose();
        const intact = host.firstChild === node && node.title === "external change";
        host.remove();
        return { code, intact, delivered };
      });
      assert.deepEqual(preparation, { code: "changed-during-preparation", intact: true, delivered: 0 });
      const invalidPlan = await page.evaluate(() => {
        const ex = hydrationExample, host = document.getElementById("first")!, before = host.innerHTML, node = host.firstChild;
        const app = ex.hydrate("first", {}, { ...ex.api, planDirectives(plan: Parameters<typeof ex.api.planDirectives>[0]) {
          const values = ex.api.planDirectives(plan); return [...values, ...values];
        } });
        return { status: app.status, same: before === host.innerHTML && node === host.firstChild, activations: ex.activations.length };
      });
      assert.deepEqual(invalidPlan, { status: "failed", same: true, activations: 0 });
      const recovered = await page.evaluate(() => {
        const ex = hydrationExample, host = document.getElementById("first")!, original = host.firstChild;
        host.querySelector("table")!.remove();
        const app = ex.hydrate("first", { mismatch: "replace" });
        return { status: app.status, replaced: host.firstChild !== original };
      });
      assert.deepEqual(recovered, { status: "running", replaced: true });
      await page.locator("#first [data-summary]").filter({ hasText: "0:0:1" }).waitFor();
      await page.locator("#second textarea").fill("discard only when explicit");
      const replace = await page.evaluate(() => {
        const node = document.querySelector<HTMLTextAreaElement>("#second textarea")!;
        const app = hydrationExample.hydrate("second", { drafts: "replace" });
        return { same: node === document.querySelector<HTMLTextAreaElement>("#second textarea")!, value: node.value, status: app.status };
      });
      assert.deepEqual(replace, { same: true, value: "restored snapshot", status: "running" });
      const stale = await page.evaluate(() => {
        const ex = hydrationExample, host = document.getElementById("delayed")!, before = host.innerHTML;
        let code;
        try { ex.hydrate("delayed", { build: "different", mismatch: "replace" }); } catch (error) { code = (error as {code: string}).code; }
        return { code, unchanged: before === host.innerHTML };
      });
      assert.deepEqual(stale, { code: "identity-build", unchanged: true });
    } finally { await browser.close(); await server.close(); }
  });

  test(`${engine}: eager, idle, and visible islands activate only their own roots`, async () => {
    const server = await serveFiles(new URL("../../", import.meta.url));
    const browser = await tools[engine].launch({ headless: true });
    try {
      const page = await browser.newPage({ viewport: { width: 800, height: 400 } });
      await page.goto(server.url + "/integration/HydrationFixture/");
      await page.locator('body[data-ready="true"]').waitFor();
      await page.evaluate(() => {
        const ex = hydrationExample;
        for (const [id, strategy] of [["first", "eager"], ["second", "idle"], ["delayed", "visible"]] as const) {
          ex.islands.register(document.getElementById(id)!, { strategy, load: () => ex.api, envelope: () => ex.text(id) });
        }
      });
      await page.locator("#first [data-summary]").filter({ hasText: "0:1:1" }).waitFor();
      await page.locator("#second [data-summary]").filter({ hasText: "0:1:1" }).waitFor();
      assert.equal(await page.evaluate(() => hydrationExample.islands.inspect().find(value => value.id === "delayed")!.status), "waiting");
      await page.locator("#delayed").scrollIntoViewIfNeeded();
      await page.locator("#delayed [data-summary]").filter({ hasText: "0:1:1" }).waitFor();
      assert.deepEqual(await page.evaluate(() => [...hydrationExample.activations].sort()), ["delayed", "first", "second"]);
      assert.equal(await page.locator("#foreign [data-summary]").textContent(), "0:0:0");
      await page.evaluate(() => hydrationExample.islands.dispose());
      assert.deepEqual(await page.evaluate(() => hydrationExample.islands.inspect()), []);
    } finally { await browser.close(); await server.close(); }
  });
}
