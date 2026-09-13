import assert from "node:assert/strict";
import { after } from "node:test";
import { chmod, cp, mkdtemp, readFile, readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fullStackTests } from "./suite.mjs";

const temporary = await mkdtemp(join(tmpdir(), "lean-web-native-deployment-"));
const artifact = join(temporary, "copied deployment");
await cp(new URL("deployment", import.meta.url), artifact, { recursive: true, dereference: true });
async function writable(directory: string): Promise<void> {
  await chmod(directory, (await stat(directory)).mode | 0o700);
  for (const entry of await readdir(directory, { withFileTypes: true })) if (entry.isDirectory()) await writable(join(directory, entry.name));
}
await writable(artifact);
after(() => rm(temporary, { recursive: true, force: true }));

fullStackTests({ name: "copied native deployment", command: join(artifact, "run"),
  clientSource: new URL("client", import.meta.url),
  environment: { PATH: "", LC_ALL: "C", LD_LIBRARY_PATH: "/no-development-libraries" },
  onStarted: async ({ pid }) => {
    const paths = (await readFile(`/proc/${pid}/maps`, "utf8")).split("\n")
      .flatMap(line => { const path = line.match(/\s(\/.*)$/)?.[1]; return path ? [path.replaceAll("\\040", " ")] : []; });
    assert.ok(paths.some(path => path === join(artifact, "server/main")));
    assert.ok(paths.some(path => path === join(artifact, "runtime/libc.so.6")));
    assert.ok(!paths.some(path => path.includes("liblean")));
    assert.ok(paths.every(path => path.startsWith(artifact + "/")), paths.join("\n"));
  },
});
