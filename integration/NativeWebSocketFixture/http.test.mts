import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {createConnection, type Socket} from "node:net";
import test from "node:test";
import {type Counts, start} from "./server-test-support.mjs";

const key = "dGhlIHNhbXBsZSBub25jZQ==";

class Client {
  private buffered = Buffer.alloc(0);
  private ended = false;
  private error: Error | undefined;
  private wake: (() => void) | undefined;
  constructor(readonly socket: Socket) {
    socket.on("data", chunk => {this.buffered = Buffer.concat([this.buffered, chunk]); this.wake?.();});
    socket.on("end", () => {this.ended = true; this.wake?.();});
    socket.on("error", error => {this.error = error; this.wake?.();});
  }
  private async wait() {
    if (this.error) throw this.error;
    if (this.ended) throw new Error("Unexpected end of stream");
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Socket read timeout")), 3000);
      this.wake = () => {clearTimeout(timer); this.wake = undefined; resolve();};
    });
  }
  async bytes(size: number): Promise<Buffer> {
    while (this.buffered.length < size) await this.wait();
    const result = this.buffered.subarray(0, size);
    this.buffered = this.buffered.subarray(size);
    return result;
  }
  async head() {
    while (this.buffered.indexOf("\r\n\r\n") < 0) await this.wait();
    return (await this.bytes(this.buffered.indexOf("\r\n\r\n") + 4)).toString();
  }
  async frame() {
    const head = await this.bytes(2);
    assert.equal(head[1] & 128, 0);
    let size = head[1] & 127;
    if (size === 126) size = (await this.bytes(2)).readUInt16BE();
    if (size === 127) size = Number((await this.bytes(8)).readBigUInt64BE());
    return {opcode: head[0] & 15, data: await this.bytes(size)};
  }
  async eof() {
    while (!this.ended) await this.wait().catch(error => {if (!this.ended) throw error;});
    assert.equal(this.buffered.length, 0);
  }
}

async function connect(port: number) {
  const socket = createConnection({host: "127.0.0.1", port});
  const client = new Client(socket);
  await new Promise<void>((resolve, reject) => {socket.once("connect", resolve); socket.once("error", reject);});
  return client;
}

function frame(opcode: number, data = Buffer.alloc(0), final = true, masked = true) {
  const header = Buffer.alloc(data.length < 126 ? 2 : 4);
  header[0] = (final ? 128 : 0) | opcode;
  header[1] = (masked ? 128 : 0) | (data.length < 126 ? data.length : 126);
  if (data.length >= 126) header.writeUInt16BE(data.length, 2);
  const mask = Buffer.from([3, 5, 7, 11]);
  return Buffer.concat([header, ...(masked ? [mask] : []), masked ? Buffer.from(data.map((v, i) => v ^ mask[i % 4])) : data]);
}

function opening(port: number, path = "/ws", extra = "", origin: string | null = `http://127.0.0.1:${port}`) {
  return Buffer.from(`GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${key}\r\n${origin === null ? "" : `Origin: ${origin}\r\n`}${extra}\r\n`);
}

function accepted(head: string) {
  assert.match(head, /^HTTP\/1\.1 101 /);
  const accept = createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
  const values = [...head.matchAll(/^sec-websocket-accept:[ \t]*(.*)$/gim)].map(match => match[1].trim());
  assert.deepEqual(values, [accept]);
}

test("native HTTP keepalive hands buffered and subsequent bytes to the WebSocket session", {timeout: 10000}, async t => {
  const server = await start();
  t.after(server.stop);
  const client = await connect(server.port);
  t.after(() => client.socket.destroy());
  for (let i = 0; i < 2; i++) {
    client.socket.write(`GET / HTTP/1.1\r\nHost: 127.0.0.1:${server.port}\r\n\r\n`);
    const head = await client.head();
    assert.match(head, /^HTTP\/1\.1 200 /);
    const length = Number(/content-length: (\d+)/i.exec(head)![1]);
    assert.match((await client.bytes(length)).toString(), /Native WebSocket/);
  }
  client.socket.write(Buffer.concat([opening(server.port), frame(1, Buffer.from("first"))]));
  accepted(await client.head());
  assert.equal((await client.frame()).data.toString(), "first");
  const text = Buffer.from("hello 🦊");
  const first = frame(1, text.subarray(0, 8), false);
  for (const byte of first) client.socket.write(Buffer.from([byte]));
  client.socket.write(frame(0, text.subarray(8)));
  assert.deepEqual((await client.frame()).data, text);
  const binary = Buffer.from(Array.from({length: 32768}, (_, i) => i % 256));
  client.socket.write(frame(2, binary));
  assert.deepEqual(await client.frame(), {opcode: 2, data: binary});
  client.socket.write(frame(9, Buffer.from("ping")));
  assert.deepEqual(await client.frame(), {opcode: 10, data: Buffer.from("ping")});
  client.socket.write(frame(8, Buffer.from([3, 232])));
  assert.equal((await client.frame()).opcode, 8);
  await client.eof();
});

test("native WebSocket validates authentication, cookie origin, and protocol frames", {timeout: 10000}, async t => {
  const server = await start();
  t.after(server.stop);
  for (const [path, extra, origin, status] of [
    ["/missing", "", null, 404],
    ["/missing-allow", "", null, 500],
    ["/private", "", null, 401],
    ["/private", "Cookie: session=fixture\r\n", null, 403],
    ["/private", "Cookie: session=fixture\r\n", "https://other.example", 403],
  ] as const) {
    const client = await connect(server.port);
    client.socket.write(opening(server.port, path, extra, origin));
    const head = await client.head();
    assert.match(head, new RegExp(`^HTTP/1.1 ${status} `));
    if (status === 401) assert.match(head, /^www-authenticate: Session$/im);
    client.socket.destroy();
  }
  const client = await connect(server.port);
  t.after(() => client.socket.destroy());
  client.socket.write(opening(server.port, "/private", "Cookie: session=fixture\r\n"));
  accepted(await client.head());
  client.socket.write(frame(1, Buffer.from("unmasked"), true, false));
  const closed = await client.frame();
  assert.equal(closed.opcode, 8);
  assert.equal(closed.data.readUInt16BE(), 1002);
});

async function waitForStats(port: number, ready: (counts: Counts) => boolean) {
  const until = Date.now() + 3000;
  for (;;) {
    const response = await fetch(`http://127.0.0.1:${port}/stats`, {headers: {connection: "close"}});
    const counts = await response.json() as Counts;
    if (ready(counts)) return counts;
    assert.ok(Date.now() < until, `WebSocket session timeout: ${JSON.stringify(counts)}`);
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}

test("peer EOF wakes a WebSocket application waiting on its scope and shutdown joins cleanup", {timeout: 10000}, async () => {
  const server = await start();
  const client = await connect(server.port);
  try {
    client.socket.write(opening(server.port, "/wait"));
    accepted(await client.head());
    assert.equal((await client.frame()).data.toString(), "waiting");
    client.socket.end();
    await waitForStats(server.port, counts => counts.finished === 1);
  } finally {
    client.socket.destroy();
    const counts = await server.stop();
    assert.equal(counts.failures, 0);
    assert.equal(counts.sessions, 1);
  }
});

test("peer EOF closes the scope as disconnected when the application returns from receive", {timeout: 10000}, async t => {
  const server = await start();
  t.after(server.stop);
  const sessions = 16;
  for (let i = 0; i < sessions; i++) {
    const client = await connect(server.port);
    try {
      client.socket.write(opening(server.port));
      accepted(await client.head());
      client.socket.write(frame(1, Buffer.from("ready")));
      assert.equal((await client.frame()).data.toString(), "ready");
      client.socket.end();
      await client.eof();
    } finally {client.socket.destroy();}
  }
  const counts = await waitForStats(server.port, c => c.finished === sessions && c.closed === c.scopes - 1);
  assert.equal(counts.disconnected, sessions);
  assert.equal(counts.failures, 0);
});

test("server shutdown cancels a blocked WebSocket receive and waits for session cleanup", {timeout: 10000}, async () => {
  const server = await start();
  const client = await connect(server.port);
  try {
    client.socket.write(opening(server.port));
    accepted(await client.head());
    client.socket.write(frame(1, Buffer.from("active")));
    assert.equal((await client.frame()).data.toString(), "active");
    const counts = await server.stop();
    assert.equal(counts.sessions, 1);
    assert.equal(counts.finished, 1);
    await client.eof();
  } finally {client.socket.destroy();}
});

test("authentication that closes the scope cannot start a WebSocket policy", {timeout: 10000}, async () => {
  const server = await start();
  const client = await connect(server.port);
  try {
    client.socket.write(opening(server.port, "/cancel"));
    await client.eof();
  } finally {
    client.socket.destroy();
    const counts = await server.stop();
    assert.equal(counts.scopes, 1);
    assert.equal(counts.policies, 0);
    assert.equal(counts.sessions, 0);
  }
});

test("WebSocket opening deadline retires a slow policy without starting a session", {timeout: 10000}, async () => {
  const server = await start();
  const client = await connect(server.port);
  try {
    client.socket.write(opening(server.port, "/slow"));
    await client.eof();
    const counts = await server.stop();
    assert.equal(counts.sessions, 0);
  } finally {client.socket.destroy();}
});

test("WebSocket callback errors reach both error handlers once and release their scopes", {timeout: 10000}, async () => {
  const server = await start();
  let stopped = false;
  try {
    for (const [path, status] of [["/application-error", 101], ["/policy-error", 500]] as const) {
      const client = await connect(server.port);
      try {
        client.socket.write(opening(server.port, path));
        assert.match(await client.head(), new RegExp(`^HTTP/1.1 ${status} `));
        await client.eof();
      } finally {client.socket.destroy();}
    }
    const counts = await server.stop();
    stopped = true;
    assert.equal(counts.sessions, 1);
    assert.equal(counts.finished, 1);
    assert.equal(counts.failures, 2);
    assert.equal(counts.websocketFailures, 2);
  } finally {if (!stopped) await server.stop();}
});
