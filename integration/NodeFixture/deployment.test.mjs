import assert from "node:assert/strict";
import { after } from "node:test";
import { chmod, cp, mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fullStackTests } from "../FullStackFixture/suite.mjs";

const temporary = await mkdtemp(join(tmpdir(), "lean-web-node-deployment-"));
const artifact = join(temporary, "copied deployment");
await cp(new URL("bundle", import.meta.url), artifact, { recursive: true, dereference: true });
async function writable(directory) {
  await chmod(directory, (await stat(directory)).mode | 0o700);
  for (const entry of await readdir(directory, { withFileTypes: true })) if (entry.isDirectory()) await writable(join(directory, entry.name));
}
await writable(artifact);
after(() => rm(temporary, { recursive: true, force: true }));

fullStackTests({ name: "copied Node deployment", command: process.execPath,
  argsPrefix: ["--enable-source-maps", join(artifact, "server/main.mjs")],
  clientSource: new URL("../FullStackFixture/client", import.meta.url),
  environment: { PATH: "", LC_ALL: "C", LEAN_WEB_SERVER_ARTIFACT: artifact },
  onStarted: async ({ pid }) => {
    const argumentsUsed = (await readFile(`/proc/${pid}/cmdline`, "utf8")).split("\0").filter(Boolean);
    assert.deepEqual(argumentsUsed.slice(0, 3), [process.execPath, "--enable-source-maps", join(artifact, "server/main.mjs")]);
    const environment = (await readFile(`/proc/${pid}/environ`, "utf8")).split("\0").filter(Boolean);
    assert.ok(environment.includes("LEAN_WEB_SERVER_ARTIFACT=" + artifact));
    assert.ok(environment.every(value => !/^(LEAN_PATH|LEAN_SYSROOT|RUNFILES_DIR|TEST_SRCDIR|BUILD_WORKSPACE_DIRECTORY)=/.test(value)));
  },
});
