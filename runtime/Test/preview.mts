import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const binary = fileURLToPath(new URL("../../lean/Web/Server/Tool/preview", import.meta.url));

interface Exit {
  code: number | null;
  signal: NodeJS.Signals | null;
  stderr: string;
}

export async function serveStatic(directory: string | URL, { args = [] }: { args?: string[] } = {}) {
  const path = directory instanceof URL ? fileURLToPath(directory) : directory;
  const child = spawn(binary, [path, "0", ...args], { stdio: ["ignore", "pipe", "pipe"] });
  let errors = "";
  child.stderr.on("data", chunk => { errors = (errors + chunk).slice(-16384); });
  const reader = createInterface({ input: child.stdout });
  let resolveReady!: (value: { url: string; port: number }) => void;
  let rejectReady!: (error: unknown) => void;
  const ready = new Promise<{ url: string; port: number }>((resolve, reject) => { resolveReady = resolve; rejectReady = reject; });
  reader.once("line", line => {
    try {
      const url = new URL(line);
      if (url.protocol !== "http:" || !url.port) throw new Error("Invalid preview URL: " + line);
      resolveReady({ url: url.origin, port: Number(url.port) });
    } catch (error) { rejectReady(error); }
  });
  child.once("error", rejectReady);
  const exit = new Promise<Exit>(resolve => child.once("close", (code, signal) => {
    rejectReady(new Error(errors || `Native preview exited ${code ?? signal}`));
    resolve({ code, signal, stderr: errors });
  }));
  let closing: Promise<Exit> | undefined;
  const close = () => closing ??= (async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
    const timer = setTimeout(() => child.kill("SIGKILL"), 3000);
    try { return await exit; } finally { clearTimeout(timer); reader.close(); }
  })();
  const timer = setTimeout(() => rejectReady(new Error("Native preview startup timeout")), 10000);
  try { return { ...await ready, exited: exit, close }; }
  catch (error) { await close(); throw error; }
  finally { clearTimeout(timer); }
}
