import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { resolve, extname, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { AddressInfo } from "node:net";

interface BrowserConfiguration {
  browsers: string;
  driver: string;
  playwright: string;
  mesa?: string;
}

export interface FileServer {
  url: string;
  requests: string[];
  close(): Promise<void>;
}

export async function browserTools() {
  const configuration = JSON.parse(await readFile(process.env.LEAN_WEB_BROWSER_TOOLS!, "utf8")) as BrowserConfiguration;
  process.env.PLAYWRIGHT_BROWSERS_PATH = configuration.browsers;
  process.env.PLAYWRIGHT_SKIP_VALIDATE_HOST_REQUIREMENTS = "1";
  if (process.platform === "linux") {
    process.env.PLAYWRIGHT_HOST_PLATFORM_OVERRIDE = `ubuntu24.04-${process.arch === "arm64" ? "arm64" : "x64"}`;
  }
  if (configuration.mesa) {
    process.env.LIBGL_ALWAYS_SOFTWARE = "1";
    process.env.__EGL_VENDOR_LIBRARY_FILENAMES = configuration.mesa + "/share/glvnd/egl_vendor.d/50_mesa.json";
    process.env.LD_LIBRARY_PATH = configuration.mesa + "/lib";
  }
  const driver = await import(pathToFileURL(configuration.driver).href) as typeof import("playwright-core");
  return { ...driver, configuration };
}

export async function serveFiles(rootUrl: URL, options: { csp?: string } = {}): Promise<FileServer> {
  const root = resolve(fileURLToPath(rootUrl));
  const requests: string[] = [];
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url!, "http://localhost");
      requests.push(url.pathname);
      let path = resolve(root, "." + decodeURIComponent(url.pathname));
      if (path !== root && !path.startsWith(root + sep)) {
        response.writeHead(403).end();
        return;
      }
      if ((await stat(path)).isDirectory()) path = resolve(path, "index.html");
      const body = await readFile(path);
      const types: { [extension: string]: string } = { ".html": "text/html", ".mjs": "text/javascript", ".js": "text/javascript", ".css": "text/css", ".json": "application/json" };
      response.writeHead(200, {
        "Content-Type": types[extname(path)] ?? "application/octet-stream",
        "Content-Security-Policy": options.csp ?? "default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'; base-uri 'none'",
      }).end(body);
    } catch {
      response.writeHead(404).end("Not found");
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    requests,
    close: () => new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      server.closeAllConnections();
    }),
  };
}
