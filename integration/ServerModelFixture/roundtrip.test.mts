import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { values, parseIPv4, parseIPv6, constructedValues } from "./program.mjs";

const expected = JSON.parse(await readFile(new URL("./native.json", import.meta.url), "utf8")) as {server: string[]; ipv4: [string,string][]; ipv6: [string,string][]; constructed: string[]};

test("server request, authorization, and response checks agree across native and JavaScript targets", async () => {
  assert.equal(expected.server.length, 43);
  assert.ok(expected.server.every(value => value.endsWith(":ok")));
  assert.deepEqual(values(), expected.server);
});

test("IP parsing, binary values and rendering match the pinned native runtime", () => {
  assert.ok(expected.ipv4.length >= 25);
  assert.ok(expected.ipv6.length >= 80);
  for (const [input, value] of expected.ipv4) assert.equal(parseIPv4(input), value, JSON.stringify(input));
  for (const [input, value] of expected.ipv6) assert.equal(parseIPv6(input), value, JSON.stringify(input));
  assert.deepEqual(constructedValues(), expected.constructed);
  assert.deepEqual(expected.constructed, ["0.1.128.255", "2001:db8::1", "::ffff:192.0.2.1", "1::2:0:0:3:4"]);
});
