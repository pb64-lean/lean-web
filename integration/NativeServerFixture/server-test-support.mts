import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

export interface ServerInfo {
  port: number; apiPort: number; payload: string; versionPayload: string; errorPayload: string; getTarget: string;
  openedScopes: number; closedScopes: number; closed: string[]; started: string[];
  cleanupErrors: number; reasons: [string, string][];
}
const binary = fileURLToPath(new URL("./server", import.meta.url));

export async function start(directory: string) {
  const child = spawn(binary, [directory], { stdio: ["pipe", "pipe", "pipe"] });
  let stderr = "";
  child.stderr.on("data", data => { stderr += data; });
  const lines: ServerInfo[] = [];
  const reader = createInterface({ input: child.stdout });
  let readyResolve!: (value: ServerInfo) => void;
  let readyReject!: (error: unknown) => void;
  const ready = new Promise<ServerInfo>((resolve, reject) => { readyResolve = resolve; readyReject = reject; });
  reader.on("line", line => {
    try {
      const value = JSON.parse(line) as ServerInfo;
      lines.push(value);
      if (lines.length === 1) readyResolve(value);
    } catch (error) { readyReject(error); }
  });
  const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(resolve => child.on("exit", (code, signal) => {
    if (!lines.length) readyReject(new Error(`server exited ${code ?? signal}: ${stderr}`));
    resolve({ code, signal });
  }));
  child.on("error", readyReject);
  const timer = setTimeout(() => readyReject(new Error("native server startup timed out")), 10000);
  try {
    const info = await ready;
    return { child, info, lines, exited, stderr: () => stderr };
  } catch (error) { child.kill(); throw error; }
  finally { clearTimeout(timer); }
}

