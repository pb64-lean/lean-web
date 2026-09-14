import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import type { Page, Route } from "playwright-core";

declare global {
  var harborPolicyErrors: string[];
}
import { browserTools } from "../../runtime/Test/browser.mjs";

const tools = await browserTools();
const artifact = fileURLToPath(new URL("./Server/server_artifact", import.meta.url));

async function serve() {
  const directory = await mkdtemp(join(tmpdir(), "harbor-browser-"));
  const child = spawn(join(artifact, "run"), ["--site", artifact,
    "--host", "127.0.0.1", "--port", "0", "--data", join(directory, "workspace.json")], { stdio: ["ignore", "pipe", "pipe"] });
  let output = "", errors = "";
  child.stderr.on("data", chunk => { errors += chunk; });
  const url = await new Promise<string>((resolve, reject) => {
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

async function ready(page: Page, path: string) {
  await page.goto(path);
  await page.getByRole("button", { name: "New task", exact: true }).waitFor();
  await page.locator('button[aria-label="Refresh workspace"]:not(:disabled)').waitFor();
}

async function waitForCount(page: Page, selector: string, count: number) {
  const nodes = page.locator(selector);
  if (count > 0) await nodes.nth(count - 1).waitFor();
  await nodes.nth(count).waitFor({ state: "detached" });
  assert.equal(await nodes.count(), count);
}

async function waitForTitle(page: Page, title: string) {
  await page.waitForFunction(expected => document.title === expected, title);
  assert.equal(await page.title(), title);
}

for (const engine of ["chromium", "firefox", "webkit"] as const) {
  test(engine + " workspace navigation, editing, persistence, conflicts, and mobile interaction", { timeout: 120000 }, async () => {
    const server = await serve();
    const browser = await tools[engine].launch({ headless: true });
    try {
      const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      const errors: string[] = [];
      let injectedWorkspaceAborts = 0;
      let reportedInjectedAborts = 0;
      page.on("pageerror", error => {
        errors.push(error.message);
        process.stderr.write(`[${engine}] page error: ${error.message}\n`);
      });
      page.on("console", message => {
        if (message.type() !== "error") return;
        const location = message.location().url;
        const injectedAbort = message.text() === "Failed to load resource: net::ERR_FAILED"
          && reportedInjectedAborts < injectedWorkspaceAborts
          && location !== ""
          && new URL(location).pathname === "/api/workspace";
        if (injectedAbort) {
          reportedInjectedAborts += 1;
          return;
        }
        errors.push(message.text());
        process.stderr.write(`[${engine}] console error at ${location}: ${message.text()}\n`);
      });
      await page.addInitScript(() => {
        globalThis.harborPolicyErrors = [];
        document.addEventListener("securitypolicyviolation", event => harborPolicyErrors.push(event.violatedDirective));
      });
      const wasmResponse = page.waitForResponse(response =>
        /^\/assets\/[^/]+\.wasm$/.test(new URL(response.url()).pathname));
      await ready(page, server.url + "/projects/1");
      assert.equal((await wasmResponse).ok(), true);
      assert.equal(await page.locator("h1").textContent(), "Website redesign");
      assert.equal(await page.locator("[data-task-row]").count(), 6);
      await page.locator("#global-search").fill("homepage");
      await waitForCount(page, "[data-task-row]", 1);
      await page.locator("#global-search").fill("");
      await waitForCount(page, "[data-task-row]", 6);
      await page.locator("#filter-status").selectOption("review");
      await waitForCount(page, "[data-task-row]", 1);
      await page.locator("#filter-status").selectOption("all");
      await waitForCount(page, "[data-task-row]", 6);
      await page.getByRole("button", { name: "Board view" }).click();
      await waitForCount(page, ".board-column", 4);
      await ready(page, server.url + "/projects/1");
      assert.equal(await page.locator(".board-column").count(), 4);
      await page.getByRole("button", { name: "List view" }).click();
      await waitForCount(page, "[data-task-row]", 6);
      await page.keyboard.press("Control+k");
      await page.locator("#global-search:focus").waitFor();
      await page.keyboard.type("homepage");
      await waitForCount(page, "[data-task-row]", 1);
      assert.equal(await page.locator("[data-dialog]").count(), 0);
      await page.locator("#global-search").fill("");
      await waitForCount(page, "[data-task-row]", 6);
      if (process.env.TEST_UNDECLARED_OUTPUTS_DIR && engine === "chromium") {
        await mkdir(process.env.TEST_UNDECLARED_OUTPUTS_DIR, { recursive: true });
        await page.screenshot({ path: join(process.env.TEST_UNDECLARED_OUTPUTS_DIR, "desktop.png"), fullPage: true });
      }
      await page.getByRole("button", { name: "New task", exact: true }).click();
      await page.locator("#task-title:focus").waitFor();
      assert.equal(await page.locator(".workspace-main").evaluate(node => (node as HTMLElement).inert), true);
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
      await page.locator("#task-description").waitFor();
      assert.equal(await page.locator("#task-description").inputValue(), "Check the documentation with the support team.");
      assert.equal(await page.locator("#task-due").inputValue(), "2026-10-12");
      await page.locator("#task-title").fill("Publish the release notes");
      await page.locator("#task-status").selectOption("review");
      await page.getByRole("button", { name: "Save changes", exact: true }).click();
      await page.locator("[data-dialog]").waitFor({ state: "detached" });
      await page.getByRole("button", { name: "Publish the release notes", exact: true }).click();
      await page.getByRole("button", { name: "Delete", exact: true }).click();
      const escapePolicy = await page.locator('[data-dialog="delete"] button').first().evaluate(node => {
        let propagated = false;
        const listener = () => { propagated = true; };
        window.addEventListener("keydown", listener, { once: true });
        const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
        const accepted = node.dispatchEvent(event);
        window.removeEventListener("keydown", listener);
        return { accepted, defaultPrevented: event.defaultPrevented, propagated };
      });
      assert.deepEqual(escapePolicy, { accepted: false, defaultPrevented: true, propagated: false });
      await page.locator('[data-dialog="delete"]').waitFor({ state: "detached" });
      assert.equal(await page.locator('[data-dialog="delete"]').count(), 0);
      assert.equal(await page.locator('[data-dialog="editor"]').count(), 1);
      await page.locator('[data-dialog="editor"] button:focus').waitFor();
      assert.equal(await page.locator('[data-dialog="editor"]').evaluate(node => (node as HTMLElement).inert), false);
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
      const conflict = other.locator('[data-dialog="editor"] [role="alert"]').filter({ hasText: "conflict:" });
      await conflict.waitFor();
      assert.equal(await other.locator("#task-title").inputValue(), "Finish release communication");
      const refreshed = other.waitForResponse(response =>
        response.request().method() === "GET"
          && new URL(response.url()).pathname === "/api/workspace"
          && response.ok());
      await other.locator('[data-dialog="editor"]').getByRole("button", { name: "Refresh workspace", exact: true }).click();
      await refreshed;
      await other.locator("#task-title:not(:disabled)").waitFor();
      await conflict.waitFor({ state: "detached" });
      await other.getByRole("button", { name: "Save changes", exact: true }).click();
      await other.locator("[data-dialog]").waitFor({ state: "detached" });
      await other.close();
      await page.getByRole("link", { name: "Projects", exact: true }).click();
      await page.getByRole("heading", { name: "Projects", exact: true, level: 1 }).waitFor();
      assert.equal(await page.locator("h1").textContent(), "Projects");
      await waitForTitle(page, "Projects · Harbor");
      await page.goBack();
      await page.getByRole("heading", { name: "Website redesign", exact: true, level: 1 }).waitFor();
      assert.equal(await page.locator("h1").textContent(), "Website redesign");
      await page.getByRole("link", { name: "Activity", exact: true }).click();
      await page.getByRole("heading", { name: "Activity", exact: true, level: 1 }).waitFor();
      assert.equal(await page.locator("h1").textContent(), "Activity");
      await page.locator('button[aria-label="Refresh workspace"]').click();
      await page.locator('button[aria-label="Refresh workspace"]:not(:disabled)').waitFor();
      await page.getByRole("button", { name: "New task", exact: true }).click();
      await page.locator("#task-title").fill("Draft after interrupted reply");
      const loseReply = async (route: Route) => {
        await route.fetch();
        injectedWorkspaceAborts += 1;
        await route.abort();
      };
      await page.route("**/api/workspace", loseReply);
      await page.getByRole("button", { name: "Create task", exact: true }).click();
      await page.getByRole("button", { name: "Create another task", exact: true }).waitFor();
      await page.unroute("**/api/workspace", loseReply);
      await page.locator('[data-dialog="editor"]').getByRole("button", { name: "Refresh workspace", exact: true }).first().click();
      await page.getByRole("button", { name: "Open matching task: Draft after interrupted reply", exact: true }).click();
      await page.getByRole("button", { name: "Save changes", exact: true }).waitFor();
      assert.equal(await page.locator("#task-title").inputValue(), "Draft after interrupted reply");
      await page.keyboard.press("Escape");
      const snapshot = await (await context.request.get(server.url + "/api/workspace")).json() as { items: { title: string }[] };
      assert.equal(snapshot.items.filter(item => item.title === "Draft after interrupted reply").length, 1);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.getByRole("button", { name: "Open navigation" }).click();
      await page.locator(".sidebar.open").waitFor();
      await page.locator(".sidebar").getByRole("link", { name: "Projects", exact: true }).click();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      await page.getByRole("button", { name: "New task", exact: true }).click();
      await page.locator("#task-title").waitFor();
      if (process.env.TEST_UNDECLARED_OUTPUTS_DIR && engine === "chromium") {
        await page.screenshot({ path: join(process.env.TEST_UNDECLARED_OUTPUTS_DIR, "mobile.png"), fullPage: true });
      }
      for (let count = 0; count < 15; count++) {
        await page.keyboard.press("Tab");
        assert.equal(await page.evaluate(() => document.activeElement!.closest("[data-dialog]") !== null), true);
      }
      await page.keyboard.press("Escape");
      await page.locator("[data-dialog]").waitFor({ state: "detached" });
      assert.equal(await page.locator("[data-web-error]").count(), 0);
      assert.deepEqual(await page.evaluate(() => harborPolicyErrors), []);
      assert.equal(injectedWorkspaceAborts, 1);
      assert.ok(reportedInjectedAborts <= injectedWorkspaceAborts);
      assert.deepEqual(errors, []);
    } finally { await browser.close(); await server.close(); }
  });
}

const referenceStyles = await readFile(new URL("./Test/reference.css", import.meta.url), "utf8");
const comparedProperties = [...new Set([
  ...referenceStyles.matchAll(/(?:^|[;{])\s*([-a-z]+)\s*:/gm),
].map(match => match[1]))].concat([
  "border-top-width", "border-right-width", "border-bottom-width", "border-left-width",
  "padding-top", "padding-right", "padding-bottom", "padding-left",
  "margin-top", "margin-right", "margin-bottom", "margin-left",
  "animation-name", "animation-duration", "animation-timing-function", "animation-iteration-count",
  "transition-property", "transition-duration", "transition-timing-function",
  "background-color", "font-family", "font-size", "font-weight", "line-height",
]);

async function styledSnapshot(page: Page) {
  return page.evaluate(async properties => {
    const nodes = [...document.querySelectorAll("body, body *")];
    let stablePasses = 0;
    for (let pass = 0; pass < 100 && stablePasses < 2; pass++) {
      await new Promise<void>(resolve => {
        const frame = requestAnimationFrame(() => { clearTimeout(timeout); resolve(); });
        const timeout = setTimeout(() => { cancelAnimationFrame(frame); resolve(); }, 1000);
      });
      for (const node of nodes) {
        node.getBoundingClientRect();
        getComputedStyle(node).color;
      }
      const transitions = document.getAnimations().filter(animation =>
        "transitionProperty" in animation && typeof animation.transitionProperty === "string" &&
        (animation.pending || animation.playState === "running") &&
        Number.isFinite(animation.effect?.getComputedTiming().endTime));
      if (transitions.length) {
        stablePasses = 0;
        for (const transition of transitions) transition.finish();
      } else stablePasses++;
    }
    if (stablePasses < 2) throw new Error("CSS transitions did not settle before stylesheet comparison");
    return nodes.map(node => {
      const box = node.getBoundingClientRect();
      const styles = (pseudo: string | null) => {
        const computed = getComputedStyle(node, pseudo);
        if ((pseudo === "::before" || pseudo === "::after") && ["none", "normal"].includes(computed.content)) return null;
        return properties.map(property => {
          const value = computed.getPropertyValue(property).trim();
          return property === "font" || property === "font-family"
            ? value.replace(/(["'])(Inter|-apple-system|BlinkMacSystemFont|Segoe UI)\1/g, "$2")
            : value;
        });
      };
      return {
        element: [node.tagName, node.id, node.getAttribute("class")],
        box: [box.x, box.y, box.width, box.height],
        styles: styles(null),
        before: styles("::before"),
        after: styles("::after"),
        placeholder: node.matches("input, textarea") ? styles("::placeholder") : null,
      };
    });
  }, comparedProperties);
}

for (const engine of ["chromium", "firefox", "webkit"] as const) {
  test(engine + " Lean stylesheet preserves responsive, interactive, and motion styles", { timeout: 180000 }, async () => {
    const server = await serve();
    const browser = await tools[engine].launch({ headless: true });
    try {
      const pages: Page[] = [];
      for (let index = 0; index < 2; index++) {
        const context = await browser.newContext({
          viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce",
        });
        pages.push(await context.newPage());
      }
      for (const page of pages) page.setDefaultTimeout(10000);
      await pages[1].route("**/*.css", route => route.fulfill({ contentType: "text/css", body: referenceStyles }));
      for (const page of pages) {
        await page.bringToFront();
        await ready(page, server.url + "/projects/1");
      }
      const equalStyles = async (label: string, prepare: (page: Page) => Promise<unknown> = page => page.mouse.move(0, 0)) => {
        const snapshots = [];
        for (const page of pages) {
          await page.bringToFront();
          await prepare(page);
          snapshots.push(await styledSnapshot(page));
        }
        const [actual, reference] = snapshots;
        assert.equal(actual.length, reference.length, label + " element count");
        for (let index = 0; index < actual.length; index++) {
          const node = actual[index], expected = reference[index];
          const subject = label + " " + node.element.join(" ");
          assert.deepEqual(node.element, expected.element, subject);
          assert.deepEqual(node.box, expected.box, subject + " geometry");
          for (const kind of ["styles", "before", "after", "placeholder"] as const) {
            if (node[kind] === null) { assert.equal(expected[kind], null); continue; }
            const actualStyles = node[kind];
            const expectedStyles = expected[kind];
            assert.ok(actualStyles && expectedStyles);
            for (let property = 0; property < comparedProperties.length; property++)
              assert.equal(actualStyles[property], expectedStyles[property], subject + " " + kind + " " + comparedProperties[property]);
          }
        }
      };
      for (const width of [390, 760, 761, 1000, 1001, 1200, 1201, 1550, 1600]) {
        for (const page of pages) {
          await page.bringToFront();
          await page.setViewportSize({ width, height: 1000 });
          await ready(page, server.url + "/projects/1");
        }
        await equalStyles("viewport " + width);
      }
      await Promise.all(pages.map(page => page.setViewportSize({ width: 390, height: 1000 })));
      await Promise.all(pages.map(page => page.getByRole("button", { name: "Open navigation" }).click()));
      await Promise.all(pages.map(page => page.locator(".sidebar.open").waitFor()));
      await equalStyles("visible navigation after resize");
      for (const page of pages) {
        await page.bringToFront();
        await page.setViewportSize({ width: 1440, height: 1000 });
        await ready(page, server.url + "/projects/1");
      }
      await equalStyles("button hover", page => page.getByRole("button", { name: "New task", exact: true }).hover());
      await Promise.all(pages.map(page => page.getByRole("button", { name: "Board view" }).click()));
      await Promise.all(pages.map(page => waitForCount(page, ".board-column", 4)));
      await equalStyles("board");
      await Promise.all(pages.map(page => page.getByRole("button", { name: "New task", exact: true }).click()));
      await Promise.all(pages.map(page => page.locator("#task-title:focus").waitFor()));
      await equalStyles("editor focus and placeholders");
      await Promise.all(pages.map(page => page.locator('[data-dialog="editor"] button[type="submit"]').evaluate(node => {
        (node as HTMLButtonElement).disabled = true;
      })));
      await equalStyles("disabled action");
      await Promise.all(pages.map(page => page.evaluate(() => {
        const spinner = document.createElement("i");
        spinner.className = "spinner";
        document.body.append(spinner);
        for (const animation of document.getAnimations()) { animation.pause(); animation.currentTime = 0; }
      })));
      await equalStyles("reduced motion and keyframes");
      for (const page of pages) {
        assert.equal(await page.locator(".spinner").evaluate(node => parseFloat(getComputedStyle(node).animationDuration)), 0.00001);
      }
    } finally { await browser.close(); await server.close(); }
  });
}
