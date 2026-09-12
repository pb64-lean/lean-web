import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { browserTools } from "../../runtime/Test/browser.mjs";

const tools = await browserTools();
const artifact = fileURLToPath(new URL("./Server/server_artifact", import.meta.url));

async function serve() {
  const directory = await mkdtemp(join(tmpdir(), "harbor-browser-"));
  const child = spawn(join(artifact, "run"), ["--site", artifact,
    "--host", "127.0.0.1", "--port", "0", "--data", join(directory, "workspace.json")], { stdio: ["ignore", "pipe", "pipe"] });
  let output = "", errors = "";
  child.stderr.on("data", chunk => { errors += chunk; });
  const url = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Server startup timed out: " + errors)), 15000);
    child.once("exit", code => { clearTimeout(timer); reject(new Error("Server exited " + code + ": " + errors)); });
    child.stdout.on("data", chunk => {
      output += chunk;
      if (output.includes("\n")) { clearTimeout(timer); try { resolve(JSON.parse(output.split("\n")[0]).url); } catch (error) { reject(error); } }
    });
  });
  return { url, async close() {
    if (child.exitCode === null) { const done = once(child, "exit"); child.kill("SIGTERM"); await done; }
    await rm(directory, { recursive: true, force: true });
    assert.equal(errors, "");
  } };
}

async function ready(page, path) {
  await page.goto(path);
  await page.getByRole("button", { name: "New task", exact: true }).waitFor();
  await page.locator('button[aria-label="Refresh workspace"]:not(:disabled)').waitFor();
}

for (const engine of ["chromium", "firefox", "webkit"]) {
  test(engine + " workspace navigation, editing, persistence, conflicts, and mobile interaction", { timeout: 120000 }, async () => {
    const server = await serve();
    const browser = await tools[engine].launch({ headless: true });
    try {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      const errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.addInitScript(() => {
        globalThis.harborPolicyErrors = [];
        document.addEventListener("securitypolicyviolation", event => harborPolicyErrors.push(event.violatedDirective));
      });
      await ready(page, server.url + "/projects/1");
      assert.equal(await page.locator("h1").textContent(), "Website redesign");
      assert.equal(await page.locator("[data-task-row]").count(), 6);
      await page.locator("#global-search").fill("homepage");
      assert.equal(await page.locator("[data-task-row]").count(), 1);
      await page.locator("#global-search").fill("");
      await page.locator("#filter-status").selectOption("review");
      assert.equal(await page.locator("[data-task-row]").count(), 1);
      await page.locator("#filter-status").selectOption("all");
      await page.getByRole("button", { name: "Board view" }).click();
      assert.equal(await page.locator(".board-column").count(), 4);
      await ready(page, server.url + "/projects/1");
      assert.equal(await page.locator(".board-column").count(), 4);
      await page.getByRole("button", { name: "List view" }).click();
      await page.keyboard.press("Control+k");
      assert.equal(await page.locator("#global-search").evaluate(node => node === document.activeElement), true);
      await page.locator("#global-search").fill("n");
      assert.equal(await page.locator("[data-dialog]").count(), 0);
      await page.locator("#global-search").fill("");
      if (process.env.TEST_UNDECLARED_OUTPUTS_DIR && engine === "chromium") {
        await mkdir(process.env.TEST_UNDECLARED_OUTPUTS_DIR, { recursive: true });
        await page.screenshot({ path: join(process.env.TEST_UNDECLARED_OUTPUTS_DIR, "desktop.png"), fullPage: true });
      }
      await page.getByRole("button", { name: "New task", exact: true }).click();
      await page.locator("#task-title:focus").waitFor();
      assert.equal(await page.locator(".workspace-main").evaluate(node => node.inert), true);
      await page.locator("#task-title").fill("   ");
      await page.getByRole("button", { name: "Create task", exact: true }).click();
      await page.locator('[data-dialog="editor"] [role="alert"]').waitFor();
      await page.locator("#task-title").fill("Review the release notes");
      await page.locator("#task-description").fill("Check the documentation with the support team.");
      await page.locator("#task-due").fill("2026-10-12");
      await page.locator("#task-priority").selectOption("high");
      await page.getByRole("button", { name: "Create task", exact: true }).click();
      await page.locator("[data-dialog]").waitFor({ state: "detached" });
      await page.getByRole("button", { name: "Review the release notes", exact: true }).waitFor();
      await ready(page, server.url + "/projects/1");
      await page.getByRole("button", { name: "Review the release notes", exact: true }).click();
      assert.equal(await page.locator("#task-description").inputValue(), "Check the documentation with the support team.");
      assert.equal(await page.locator("#task-due").inputValue(), "2026-10-12");
      await page.locator("#task-title").fill("Publish the release notes");
      await page.locator("#task-status").selectOption("review");
      await page.getByRole("button", { name: "Save changes", exact: true }).click();
      await page.locator("[data-dialog]").waitFor({ state: "detached" });
      await page.getByRole("button", { name: "Publish the release notes", exact: true }).click();
      await page.getByRole("button", { name: "Delete", exact: true }).click();
      await page.keyboard.press("Escape");
      assert.equal(await page.locator('[data-dialog="delete"]').count(), 0);
      assert.equal(await page.locator('[data-dialog="editor"]').count(), 1);
      await page.locator('[data-dialog="editor"] button:focus').waitFor();
      assert.equal(await page.locator('[data-dialog="editor"]').evaluate(node => node.inert), false);
      await page.getByRole("button", { name: "Delete", exact: true }).click();
      await page.getByRole("button", { name: "Delete task", exact: true }).click();
      await page.locator("[data-dialog]").first().waitFor({ state: "detached" });
      await page.getByRole("button", { name: "Undo", exact: true }).click();
      await page.getByRole("button", { name: "Publish the release notes", exact: true }).waitFor();

      const other = await context.newPage();
      await ready(other, server.url + "/projects/1");
      await other.getByRole("button", { name: "Publish the release notes", exact: true }).click();
      await other.locator("#task-title").fill("Finish release communication");
      await page.getByRole("button", { name: "Complete Explore homepage directions", exact: true }).click();
      await page.getByRole("button", { name: "Reopen Explore homepage directions", exact: true }).waitFor();
      await other.getByRole("button", { name: "Save changes", exact: true }).click();
      await other.locator('[data-dialog="editor"] [role="alert"]').filter({ hasText: "conflict:" }).waitFor();
      assert.equal(await other.locator("#task-title").inputValue(), "Finish release communication");
      await other.locator('[data-dialog="editor"]').getByRole("button", { name: "Refresh workspace", exact: true }).click();
      await other.locator("#task-title:not(:disabled)").waitFor();
      await other.getByRole("button", { name: "Save changes", exact: true }).click();
      await other.locator("[data-dialog]").waitFor({ state: "detached" });
      await other.close();
      await page.getByRole("link", { name: "Projects", exact: true }).click();
      assert.equal(await page.locator("h1").textContent(), "Projects");
      assert.equal(await page.title(), "Projects · Harbor");
      await page.goBack();
      assert.equal(await page.locator("h1").textContent(), "Website redesign");
      await page.getByRole("link", { name: "Activity", exact: true }).click();
      assert.equal(await page.locator("h1").textContent(), "Activity");
      await page.locator('button[aria-label="Refresh workspace"]').click();
      await page.locator('button[aria-label="Refresh workspace"]:not(:disabled)').waitFor();
      await page.getByRole("button", { name: "New task", exact: true }).click();
      await page.locator("#task-title").fill("Draft after interrupted reply");
      const loseReply = async route => { await route.fetch(); await route.abort(); };
      await page.route("**/api/workspace", loseReply);
      await page.getByRole("button", { name: "Create task", exact: true }).click();
      await page.getByRole("button", { name: "Create another task", exact: true }).waitFor();
      await page.unroute("**/api/workspace", loseReply);
      await page.locator('[data-dialog="editor"]').getByRole("button", { name: "Refresh workspace", exact: true }).first().click();
      await page.getByRole("button", { name: "Open matching task: Draft after interrupted reply", exact: true }).click();
      await page.getByRole("button", { name: "Save changes", exact: true }).waitFor();
      assert.equal(await page.locator("#task-title").inputValue(), "Draft after interrupted reply");
      await page.keyboard.press("Escape");
      const snapshot = await (await context.request.get(server.url + "/api/workspace")).json();
      assert.equal(snapshot.items.filter(item => item.title === "Draft after interrupted reply").length, 1);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.getByRole("button", { name: "Open navigation" }).click();
      await page.locator(".sidebar").getByRole("link", { name: "Projects", exact: true }).click();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.getByRole("button", { name: "New task", exact: true }).click();
      await page.locator("#task-title").waitFor();
      if (process.env.TEST_UNDECLARED_OUTPUTS_DIR && engine === "chromium") {
        await page.screenshot({ path: join(process.env.TEST_UNDECLARED_OUTPUTS_DIR, "mobile.png"), fullPage: true });
      }
      for (let count = 0; count < 15; count++) {
        await page.keyboard.press("Tab");
        assert.equal(await page.evaluate(() => document.activeElement.closest("[data-dialog]") !== null), true);
      }
      await page.keyboard.press("Escape");
      assert.equal(await page.locator("[data-dialog]").count(), 0);
      assert.equal(await page.locator("[data-web-error]").count(), 0);
      assert.deepEqual(await page.evaluate(() => harborPolicyErrors), []);
      assert.deepEqual(errors, []);
    } finally { await browser.close(); await server.close(); }
  });
}
