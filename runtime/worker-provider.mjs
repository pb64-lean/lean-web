import { createWorkerInterpreter } from "./worker.mjs";

const decimal = value => typeof value === "string" && /^(?:0|[1-9][0-9]*)$/.test(value);
const digits = Array.from({ length: 256 }, (_, byte) => byte.toString(16).padStart(2, "0"));
const hex = bytes => {
  const chunks = [];
  for (let start = 0; start < bytes.length; start += 4096) {
    chunks.push(Array.from(bytes.subarray(start, start + 4096), byte => digits[byte]).join(""));
  }
  return chunks.join("");
};
function operation(text) {
  if (typeof text !== "string") throw new TypeError("Worker provider expects an encoded operation");
  const value = JSON.parse(text);
  if (!Array.isArray(value) || value.length !== 5 || typeof value[0] !== "string" || typeof value[1] !== "string" ||
      !/^(?:[0-9a-f]{2})*$/.test(value[1]) || !decimal(value[2]) || !decimal(value[3]) || !["copy", "move"].includes(value[4])) {
    throw new TypeError("Invalid worker provider operation");
  }
  const body = new Uint8Array(value[1].length / 2);
  for (let index = 0; index < body.length; index++) body[index] = Number.parseInt(value[1].slice(index * 2, index * 2 + 2), 16);
  return { name: value[0], body, timeout: BigInt(value[2]), responseBytes: BigInt(value[3]), transfer: value[4] };
}

export function createWorkerProvider(api, configuration) {
  if (typeof configuration?.acquire !== "function") throw new TypeError("Worker provider requires explicit pool ownership");
  if (configuration.onReady !== undefined && typeof configuration.onReady !== "function") throw new TypeError("Invalid worker inspection callback");
  const transport = {
    __leanWebProfile: api.__leanWebProfile,
    workerName: value => value.name,
    workerBody: value => value.body,
    workerTimeout: value => value.timeout,
    workerResponseLimit: value => value.responseBytes,
    workerTransfer: value => value.transfer,
    workerOutcome: (success, body) => JSON.stringify([Boolean(success), hex(body)]),
    workerFailure: (kind, message) => JSON.stringify([kind, message]),
  };
  const pool = createWorkerInterpreter(transport, configuration);
  configuration.onReady?.(Object.freeze({ inspect: () => pool.inspect() }));
  return Object.freeze({ run(encoded, context) { return pool.run(operation(encoded), context); } });
}
