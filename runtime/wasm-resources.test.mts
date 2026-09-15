import assert from "node:assert/strict";
import test from "node:test";
import {serialize, deserialize} from "node:v8";
import {createWasmResources, WASM_RESOURCES_EXTENSION} from "./wasm-resources.mjs";

class Scope {
  active = true;
  cleanups = new Set<() => void>();
  constructor(readonly parent?: Scope) {}
  isWithin(owner: Scope): boolean { return this.active && (this === owner || (this.parent?.isWithin(owner) ?? false)); }
  defer(cleanup: () => void) { this.cleanups.add(cleanup); return () => { this.cleanups.delete(cleanup); }; }
  dispose() { this.active = false; for (const cleanup of [...this.cleanups]) cleanup(); }
}

test("resource bytes, explicit release, component lifetime, and application isolation", async () => {
  const codecs = {encodeJsonPacket: serialize, decodeJsonPacket: deserialize};
  const first = createWasmResources(codecs), second = createWasmResources(codecs);
  const owner = new Scope(), child = new Scope(owner), sibling = new Scope();
  const signal = new AbortController().signal;
  const call = (operation: string, value: string, contents = new Uint8Array(), scope = owner) =>
    deserialize(first.hostModule.extensions.get(WASM_RESOURCES_EXTENSION)!.bytes(
      serialize([[operation, value], contents]), {scope, signal}));
  const token = call("create", "application/octet-stream", new Uint8Array([0, 128, 255]));
  const url = first.hostModule.renderer.resolveResourceUrl(token)!;
  assert.match(token, /^web-resource:[0-9a-f]{32}$/);
  assert.deepEqual([...new Uint8Array(await (await fetch(url)).arrayBuffer())], [0, 128, 255]);
  assert.equal(first.hostModule.renderer.resolveResourceUrl(url), url);
  assert.equal(second.hostModule.renderer.resolveResourceUrl(token), undefined);
  assert.equal(second.hostModule.renderer.resolveResourceUrl(url), undefined);
  assert.equal(first.hostModule.renderer.resolveResourceUrl("blob:unowned"), undefined);
  assert.throws(() => call("release", token, new Uint8Array(), sibling), /unavailable/);
  assert.equal(call("release", token, new Uint8Array(), child), null);
  assert.equal(first.hostModule.renderer.resolveResourceUrl(token), undefined);
  await assert.rejects(fetch(url));
  const next = call("create", "text/plain", new TextEncoder().encode("kept"));
  const nextUrl = first.hostModule.renderer.resolveResourceUrl(next)!;
  owner.dispose();
  assert.equal(first.hostModule.renderer.resolveResourceUrl(next), undefined);
  await assert.rejects(fetch(nextUrl));
  assert.equal(owner.cleanups.size, 0);
  const last = call("create", "text/plain", new Uint8Array(), sibling);
  const lastUrl = first.hostModule.renderer.resolveResourceUrl(last)!;
  first.dispose();
  await assert.rejects(fetch(lastUrl));
  assert.equal(sibling.cleanups.size, 0);
  first.dispose(); second.dispose();
});
