import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import * as api from "./program.mjs";

const file = (name: string) => fileURLToPath(new URL(name, import.meta.url));
const native = file("native");

test("native and JavaScript rendering agree on validated declared inputs", async () => {
  for (const [input, route] of [["home.json", "/"], ["guide.json", "/guide/"], ["cafe.json", "/caf%C3%A9/"]]) {
    const text = await readFile(file(input), "utf8");
    const output = execFileSync(native, [file(input), route], { encoding: "utf8" });
    assert.deepEqual(api.renderResults(text, route), [output]);
    const value = JSON.parse(output);
    assert.equal(value.route, route);
    if (input === "home.json") assert.ok(value.body.includes("Public &lt;&amp;&gt; content 🦊"));
    if (input === "cafe.json") {
      assert.ok(value.body.includes('id="activations"><!--web:text-->0</output>'));
      assert.ok(value.body.includes('data-web-envelope="counter"'));
    } else assert.ok(!value.body.includes("<script"));
    assert.equal(api.renderResults(text.replace('"version":"1"', '"version":"2"'), route)[0], "error");
    assert.equal(api.renderResults(text.replace('"title":', '"unexpected":1,"title":'), route)[0], "error");
    assert.equal(api.renderResults(text.replace('"title":', '"title":"duplicate","title":'), route)[0], "error");
  }
});
