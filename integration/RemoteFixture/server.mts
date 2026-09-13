import type { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { gzipSync } from "node:zlib";
import * as api from "./program.mjs";

export async function remoteServer() {
  const calls: {mode: string; method: string | undefined; key: string | string[] | undefined; aborted: boolean}[] = [];
  const writes = new Map<string | string[] | undefined, bigint>();
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const server = createServer(async (request, response) => {
    const origin = request.headers.origin;
    if (origin) response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Access-Control-Allow-Credentials", "true");
    response.setHeader("Access-Control-Allow-Headers", "authorization,content-type,idempotency-key");
    response.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE");
    if (request.method === "OPTIONS") { response.writeHead(204).end(); return; }
    const url = new URL(request.url!, "http://fixture");
    const mode = url.pathname.slice("/api/".length);
    const key = request.headers["idempotency-key"];
    const seen = { mode, method: request.method, key, aborted: false };
    calls.push(seen);
    response.on("close", () => { seen.aborted = !response.writableFinished; });
    const chunks: Buffer[] = [];
    let size = 0;
    try {
      for await (const chunk of request) {
        size += chunk.length;
        if (size > 512) { response.writeHead(413).end(); return; }
        chunks.push(chunk);
      }
      const decision = request.headers.authorization === "Bearer accepted" ? 1n : 0n;
      const accepted = api.serverAccept(mode, request.method, request.url, request.headers["content-type"] ?? "",
        new Uint8Array(Buffer.concat(chunks)), key ?? "", key ? 1 : 0, decision);
      if (accepted[0] !== "ok") { response.writeHead(decision ? 400 : mode === "auth" ? 401 : 400).end(accepted[1]); return; }
      const count = BigInt(accepted[1]);
      const json = (text: string, status = 200, type = "application/json; charset=utf-8") => response.writeHead(status, { "Content-Type": type }).end(text);
      if (mode === "retry") {
        if (!writes.has(key)) { writes.set(key, count); request.socket.destroy(); return; }
        json(api.responseText(writes.get(key), 1n)); return;
      }
      if (mode === "no-retry" || (mode === "read-retry" && calls.filter(call => call.mode === mode).length === 1)) { request.socket.destroy(); return; }
      if (mode === "cancel" || mode === "timeout") {
        writes.set(mode, count);
        const timer = setTimeout(() => { timers.delete(timer); json(api.responseText(count, 1n)); }, 150);
        timers.add(timer); return;
      }
      if (mode === "redirect") { response.writeHead(307, { Location: "/api/echo" }).end(); return; }
      if (mode === "application") { json(api.applicationText("denied", 1n), 422); return; }
      if (mode === "application-version") { json(api.applicationText("denied", 2n), 422); return; }
      if (mode === "status") { json(api.responseText(count, 1n), 500); return; }
      if (mode === "version") { json(api.responseText(count, 2n)); return; }
      if (mode === "request-version") { json(api.versionFailureText(), 409, "application/vnd.lean-web.error+json"); return; }
      if (mode === "malformed") { json("{"); return; }
      if (mode === "duplicate") { json('{"schema":"output","version":"1","value":{"$nat":"1"},"value":null}'); return; }
      if (mode === "unicode") { response.writeHead(200, { "Content-Type": "application/json" }).end(Buffer.from([0xc0, 0xaf])); return; }
      if (mode === "media") { json(api.responseText(count, 1n), 200, "text/plain"); return; }
      if (mode === "large") { response.writeHead(200, { "Content-Type": "application/json" }); response.write(" ".repeat(300)); response.end(" ".repeat(300)); return; }
      if (mode === "compressed") { response.writeHead(200, { "Content-Type": "application/json", "Content-Encoding": "gzip" }).end(gzipSync(" ".repeat(900))); return; }
      if (mode === "refined") { json(api.responseText(101n, 1n)); return; }
      json(api.responseText(count, 1n));
    } catch { response.destroy(); }
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, calls, writes,
    async close() { for (const timer of timers) clearTimeout(timer); await new Promise<void>(resolve => { server.close(() => resolve()); server.closeAllConnections(); }); },
  };
}
