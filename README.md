# lean-web

A Lean 4 library that compiles typed frontend transitions and component trees to
JavaScript, with browser rendering, scoped effects, and static deployment output.
The public module is `Web`.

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
| `//lean/Web/Codec:model_test` | Bounded JSON, typed codecs, schemas, and refined validation |
| `//lean/Web/Forms:model_test` | Editing, composition, replacement, validation, and deferred order |
| `//lean/Web/Route/Test:route_test` | Typed paths, queries, normalization, and overlap checks |
| `//lean/Web/Syntax:syntax_test` | HTML and component syntax, source locations, and diagnostics |
| `//lean/Web/IR:model_test` | View lowering and reference interpretation |
| `//lean/Web/Compiler:compiler_test` | Pinned Lean IR intake and dependency checks |
| `//lean/Web/Compiler:emit_test` | JavaScript emission and unsupported-input diagnostics |
| `//lean/Web/Browser/Test:bridge_test` | Generated browser accessors and runtime conversion |
| `//lean/Web/Policy/Test:policy_test` | Typed queues, debounce, retry, and virtual-time execution |
| `//integration/CompilerFixture:roundtrip_test` | Generated JavaScript compared with native Lean |
| `//integration/StringFixture:roundtrip_test` | Native/JavaScript UTF-8 slices and byte-range comparisons |
| `//integration/CodecFixture:roundtrip_test` | Native/JavaScript JSON and exact large-integer wire values |
| `//integration/CodecFixture:browser_test` | Wire decoding in Chromium, Firefox, and WebKit |
| `//integration/RouteFixture:browser_test` | Navigation, history, fragments, focus, and scroll |
| `//integration/SyntaxFixture:browser_test` | Compiled HTML and named component declarations |
| `//integration/BrowserFixture:browser_test` | Compiled application, DOM behavior, host mounting, and static output |
| `//integration/TreeBrowserFixture:browser_test` | Keyed child state, outputs, search, and foreign widget lifetimes |
| `//integration/PolicyFixture:policy_test` | Compiled Lean policies executing in the JavaScript scheduler |
| `//runtime:lean_test` | JavaScript value semantics under pinned Node |
| `//runtime:scheduler_test` | Queue ordering, generations, failure, and cleanup |
| `//runtime:effects_test` | Scripted outcomes and cancellable monotonic timers |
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
generated output. JavaScript tests use Node 22.16.0 from the pinned Nix package set.

## Browser applications

[`BrowserFixture`](integration/BrowserFixture/BUILD.bazel) mounts a compiled Lean
component with a counter, keyed editable rows, and asynchronous search.
[`TreeBrowserFixture`](integration/TreeBrowserFixture/BUILD.bazel) uses typed child
components with private drafts, queued outputs, and foreign widgets. Browser
accessors are exported with `export_sets = ["Web.Browser.exports"]`; host props,
outputs, and foreign messages use explicit decoders.

The browser scheduler commits inputs in FIFO order and rejects obsolete owner
and operation generations. Rendering preserves keyed nodes and tracks editing
drafts, selection, composition, and deferred moves. `Web.Policy` supplies typed
sequential and bounded queues, debounce, retry, and timer tasks. Applications
select operation interpreters and retry behavior explicitly.

`Web.Forms` keeps drafts, validation, editing revisions, composition, and deferred
list order in pure state. Invalid drafts survive validation and props changes.
`Web.Route` constructs and parses typed paths and queries, checks pattern overlap,
and provides navigation effects. Use `open scoped Web.Syntax` for `html!` and
`component!`; both generate ordinary public Lean definitions.

`Web.Codec.Schema` gives wire data an explicit name and version. Decoding checks
UTF-8, byte/depth/collection limits, duplicate fields, and schema compatibility
before application validation. `Codec.nat` and `Codec.int` encode tagged decimal
strings; `natString` and `intString` select decimal-string fields explicitly.
`option` uses an array with zero or one value, preserving nested options.
`optionalField` distinguishes missing fields, JSON null, and present values.

Build and preview the static example:

```sh
bazel build //integration/BrowserFixture:dist
bazel run //integration/BrowserFixture:preview -- 8080
```

`static_site` and `static_preview` are defined in
[`build/site.bzl`](build/site.bzl). The site contains `public/` with hashed modules,
CSS, and assets, plus private build, route, asset, and assurance manifests.
Use `public_assets = {"icon.svg": "assets/icon.svg"}` for template-linked files that need stable public paths; these files use revalidation caching.
Serve only `public/`; the preview command applies the route manifest, including
HTML fallback for direct navigation and exclusions for assets and APIs.
Assembly targets default to Bazel's `testonly` attribute because the pinned
assurance report is produced by a test target; their output is deployable.

Browser tests use Playwright 1.50.1 with pinned Chromium 133.0.6943.16, Firefox
134.0, and WebKit 18.2. The validated host is Linux x86-64 using the pinned Nix
browser packages and Mesa software rendering. Asset bundling uses esbuild 0.24.0.
Synthetic composition tests do not establish real OS IME behavior. The pinned
Linux WebKit fixture matches plain-input behavior but does not expose native undo;
Chromium and Firefox exercise undo and redo. Optimized
view patches, development inspection, SSR, hydration, workers, and
application-server adapters remain specified work.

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
lake exe browser_test
lake exe policy_test
lake exe codec_test
lake exe forms_test
lake exe route_test
lake exe syntax_test
```

The Bazel toolchain is pinned to Lean commit
`24bef91f9a20a45f074729e869461d374687de1c` (4.31.0-pre); `lean-toolchain` requests
the 4.31.0 release. Check `lake env lean --version` to identify the executable
selected by the installed launcher. Bazel and Lake keep separate build outputs;
Bazel validation is required even when Lake builds pass.

CI builds and tests both Bazel workspaces on runners labeled `self-hosted`,
`nixos`, and `lean-hermetic`. It runs on pushes to `main` and manual dispatch.

## Dependencies

The library has no Lean package dependencies. Its Bazel build uses
`rules_lean`. A consuming root module registers its own Lean toolchain and
selects dependency overrides; `integration/downstream/MODULE.bazel` is a complete
local consumer example.

## License

Apache-2.0. See [LICENSE](LICENSE).
