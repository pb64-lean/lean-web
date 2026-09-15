import assert from "node:assert/strict";
import { WasmViewStore, type WireValue } from "./wasm-view-update.mjs";

const text = (value: string) => ({ kind: "text", value });
const fragment = (...children: unknown[]) => ({ kind: "fragment", children });
const patch = (baseGeneration: string, ...changes: { path: (string | number)[]; value: unknown }[]) => ({
  kind: "viewPatch", baseGeneration, changes,
});
let decodes = 0;
const store = new WasmViewStore(source => { decodes += 1; return { source }; });
const input = fragment(text("first"), text("second"));
const initial = store.prepare(input, "0");
input.children[0] = text("mutated");
assert.deepEqual(initial.source, fragment(text("first"), text("second")));
assert.ok(Object.isFrozen(initial.source));
assert.throws(() => store.prepare(patch("0"), "1"), /initial full view/);
initial.commit();
assert.throws(() => initial.commit(), /no longer current/);

const updated = store.prepare(patch("0", { path: ["children", 1, "value"], value: "edited" }), "1");
assert.deepEqual(updated.source, fragment(text("first"), text("edited")));
const children = (value: WireValue): readonly WireValue[] => (value as { children: readonly WireValue[] }).children;
assert.notEqual(updated.source, initial.source);
assert.equal(children(updated.source)[0], children(initial.source)[0]);
assert.notEqual(children(updated.source)[1], children(initial.source)[1]);
assert.ok(Object.isFrozen(children(updated.source)[1]));
assert.throws(() => store.prepare(patch("1"), "2"), /base generation/);
updated.commit();
assert.throws(() => store.prepare(patch("0"), "2"), /base generation/);

const same = store.prepare(JSON.stringify(patch("1")), "2");
assert.equal(same.source, updated.source);
assert.equal(same.view, updated.view);
assert.equal(decodes, 2);
same.commit();

for (const path of [["children", 2], ["children", -1], ["children", 0.5], ["children", "0"],
  ["children", 0, "missing"], ["children", 0, "value", "length"], ["missing"], [null]]) {
  assert.throws(() => store.prepare(patch("2", { path: path as (string | number)[], value: null }), "3"));
}
for (const paths of [
  [["children"], ["children", 0]],
  [["children", 0], ["children"]],
  [["children", 0], ["children", 0]],
  [[], ["kind"]],
]) {
  assert.throws(() => store.prepare(patch("2", ...paths.map(path => ({ path, value: null }))), "3"), /overlap/);
}
for (const malformed of [
  { ...patch("2"), extra: true }, { kind: "viewPatch", baseGeneration: "2" },
  { ...patch("2"), changes: {} }, { ...patch("2"), changes: [{ path: [], value: null, extra: true }] },
  { ...patch("2"), changes: [{ path: "children", value: null }] },
  patch("02"), patch("-1"), patch("1.0"),
]) assert.throws(() => store.prepare(malformed, "3"));
assert.throws(() => store.prepare(text("bad generation"), "-1"));

const abandoned = store.prepare(patch("2", { path: [], value: text("abandoned") }), "3");
const winner = store.prepare(patch("2", { path: [], value: text("winner") }), "3");
winner.commit();
assert.throws(() => abandoned.commit(), /no longer current/);
assert.deepEqual(store.prepare(patch("3"), "4").source, text("winner"));

const decoderFailure = new WasmViewStore(source => {
  if ((source as { value: unknown }).value === "error") throw new Error("decode rejected");
  return source;
});
assert.throws(() => decoderFailure.prepare(text("error"), "0"), /decode rejected/);
assert.throws(() => decoderFailure.prepare(patch("0"), "1"), /initial full view/);
decoderFailure.prepare(text("ok"), "0").commit();
assert.throws(() => decoderFailure.prepare(patch("0", { path: ["value"], value: "error" }), "1"), /decode rejected/);
assert.deepEqual(decoderFailure.prepare(patch("0"), "1").source, text("ok"));

for (const invalid of [undefined, NaN, Infinity, () => {}, new Date(), [, "hole"]]) {
  assert.throws(() => store.prepare({ kind: "text", value: invalid }, "4"));
}
const cyclic: Record<string, unknown> = { kind: "text" };
cyclic.self = cyclic;
assert.throws(() => store.prepare(cyclic, "4"), /cycles/);

const unusualFields = new WasmViewStore(source => source);
unusualFields.prepare(JSON.parse('{"kind":"foreign","props":{"__proto__":{"value":"old"}}}'), "0").commit();
const unusual = unusualFields.prepare(patch("0", { path: ["props", "__proto__", "value"], value: "new" }), "1");
assert.deepEqual(unusual.source, JSON.parse('{"kind":"foreign","props":{"__proto__":{"value":"new"}}}'));
assert.equal(Object.getPrototypeOf((unusual.source as { props: object }).props), Object.prototype);
assert.equal(Object.hasOwn(Object.prototype, "value"), false);

const rows = Array.from({ length: 10000 }, (_, index) => text(`row ${index}`));
const large = new WasmViewStore(source => source);
const largeInitial = large.prepare(fragment(...rows), "9007199254740993");
largeInitial.commit();
const one = large.prepare(patch("9007199254740993", { path: ["children", 5432, "value"], value: "one" }), "9007199254740994");
for (let index = 0; index < rows.length; index += 1) {
  assert.equal(children(one.source)[index] === children(largeInitial.source)[index], index !== 5432);
}
one.commit();
const many = large.prepare(patch("9007199254740994", ...rows.map((_, index) => ({
  path: ["children", index, "value"], value: `updated ${index}`,
}))), "9007199254740995");
assert.deepEqual(many.source, fragment(...rows.map((_, index) => text(`updated ${index}`))));
assert.equal(children(one.source)[1234], children(largeInitial.source)[1234]);

console.log("Wasm view patch transactions passed");
