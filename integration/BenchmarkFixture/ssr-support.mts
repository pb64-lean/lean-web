import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

import type { SSRResources } from "./ssr-main.mjs";

export const publicRoot = fileURLToPath(new URL("./ssr_dist/public/", import.meta.url));
export const summarize = (samples: number[]) => {
  const sorted = [...samples].sort((a, b) => a - b);
  const mean = samples.reduce((sum, value) => sum + value, 0) / samples.length;
  const quantile = (value: number) => sorted[Math.max(0, Math.ceil(sorted.length * value) - 1)];
  return { count: samples.length, minimum: sorted[0], median: quantile(0.5), p95: quantile(0.95), maximum: sorted.at(-1), mean,
    standardDeviation: Math.sqrt(samples.reduce((sum, value) => sum + (value - mean) ** 2, 0) / samples.length), samples };
};

export const released = (resources: SSRResources) => resources.regions === 0 && resources.foreignScopes === 0 && resources.islands === 0 &&
  resources.staticContentRetained && resources.roots.every(root => root.status === "disposed" && root.scopes === 0 &&
    root.scopeResources === 0 && root.elements === 0 && Object.values(root.renderer).every(value => value === 0));

export async function serve() {
  const server = createServer(async (request, response) => {
    try {
      const path = new URL(request.url!, "http://localhost").pathname;
      const file = resolve(publicRoot, "." + (path === "/" ? "/index.html" : path));
      if (!file.startsWith(resolve(publicRoot) + sep)) { response.writeHead(404).end(); return; }
      const bytes = gzipSync(await readFile(file));
      response.writeHead(200, { "Content-Type": file.endsWith(".mjs") ? "text/javascript" : "text/html",
        "Content-Encoding": "gzip", "Content-Length": bytes.length, "Cache-Control": "no-store",
        "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'" });
      response.end(bytes);
    } catch { response.writeHead(404).end(); }
  });
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
  return { url: `http://127.0.0.1:${(server.address() as import("node:net").AddressInfo).port}`, close: () => new Promise<void>(done => {
    server.close(() => done()); server.closeAllConnections();
  }) };
}
