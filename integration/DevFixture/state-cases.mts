import { api, codecs, mountState, reloadOptions, captureReload, installReload,
  createReplayCapture, createReplay, createVirtualClock } from "./state-client.mjs";

import type { Owner } from "./state-client.mjs";
import type { Outcome } from "./state-provider.mjs";

const check = (condition: unknown, message: string) => { if (!condition) throw new Error(message); };
const flush = async () => { for (let step = 0; step < 8; step++) await Promise.resolve(); };

export async function runStateCases(host?: HTMLElement | null, status?: HTMLElement | null) {
  let sequence = 0, writes = 0, cleanups = 0;
  const pending: ((value: Outcome) => void)[] = [];
  const liveRegistry = () => ({ run() {
    writes++;
    let resolve!: (value: Outcome) => void;
    const promise = new Promise<Outcome>(done => { resolve = done; });
    pending.push(resolve);
    return { promise, cancel() { cleanups++; } };
  } });
  const resets: (string | null)[] = [];
  const reset = (reason: string | null) => { resets.push(reason); if (status) status.textContent = "State reset: " + reason; };
  const mount = (state: unknown) => mountState(state, { host, owner: { session: "state-" + sequence++, generation: 0n }, registry: liveRegistry });
  let options = reloadOptions(5n, mount, reset);
  let installed = installReload(options);
  installed.application.send(api.add(4n));
  installed.application.send(api.write(99n));
  const old = installed.application;
  const snapshot = captureReload(old.state, options);
  installed = installReload({ ...options, previous: old, snapshot });
  check(installed.status === "restored" && api.stateCount(installed.application.state) === 4n, "compatible compiled state did not restore");
  check(old.inspect().scopes.length === 0 && cleanups === 1, "old resources remain after restoration");
  pending[0]({ ok: true, value: 99n }); await flush();
  check(api.stateCount(installed.application.state) === 4n, "old task reached the fresh session");
  installed = installReload({ ...options, previous: installed.application,
    snapshot: { format: 1, schema: "dev-state", version: 1, payload: api.encodeOld(3n) } });
  check(installed.status === "migrated" && api.stateCount(installed.application.state) === 3n, "compiled schema migration failed");
  options = reloadOptions(2n, mount, reset);
  installed = installReload({ ...options, previous: installed.application, snapshot });
  check(installed.status === "reset" && api.stateCount(installed.application.state) === 0n && api.stateLimit(installed.application.state) === 2n,
    "incompatible dependent count was installed");
  installed = installReload({ ...options, previous: installed.application,
    snapshot: { ...snapshot, payload: api.encodeDraft(1n, "") } });
  check(installed.status === "reset", "application invariant was skipped");
  installed = installReload({ ...options, previous: installed.application, snapshot: { ...snapshot, payload: "{}" } });
  check(installed.status === "reset" && resets.length === 3, "malformed schema did not reset visibly");
  installed.application.dispose();

  const clock = createVirtualClock();
  const checkpoint = api.encodeState(api.initial(20n));
  const capture = createReplayCapture({ schema: "compiled-development-v1", checkpoint, clock, codecs });
  const source = mountState(api.initial(20n), { host, owner: { session: "capture", generation: 0n }, clock,
    trace: capture.trace, registry: capture.wrapRegistry(liveRegistry) });
  const input = (value: unknown) => capture.input(source.owner, value, source.send);
  input(api.add(1n)); input(api.write(10n)); clock.advance(3); input(api.write(2n));
  pending[1]({ ok: true, value: 10n }); await flush();
  clock.advance(2); pending[2]({ ok: true, value: 2n }); await flush();
  input(api.write(3n)); clock.advance(1); pending[3]({ ok: false, error: "denied" }); await flush();
  check(api.stateCount(source.state) === 3n, "live continuation or obsolete result behavior differs");
  const tape = capture.finish(); source.dispose();
  const beforeReplay = writes;
  let freshOwner: Owner | undefined;
  const replay = createReplay(tape, { schema: "compiled-development-v1", codecs,
    mapOwner: () => freshOwner ?? { session: "played", generation: 0n } });
  const decoded = api.decodeState(20n, replay.checkpoint);
  check(decoded.length === 1, "checkpoint schema differs");
  const played = mountState(decoded[0], { host, owner: { session: "played", generation: 0n }, ...replay,
    onOwner: (owner: Owner) => { freshOwner = owner; } });
  await replay.play(played.send);
  check(api.stateCount(played.state) === 3n && writes === beforeReplay, "replay repeated an external write or changed state");
  check([...source.failures, ...played.failures].length === 0, "compiled replay reported a failure");
  played.dispose();
  check(played.inspect().scopes.length === 0 && replay.clock.pending === 0, "replay retained resources");
  return { restores: 1, migrations: 1, resets: resets.length, replayWrites: writes - beforeReplay, count: String(api.stateCount(played.state)) };
}
