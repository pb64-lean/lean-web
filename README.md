# lean-web

A Lean 4 web library scaffold. The public module is `Web`; domain APIs have yet
to be defined.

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
| `//lean/Test:web_test` | Public import and native linkage smoke test |
| `//:assurance` | Exact audit of the compiled `Web` modules |
| `//:assurance_manifest` | Text and JSON assurance reports |
| `//:lean_lsp` | Language server using the Bazel toolchain and library dependencies |

The assurance policy starts with empty declaration inventories and no principal
theorems. Extend it as the library acquires contracts and runtime boundaries.

The standalone consumer fixture validates the public target as a Bzlmod
dependency:

```sh
cd integration/downstream
bazel test //...
```

Both workspaces use checked-in lockfiles and reject unrecorded dependency
changes. After editing dependencies, run `bazel test //... --lockfile_mode=update`
in each affected workspace, retain the resulting lockfile, and rerun with
`--lockfile_mode=error`.

## Development

Lean sources live in `lean/`. Add library modules under `lean/Web/`, re-export
the public API from `lean/Web.lean`, and declare their Bazel source/dependency
edges. Tests live in `lean/Test/`.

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
```

The Bazel toolchain is pinned to Lean commit
`24bef91f9a20a45f074729e869461d374687de1c` (4.31.0-pre); Lake's toolchain file
selects the 4.31.0 release. Bazel and Lake keep separate build outputs; Bazel
validation is required even when Lake builds pass.

CI builds and tests both Bazel workspaces on runners labeled `self-hosted`,
`nixos`, and `lean-hermetic`. It runs on pushes to `main` and manual dispatch.

## Dependencies

The library currently has no Lean package dependencies. Its Bazel build uses
`rules_lean`. A consuming root module registers its own Lean toolchain and
selects dependency overrides; `integration/downstream/MODULE.bazel` is a complete
local consumer example.

## License

Apache-2.0. See [LICENSE](LICENSE).
