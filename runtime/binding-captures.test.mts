import assert from "node:assert/strict";
import test from "node:test";
import {createBindingCaptures} from "./binding-captures.mjs";

test("delayed completion retains only its selected handler beyond the view window", async () => {
  const delivered: unknown[] = [];
  const handlers = new Map<string, string>();
  const failures: unknown[] = [];
  let rendered = "Alice";
  const captures = createBindingCaptures({
    async control(value) {
      const command = value as {kind: string; token: string};
      if (command.kind === "capture") handlers.set(command.token, rendered);
      if (command.kind === "releaseCapture") handlers.delete(command.token);
    },
    async dispatch(value) {
      const command = value as {token: string; value: unknown};
      delivered.push({captured: handlers.get(command.token), value: command.value});
    },
  }, 2, error => failures.push(error));
  const clipboard = captures.capture("1", "root:event:0", true);
  for (let frame = 0; frame < 2048; frame++) rendered = String(frame);
  await clipboard.send("resolved");
  await clipboard.send("duplicate");
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(delivered, [{captured: "Alice", value: "resolved"}]);
  assert.deepEqual(captures.inspect(), {active: 0, releasing: 0});
  assert.equal(handlers.size, 0);
  assert.deepEqual(failures, []);
});

test("owner cleanup before capture acknowledgement suppresses completion and releases server state", async () => {
  let accept: (() => void) | undefined;
  const operations: string[] = [];
  const captures = createBindingCaptures({
    async control(value) {
      const command = value as {kind: string};
      operations.push(command.kind);
      if (command.kind === "capture") await new Promise<void>(resolve => {accept = resolve;});
    },
    async dispatch() {operations.push("dispatch");},
  }, 1, error => {throw error;});
  const clipboard = captures.capture("1", "root:event:0", true);
  clipboard.release();
  assert.throws(() => captures.capture("2", "root:event:0", true), /limit/);
  accept!();
  await clipboard.send("late result");
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(operations, ["capture", "releaseCapture"]);
  assert.deepEqual(captures.inspect(), {active: 0, releasing: 0});
});

test("reusable captures keep their lifetime until explicit release", async () => {
  const emitted: unknown[] = [];
  const captures = createBindingCaptures({async control() {}, async dispatch(value) {emitted.push(value);}}, 1, error => {throw error;});
  const foreign = captures.capture("1", "root:foreign", false);
  await foreign.send(1);
  await foreign.send(2);
  assert.equal(emitted.length, 2);
  foreign.release();
  await foreign.send(3);
  assert.equal(emitted.length, 2);
  captures.dispose();
  assert.throws(() => captures.capture("2", "root:foreign", false), /disposed/);
});

test("release overload keeps its slot until a retried acknowledgement succeeds", async () => {
  let attempts = 0;
  const captures = createBindingCaptures({
    async control(value) {
      if ((value as {kind: string}).kind === "releaseCapture" && ++attempts === 1) {
        throw Object.assign(new Error("queue full"), {code: "overflow"});
      }
    },
    async dispatch() {},
  }, 1, error => {throw error;});
  captures.capture("1", "binding", false).release();
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.throws(() => captures.capture("2", "binding", false), /limit/);
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(attempts, 2);
  assert.deepEqual(captures.inspect(), {active: 0, releasing: 0});
  captures.dispose();
});


test("an accepted send precedes release while registration is pending", async () => {
  let accept: (() => void) | undefined;
  const operations: unknown[] = [];
  const captures = createBindingCaptures({
    async control(value) {
      const command = value as {kind: string};
      operations.push(command.kind);
      if (command.kind === "capture") await new Promise<void>(resolve => {accept = resolve;});
    },
    async dispatch(value) {operations.push(value);},
  }, 1, error => {throw error;});
  const foreign = captures.capture("1", "root:foreign", false);
  const value = {value: "accepted"};
  const sent = foreign.send(value);
  value.value = "mutated";
  foreign.release();
  accept!();
  await sent;
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.deepEqual(operations, ["capture", {kind: "captured", token: "1", value: {value: "accepted"}}, "releaseCapture"]);
  assert.deepEqual(captures.inspect(), {active: 0, releasing: 0});
});


test("queue admission fails before allocating a native-operation capture", () => {
  let available = false;
  const tokens: string[] = [];
  const captures = createBindingCaptures({
    canControl: () => available,
    async control(value) {tokens.push((value as {token: string}).token);},
    async dispatch() {},
  }, 1, error => {throw error;});
  assert.throws(() => captures.capture("1", "binding", true), /command queue/);
  assert.deepEqual(tokens, []);
  assert.deepEqual(captures.inspect(), {active: 0, releasing: 0});
  available = true;
  captures.capture("1", "binding", true);
  assert.deepEqual(tokens, ["1"]);
  captures.dispose();
});


test("a zero capture budget disables native-operation retention", () => {
  const captures = createBindingCaptures({
    async control() {throw new Error("A disabled capture was registered");},
    async dispatch() {},
  }, 0, error => {throw error;});
  assert.throws(() => captures.capture("1", "binding", true), /capture limit/);
  assert.deepEqual(captures.inspect(), {active: 0, releasing: 0});
});
