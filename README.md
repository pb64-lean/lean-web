# lean-web

A Lean 4 framework for browser applications. Define typed components, state
transitions, views, and stylesheets in Lean; compile the client to JavaScript and
CSS. Native Lean servers support shared application logic, HTTP endpoints, and
server rendering with hydration.

The browser backend compiles a supported subset of Lean and rejects unsupported
operations during the build. A shared JavaScript runtime handles DOM updates and
browser effects. Checked Lean theorems establish properties of the semantic
models under stated assumptions; they do not establish correctness of the
browser implementation.

The [Harbor workspace example](examples/Workspace/README.md) provides a runnable
application with persistent server data, including startup and deployment
instructions. The [specification](SPEC.md) describes the design and intended scope.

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
shows the dependency setup and build wiring; a consuming root module owns its
Lean toolchain selection and dependency overrides.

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

Lake-based editors use [lean-toolchain](lean-toolchain). With that toolchain
installed, run `lake build`. Lake and Bazel have separate toolchain selection
and build outputs; a successful Lake build does not replace Bazel validation.

## License

[Apache-2.0](LICENSE).
