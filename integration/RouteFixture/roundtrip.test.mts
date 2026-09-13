import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import * as api from "./program.mjs";

test("typed route corpus agrees on native and compiled JavaScript targets", async () => {
  const native = JSON.parse(await readFile(new URL("./native.json", import.meta.url), "utf8"));
  assert.deepEqual(api.corpusResults(), native);
  assert.equal(api.projectHref(9007199254740993123456789n, "a+b c", ["🦀", "", "a/b"]),
    "/projects/9007199254740993123456789?tab=a%2Bb+c&tag=%F0%9F%A6%80&tag=&tag=a%2Fb");
  assert.equal(api.routeTitle("/labels/%252e"), "Label %2e");
  assert.equal(api.routeStatus("/labels/a%2fb"), "invalid");
  assert.equal(api.routeStatus("/projects/42?tab=%ED%A0%80"), "invalid");
});

test("native path normalization agrees with WHATWG paths while keeping strict decoded text", () => {
  for (const input of ["/a/.", "/a/%2e", "/a/%2E%2e", "/a/.%2e/", "/a/%2e./b", "/a//b/", "/a\\b", "/a\tb", "/bad%FF/../ok", "/.//host"]) {
    const browserPath = new URL(input, "https://example.test/").pathname;
    assert.equal(api.pathSummary(input), api.pathSummary(browserPath));
  }
  assert.equal(new URL(api.pathSummary("//host"), "https://example.test/").origin, "https://example.test");
  for (const input of ["/x%2Fy", "/x%FF", "/x%", "/x%ED%A0%80"]) assert.match(api.pathSummary(input), /^invalid:/);
});
