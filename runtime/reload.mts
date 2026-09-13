export interface ReloadSchema {
  schema: string;
  version: number;
  maxBytes?: number;
}
export interface ReloadSnapshot {
  format: number;
  schema: string;
  version: number;
  payload: string;
}
interface OwnedApplication {
  status: string;
  inspect(): { scopes: { owner: { session: unknown } }[] };
  dispose(): void;
}
interface ReloadOptions<State, Application extends OwnedApplication> extends ReloadSchema {
  snapshot?: unknown;
  previous?: Pick<OwnedApplication, "dispose"> & Partial<Pick<OwnedApplication, "inspect">>;
  decode(payload: string): { ok: boolean; value?: State };
  migrate?(snapshot: Omit<ReloadSnapshot, "format">): { ok: boolean; value?: State };
  invariant(state: State): boolean;
  initialize(): State;
  mount(state: State): Application;
  onReset(reason: string): void;
}

const FORMAT = 1;
const checkFunction = (value: unknown, name: string) => { if (typeof value !== "function") throw new TypeError(`Reload requires ${name}`); };
function limits(options: ReloadSchema) {
  const maxBytes = options.maxBytes ?? 1048576;
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 16777216) throw new RangeError("Invalid reload byte limit");
  if (typeof options.schema !== "string" || !options.schema || options.schema.length > 256 ||
      !Number.isSafeInteger(options.version) || options.version < 1) throw new TypeError("Reload requires a versioned schema");
  return maxBytes;
}
function text(value: unknown, maximum: number) {
  if (typeof value !== "string" || new TextEncoder().encode(value).length > maximum) throw new Error("Reload snapshot exceeds its byte limit");
  return value;
}
export function captureReload<State>(state: State, options: ReloadSchema & { encode(state: State): string }) {
  const maximum = limits(options);
  checkFunction(options.encode, "a snapshot encoder");
  return Object.freeze({ format: FORMAT, schema: options.schema, version: options.version,
    payload: text(options.encode(state), maximum) });
}

export function installReload<State, Application extends OwnedApplication>(options: ReloadOptions<State, Application>) {
  const maximum = limits(options);
  for (const name of ["decode", "invariant", "initialize", "mount", "onReset"] as const) checkFunction(options[name], name);
  if (options.migrate !== undefined) checkFunction(options.migrate, "migration");
  let state!: State;
  let status = "fresh";
  let reason: string | null = null;
  if (options.snapshot !== undefined) {
    try {
      const saved = options.snapshot as Partial<ReloadSnapshot> | null;
      if (!saved || saved.format !== FORMAT || saved.schema !== options.schema || !Number.isSafeInteger(saved.version) || saved.version! < 1) throw new Error("Incompatible snapshot schema");
      const payload = text(saved.payload, maximum);
      const result = saved.version === options.version ? options.decode(payload)
        : options.migrate?.(Object.freeze({ schema: saved.schema, version: saved.version!, payload }));
      if (!result || result.ok !== true || !Object.hasOwn(result, "value")) throw new Error("Snapshot decoding or migration failed");
      state = result.value as State;
      if (options.invariant(state) !== true) throw new Error("Restored state violates its invariant");
      status = saved.version === options.version ? "restored" : "migrated";
    } catch (error) { status = "reset"; reason = String((error as { message?: unknown } | null)?.message ?? error).slice(0, 500); }
  }
  if (status === "fresh" || status === "reset") {
    state = options.initialize();
    if (options.invariant(state) !== true) throw new Error("Initial state violates its invariant");
  }
  const oldSessions = options.previous?.inspect?.().scopes.map(scope => scope.owner.session) ?? [];
  options.previous?.dispose();
  if (options.previous?.inspect?.().scopes.length) throw new Error("Reload disposal left active scopes");
  if (status === "reset") options.onReset(reason!);
  const application = options.mount(state);
  if (!application || typeof application.dispose !== "function" || typeof application.inspect !== "function") throw new TypeError("Reload mount must return an owned application");
  if (application.status !== "running") {
    application.dispose();
    throw new Error("Reload application failed during mount");
  }
  if (application.inspect().scopes.some(scope => oldSessions.some(session => session === scope.owner.session))) {
    application.dispose();
    throw new Error("Reload must create a fresh application session");
  }
  return Object.freeze({ application, status, reason });
}
