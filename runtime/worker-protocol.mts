import { ABI_VERSION, WORD_BITS } from "./version.mjs";

export interface Correlation {
  session: string;
  ownerSession: string;
  ownerGeneration: bigint;
  operation: string;
  revision: bigint;
  request: bigint;
}
export interface WorkerProfile {
  target: "worker";
  runtimeAbi: number;
  wordBits: number;
  leanRevision: string;
}

export const WORKER_PROTOCOL = 1;
export const WORKER_MAX_BYTES = 16777216;
export const workerFailures = new Set(["startup", "crashed", "protocol", "clone", "codec", "overflow", "timeout", "cancelled", "disposed"]);

export function boundedInteger(value: unknown, name: string, maximum = 2147483647, minimum = 1): number {
  const number = typeof value === "bigint" ? Number(value) : value as number;
  if (!Number.isSafeInteger(number) || number < minimum || number > maximum ||
      (typeof value === "bigint" && BigInt(number) !== value)) throw new TypeError(`Invalid worker ${name}`);
  return number;
}

export function plain<Key extends string>(value: unknown, keys: readonly Key[]): value is { [Name in Key]: unknown } {
  if (!value || Object.getPrototypeOf(value) !== Object.prototype ||
      Reflect.ownKeys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) return false;
  return Object.values(Object.getOwnPropertyDescriptors(value)).every(property => Object.hasOwn(property, "value"));
}

export const ordinaryBytes = (value: unknown): value is Uint8Array<ArrayBuffer> => value instanceof Uint8Array && value.buffer instanceof ArrayBuffer;

export const identifier = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 256;
export const procedureName = (value: unknown): value is string => typeof value === "string" && /^[A-Za-z0-9_.-]{1,128}$/.test(value);
const natural = (value: unknown): value is bigint => typeof value === "bigint" && value >= 0n && value < 2n ** 128n;

export function correlation(value: unknown): value is Correlation {
  return plain(value, ["session", "ownerSession", "ownerGeneration", "operation", "revision", "request"]) &&
    identifier(value.session) && identifier(value.ownerSession) && identifier(value.operation) &&
    natural(value.ownerGeneration) && natural(value.revision) && natural(value.request);
}

export function sameCorrelation(left: unknown, right: unknown) {
  return correlation(left) && correlation(right) && (Object.keys(left) as (keyof Correlation)[]).every(key => left[key] === right[key]);
}

export function packet<Kind extends string, Extra extends string>(value: unknown, kind: Kind, extra: readonly Extra[]): value is { version: number; kind: Kind; id: Correlation } & { [Key in Extra]: unknown } {
  return plain(value, ["version", "kind", "id", ...extra]) && value.version === WORKER_PROTOCOL &&
    value.kind === kind && correlation(value.id);
}

export function profile(input: unknown): input is WorkerProfile {
  const value = input as Partial<WorkerProfile> | null;
  return value?.target === "worker" && value?.runtimeAbi === ABI_VERSION && value?.wordBits === WORD_BITS &&
    typeof value?.leanRevision === "string" && /^[a-f0-9]{40}$/.test(value.leanRevision);
}

export function ownerIdentity(value: unknown) {
  if (typeof value === "string" && identifier(value)) return `s:${value}`;
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return `n:${value}`;
  if (natural(value)) return `i:${value}`;
  throw new TypeError("Invalid worker owner session");
}
