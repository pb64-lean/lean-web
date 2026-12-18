import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {createServer} from "node:net";
import {createInterface} from "node:readline";
import {fileURLToPath} from "node:url";

const binary = process.env.WEB_WS_FIXTURE ?? fileURLToPath(new URL("./server", import.meta.url));

export type Counts = {
  scopes: number;
  closed: number;
  disconnected: number;
  policies: number;
  sessions: number;
  finished: number;
  failures: number;
  websocketFailures: number;
};

export async function start() {
  const reserve = createServer();
  await new Promise<void>(resolve => reserve.listen(0, "127.0.0.1", resolve));
  const address = reserve.address();
  assert.ok(address && typeof address !== "string");
  const port = address.port;
  await new Promise<void>((resolve, reject) => reserve.close(error => error ? reject(error) : resolve()));
  const child = spawn(binary, [String(port)], {stdio: ["pipe", "pipe", "pipe"]});
  let stderr = "";
  child.stderr.on("data", chunk => {stderr += chunk;});
  const lines: Counts[] = [];
  const reader = createInterface({input: child.stdout});
  const ready = new Promise<void>((resolve, reject) => {
    child.once("error", reject);
    child.once("exit", (code, signal) => reject(new Error(`Server exited ${code ?? signal}: ${stderr}`)));
    reader.on("line", line => {lines.push(JSON.parse(line)); resolve();});
  });
  const exited = new Promise<number | null>(resolve => child.once("close", resolve));
  const timer = setTimeout(() => child.kill("SIGKILL"), 10000);
  try {await ready;} catch (error) {
    child.kill("SIGKILL");
    await exited;
    reader.close();
    throw error;
  } finally {clearTimeout(timer);}
  const stop = async () => {
    child.stdin.end("stop\n");
    const timer = setTimeout(() => child.kill("SIGKILL"), 3000);
    try {assert.equal(await exited, 0, stderr);} finally {clearTimeout(timer); reader.close();}
    const counts = lines.at(-1)!;
    assert.equal(counts.scopes, counts.closed);
    assert.equal(counts.sessions, counts.finished);
    return counts;
  };
  return {port, stop};
}
