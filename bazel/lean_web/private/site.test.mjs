import assert from "node:assert/strict";
import test from "node:test";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ABI_VERSION, VIEW_FORMAT, WORD_BITS } from "../../../runtime/version.mjs";

const profile = { runtimeAbi: ABI_VERSION, viewFormat: VIEW_FORMAT, wordBits: WORD_BITS };

for (const field of Object.keys(profile)) {
  test(`static assembly rejects mismatched ${field}`, async t => {
    const directory = await mkdtemp(join(tmpdir(), "lean-web-site-version-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const compiler = join(directory, "profile");
    const mismatch = { ...profile, [field]: profile[field] + 1 };
    await writeFile(compiler, `#!/bin/sh\nprintf '%s\\n' '${JSON.stringify(mismatch)}'\n`, { mode: 0o700 });
    const configuration = join(directory, "inputs.json");
    await writeFile(configuration, JSON.stringify({ profile: compiler, output: join(directory, "output") }));
    assert.throws(() => execFileSync(process.env.SITE_BUILDER, [configuration], { encoding: "utf8", stdio: "pipe" }),
      error => error.status !== 0 && /Compiler and browser runtime profiles disagree/.test(String(error.stderr)));
  });
}
