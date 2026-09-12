# lean-web

A Lean 4 library for typed frontend transitions, effects, rendering models, and
runtime ownership. The public module is `Web`.

The [framework specification](SPEC.md) defines the intended architecture,
runtime behavior, and implementation milestones.

## Build and test

Bazel is the authoritative build. Install Bazelisk, Nix, and a C/C++ toolchain.
`.bazelversion` selects Bazel 8.5.0. `MODULE.bazel` pins `rules_lean` and selects
its Nix-provided Lean toolchain. No preinstalled Lean compiler is needed for
Bazel builds.

```sh
bazel build //...
bazel test //...
```

| Target | Purpose |
| --- | --- |
| `//:lean_web` | Public library; Lean import `Web` |
| `//lean/Web/Test:web_test` | Public import and native linkage smoke test |
| `//lean/Web/Core/Test:core_test` | Typed tasks, operation plans, and component transitions |
| `//lean/Web/Runtime/Test:runtime_test` | Preparation, ownership, cancellation, and dispatch ordering |
| `//lean/Web/Runtime/Test:tree_test` | Nested component transitions, keyed ownership, and queued outputs |
| `//lean/Web/Html:model_test` | Typed HTML and structural validation |
| `//lean/Web/IR:model_test` | View lowering and reference interpretation |
| `//lean/Web/Compiler:compiler_test` | Pinned Lean IR intake and dependency checks |
| `//lean/Web/Compiler:emit_test` | JavaScript emission and unsupported-input diagnostics |
| `//integration/CompilerFixture:roundtrip_test` | Generated JavaScript compared with native Lean |
| `//runtime:lean_test` | JavaScript value semantics under pinned Node |
| `//:assurance` | Exact checks of the compiled `Web` modules |
| `//:assurance_manifest` | Text and JSON assurance reports |
| `//:lean_lsp` | Language server using the Bazel toolchain and library dependencies |

The standalone consumer fixture validates the public target as a Bzlmod
dependency:

```sh
cd integration/downstream
bazel test //...
```

Both workspaces use checked-in lockfiles and reject unlocked dependency
changes. After editing dependencies, run `bazel test //... --lockfile_mode=update`
in each affected workspace, retain the resulting lockfile, and rerun with
`--lockfile_mode=error`.

## JavaScript modules

`lean_js_module` in [`build/javascript.bzl`](build/javascript.bzl) compiles named
exports from explicit Lean library dependencies into an ES module. Its default
output includes a sibling runtime directory; `runtime_module` selects an
existing runtime import instead. See the
[standalone consumer](integration/downstream/BUILD.bazel) for a complete example.
The generated module exports functions, including memoized functions for
zero-argument Lean values.

The backend requires the pinned 64-bit Lean compiler. Its supported primitives
cover integers, floating-point values, strings, arrays, and closures. Unsupported
native functions, IO initialization, and IR struct/union types produce build
errors. Host OS constants are evaluated by Lean's native compiler and can enter
generated output. Component tree execution has a pure reference scheduler; browser DOM
patching and effect interpreters remain implementation work defined by `SPEC.md`.
JavaScript tests use Node 22.16.0 from the pinned Nix package set.

## Development

The Lean source root is `lean/Web/`. The public entry point is
`lean/Web/Web.lean`, built by `//lean/Web:Web` and exposed through `//:lean_web`.
Source families own their BUILD targets and tests. Lake lists the same library
modules explicitly so source-relative imports resolve in editors.

For editors that accept a language-server command, run from the repository root:

```sh
bazel run //:lean_lsp
```

The server uses Bazel's pinned Lean compiler and compiled dependencies of
`//:lean_web`. It communicates over stdin/stdout and disables automatic Lake
setup so open buffers use the Bazel dependency environment.

For Lake-based editors, install the toolchain in `lean-toolchain` and run:

```sh
lake build
lake exe web_test
lake exe core_test
lake exe runtime_test
lake exe runtime_tree_test
lake exe html_test
lake exe ir_test
lake exe compiler_test
lake exe compiler_emit_test
```

The Bazel toolchain is pinned to Lean commit
`24bef91f9a20a45f074729e869461d374687de1c` (4.31.0-pre); Lake's toolchain file
selects the 4.31.0 release. Bazel and Lake keep separate build outputs; Bazel
validation is required even when Lake builds pass.

CI builds and tests both Bazel workspaces on runners labeled `self-hosted`,
`nixos`, and `lean-hermetic`. It runs on pushes to `main` and manual dispatch.

## Dependencies

The library has no Lean package dependencies. Its Bazel build uses
`rules_lean`. A consuming root module registers its own Lean toolchain and
selects dependency overrides; `integration/downstream/MODULE.bazel` is a complete
local consumer example.

## License

Apache-2.0. See [LICENSE](LICENSE).
