# lean-web

A Lean 4 library that compiles typed frontend transitions and component trees to
JavaScript, with browser rendering, scoped effects, server rendering, and static
deployment output.
The public module is `Web`.

The [framework specification](SPEC.md) defines the intended architecture,
runtime behavior, and implementation milestones.

## Build and test

Bazel is the authoritative build. Install Bazelisk, Nix, and a C/C++ toolchain.
`.bazelversion` selects Bazel 8.5.0. `MODULE.bazel` pins `rules_lean` and selects
its Nix-provided Lean toolchain. No preinstalled Lean compiler is needed for
Bazel builds.

HTTP header validation, URI encoding, origin parsing, bounded body collection,
and response conversion use `http-lean`. Workspace persistence uses the native
filesystem bindings from `lean-process`. Both dependencies are pinned. The
[`http-lean` patch](third_party/http-lean.patch) supplies the shared HTTP helpers;
Bazel applies it during dependency resolution, and `lake update` applies the
same patch for editor builds.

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
| `//lean/Web/Css:model_test` | Stylesheet ordering, conditional rules, font faces, and HTML attributes |
| `//integration/CssFixture:browser_test` | Generated CSS, selectors, layers, and declared assets in three browsers |
| `//integration/RawHtmlFixture:browser_test` | Opaque HTML regions, sanitizer failures, Trusted Types, and hydration |
| `//lean/Web/Codec:model_test` | Bounded JSON, typed codecs, schemas, and refined validation |
| `//lean/Web/Forms:model_test` | Editing, composition, replacement, validation, and deferred order |
| `//lean/Web/Route/Test:route_test` | Typed paths, queries, normalization, and overlap checks |
| `//lean/Web/Syntax:syntax_test` | HTML and component syntax, source locations, and diagnostics |
| `//lean/Web/IR:model_test` | View lowering and reference interpretation |
| `//lean/Web/IR:patch_test` | Indexed patches and checked selection caching |
| `//lean/Web/IR:keyed_test` | Retained keyed selections and changed-row rendering |
| `//integration/OptimizedFixture:browser_test` | Sparse updates, static cloning, and retained browser nodes |
| `//lean/Web/Html:immediate_test` | Typed immediate browser actions and handler mapping |
| `//integration/ImmediateFixture:browser_test` | Activation timing, capability outcomes, and cleanup |
| `//lean/Web/Remote/Test:remote_test` | Typed endpoint, schema, authorization, and retry checks |
| `//integration/RemoteFixture:browser_test` | Compiled HTTP calls and cancellation in three browsers |
| `//lean/Web/Server/Test:model_test` | Request limits, cookie origins, and response defaults |
| `//integration/ServerModelFixture:roundtrip_test` | Shared server checks across native and JavaScript targets |
| `//lean/Web/Server/Native:scope_test` | Native request cancellation and resource cleanup |
| `//integration/NativeServerFixture:http_test` | Native HTTP, streaming, deadlines, disconnects, and shutdown |
| `//integration/FullStackFixture:browser_test` | Native SSR, same-origin typed API calls, hydration, and shutdown |
| `//integration/FullStackFixture:site_test` | Native hosting of asset and page manifests |
| `//integration/NodeFixture:browser_test` | Bundled Node hosting of the shared full-stack application |
| `//integration/NodeFixture:deployment_test` | Copied Node deployment running outside Bazel runfiles |
| `//integration/NodeFixture:task_test` | Typed server tasks, cancellation, bounded execution, and cleanup |
| `//integration/WorkerFixture:browser_test` | Typed worker calls, transfer ownership, restart, and cancellation |
| `//integration/ReleaseFixture:release_test` | Artifact-bound checks and rejection of a failing release |
| `//lean/Web/Render:model_test` | HTML serialization, parser contexts, and typed startup envelopes |
| `//integration/HydrationFixture:browser_test` | Draft adoption, startup validation, and independent islands |
| `//integration/RenderFixture:pages_test` | Deterministic native pages, declared inputs, and asset manifests |
| `//integration/RenderFixture:browser_test` | Static navigation and lazy hydration from built output |
| `//integration/BenchmarkFixture:ssr_smoke_test` | Native-rendered islands and scoped disposal |
| `//integration/DevFixture:development_test` | Rebuild errors, reloads, and application process lifecycle |
| `//integration/DevFixture:state_browser_test` | Dependent-state migration/reset and captured-outcome replay |
| `//lean/Web/Compiler:capability_test` | Escaping effect signatures, composed providers, and target checking |
| `//integration/CapabilityFixture:capability_test` | Selected provider execution and checked typed outcomes |
| `//lean/Web/Compiler:compiler_test` | Pinned Lean IR intake and dependency checks |
| `//lean/Web/Compiler:emit_test` | JavaScript emission and unsupported-input diagnostics |
| `//lean/Web/Compiler:source_map_test` | Source-map encoding and position checks |
| `//integration/SourceMapFixture:source_map_test` | Generated and bundled mappings read by Node |
| `//integration/SourceMapFixture:browser_test` | Mapped runtime diagnostics under CSP |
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
| `//integration/SystemInputFixture:system_test` | Manual Linux IBus composition, AT-SPI controls, and Orca presentation |
| `//integration/PolicyFixture:policy_test` | Compiled Lean policies executing in the JavaScript scheduler |
| `//runtime:lean_test` | JavaScript value semantics under pinned Node |
| `//runtime:scheduler_test` | Queue ordering, generations, failure, and cleanup |
| `//runtime:effects_test` | Scripted outcomes and cancellable monotonic timers |
| `//:assurance` | Exact checks of the compiled `Web` modules and imported HTTP helpers |
| `//:assurance_manifest` | Text and JSON assurance reports |
| `//:lean_lsp` | Language server for all project Lean sources using the Bazel toolchain |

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

## Stylesheets

`Web.Css` provides ordered stylesheet objects and typed property helpers. The
[`Workspace` stylesheet](examples/Workspace/Styles.lean) is a complete example.
Import `Web` for the public API, or `Css.Css` for stylesheet definitions alone:

```lean
import Css.Css

open Web.Css

def panel : ClassName := .named "panel"

def styles : Stylesheet := [
  rule panel.selector [display .flex, width (px 320), color (rgb 24 32 48)],
  .media (.maxWidth (px 600)) [
    rule panel.selector [width (percent 100)]]]
```

```starlark
load("@lean_web//build:css.bzl", "lean_stylesheet")

lean_stylesheet(
    name = "styles",
    imports = ["Example.Styles"],
    declaration = "styles",
    deps = [":Styles"],
)
```

`lean_stylesheet` executes a native Lean emitter during the build and produces
`styles.css`. Supply the target in `browser_entry.styles`; `static_site` includes
its declared assets automatically. `assets = {"mark.svg": "mark"}` resolves
`AssetId.named "mark"` to a relative URL before bundling. An undeclared asset or
invalid stylesheet causes the build action to fail. Absolute/network URLs use
`Image.url`, `FontSource.url`, or `Value.url` explicitly and remain external resources.

The `web-css-1` authoring scope covers structured selectors, physical and logical
box properties, flex and grid layout, typography, colors and gradients, borders,
shadows, transforms, transitions, animations, media conditions, supports conditions,
layers, keyframes, and font faces. Values include exact decimal units, percentages,
`calc`/`min`/`max`/`clamp`, typed custom-property references, and asset URLs.
Selectors include attribute matching, combinators, structural states, `:is`,
`:where`, `:not`, `:has`, and explicit vendor selectors. Nested rule objects use
media, supports, or layer groups; native CSS nesting, container queries,
`@property`, and `@scope` are outside this scope.

Ordinary Lean terms are the complete API. `import Syntax.Css` and
`open scoped Web.Syntax` additionally enable `css!` notation with typed fields:

```lean
def stylesWithNotation : Stylesheet := css! {
  rule (panel.selector) { display := .flex; width := px 320 };
  media (.maxWidth (px 600)) {
    rule (panel.selector) { width := percent 100 }
  }
}
```

The emitter preserves rule and declaration order, including repeated properties
and fallback values. `cssWide`, `important`, and `customProperty` work with the
same declaration objects. `extension` accepts a property name and structured
`Value` for properties outside the typed helpers. Public low-level constructors
permit explicit extensions; they do not validate the complete CSS grammar.
Typed helpers reject incompatible dimensions and validate supported literal
ranges when emitted. Computed values, variable substitution, layout, and browser
support remain browser-dependent. The authoring version identifies API scope,
not a claim that every feature is available in every browser. CSS remains a
separately emitted asset and does not add a stylesheet interpreter to the client.

## JavaScript modules

`lean_js_module` in [`build/javascript.bzl`](build/javascript.bzl) compiles named
exports from explicit Lean library dependencies into an ES module. Its default
output includes a sibling runtime directory; `runtime_module` selects an
existing runtime import instead. See the
[standalone consumer](integration/downstream/BUILD.bazel) for a complete example.
The generated module exports functions, including memoized functions for
zero-argument Lean values.

`target` selects `browser` (default), `worker`, or `server`; all three JavaScript
profiles use the pinned 64-bit ABI. Each module exports frozen
`__leanWebProfile` metadata. `foreign_bindings`, `initializers`, and
`foreign_callbacks` declare additional reachable roots and binding domains.
Reachable foreign operations must match the target and the supported runtime
symbol list. IO initialization remains unsupported.

An escaping `Task`, plan, subscription, or component transition requires an
`effect_providers` entry mapping a Lean `Web.Compiler.Capability.Provider` to a
declared JavaScript source and factory export. Include that source and its imports
in `effect_srcs`. The provider covers the complete effect signature and execution
target; its Lean functions encode operations and validate returned values and
errors. Mount and server options supply factory configuration in `effects`, keyed
by the Lean provider name. `effectEntries` selects exported entry points when a
module contains independent effect signatures. The compiler rejects missing or
incompatible providers before emission. See the
[provider fixture](integration/CapabilityFixture/BUILD.bazel) and
[server storage example](integration/NodeFixture/Provider.lean).

Set `source_map = True` on `lean_js_module` to emit a sibling `.mjs.map` and include
Lean declaration spans in runtime diagnostics. Set `source_maps = True` on
`static_site` to compose those mappings through bundling into the private `maps/`
directory. Set `publish_source_maps = True` to include linked maps in public assets.
The
[source-map format](https://tc39.es/ecma426/) maps generated lines to declaration
starts; the pinned IR does not retain expression spans. Logical `lean:///` source
paths identify modules without embedding source text or workspace paths.

The backend requires the pinned 64-bit Lean compiler. Its supported primitives
cover integers, floating-point values, strings, arrays, and closures. Unsupported
native functions, IO initialization, and IR struct/union types produce build
errors. Host OS constants are evaluated by Lean's native compiler and can enter
generated output. JavaScript tests use Node 22.16.0 from the pinned Nix package set.

## Browser applications

The [Harbor workspace example](examples/Workspace/README.md) is a complete shared
task-management website with project pages, search, board and list views, editable
tasks, and persistent server data. Run it with
`bazel run //examples/Workspace:server -- --host 0.0.0.0 --port 8081`.

[`Workspace/Main.lean`](examples/Workspace/Main.lean) supplies a typed
`Web.Browser.Application.Description` for startup, keyboard actions, preferences,
titles, and dialogs. `browser_entry` generates the module entry for
`startBrowserApplication`; the shared runtime supplies DOM, history, storage,
and HTTP access. Presentation callbacks run after each DOM commit. Disposing
the mount also releases its navigation, keyboard, and modal state.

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

`Web.IR.SelectedView` checks selection equality before reusing a region. Its render
function receives the selected values, including values captured by handlers.
`Web.IR.KeyedCache` retains each row's checked tree when its key and selected
values agree. Changed rows refresh their handlers; structural changes use the
keyed patch path. `Web.IR.ViewStep` pairs a transition with a checked patch, so
`appTransition` and `appPropsTransition` can compute state and rendering together.
`mountCompiledComponent` in `runtime/patch.mjs` consumes the compiled patch exports;
dynamic views use the same reference meaning. Static cloning applies to inert
templates, with normal rendering for controls, custom elements, and properties.

The [visual example](integration/VisualFixture/README.md) generates a fixed Stop
control from `IR.Visual.FixedButton`. Checked Lean theorems establish its margins,
pixel colors, and hit targets under an explicit browser interpretation; Chromium
cases exercise the same compiled view. The example states the remaining browser
and rendering assumptions separately.

The performance fixtures retain a reproducible desktop simulation in
[`profile.json`](integration/BenchmarkFixture/profile.json): Ryzen 9 7950X,
Linux, pinned Chromium, 6× CPU slowdown, and a 10 Mbit/s, 100 ms network profile.
This is a simulated configuration, not a physical low-end-device measurement.
At revision `ea0279d`, the combined browser workload transferred 84,451 gzip bytes
of JavaScript; counter startup median was 220.7 ms and keyed editing p95 was 84 ms.
The fixed 6,000-cycle warmup followed by 1,000 measured mount/dispose cycles passed
the total-heap trend check, with zero owned resources after every disposal.
The SSR workload's three islands started in a median 630.8 ms, with editing p95
at the measurement's conservative 20 ms upper bound. Raw samples, dispersion,
conditions, and measurement limits are retained in the
[`browser`](integration/BenchmarkFixture/results/browser-ea0279d.json),
[`SSR`](integration/BenchmarkFixture/results/ssr-ea0279d.json), and
[`warmup qualification`](integration/BenchmarkFixture/results/lifetime-qualification.json)
results. These manual tests run with
`bazel test //integration/BenchmarkFixture:benchmark_test` and
`bazel test //integration/BenchmarkFixture:ssr_benchmark_test` on that host profile.

`Html.EventBinding.immediate` selects typed focus, window, clipboard, or extension
actions during the native event callback. Outcomes enter the component queue.
Custom capabilities use an explicit `immediateRegistry`, typed text decoding,
owner checks, and scoped cleanup.

`Web.Http.Client` constructs browser HTTP tasks from `HttpLean.Request` and returns
`HttpLean.Response`, including response headers and arbitrary body bytes:

```lean
import Http.Client

def fetchText : Web.Task Web.Http.effects
    (Except Web.Remote.TransportFailure HttpLean.Response) :=
  ({ timeoutMs := 15000 } : Web.Http.Client).send {
    url := "/api/status"
    headers := #[("Accept", "text/plain")] }
```

Import `Http.Provider` in the JavaScript module and select
`effect_providers = {"Web.Http.provider": ["//runtime/http-provider.mjs", "createHttpClientProvider"]}`
with `effect_srcs = ["//runtime:browser"]`. Supply `baseURL`, `allowedOrigins`, and
`credentials` through `effects["Web.Http.provider"]`; a Lean browser application
can select `httpProviders := #["Web.Http.provider"]` for same-origin defaults.
Response decoding into application values belongs in the task continuation, so
applications using this signature need no custom provider. See
[Workspace/Client.lean](examples/Workspace/Client.lean).

`Client.sendStd` accepts `Std.Http.Request ByteArray`. Fetch selects the HTTP
version and exposes only browser-accessible response headers. Authority and
asterisk request targets, browser-owned request headers, and redirects are
rejected. HTTP error statuses return responses; network failures, timeouts,
cancellation, and policy failures return typed transport errors. Client settings
bound request bytes, response bytes, headers, URLs, timeouts, and retries.

`Web.Remote.Endpoint` defines versioned request, response, and application-error
schemas. Its HTTP interpreter requires explicit origin and authentication policy.
Cookie authorization remains a server decision. Request-version failures use the
versioned `web.remote.failure` envelope and a distinct media type; ordinary 409
application responses retain their declared decoding behavior.

`Web.Forms` keeps drafts, validation, editing revisions, composition, and deferred
list order in pure state. Invalid drafts survive validation and props changes.
`Web.Route` constructs and parses typed paths and queries, checks pattern overlap,
and provides navigation effects. Use `open scoped Web.Syntax` for `html!` and
`component!`; both generate ordinary public Lean definitions.

`Html.raw` creates an opaque region with a stable identity and a supported HTML
host. Select `.deliberatelyTrusted markup` or `.sanitize name input`; supply named
synchronous sanitizers through the mount's `renderer.rawHtml.sanitizers` option. On browsers
with Trusted Types, pass an application-created `renderer.rawHtml.trustedTypesPolicy`.
`requireTrustedTypes: true` rejects platforms without that facility. Failed
sanitization leaves the committed DOM intact. Framework-managed children and
controls cannot enter a raw region. SSR rejects these regions unless the boundary
selects `.placeholder`, which renders an empty host for client initialization.

`Web.Worker.Procedure` declares named request, response, and application-error
schemas, byte limits, timeout, and transfer policy. `Worker.call` constructs a
typed task; `Procedure.serve` supplies the worker-side computation. Compile its
entry with `target = "worker"` and `Web.Worker.exports`, and start it with
`startWorkerServer`. Declare `static_site(worker_entries = {"worker.mjs": "compute"})`
and import its hashed URL from `lean-web:workers`. The caller selects
`Web.Worker.provider` with `runtime/worker-provider.mjs:createWorkerProvider` in
`effect_providers`. Pass its URL, active/pending limits, restart policy, and
root-scope `acquire` callback through `effects["Web.Worker.provider"]`.
Active cancellation terminates
the worker, including synchronous computation; it does not run worker cleanup.
Copy is the default. Move transfers a separately owned copy and rejects reuse of
the detached buffer. The [worker fixture](integration/WorkerFixture/BUILD.bazel)
shows the complete caller and worker wiring.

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

Use `release` from [`build/release.bzl`](build/release.bzl) for a checked deployment
directory. Its `artifact` is one assembled site or server, and every `checks`
target must be a test that depends on that artifact. `bazel run :release -- OUTPUT`
runs those tests and the exact framework assurance target with strict lockfiles,
compares the included assurance report, and copies the tested bytes only after
all checks pass. The private `manifests/release.json` identifies the checks and
file hashes. Existing output directories are rejected. Deployment must retain
old referenced hashed assets for its configured cache lifetime.
Release commands ignore Bazel rc files so build and test settings agree. Select
shared settings explicitly with `build_options`, such as
`["--compilation_mode=opt", "--jobs=4"]`; the release manifest includes them.

Browser tests use Playwright 1.50.1 with pinned Chromium 133.0.6943.16, Firefox
134.0, and WebKit 18.2. The validated host is Linux x86-64 using the pinned Nix
browser packages and Mesa software rendering. Asset bundling uses esbuild 0.24.0.
Synthetic composition tests do not establish real OS IME behavior. The pinned
Linux WebKit fixture matches plain-input behavior but does not expose native undo;
Chromium and Firefox exercise undo and redo. Workers use the JavaScript profile;
WebAssembly is an optional, unselected target.

The [system input fixture](integration/SystemInputFixture/README.md) separately
validates headed Chromium 138 with GTK3, IBus Hangul, AT-SPI, and Orca on Linux.
It covers actual composition, deferred keyed movement, hydration during editing,
all public Forms helpers, keyboard actions, and generated screen-reader
presentation. Audio and braille output are disabled. Its
[retained results](integration/SystemInputFixture/results/linux-chromium-ibus-orca.json)
identify the full configuration; Firefox and WebKit real OS composition remain
unverified.

## Server rendering and hydration

`Web.Render.html` serializes a pure `Html` view; `initialHtml` renders a component's
initial state without calling `activate` or interpreting browser plans.
`Render.root` adds root/version attributes, and `Render.inlineEnvelope` emits
script-safe JSON using explicit codecs for public initialization and snapshot
data. `Render.Envelope` includes build, ABI, protocol, schema, root, template, view
format, and deterministic boundary paths from `Render.paths`.

Declare selected identities with `static_site(hydration_schemas = [{"build":
"site-build", "template": "page-v1", "schema": 1}])`. Build manifests include their
ABI, hydration protocol, and view format. A static renderer reports its selected
`hydrationSchemas` in the page JSON; `Render.Identity.hydrationSchema` constructs
one entry. Page assembly checks these against the client declarations and lists
the schemas selected by each route.

Envelope mode is explicit: `initialize` derives state with `init`; `restore`
uses validated snapshot restoration and skips `init`. Export
`Web.Render.exports` alongside `Web.Browser.exports`, plus the application's
`decodeEnvelope`, `appInit`, `appRestore`, view, activation, and transition
functions. [`HydrationFixture`](integration/HydrationFixture/BUILD.bazel) supplies
the complete native and browser wiring.

```js
import { hydrateComponent } from "./runtime/hydrate.mjs";

const app = hydrateComponent(host, api, envelopeText, {
  build: "site-build", schema: 1, template: "page-v1", effects,
  onError: error => report(error),
});
```

Hydration checks the payload and parsed DOM before attaching routing, adopts live
form values and selection through pure inputs, and computes activation from the
adopted state. Browser plans start after commit, once. A mismatch preserves the
static root by default; `mismatch: "replace"` permits remounting after payload and
identity validation. `drafts: "replace"` explicitly discards edits made before
startup. Without an early composition tracker, a focused control is treated as
possibly composing until a reliable event resolves it. Clicks and submissions
are not replayed.

`createIslands(document, options)` in `runtime/islands.mjs` registers roots with
`{ load, envelope, strategy }`, where `load` returns the compiled module and
`envelope` supplies its JSON text. Strategies are `eager`, `visible`, `idle`, and
`manual`; the returned handle provides `activate()` and `dispose()`. Each island
has its own tracker, runtime lifetime, and failure handling. Disposal invalidates
pending loads and releases its mounted resources without stopping sibling roots.

Serialization preserves supported table, namespace, raw-text, and leading-newline
behavior. Unsupported trees and properties return source/path diagnostics.
Controlled values must agree with explicitly representable native reset defaults;
for example, a textarea's initial text must match its controlled value. Foreign
regions emit empty hosts; retaining external foreign descendants requires an
explicit `hydrate` adapter. SSR buffers complete output; streaming HTML and
incremental hydration are unsupported.

`static_pages` in [`build/pages.bzl`](build/pages.bzl) maps declared JSON files to
a finite route list. Its native renderer receives `INPUT_JSON CANONICAL_ROUTE`
and writes JSON `{format: 1, route, title, language, body, client}` to stdout;
construct `body` with `Web.Render`. Supply time, locale, randomness, and fetched
data as inputs. Optional `client_site` and `client_routes` attach a `static_site`
bundle only to declared interactive pages. Publish `public/`; input hashes,
build metadata, and assurance output remain private. Source maps are private
unless publication is explicitly enabled. See
[`RenderFixture`](integration/RenderFixture/BUILD.bazel).

```sh
bazel build //integration/RenderFixture:interactive
bazel run //integration/RenderFixture:preview -- 8080
```

## Native HTTP server

`Web.Server.Native.serve` starts the pinned `Std.Http` adapter and returns a
`RunningServer`. A `Handler` receives a request `Scope`, an `Authority`,
and validated `Request`, returning `Except Failure Reply` in `Std.Async`.
`Options.authenticate` runs per request; `Native.endpoint` connects a typed
`Web.Remote.Endpoint` to its implementation. Limits cover request and response
bytes, headers, connections, and deadlines. `Reply.full` sends a buffered
response; `Reply.stream` accepts a scoped HTTP body. HTTP body streaming does not
change the buffered SSR behavior. The adapter serves plain HTTP; TLS termination
belongs outside it.

Register resources with `Scope.acquire`, which returns an idempotent release
action. Completion, failure, deadline, disconnect, and shutdown close the scope
and release remaining resources in reverse acquisition order. Resources acquired
after closure are released immediately; streaming responses retain their scope
until body completion or cancellation. Handlers must use
`Scope.check` and cancellation-aware waits: cancellation cannot forcibly stop
arbitrary IO or undo an external write. A TCP write half-close preserves pending
responses. Reset/read errors, failed writes, deadlines, and shutdown cancel
requests; an orderly EOF alone cannot show whether the peer still reads.
`RunningServer.stop` signals shutdown;
`stopAndWait` waits for managed connection handling and scoped cleanup, not
uncooperative handler continuations.

`PublicFiles.load` copies only explicit manifest entries from a public directory
at startup; request paths do not become filesystem paths. `PublicFiles.respond`
serves matching GET/HEAD requests. `Site.load` reads a generated site's private
asset and route manifests, validates paths, references, byte counts, and configured
limits, and loads only declared public files. It validates hash syntax without
recomputing file hashes. `Site.respond` applies SPA negotiation or exact static
routes, canonical redirects, and asset cache settings; `Site.assetResponse`
supports applications that supply their own page and API routing. The
[`native server fixture`](integration/NativeServerFixture/Program.lean) demonstrates
typed endpoints, authentication, public files, streaming, and shutdown.

`native_server` in [`build/native-server.bzl`](build/native-server.bzl) takes a
`lean_binary` and an optional site. It selects standard-library runtime
initialization and statically links reachable Lean definitions. Copy the complete
output and execute `./run ARGUMENTS` on Linux x86_64 with POSIX `/bin/sh`; the copied
loader and libraries require no Lean or Nix installation. `server/`, `runtime/`,
`licenses/`, and `manifests/` remain private. Build metadata lists hashes, runtime
dependencies, compatibility fields, and initialization mode; `licenses.json`
describes the accompanying notices. Assembly rejects executable Lean development
tooling in the application output. Native release entries must use runtime imports;
entries whose imported initializers require Lean tooling are rejected with the
reachable symbol, including legacy umbrella `Web` or `Lean.*` tooling imports.

The Node adapter compiles `Web.Server.JavaScript.exports` with `target = "server"`.
`createNodeServer(api, handler, options)` uses the shared Lean request, response,
authentication, and origin checks. Its handler receives a request scope,
authority, and validated request. `createServerEndpointHandler` decodes typed
endpoint inputs and runs the compiled task through its build-selected provider,
configured by `options.effects`, with operation limits and budgeted yields.
Scope cancellation is cooperative for application JavaScript.
`loadServerSite` loads the same declared public assets and route behavior as
native `Site.load`.

`node_server` in [`build/server.bzl`](build/server.bzl) bundles an explicit entry
and `srcs`, with optional `site` and `private_files`. It emits `server/main.mjs`,
private source maps/data/manifests, and the selected `public/` assets. Production
runs that entry with Node 22.16 and an application-selected artifact directory;
the Bazel launcher supplies `LEAN_WEB_SERVER_ARTIFACT`. The
[Node fixture](integration/NodeFixture/BUILD.bazel) runs the shared SSR, typed API,
hydration, authorization, and shutdown scenarios against this bundle.

| Compatibility field | Supported value | Mismatch handling |
| --- | --- | --- |
| Lean compiler | Revision `24bef91f9a20a45f074729e869461d374687de1c`, 64-bit | Backend build fails for another revision or width |
| JavaScript runtime ABI | 1; browser, worker, server | Generated profile is checked before mounting or serving |
| HTML/view format and browser bindings | 4 | Bridge and hydration reject mismatched views |
| Hydration protocol | 1; application build/template/schema declared explicitly | Preserve static root or use explicit replacement after payload validation |
| Node server bindings | 1; Node 22.16 | Server startup rejects incompatible compiled bindings |
| Worker protocol | 1; versioned procedure schemas | Reject mismatched messages; restart creates a fresh session |
| HTTP and application schemas | Explicit `Codec.Schema` name/version per endpoint; `web.remote.failure` version 1 | Decode rejects unsupported versions; endpoint changes select a new version |

Serialized state is decoded through its declared schema. A format change requires
an explicit migration or reset; matching a Lean type name does not establish
serialized compatibility.

## Development

Run the development example with:

```sh
bazel run //integration/DevFixture:dev
```

`development` in [`build/dev.bzl`](build/dev.bzl) takes an explicit build `target`
and `watch` paths. It serves a localhost preview, shows build diagnostics, and
reloads the browser after a successful rebuild. Failed builds retain the serving
artifact. Optional `application`, `application_arguments`, and
`application_ready` configure a child application process; it receives
`LEAN_WEB_DEV_ARTIFACT`. Preview does not proxy API requests to that process.
A replacement process starts after the old one stops; readiness failure shows an
error and retains the static artifact, without restarting the old process.

The [development measurements](integration/DevFixture/results/development-20260912.json)
include initial build, source/asset rebuild, failed build, and recovery timings.
They describe one run of each phase on the named host; dispersion is not estimated
from a single run. The test copies declared SDK inputs into an isolated workspace
and checks that unrelated theorem outputs stay cached during application edits.

`createInspector` in `runtime/inspector.mjs` requires explicit `projectInput` and
`projectState` functions for bounded snapshots. Pass its `trace` to the mount,
call `connect(app)`, and use `mountInspector` for the panel. Optional `projectView`
supplies named regions for change display. See
[`DevFixture/main.mjs`](integration/DevFixture/main.mjs) for cleanup on reload.

The optional `//runtime:development` files provide explicit state installation and
replay. `captureReload` encodes a versioned snapshot; `installReload` decodes or
migrates it, checks an application invariant, disposes old scopes, and mounts a
fresh session. Failed compatibility checks call the required visible-reset
callback and initialize fresh state. These helpers do not change the development
command's default fresh reload.

`createReplayCapture` requires bounded application codecs and state projections.
Pass external inputs through `capture.input`, wrap the selected interpreters with
`capture.wrapRegistry`, and attach `capture.trace`; `combineTraces` also retains
the inspector display. `finish` produces the captured input/outcome timeline.
`createReplay` uses that timeline with a virtual clock, fresh owner identities,
and scripted interpreters. It checks order, operation identities, and rendered
state without selecting real interpreters. Capacity or encoding failures make
the capture unavailable for replay. The
[dependent-state fixture](integration/DevFixture/state-client.mjs) shows codecs,
migration, cleanup, and replay of typed task outcomes.

The Lean source root is `lean/Web/`. The public entry point is
`lean/Web/Web.lean`, built by `//lean/Web:Web` and exposed through `//:lean_web`.
Source families own their BUILD targets and tests. Lake lists the same library
modules explicitly so source-relative imports resolve in editors.

For editors that accept a language-server command, run from the repository root:

```sh
bazel run //:lean_lsp
```

The server uses Bazel's pinned Lean compiler and includes the library, tests,
compiler tools, integration fixtures, and examples. It communicates over
stdin/stdout and disables automatic Lake setup so open buffers use the Bazel
dependency environment. The separate `integration/downstream` module provides
its own `//:lean_lsp` target; run that target from its directory.

For Lake-based editors, install the toolchain in `lean-toolchain` and run:

```sh
lake update
lake build
lake exe web_test
lake exe core_test
lake exe runtime_test
lake exe runtime_tree_test
lake exe html_test
lake exe ir_test
lake exe compiler_test
lake exe compiler_emit_test
lake exe source_map_test
lake exe browser_test
lake exe policy_test
lake exe codec_test
lake exe forms_test
lake exe route_test
lake exe syntax_test
lake exe render_test
lake exe native_scope_test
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
