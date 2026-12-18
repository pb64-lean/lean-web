import assert from "node:assert/strict";
import test from "node:test";
import {createWasmWindow, WASM_WINDOW_EXTENSION} from "./wasm-window.mjs";

test("window host handles raw hashes, safe navigation, clipboard, timezone, and frame DOM helpers", async () => {
  const listeners = new Set<() => void>();
  let currentHash = "#narrow/channel/1-general";
  const assigned: string[] = [];
  const replaced: string[] = [];
  const historyUrls: string[] = [];
  const copied: string[] = [];
  let focused = false;
  const scrollable = {scrollTop: 0, scrollHeight: 420, focus() { focused = true; }};
  const win = {
    location: {
      get hash() { return currentHash; },
      set hash(v: string) { currentHash = v; },
      get href() { return `https://lean.example/${currentHash}`; },
      assign(url: string) { assigned.push(url); },
      replace(url: string) { replaced.push(url); },
    },
    history: {
      state: {draft: "saved"},
      replaceState(data: unknown, _unused: string, url?: string | URL | null) {
        assert.deepEqual(data, this.state);
        if (typeof url === "string") {
          historyUrls.push(url);
          currentHash = new URL(url).hash;
        }
      },
    },
    document: {
      querySelector(selector: string) {
        if (selector === "[") throw new DOMException("Invalid selector", "SyntaxError");
        return selector === "#feed" ? (scrollable as unknown as Element) : null;
      },
    },
    navigator: {
      clipboard: {
        async writeText(text: string) { copied.push(text); },
      },
    },
    addEventListener(_type: string, listener: () => void) { listeners.add(listener); },
    removeEventListener(_type: string, listener: () => void) { listeners.delete(listener); },
    requestAnimationFrame(cb: () => void) { setImmediate(cb); return 1; },
  };

  const host = createWasmWindow(win);
  const ext = host.hostModule.extensions.get(WASM_WINDOW_EXTENSION)!;
  const sub = host.hostModule.subscriptions.get(WASM_WINDOW_EXTENSION)!;
  const signal = new AbortController().signal;

  assert.equal(JSON.parse(await ext(JSON.stringify(["hash.get"]), {signal})), "#narrow/channel/1-general");
  assert.equal(JSON.parse(await ext(JSON.stringify(["hash.set", "#narrow/dm/2", true]), {signal})), "#narrow/dm/2");
  assert.deepEqual(historyUrls, ["https://lean.example/#narrow/dm/2"]);
  assert.equal(JSON.parse(await ext(JSON.stringify(["hash.set", "narrow/saved", false]), {signal})), "#narrow/saved");

  await ext(JSON.stringify(["location.assign", "/login/"]), {signal});
  await ext(JSON.stringify(["location.replace", "https://accounts.google.com/o/oauth2/v2/auth"]), {signal});
  assert.deepEqual(assigned, ["/login/"]);
  assert.deepEqual(replaced, ["https://accounts.google.com/o/oauth2/v2/auth"]);
  await assert.rejects(() => ext(JSON.stringify(["location.assign", "javascript:alert(1)"]), {signal}), /Unsupported navigation URL/);
  await assert.rejects(() => ext(JSON.stringify(["location.assign", "//evil.example"]), {signal}), /Unsupported navigation URL/);

  assert.equal(JSON.parse(await ext(JSON.stringify(["clipboard.writeText", "hello"]), {signal})), true);
  assert.deepEqual(copied, ["hello"]);

  const tz = JSON.parse(await ext(JSON.stringify(["time.timezoneOffsetMinutes"]), {signal}));
  assert.equal(typeof tz, "number");

  for (const operation of ["dom.focus", "dom.scrollToBottom"]) {
    await assert.rejects(ext(JSON.stringify([operation, "["]), {signal}), {name: "SyntaxError"});
    const controller = new AbortController();
    const pending = ext(JSON.stringify([operation, "#feed"]), controller);
    controller.abort();
    await assert.rejects(pending, {name: "AbortError"});
    await new Promise<void>(resolve => setImmediate(resolve));
    assert.equal(focused, false);
    assert.equal(scrollable.scrollTop, 0);
  }
  await ext(JSON.stringify(["dom.scrollToBottom", "#feed"]), {signal});
  assert.equal(scrollable.scrollTop, 420);
  await ext(JSON.stringify(["dom.focus", "#feed"]), {signal});
  assert.equal(focused, true);

  const emitted: unknown[] = [];
  const stop = sub("hashchange", {signal, emit(v) { emitted.push(v); }, fail(e) { throw new Error(e.message); }});
  assert.deepEqual(emitted, ["#narrow/saved"]);
  currentHash = "#narrow/channel/3-math";
  for (const fn of listeners) fn();
  assert.deepEqual(emitted, ["#narrow/saved", "#narrow/channel/3-math"]);
  stop();
  assert.equal(listeners.size, 0);
});
