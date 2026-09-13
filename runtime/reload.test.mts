import test from "node:test";
import assert from "node:assert/strict";
import { captureReload, installReload } from "./reload.mjs";

function fixture() {
  const events: string[] = [];
  let session = 0;
  const mount = (state: number) => {
    const owner = session++;
    let active = true;
    events.push("mount:" + owner);
    return { state, get status() { return active ? "running" : "disposed"; }, inspect: () => ({ scopes: active ? [{ owner: { session: owner, generation: 0 } }] : [] }),
      dispose() { if (active) { active = false; events.push("dispose:" + owner); } } };
  };
  return { events, options: { schema: "count", version: 2, encode: JSON.stringify,
    decode: (value: string) => ({ ok: true, value: JSON.parse(value) }), invariant: (value: number) => Number.isInteger(value) && value >= 0 && value <= 5,
    initialize: () => 0, mount, onReset: (value: string) => events.push("reset:" + value) } };
}

test("reload prepares decoded state before disposal and announces invalid snapshots before fresh mount", () => {
  const { events, options } = fixture();
  const initial = installReload(options);
  const snapshot = captureReload(4, options);
  const restored = installReload({ ...options, previous: initial.application, snapshot });
  assert.equal(restored.status, "restored"); assert.equal(restored.application.state, 4);
  assert.deepEqual(events, ["mount:0", "dispose:0", "mount:1"]);
  const reset = installReload({ ...options, previous: restored.application, snapshot: { ...snapshot, payload: "10" } });
  assert.equal(reset.status, "reset"); assert.equal(reset.application.state, 0);
  assert.match(events[4], /^reset:.*invariant/);
  assert.deepEqual([events[3], events[5]], ["dispose:1", "mount:2"]);
  reset.application.dispose();
});

test("reload rejects incompatible schemas and size, supports explicit migrations, and excludes reused sessions", () => {
  const { options } = fixture();
  const snapshot = captureReload(3, { ...options, version: 1 });
  const migrated = installReload({ ...options, snapshot, migrate: ({ version, payload }: { version: number; payload: string }) => ({ ok: version === 1, value: Number(payload) + 1 }) });
  assert.equal(migrated.status, "migrated"); assert.equal(migrated.application.state, 4);
  for (const invalid of [{ ...snapshot, schema: "other" }, { ...snapshot, payload: "x".repeat(20) }, { ...snapshot, version: 99 }]) {
    const result = installReload({ ...options, maxBytes: 10, snapshot: invalid });
    assert.equal(result.status, "reset"); result.application.dispose();
  }
  let active = true;
  const previous = { inspect: () => ({ scopes: active ? [{ owner: { session: 7 } }] : [] }), dispose() { active = false; } };
  let released = false;
  assert.throws(() => installReload({ ...options, previous,
    mount: () => ({ status: "running", inspect: () => ({ scopes: [{ owner: { session: 7 } }] }), dispose() { released = true; } }) }), /fresh application session/);
  assert.equal(released, true);
  migrated.application.dispose();
});

test("reload rejects incomplete disposal and reports failed mounting without calling it restoration", () => {
  const { options } = fixture();
  let mounted = false;
  assert.throws(() => installReload({ ...options, previous: { dispose() {}, inspect: () => ({ scopes: [{ owner: { session: 0 } }] }) },
    mount: (() => { mounted = true; }) as unknown as typeof options.mount }), /active scopes/);
  assert.equal(mounted, false);
  let disposed = false;
  assert.throws(() => installReload({ ...options, mount: () => ({ status: "failed", inspect: () => ({ scopes: [] }),
    dispose() { disposed = true; } }) }), /failed during mount/);
  assert.equal(disposed, true);
});
