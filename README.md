# lean-web

A Lean 4 framework for browser applications. Applications define typed state,
components, views, effects, documents, and stylesheets in Lean. The default
browser deployment compiles the application and Lean runtime to WebAssembly,
runs the resident application in a worker, and uses a small generated host entry
for DOM updates and browser facilities. Native Lean servers can share the same
application types and logic.

Start with the [Counter](examples/Counter/README.md) for a compact browser-only
application or the [Harbor workspace](examples/Workspace/README.md) for a
persistent full-stack application. The [specification](SPEC.md) describes the
framework's semantics and intended scope.

## Build and test

The configured build environment is Linux x86-64 with Bazelisk, Nix, and a C/C++
toolchain. Bazel is the authoritative build and supplies the Lean, JavaScript,
and browser tooling through pinned dependencies in [MODULE.bazel](MODULE.bazel).
No separate Lean or Node installation is needed for Bazel builds.

TypeScript ES module sources use `.mts`; Bazel checks them and emits `.mjs`,
which is also the extension used in imports.

```sh
bazel build //...
bazel test //...
```

Discover available tests from the build graph:

```sh
bazel query 'tests(//...)'
```

Changes affecting consumers should also be checked in the standalone module:

```sh
(cd integration/downstream && bazel test //...)
```

Dependency changes require refreshing each affected module's lockfile with
`--lockfile_mode=update`, then rerunning without that override. Normal builds
reject unlocked changes.

## Using the library

Public Lean declarations use the `Web` namespace. The umbrella `import Web` is
available through `@lean_web//:lean_web`. Import runtime modules directly when an
application does not need the compiler tooling included by the umbrella.

Load public Bazel rules through [defs.bzl](bazel/lean_web/defs.bzl) and module
extensions through [extensions.bzl](bazel/lean_web/extensions.bzl). Implementation
files under `private/` are internal. The [standalone consumer](integration/downstream)
shows how to select the Lean toolchain and dependency overrides in the root
module.

The [Wasm application guide](lean/Web/Wasm/README.md) shows how to connect a
component, typed browser effects, generated application entry, and native
preview server.

For static hosting, publish only the generated site's public assets. Native
server deployments require the complete generated directory. Follow the
application's deployment instructions for its runtime options and data storage.

## Editor setup

For editors accepting a language-server command, run from the repository root:

```sh
bazel run //:lean_lsp
```

This uses the Bazel toolchain and dependency environment for project sources.
Keep host-specific Bazel settings in `.bazelrc.local`; matching IDE and CLI
startup settings lets them share a Bazel server.

Lake-based editors use the Lean version in [lean-toolchain](lean-toolchain).
For `lake build`, use the `lake` executable from the pinned
`rules_lean` Nix package `lean4_upstream_std_http`. The native server uses its
HTTP and signal extensions. Lake and Bazel maintain separate build outputs.
Lake needs Git access to the six libraries pinned in [lakefile.lean](lakefile.lean).
Building `native_websocket_fixture` with Lake also requires zlib headers and
the zlib library on the C compiler's search paths.

## License

[Apache-2.0](LICENSE).
