import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { browserTools } from "../../runtime/Test/browser.mjs";
import { start } from "./server-test-support.mjs";

const tools = await browserTools();

for (const engine of ["chromium", "firefox", "webkit"] as const) {
  test(`${engine} imports modules through a Lean document with the native CSP`, { timeout: 30000 }, async t => {
    const directory = await mkdtemp(join(tmpdir(), "lean-web-native-document-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    await writeFile(join(directory, "public.txt"), "fixture");
    await writeFile(join(directory, "large.bin"), "fixture");
    const server = await start(directory);
    t.after(async () => { server.child.stdin.end("stop\n"); await server.exited; });
    const browser = await tools[engine].launch({ headless: true });
    t.after(() => browser.close());
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
    page.on("requestfailed", request => errors.push(`${request.url()}: ${request.failure()?.errorText}`));
    const response = await page.goto(`http://127.0.0.1:${server.info.port}/import-map`);
    assert.equal(response?.status(), 200);
    const policy = response!.headers()["content-security-policy"];
    assert.match(policy, /'nonce-bmF0aXZlLWZpeHR1cmU='/);
    assert.equal(policy.includes("'unsafe-inline'"), false);
    await page.locator("#import-result").filter({ hasText: /^import map loaded$/ }).waitFor();
    assert.deepEqual(errors, []);
  });
}
