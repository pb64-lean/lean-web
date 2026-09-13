import { createServer } from "node:http";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createStaticHandler } from "./static-handler.mjs";

export { createStaticHandler };

export async function serveStatic(directory, options = {}) {
  const server = createServer(await createStaticHandler(directory, options));
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 0, options.hostname ?? "127.0.0.1", resolve);
  });
  return {
    url: `http://${options.hostname ?? "127.0.0.1"}:${server.address().port}`,
    close: () => new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      server.closeAllConnections();
    }),
  };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [directory, port = "8080", ...extra] = process.argv.slice(2);
  if (!directory || extra.length || !/^\d+$/.test(port) || Number(port) > 65535) {
    throw new Error("Usage: serve.mjs DIST_DIRECTORY [PORT]");
  }
  const server = await serveStatic(directory, { port: Number(port) });
  console.log(server.url);
  for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => void server.close());
}
