# Lean Web framework specification

## 1. Purpose, status, and scope

This document specifies a Lean-native frontend framework whose application logic
executes in the browser. It defines the programming model, compilation targets,
runtime behavior, deployment modes, extension boundaries, and acceptance criteria.
It replaces the design discussion as the implementation reference.

**Specification version:** 1. **Repository baseline:** `fcfa086`.
**Background research checked:** 2026-09-11.

The baseline contains an empty public `Web` namespace, native import/link tests,
Bazel and Lake configuration, an exact assurance policy, and a standalone
downstream consumer. It does not implement the framework described here.
Requirements below describe the intended system; milestone completion must be
established by the checks in §17. External projects are reference implementations
or design precedents, not dependencies selected by this document.

“Must” states a requirement. “Should” states a default from which an implementation
may depart only with a documented reason and corresponding tests. “May” identifies
an optional feature. A feature assigned to a later milestone remains part of the
specified scope, but must not be advertised as supported before its acceptance
criteria pass. API names and signatures in this document specify relationships;
they are proposed interfaces, not declarations available in the baseline.

### 1.1 Architectural decisions

1. Browser applications compile ahead of time to JavaScript ES modules. Their
   transitions, validation, event handling, and rendering execute locally.
2. Pure transitions and pure views define application meaning. Scoped components
   supply private state, typed child interaction, and deterministic lifetimes.
3. Effects use extensible typed descriptions and explicit interpreters. Views
   cannot initiate effects.
4. A compiled incremental renderer implements a simple reference view model.
   Ordinary dynamically constructed views remain supported.
5. Browser, worker, shared, build-tool, and server dependencies have explicit
   execution domains. Unsupported reachable operations fail the build.
6. Static hosting is a complete deployment mode. Native compiled Lean is the
   preferred optional application server; Node is an additional server target.
7. WebAssembly is an optional computation and compatibility target. Hosting Lean's
   elaborator in the browser is a separate application feature.
8. Bazel owns authoritative builds, assets, tests, and release assembly. Lake
   mirrors Lean library and test roots for editor support.
9. Checked Lean theorems describe named properties under explicit assumptions.
   Compiler, foreign code, and browser behavior require separate validation.

### 1.2 Product requirements and exclusions

An application author must be able to implement a reusable editor, a validated
form, asynchronous search, and typed navigation in Lean without introducing a
global message constructor for every child interaction. An existing JavaScript
application must be able to mount a Lean component, and a Lean application must
be able to host a foreign editor or chart.

The framework does not require a persistent server connection, React, a global
mutable store, a hook-order convention, or application-specific theorems. It does
not promise automatic validation of arbitrary propositions, transparent movement
of computation between machines, or preservation of every native dependency on
every target. Full browser-hosted theorem checking, server-driven UI sessions,
database abstractions, and a CSS reasoning language are outside the core scope.

## 2. Background and resulting design choices

The following comparisons motivate choices; the requirements in subsequent
sections define Lean Web independently of these implementations.

| Reference | Relevant observation | Consequence for Lean Web |
| --- | --- | --- |
| [Elm architecture](https://guide.elm-lang.org/architecture/) and [interop](https://guide.elm-lang.org/interop/) | Explicit model, update, and view; flags, ports, and custom elements at JavaScript boundaries. | Keep pure transitions and support direct typed foreign bindings and scoped stateful components. |
| [Halogen components](https://purescript-halogen.github.io/purescript-halogen/guide/05-Parent-Child-Components.html) | Typed child slots, inputs, outputs, and queries make component relationships explicit. | Use typed slots and outputs, with generated convenience syntax and specified props delivery. |
| [React state identity](https://react.dev/learn/preserving-and-resetting-state) | Tree position, component type, and keys determine state retention. | Make identity explicit and add generations to prevent callbacks reaching replacement instances. |
| [Svelte's 2023 runes explanation](https://svelte.dev/blog/runes) and [Solid reactivity](https://docs.solidjs.com/advanced-concepts/fine-grained-reactivity) | Dependency tracking can narrow updates, but helper extraction and asynchronous execution complicate tracking. | Optimize only with conservative dependencies; retain whole-region recomputation. |
| [Scala.js semantics](https://www.scala-js.org/doc/semantics.html) and [interop types](https://www.scala-js.org/doc/interoperability/types.html) | A JavaScript target needs explicit language semantics and representation conversions. | Specify arithmetic, strings, sharing, callbacks, and foreign values as compiler/runtime responsibilities. |
| [Ur/Web](https://adam.chlipala.net/papers/UrWebPOPL15/UrWebPOPL15.pdf) | Coordinated types across client/server boundaries can eliminate mismatches. | Share schemas, routes, and validation; keep remote calls and retry behavior explicit. |
| [Astro islands](https://docs.astro.build/en/concepts/islands/) | Static content and independently activated interactive regions can coexist. | Support static generation and separately hydrated roots without forcing all pages to load client code. |

Lean-adjacent work demonstrates distinct capabilities:

| Project | Supported interpretation | Reuse decision |
| --- | --- | --- |
| [ProofWidgets4](https://github.com/leanprover-community/ProofWidgets4) | Lean descriptions and syntax integrate with JavaScript/React widgets in Lean tooling. | Study syntax and typed boundaries; this does not establish independent browser execution of general Lean applications. |
| [Verso](https://github.com/leanprover/verso) | Lean supports extensive authoring syntax and elaboration extensions. | Study source-aware elaboration and extensibility. |
| [lean.js](https://github.com/leanprover/lean.js) and [lean4-wasm-in-browser](https://github.com/cauli/lean4-wasm-in-browser) | Browser execution of a Lean environment is possible through distinct compilation/runtime arrangements. | Evaluate only for explicit Lean-hosting or WASM features; do not infer an AOT application's minimum payload from an entire compiler distribution. |
| [Lean4web](https://github.com/leanprover-community/lean4web) | A web editor can communicate with a Lean server. | Treat this as a separate deployment architecture. |
| [Qed](https://github.com/JacobAsmuth/qed) | A direct Lean IR-to-JavaScript frontend implementation provides reducers, view lowering, runtime primitives, and DOM integration. | Evaluate compiler and renderer mechanisms against this specification before reuse. |

Qed revision `cefc5db34e14fd74138eda25edf09a9b50e01a35` selects Lean 4.30.0.
Its renderer theorems concern its pure view model; they do not establish the
correctness of JavaScript emission or browser DOM operations. Any reuse must
identify the source revision, applicable license, semantic differences, supported
Lean revision, and tests. No production-maturity claim follows from a repository
description. See its [pinned source](https://github.com/JacobAsmuth/qed/tree/cefc5db34e14fd74138eda25edf09a9b50e01a35).

## 3. Build and execution architecture

### 3.1 Target graph

```text
Lean source + declared assets + foreign bindings
                  |
         elaborate and check
                  |
     executable IR + view/source metadata
                  |
        target reachability analysis
          /          |          \
     browser       worker       server
        |             |          |
   ES modules    ES modules    Lean C backend
                 or WASM      and native link
        |             |          |
   DOM adapter   message API   HTTP adapter

Optional server target: executable IR -> ES modules -> Node HTTP adapter
Optional static generation: native renderer + declared inputs -> HTML
```

The default browser artifact contains JavaScript implementations of executable
Lean functions, reachable runtime primitives, templates, and browser bindings.
Native object files cannot become browser executables through a JavaScript
wrapper. WASM output contains a `.wasm` module plus explicit JavaScript loading
and host bindings. [Lean's compilation documentation](https://lean-lang.org/doc/reference/latest/Elaboration-and-Compilation/)
describes the existing native C path;
[Emscripten's interoperation documentation](https://emscripten.org/docs/porting/connecting_cpp_and_javascript/Interacting-with-code.html)
describes one available WASM/JavaScript boundary.

### 3.2 Execution domains

Each runtime entry point and foreign implementation must declare its domain:
`shared`, `browser`, `worker`, or `server`. Compiler extensions, generators, and
static-generation programs are build tools. Shared computation must be accepted
by every selected consuming target and must not acquire ambient host resources.

Reachability must include direct and indirect calls, generated dispatch tables,
closures, typeclass implementations, runtime initializers, foreign registrations,
and exported entry points. An imported build-time macro does not by itself become
a browser dependency. Executable initialization associated with a runtime import
must be classified and included if needed. Analysis must reject uncertain target
compatibility rather than omit reachable behavior.

A browser or worker target must reject reachable server operations, embedded
private configuration, and unsupported runtime symbols, with the entry point,
dependency path, source location where available, and missing implementation.
This is a static separation mechanism; it cannot discover secrets deliberately
written as ordinary client string literals or constrain hostile foreign code.
Build tools must use declared inputs, and production assets must contain only
explicitly public configuration.

### 3.3 Responsibility split

| Concern | Build time | Runtime |
| --- | --- | --- |
| Syntax and types | Expand, elaborate, check, retain source mappings | Execute generated definitions |
| Lean theorems | Check statements and allowed assumptions | Execute computational checks where needed |
| Update and view | Compile functions and optimize views | Apply real inputs and update rendered output |
| Effects | Check operation availability for target | Interpret operations and deliver typed outcomes |
| Routes and codecs | Generate/compile constructors and validators | Parse actual URLs and external values |
| Static generation | Evaluate explicit finite page inputs | Serve resulting files |
| Server rendering | Compile renderers and handlers | Authenticate, load request data, render |
| Assets | Process, hash, split, and assemble | Fetch immutable files and dynamic imports |

Compiling `view : Model → Html Msg` does not evaluate all possible models. Static
generation additionally executes selected views. Erasing a Lean proof does not
erase a validator that computes on incoming data. Production programs must not
ship the elaborator, `.olean` files, or interactive theorem tooling unless the
application explicitly selects a Lean-hosting feature.

### 3.4 Output layout and deployment modes

The build must produce a manifest describing entry modules, content hashes, CSS,
lazy chunks, route behavior, compatible runtime/view formats, and any hydration
schemas. Publication must distinguish public files from private build products.

```text
dist/
  public/
    index.html
    assets/app.<hash>.mjs
    assets/runtime.<hash>.mjs
    assets/styles.<hash>.css
  server/
    app-server
  manifests/
    assets.json
    routes.json
    build.json
    assurance.json
```

`index.html` is required for an SPA preset; generated routes may have separate
HTML files. `server/` is omitted for static deployments. Node server output uses
private server modules instead of `app-server`. WASM modules and worker chunks
are public assets only when selected. The HTTP document root must be `public/`.

| Mode | Required output | Production processes |
| --- | --- | --- |
| Static SPA | Entry HTML, browser modules, assets, navigation fallback description | Ordinary file host and browser |
| Static pages or islands | Generated HTML, assets, selected interactive roots | Ordinary file host; browser code where selected |
| Native full stack | Browser assets, server executable, private manifests | Compiled Lean HTTP server and browser; optional asset host |
| Node full stack | Browser assets, server modules, private manifests | Node HTTP adapter and browser |

Deployments must publish mutually compatible HTML, initialization payloads, and
modules as one release. Hashed assets may be cached immutably; HTML and manifests
need a policy that prevents permanent references to removed assets. Releases must
retain referenced old assets for the configured cache lifetime. Source maps are
separate deployable outputs and are private unless explicitly published.

## 4. JavaScript compiler and runtime semantics

### 4.1 Backend integration

The backend must consume Lean's computational IR through an adapter pinned to
the exact supported Lean revision. The first implementation should target
`Lean.IR.Decl` before C emission, with an explicit inventory of every accepted IR
form, primitive, and initializer. It must translate ordinary reachable Lean
definitions, including definitions outside the HTML syntax. Surface-syntax
translation is insufficient.

An IR form may be supported directly, normalized through a checked/tested
transformation, or rejected with a diagnostic. Missing foreign functions,
noncomputable runtime dependencies, and unsupported instructions must never
produce callable placeholder implementations. Tree shaking must preserve module
initialization order and dynamically referenced exports.

The adapter must define its handling of boxing, constructors, closures, join
points, tail calls, reset/reuse operations, reference counts, erased fields,
external implementations, and exceptional control flow. Compiler compatibility
must be tested before changing the Lean pin. An internal upstream compiler API
must not be presented as a stable public extension interface.

The pinned [LCNF driver](https://github.com/leanprover/lean4/blob/24bef91f9a20a45f074729e869461d374687de1c/src/Lean/Compiler/LCNF/Main.lean)
and [IR definitions](https://github.com/leanprover/lean4/blob/24bef91f9a20a45f074729e869461d374687de1c/src/Lean/Compiler/IR/Basic.lean)
are the compatibility references. The target profile must be an input to
platform-sensitive constant folding, IR layout, and cache keys. Precompiled IR
must have compatible target metadata. Incompatible host choices require
regeneration or rejection; changing runtime constants cannot repair folded code.
The initial browser profile requires a matching 64-bit Lean host/toolchain until
cross-compilation is separately tested.

### 4.2 Required value behavior

The JavaScript runtime ABI is versioned. Generated modules must reject an
incompatible runtime before mounting. Internal representations may change with
the ABI version; exported foreign interfaces must perform explicit conversion.

| Value or behavior | Required semantics |
| --- | --- |
| `Nat`, `Int` | Exact arbitrary-precision arithmetic. Use `BigInt` initially; an optimized representation must preserve results beyond `2^53`. Natural subtraction truncates at zero; `Nat` division by zero returns zero and remainder by zero returns the dividend. `Int` Euclidean division/remainder require adjustment from raw JavaScript division for negative operands. |
| Fixed-width integers | Preserve width, signedness, modular overflow, comparisons, shifts, and conversions. `UInt64` must not silently pass through an inexact JavaScript number. |
| `USize`, `ISize` | Browser ABI uses 64 bits with exact wrapping operations. Compiler platform constants, including `System.Platform.getNumBits`, must agree. Platform-sized values are excluded from portable wire schemas. A native or WASM32 boundary requires explicit width conversion. |
| `Float`, `Float32` | Preserve the pinned primitive behavior for signed zero, NaN, infinities, conversions, and rounding, including binary32 rounding where applicable. Foreign numeric conversion is explicit. Target-dependent math must be classified rather than silently claimed bit-identical. |
| `Bool`, `Unit`, inductive values | Preserve constructor discrimination, field order at the IR boundary, recursive values, and erased-field behavior. Representation tags are private ABI details. |
| Functions | Preserve lexical capture, partial application, currying, and evaluation behavior. Do not use JavaScript function identity as Lean extensional equality. |
| Recursion | Lower self and mutual tail calls to bounded-stack execution. Non-tail recursion has documented resource limits; a stack overflow is a runtime failure, not a changed result. |
| `Char`, `String` | Preserve Lean Unicode-scalar and UTF-8-oriented operations. JavaScript UTF-16 length/indexing cannot directly implement Lean byte positions or scalar operations. |
| Arrays, byte arrays, and shared values | Preserve immutable observations across aliases. Reference-count removal must not permit destructive mutation of shared arrays or constructor fields. |
| Tasks, references, and native resources | Require explicit target-specific implementations. Native addresses and OS handles have no implicit browser representation. |

JavaScript strings contain UTF-16 code units, as specified by
[ECMAScript](https://tc39.es/ecma262/multipage/ecmascript-data-types-and-values.html#sec-ecmascript-language-types-string-type).
The FFI must distinguish a raw JavaScript string from a valid Lean string. Its
default checked conversion rejects unpaired surrogates; an explicitly named
lossy conversion may replace them with U+FFFD. Browser text adapters may use that
lossy conversion only with documented behavior and tests. UTF-8 byte positions,
Unicode scalar positions, and DOM UTF-16 selection offsets require distinct types
and conversion functions. No implicit offset conversion is permitted.

Primitive behavior must be checked against the pinned source, using Lean's
[natural-number](https://lean-lang.org/doc/reference/latest/Basic-Types/Natural-Numbers/),
[integer](https://lean-lang.org/doc/reference/latest/Basic-Types/Integers/),
[fixed-width integer](https://lean-lang.org/doc/reference/latest/Basic-Types/Fixed-Precision-Integers/),
and [string](https://lean-lang.org/doc/reference/latest/Basic-Types/Strings/)
references as explanations. Text conversion must not silently normalize Unicode.

The initial sharing strategy must favor correctness: functional updates allocate
fresh values unless a supported representation establishes exclusive ownership.
Reset/reuse instructions may be lowered to fresh allocation. Reference-count
instructions may be omitted only when no remaining operation relies on them for
uniqueness or finalization. See [Lean reference counting](https://lean-lang.org/doc/reference/latest/Run-Time-Code/Reference-Counting/).

### 4.3 Failure and observable behavior

The backend must preserve normal results and supported effect ordering. Lean's
`panic` primitive emits a diagnostic and returns the inhabited default under the
pinned implementation; the backend must preserve that behavior and its relevant
compiler annotations. A panic diagnostic must not disappear into an ordinary
silent result. Fatal exceptions and resource failures are separate outcomes.
See [the pinned primitive definition](https://github.com/leanprover/lean4/blob/24bef91f9a20a45f074729e869461d374687de1c/src/Init/Prelude.lean#L3672-L3689).
The runtime must classify failures by phase and source definition where possible.
JavaScript exceptions from foreign calls must pass through the declared FFI error
mapping rather than escape into unrelated updates.

Compiler claims must identify the supported subset and assumed runtime behavior.
Native/JavaScript comparisons must account for declared platform differences and
compare semantic values through canonical encodings, not internal memory layouts.
Successful examples do not justify accepting an unimplemented primitive.

## 5. Programming model and component ownership

### 5.1 Pure semantic interfaces

For an effect signature `E`, the root relationships are:

```text
init     : InitialData → Model
activate : Model → Plan E Msg
update   : Model → Msg → Model × Plan E Msg
view     : Model → Html Msg
```

`Plan` is a finite description of requested work. Constructing it performs no
external action. `activate` describes work started after a fresh mount or validated
restoration; its default is empty. Separating it from `init` lets hydration adopt
live drafts before creating startup tasks. Initial data is explicit; time,
randomness, locale, URL state, and fetched data enter through initial data or
typed messages.

A stateful component introduces `Props`, `State`, `Msg`, `Output`, and required
effects. Its relationships are:

```text
init    : Props → State
activate : Props → State → Plan E Msg
receive : Props → Props → State → Step E State Msg Output
update  : Props → State → Msg → Step E State Msg Output
view    : Props → State → Html Msg
Step    = next state + ordered plan + ordered outputs
```

`receive oldProps newProps state` handles props changes explicitly. It runs on
each parent transaction that retains the child, even if the supplied props are
equal. New children run `init` once and do not also run `receive`. A child's own
message does not redeliver its props. Parent-driven props delivery is semantic
work and cannot be skipped merely because DOM work can be skipped.

Pure view helpers require no component instance. Components are appropriate when
state or resource ownership needs a lifetime. State participating in an atomic
shared invariant must have a common owner. Cross-component outputs are queued
messages and do not provide distributed atomic state changes.

### 5.2 Typed child boundaries

A child slot identifies the child component type, key type, props type, and output
type. A parent supplies props and an output-to-message mapping. Child messages
remain local. The public API must prevent sending a message of one component's
type to an unrelated component through an untyped textual address.

Typed queries may be added as explicit asynchronous interactions with reply
channels. They must follow the same queue and lifetime rules as messages and must
not expose mutable child state or enable synchronous reducer reentry. Queries
are optional; typed props and outputs are required.

### 5.3 Identity and generations

Instance identity is the owning root, parent instance, declared slot, component
type, and explicit key. A singleton child uses a named slot and a unit key.
Stateful collections require stable application keys; array indices must not be
inserted automatically. Keys are unique within a slot under one parent.

Reordering siblings with unchanged identities preserves instances and DOM nodes.
Changing type, slot, key, or parent disposes the old instance and creates another.
Cross-parent movement therefore resets state. Conditional removal disposes an
instance; reappearance initializes it again, even within one browser task.

Each new instance receives a monotonically fresh generation within its owning
runtime. Generations must not wrap and become reusable while stale references
can exist. Runtime messages carry both identity and generation. Serialized
hydration addresses use deterministic paths; mounting establishes a fresh runtime
session so addresses from another session cannot deliver messages.

Duplicate keys are errors in all builds. Statically apparent duplicates must be
diagnosed during elaboration; dynamic duplicates must fail before patching the
affected subtree. The error identifies the parent, slot, and key. The runtime
must not merge states or choose an arbitrary duplicate.

### 5.4 Complete state

The reference state includes the root model, component state tree, props,
generations, event queue, task/subscription identities, and resource ownership.
Encapsulation restricts access; it does not remove private state from the model.
Foreign handles live in a separate scope-owned runtime table and are referenced
by opaque IDs. They are not ordinary serializable model fields.

Restored or migrated state must pass an explicit decoder and any required
invariant validator before installation. A dependent state type cannot receive
an unchecked deserialized value.

## 6. Scheduling, lifecycle, and failures

### 6.1 Input ordering

One root has one ordered input queue. External inputs include user messages,
host-supplied root props, task results, subscription notifications, navigation,
and foreign callbacks. Arrival order assigns a monotonic sequence number. A
timestamp is data, not an ordering authority. Child props delivery is an internal
step of the parent transaction, not an independently queued input.

Mount, hydration, and restoration are explicit startup transaction variants:
mount derives state with `init`; hydration follows §12; restoration validates a
snapshot in a fresh session. They finish before normal input processing begins.
Hydration-adoption inputs are processed during that startup transaction.

An idle root may process an input immediately. Notifications received while it is
processing are appended; transitions never reenter. Roots are independent and
provide no shared atomic update guarantee. Communication between roots uses
explicit external channels.

### 6.2 A transaction

The baseline scheduler processes one queued external input as follows:

1. Validate its instance generation and, for a completion, its operation generation.
   Ignore obsolete inputs before calling application code.
2. Run the target's pure transition and construct its proposed view. Traverse
   its affected subtree in view order, parents before descendants. Retained
   children receive props once; new children initialize once. Ancestors outside
   that subtree do not receive props. Collect plans and outputs in traversal
   order; prepare activation plans for new instances from their prepared state.
   No effects execute during this traversal.
3. Validate keys and other structural constraints throughout the proposed subtree,
   evaluate output-to-parent and requested cancellation-message mappings, and
   prepare the DOM changes.
   If pure computation or preparation fails, discard proposed state and plans.
4. Mark removed scopes inactive and invalidate their operation generations.
   Dispose their descendants before their parents. Stop resources explicitly
   cancelled or replaced by collected plans, then apply DOM changes and install
   the new state tree and retained subscription mappings. Replacement acquisition
   waits until step 6.
5. Append collected child outputs to the queue in traversal order, preserving
   their per-component emission order, then append requested cancellation
   notifications in collected plan order. Existing queued inputs keep their places.
6. Interpret the remaining collected plan operations in order after the DOM commit,
   including new-instance activation. Operations requiring mounted nodes may start
   here. An immediately completed operation still adds an input to the queue; it
   cannot call a transition recursively.

A committed child output targets the parent's generation using the mapping
prepared in that transaction. Later removal of its source child does not cancel
the output while the parent remains live. Removing the parent does cancel it.

All reducers and pure preparation form one logical transaction. DOM changes and
external effects are not rollbackable transactions: foreign callbacks may observe
individual browser mutations. A DOM exception after mutation starts invokes the
failure policy below. No claim of invisible intermediate DOM states is made.

The first scheduler must commit after every accepted external input. Later
coalescing is allowed only when it preserves state transitions, props delivery,
outputs, scope creation/disposal, observable browser behavior, and effect order.
Removing and reintroducing a keyed child must never be optimized into retention.

Draining the queue must have a configurable per-turn work budget. After a complete
transaction the scheduler may yield to the browser, preserving FIFO order. A
single long reducer cannot be interrupted safely; expensive computation belongs
in a worker. Queue capacity and overflow policy must be explicit. State-changing
messages cannot be silently dropped; overload produces a diagnostic and fails
the affected root or uses a declared application backpressure policy.

### 6.3 Browser event timing

The event adapter must synchronously copy required event values before the native
callback returns. It must specify capture/bubble phase, passive behavior, and
default-action/propagation decisions. `preventDefault` must run during dispatch
for a cancellable, non-passive event. Application messages carry immutable event
snapshots, not expiring native event objects. These constraints follow the
[DOM event model](https://dom.spec.whatwg.org/#dispatching-events).

Gesture-sensitive operations use a separate typed synchronous initiation path in
the event adapter. A handler description may provide a pure event policy and an
allowed immediate browser action, evaluated against the last committed state.
It must not mutate the model. Its result or promise outcome becomes a queued
message. A normal deferred task must not pretend to retain user activation.
The browser decides availability, expiry, and consumption; denial is a typed
outcome. See [HTML user activation](https://html.spec.whatwg.org/multipage/interaction.html#tracking-user-activation).

The native handler holds a dispatch guard until its processing finishes. It
snapshots values, computes the triggering message, applies event policy, and
reserves the message's queue position before initiating an immediate action.
Nested callbacks append after that position and cannot run a reducer while the
guard is held. The action's synchronous outcome is appended after callbacks
already received. Existing queued inputs retain their positions. The outermost
guard releases before queue processing resumes. Inactive or failed scopes cannot
initiate actions.

Immediate actions are explicit observable effects and are not undone if the later
transition fails. Rendering or restoring a view must never invoke them.

### 6.4 Resource disposal and failure policy

A scope owns listeners, subscriptions, timers, tasks, and foreign handles. Disposal
must mark the scope inactive before calling foreign cleanup, invalidate pending
results, request cancellation, and run registered cleanup once. Cleanup order is
child scopes first and reverse acquisition order within a scope. Logical
disposal is idempotent. One throwing cleanup must not prevent remaining cleanup.
Cleanup exceptions are reported to the host after all scheduled cleanup completes;
they do not alone stop unaffected live scopes. Failure to release a foreign
resource is surfaced as a resource-lifetime failure, not claimed as successful
cleanup.

Task failures are typed application inputs when a handler exists. An uncaught
transition, view, decoder-internal, or DOM failure stops the affected root from
accepting further normal work, disposes owned resources, and invokes a configured
host error callback. The default displays a plain escaped error fallback without
executing the failed view again. DOM failure may leave partial mutations; the
fallback replaces the owned root. Other independently mounted roots remain live.
Once disposal or DOM mutation begins, commit failure stops the root and disposes
all its old and newly acquired resources; processing cannot resume from an old
state snapshot. Failure recovery by remount requires explicit fresh initialization
or validated state restoration. No automatic retry of external writes is allowed.

## 7. Effects, tasks, and subscriptions

### 7.1 Extensible typed operations

An effect signature defines operations and their result/error types. Libraries
must be able to compose signatures and provide interpreters without editing the
core. A task is a typed program over such a signature, supporting ordinary Lean
`do` notation, sequencing, and explicit failure handling. Task descriptions may
contain Lean continuations; they are executable in-process values and are not
automatically serializable.

The target interpreter must supply every operation required by the entry point.
An omitted capability is a build error. Browser, native server, Node, and test
interpreters may differ in implementation while honoring the same operation
meaning. An effect with materially different target behavior needs an explicit
target-specific interface or a documented failure alternative.

`Plan` supports starting a task, cancelling an owned task, and setting or removing
an owned subscription. Operations refer to stable scope-local names. A start
must specify how success, declared failure, and optional cancellation notification
map to messages. Unexpected interpreter failures use the root failure policy.
Returning an empty plan changes no resource registrations. Explicit removal or
scope disposal releases a subscription; merely omitting it from a later plan
does not remove it.

A transaction may contain at most one directive for each scope-local operation
identity. Conflicting directives are rejected during pure preparation, before
cleanup. A replacement is one directive with an old-resource stop phase and a
new-resource start phase; it does not rely on reordering arbitrary task programs.
Sequential actions inside a task retain their specified order.

Capabilities control typed access in application code. They are not a sandbox
against JavaScript with ambient browser privileges. Fetch credentials, storage
access, clipboard use, and remote calls must be explicit operations, with
high-level wrappers available as ordinary packages.

### 7.2 Acceptance of asynchronous results

Every operation has `(root session, instance generation, operation key, revision)`.
The scope owns its operation table. Starting a replacement increments the
revision before requesting host cancellation of its predecessor. Cancellation
invalidates the revision before invoking host cleanup. Delivery is accepted only
if the owner is live and all four identifiers match an active operation.

A task has at most one accepted terminal outcome. Completions already queued are
checked again on dequeue, so cancellation before dequeue still excludes them.
An ignored completion performs no application transition. An accepted task is
marked terminal as part of handling that input. Cancellation notifications, if
requested, are separately created owner messages; invalidating a task cannot
make a stale success acceptable.

An explicit cancel or replacement of an active task creates at most one requested
cancellation notification for that task. Cancelling an absent or terminal task
does not notify. Scope disposal does not notify its inactive owner. Cancellation
before acceptance of an already queued outcome still cancels an active task.
Notifications carry the owner generation, without the invalidated task revision.
Cancellation message mappings are evaluated during pure preparation; failure
rejects the transaction before invalidation or cleanup. After commit, these
messages enter the queue after child outputs and before new task acquisition.
A committed cancellation notification remains an owner message even if the
replacement task finishes; delivery still requires the owner generation to remain live.

Aborting transport can save work but cannot reverse an external action or ensure
that a callback will not run. The operation table supplies the acceptance rule
even when the host ignores cancellation. The browser's abort mechanism is
described in [the DOM standard](https://dom.spec.whatwg.org/#aborting-ongoing-activities).

### 7.3 Required execution policies

| Policy | Required behavior |
| --- | --- |
| Latest result | Each replacement invalidates the prior revision before starting. Only the active revision may update state. |
| Sequential | Start the next task after the preceding accepted terminal outcome or declared cancellation policy. Submission order is preserved. |
| Debounce | A new submission replaces the pending timer. When it fires, its own revision is checked before starting work. In-flight cancellation is a separate explicit option. |
| Bounded concurrency | A positive limit bounds active tasks. Pending capacity and overflow behavior are explicit; no silent eviction of writes. |
| Retry | Application-selected retryable errors, maximum attempts, delay, and cancellation. Mutating remote operations need an explicit idempotency strategy. |

Timers use an injected monotonic clock for elapsed durations. Wall-clock timestamps
are separate inputs. Test interpreters control the clock, completion order, and
failure sequence without sleeping.

Subscriptions have a stable scope-local identity, operation configuration, and
revision. Reapplying the same identity/configuration keeps one registration;
changing configuration disposes the predecessor before acquiring the replacement.
Configuration comparison must be explicit and must include every behaviorally
relevant input. Notifications from a replaced subscription are rejected by
revision. Listener closures must read the active handler mapping or be replaced
when their mapping changes; they cannot retain an obsolete model snapshot.

A subscription callback checks its owner and revision before evaluating the
mapping active when that callback is received. New mappings become active with
committed state installation in §6.2; callbacks during cleanup or DOM mutation
use the last committed mapping.
Once converted and queued, a message retains that result; a later mapping change
does not reinterpret it. Owner and operation revisions are checked again before
delivery. Reapplying an unchanged configuration updates the mapping used by
subsequent callbacks without acquiring another registration.

### 7.4 Deterministic tests and replay

The test interpreter must accept scripted outcomes, advance virtual time, inspect
owned resources, and deliberately deliver results after cancellation. A trace
contains input order, component/operation identifiers, sanitized outcome data,
and render invalidations. Tracing is opt-in for sensitive model values, bounded
in size, and redacted through application-supplied projections.

Replay feeds captured outcomes into a test interpreter. It must not repeat real
network writes, purchases, notifications, or other external actions. Replaying
nonserializable state requires an application-supplied encoding or starts from a
declared checkpoint with unavailable values explicitly excluded.

## 8. HTML model, rendering IR, and DOM behavior

### 8.1 Pure view meaning

`Html Msg` describes finite ordered trees with text, elements, attributes,
properties, event descriptions, fragments, conditional regions, keyed collections,
component boundaries, and foreign-owned boundaries. Its constructors and pure
meaning must be available independently of `html!` syntax.

An element includes a namespace, tag, typed attributes/properties, listener
descriptions, and children. The core must distinguish HTML, SVG, and namespace
transitions. Text is literal text, never parsed markup. Attribute absence differs
from an empty value; boolean attributes use presence semantics. Properties such
as a live input `value` or `checked` state are distinct from their initial HTML
attributes. Event descriptions identify routing and policies, not serializable
JavaScript closures embedded in HTML.

The reference interpreter produces an abstract tree with stable boundary
identities and event bindings. Foreign descendants are opaque. Browser-managed
form drafts are represented by explicit adapter state rather than treated as
unexplained differences from the reference model.

### 8.2 Compiled view representation

The view IR must express:

- Static templates with namespace and insertion-context information.
- Dynamic text, attributes, properties, and listener mappings.
- Conditional regions with defined mount/dispose behavior.
- Keyed sequences and component boundaries.
- Foreign-owned regions with explicit lifecycle interfaces.
- Dynamic fallback regions for arbitrary runtime `Html` values.
- Source locations and deterministic identifiers for diagnostics and hydration.

The compiler may create static nodes once and update selected bindings. General
runtime `Html` must use the same semantic model through a reference renderer or
reconciliation path. Dynamic fallback must support all core constructors and
must not require application authors to rewrite ordinary Lean functions into a
restricted template language.

For state `s`, lowering must preserve the reference interpretation of `view s`.
For an accepted transition from `s` to `s'`, applying the incremental patch to a
rendering of `s` must produce the abstract tree and bindings prescribed for `s'`.
This law covers pure tree meaning; browser interaction requirements below require
additional tests and, where practical, separate modeled laws.

### 8.3 Conservative invalidation

Every skipped computation must have a valid dependency justification. Supported
methods include compiler-established dependencies or explicit selectors whose
equality implies equal selected observations. Referential equality of a mutable
foreign object is not such a justification. A user-defined comparison is an
assumption that must be named if it is not backed by a checked Lean theorem.

When the compiler cannot determine dependencies, it recomputes the enclosing
region. Extracting an expression into an ordinary helper must preserve rendering
behavior. Internal caches cannot become another writable application model.
Changes to messages, props, or handler captures must invalidate event mappings
even when text and element structure remain identical.

### 8.4 Browser interaction requirements

The renderer must preserve retained node identity during keyed reordering and
avoid replacing an input merely to change its value. It must preserve focus,
selection direction, scroll state, and composition where the requested update
does not explicitly change them. Setting an already equal live property should
be avoided because assignments can affect browser-managed state.

The forms adapter must support `input`, `beforeinput`, composition events,
selection changes, paste, autofill, undo/redo, and form reset. Keyboard events
alone do not describe editing. Editing drafts remain strings or other permissive
editing values; domain validation runs separately. During IME composition, an
unrelated render must not overwrite the active draft. An explicit reset or
replacement may end composition, but that behavior must be selected deliberately.

Each control adapter must declare which drafts and selection operations its
native control exposes. Numeric inputs can display unfinished input that their
`.value` does not expose, and selection APIs do not apply to every input type.
A control requiring complete permissive numeric drafts must use a textual editing
representation with separate validation. Hydration has the same limits; it cannot
recover browser-internal text through a sanitized value. See
[HTML numeric inputs](https://html.spec.whatwg.org/multipage/input.html#number-state-(type=number)).

`beforeinput` describes an intended edit; the resulting draft must be read after
the browser applies the edit. Some composition-related editing events cannot be
cancelled. Adapters must specify which events produce draft transitions and avoid
delivering the same edit twice through composition and input notifications. See
[Input Events composition ordering](https://www.w3.org/TR/input-events-2/#input-event-order-during-composition).

At composition end the adapter delivers the final draft and applies the
application's declared reconciliation policy. A pending external replacement
must carry a revision so it cannot silently override a newer user edit. DOM
selection offsets use UTF-16 units, as defined by
[HTML text selection](https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#textFieldSelection).
Input behavior must be validated across browsers; [Input Events Level 2](https://www.w3.org/TR/input-events-2/)
is also a design reference, not a substitute for IME testing.

The standard library must expose semantic controls, labels, disabled/readonly
behavior, keyboard navigation, focus operations, loading/error states, and ARIA
attributes where appropriate. It must preserve normal links and native form
submission unless the application explicitly intercepts them. Type checking can
catch selected mistakes but does not establish complete accessibility.

Custom-element movement requires a specified adapter policy. A stable framework
key preserves the node but does not by itself prevent browser disconnect/connect
callbacks during a move. The adapter may use `moveBefore()` when supported and
applicable; its fallback must document ordinary movement behavior. Tests must
exercise both paths. For a connected custom element, `moveBefore()` invokes
`connectedMoveCallback` when supplied; otherwise disconnect/connect callbacks
still run. The adapter must check movement eligibility, including a
shared shadow-including root, and test custom elements with and without that
callback. See [HTML custom-element movement](https://html.spec.whatwg.org/multipage/custom-elements.html#preserving-custom-element-state-when-moved)
and [DOM movement](https://dom.spec.whatwg.org/#move).

On a movement fallback, the adapter must restore retained focus and selection
when the requested operation permits it. It cannot promise uninterrupted IME
composition through a browser operation that ends composition. The standard
editable-list adapter therefore holds requested reordering in its explicit draft
state until composition ends when state-preserving movement is unavailable.
Applications may select an explicit composition-ending replacement instead.
Pending order is part of the reference model, so the rendered tree still agrees
with the view. Both movement profiles need browser tests.

## 9. Lean syntax and authoring tools

`html!` must elaborate into the public `Html` constructors and source metadata.
Embedded expressions are ordinary Lean expressions with normal typeclass and
namespace behavior. The elaborator must check known attribute, property, and
event types, support custom elements through explicit extensions, retain useful
source spans, and issue diagnostics at the originating Lean expression.

Component syntax must generate named, inspectable declarations for state,
messages, initialization, props handling, transitions, and outputs. Action
identity must come from explicit names and stable generated symbols, not source
line numbers or hook call order. Authors must be able to write the equivalent
definitions by hand and mix generated and handwritten components.

Optional invariant syntax may generate named theorem statements and use ordinary
Lean tactics. It must include initialization, ordinary messages, props changes,
accepted effect outcomes, hydration, and restoration as applicable. Failure to
complete a required theorem remains a build error under the assurance policy.

Codec and route derivation may generate repetitive computation and checked Lean
theorems where supported. A proposition needs a decision procedure or supplied
validator to become an executable boundary check; elaboration must not invent
one. Generated validators must remain inspectable.

`Web.Css` must support ordinary Lean stylesheet objects that emit standard CSS
through `lean_stylesheet`. Rules and declarations retain their source order,
including duplicates, fallback values, and shorthand/longhand relationships.
Typed property helpers, exact decimal values, structured selectors, conditional
rules, and explicit asset identifiers must share one emitter. Optional `css!`
notation elaborates to those objects; equivalent handwritten definitions remain
supported. Declared assets must participate in the site build and URL rewriting.

The versioned authoring scope covers common web application styling rather than
an entire numbered CSS edition. Extension declarations use structured values.
Unsupported syntax and browser compatibility remain distinct from authoring
validation. Stylesheet emission alone establishes no visual theorem. Literal CSS
interoperability remains available through the existing build inputs.

## 10. JavaScript interoperability and foreign ownership

### 10.1 Binding layers

The public interoperation model has three layers: typed browser/library wrappers,
low-level typed FFI declarations, and an explicitly unchecked foreign-value API.
The last layer must be identifiable in source and assurance output. Generated
WebIDL or TypeScript facades express expected signatures; they do not establish
the behavior of the foreign implementation.

A binding must specify module/export name, supported targets, argument/result
conversion, null versus undefined, exception mapping, promise rejection, callback
lifetime, receiver binding, numeric width, and resource disposal where relevant.
Variadic arguments and overloaded foreign functions require explicit dispatch.
Plain objects should be read through own-property checks when decoding external
data; inherited properties cannot silently supply required fields.

Opaque DOM/library handles are scope-owned. Ordinary in-process calls do not
require JSON serialization. A handle used after disposal returns a typed lifetime
error or fails through the binding's declared error path. The public API must not
expose a native pointer masquerading as a browser handle.

### 10.2 Owning a foreign subtree

A foreign region defines `mount`, `update`, and `dispose` behavior, with explicit
props and output conversion. Lean Web owns the boundary and its placement; the
foreign renderer owns its descendants. Neither renderer may independently patch
the other's descendants. Foreign callbacks enter through the ordinary queue and
carry the owner generation.

The adapter must handle failure during partial mount, update after disposal, and
external removal of its boundary. Partial acquisition must register cleanup before
subsequent acquisition can fail. A foreign library without a reliable release
operation must disclose that limitation and cannot pass the scope-resource
acceptance checks merely by discarding its handle.

For SSR/static generation, a foreign region emits an empty boundary or an explicit
static fallback. Hydration verifies that boundary and mounts the foreign renderer
after adoption. It does not adopt arbitrary foreign descendants unless a separate
adoption adapter defines and tests that behavior. Fallback removal belongs to the
foreign mount handoff and must not remove unrelated server-rendered nodes.

### 10.3 Mounting from JavaScript

The supported host surface must provide mount with validated initial props,
updateProps, typed output subscription through a generated facade, and idempotent
dispose. Each mount creates an independent root session. The host must receive a
structured error when props fail validation or a mount target is already owned.
Replacing the DOM container externally does not grant permission to reuse stale
component handles.

## 11. Routes, codecs, forms, and remote APIs

### 11.1 Routing

Routes have typed path/query values and total construction/parsing interfaces.
For supported route values `r`, parsing the constructed URL must return `r`.
For accepted URLs, constructing the parsed value returns a documented canonical
URL. Resource existence and authorization are separate server decisions.

The route compiler must reject overlapping patterns unless explicit priority is
declared. Matching must be deterministic and have a fallback/not-found outcome.
The default path policy is case-sensitive, preserves trailing-slash distinctions,
and rejects malformed percent encodings and invalid decoded text. Dynamic
segments cannot contain `/` or be `.` or `..`; constructors validate these
restrictions. Encoded separators must not bypass the segment rule. Raw dot
segments, including encoded forms, undergo URL normalization before matching;
they cannot represent literal dynamic segment values. Native handlers must apply
the same normalization before routing.

The URL adapter uses the [WHATWG URL model](https://url.spec.whatwg.org/).
Path segments are percent-encoded independently. Query parsing uses form-style
encoding, including `+` as space, consistently across targets. Singleton query
fields reject duplicates; list fields preserve their declared ordering. Unknown
fields are rejected by default, with an explicit extension policy available.
Route tests must cover empty values, Unicode, encoded delimiters, query ordering,
and native/browser canonicalization. Fragment data is browser-local and must not
be required for a server request route.

The browser router must support initial URL state, push/replace navigation,
back/forward events, fragments, and configurable focus/scroll restoration. It may
intercept only an eligible unmodified same-origin navigation, respecting target,
download, and explicit opt-out attributes. Modified clicks and external links
retain browser behavior.

A static preset must choose one direct-navigation policy: generated files at
route paths, host rewrite to the SPA entry, or explicit hash routing. Its build
output must state the required host behavior. Asset and API paths must not be
rewritten to an HTML success response. Native/Node presets must return defined
status codes and distinguish page handlers from API handlers.

### 11.2 External data and forms

Every transport or persistence boundary uses an explicit versioned schema and
decoder returning a value or structured errors. Decoding must impose configurable
byte, nesting, and collection limits before expensive validation. Unknown fields,
missing fields, and duplicate keys have explicit policies; JSON object duplicates
are rejected for framework payloads rather than accepted by implementation order.
See [JSON object interoperability](https://www.rfc-editor.org/rfc/rfc8259.html#section-4).

The default JSON codec must encode arbitrary-precision integers as tagged decimal
strings or schema-declared decimal-string fields, never inexact JSON numbers.
Its schema distinguishes missing values from null. Floating NaN/infinities need
an explicit encoding or are rejected. Functions, DOM handles, native handles,
and arbitrary dependent values have no automatic wire encoding.

For a supported value, `decode (encode value)` must return that value, subject
only to declared normalization. A refined domain value is constructed only after
its validator succeeds. An unchecked FFI cast cannot establish refinement.

Forms distinguish editing drafts, validated domain values, and wire values.
Submission converts the draft through validation; unsuccessful validation retains
the draft and structured field errors. The server validates the received wire
value again and applies authorization. Client validation is for local behavior
and usability, not permission to perform a remote operation.

The native `reset` event precedes the reset of control values. An adapter must
respect cancellation and reconcile drafts after the default action completes;
an event-time snapshot cannot supply the reset values. Submission must preserve
native constraint validation and submitter-specific attributes unless explicitly
overridden. Programmatic submission through `form.submit()` bypasses interactive
constraint validation and the `submit` event; it must not silently implement
the ordinary submission API. See [HTML form reset](https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#resetting-a-form)
and [form submission](https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#form-submission-algorithm).

### 11.3 Typed remote operations

An endpoint description must identify route, method, request/response codecs,
declared errors, authentication requirements, and timeout/cancellation behavior.
Client calls remain explicit effects. Non-success HTTP responses are not decoded
as successful values. Version mismatch, transport failure, decode failure, and
application error must be distinguishable.

Shared source does not ensure simultaneous deployment. Incompatible schema
changes require an endpoint version or an explicitly supported compatibility
decoder. Retry of a mutation must be opt-in and use application semantics such
as an idempotency key; cancellation does not imply the server skipped the write.

## 12. Server rendering, static generation, and hydration

### 12.1 Native and Node servers

The native preset compiles Lean request handlers through the existing C/native
path. It runs a compiled executable, not an elaboration service. The initial HTTP
adapter should use the pinned toolchain's `Std.Http`, which contains an HTTP/1.1
server, asynchronous handling, and streaming bodies at
[the Bazel Lean revision](https://github.com/leanprover/lean4/blob/24bef91f9a20a45f074729e869461d374687de1c/src/Std/Http.lean)
and [Lean 4.31.0](https://github.com/leanprover/lean4/blob/v4.31.0/src/Std/Http.lean).
Routing, session integration, authorization, rendering, and application effects
remain framework/application responsibilities.

The adapter must configure request/body limits, timeouts, error responses, and
graceful shutdown. Each request owns its tasks/resources; disconnect and shutdown
cancel that scope. Normal completion disposes it as well; a streaming response
retains its resources until body completion or cancellation. Per-request scopes
must be implemented even when the HTTP layer supplies connection cancellation.
Per-user state must not live in mutable shared globals by
default. TLS termination may be supplied by deployment infrastructure. HTTP/2,
database clients, authentication providers, and session storage are independent
adapters with explicit dependencies.

The Node preset must supply compatible request/response semantics and all required
effect implementations using the [Node HTTP API](https://nodejs.org/api/http.html).
It cannot accept a reachable native-only dependency just because the browser
backend can emit JavaScript. Neither server target changes component semantics.

### 12.2 Rendering a page

A request handler matches a route, authenticates and authorizes as required,
loads data, selects a public initialization value, and renders shared pure views.
Request data access is a server effect completed before constructing the view.
Rendering itself must not execute browser tasks or acquire DOM handles.

Server rendering and static generation must use a mode that never interprets
component browser plans and never calls `activate`. Explicit server data loaders
run outside those plans.
Any server-only computation needed to derive a client model must yield validated,
serializable public data. Browser startup must have a separate activation step
for effects intended to run after hydration, so initialization cannot accidentally
repeat a server-side write.

Static generation accepts a finite route list and declared input files/values.
Network-derived data must be materialized as a versioned build input before the
hermetic rendering action. Time, randomness, locale, and other nondeterminism must
be supplied explicitly. The same declared inputs must produce identical HTML and
asset references, excluding explicitly identified non-published build metadata.

The first SSR implementation buffers a complete page before sending headers.
Streaming HTML and incremental hydration may be added only with their own
ordering and recovery rules. Streaming HTTP bodies do not imply support for
streaming component rendering.

### 12.3 Hydration envelope

Each interactive root must identify:

- Application build ID and runtime ABI version.
- Hydration protocol and state-schema versions.
- Root/island identity and template/view format identity.
- Validated initialization data and, when selected, a restorable state snapshot.
- Deterministic component/key paths and initial view inputs.

Payloads must exclude secrets, closures, native resources, and DOM handles. A
schema must explicitly select public fields. Time, locale, randomness, and fetched
values used by the first client view come from the envelope, not a new browser
read. Payload decoding must precede state installation or listener activation.

Hydration performs one ordered startup transaction: decode and validate the
envelope; derive or restore state; verify DOM structure; adopt live drafts through
pure inputs; prepare resulting view changes; commit adopted state/DOM; attach
event routing; then interpret plans from adoption and `activate`, once. Activation
plans are computed from the adopted state. Conflicting operation directives fail
preparation as in §7. Normal input processing begins after this sequence.

Hydration establishes fresh runtime generations and must not run both fresh
initialization and restoration on the same instance. A snapshot path uses
validated restoration; an initialization-data path derives state with pure `init`.
The mode is explicit in the envelope. Server rendering never runs the activation
hook; a fresh client mount and a hydrated/restored mount each run it once.

The renderer must check root identity, versions, structure, namespaces, and keyed
boundaries before attaching handlers. HTML parser normalization, including table
insertion rules, is part of this check; the server renderer must emit compatible
HTML. Hydration does not guess handler placement from approximately similar
markup. [React hydration documentation](https://react.dev/reference/react-dom/client/hydrateRoot)
provides a useful matching and identifier precedent.

Serialization must account for the element's parsing context. Initial newlines
in `pre` and `textarea`, raw-text elements, and marker placement must preserve
the intended tree; a comment-shaped marker inside `textarea` becomes text.
The SSR format must reject trees it cannot represent faithfully, with a source
diagnostic, rather than relying on hydration to repair their meaning. See
[HTML parsing and serialization](https://html.spec.whatwg.org/multipage/parsing.html#serialising-html-fragments).

### 12.4 Mismatch and interaction before activation

A mismatch leaves the affected root unactivated and emits a structured diagnostic
with the failing boundary. The default preserves its static HTML. An explicitly
configured recovery may dispose partially acquired resources and remount that
root from validated initialization data. Sibling islands remain independent.
Stale HTML/new modules, malformed payloads, duplicate IDs, and missing chunks must
produce defined errors rather than partial handler attachment.

Before the first controlled value write, hydration must inspect live form values
and selection and reconcile edits made after HTML arrival. Composition state must
come from an early event tracker; controls provide no general synchronous getter
for it. Without that tracker, a focused editable control is conservatively treated
as possibly composing until a reliable noncomposing input, composition end, or
blur permits replacement. Delayed islands must follow the same rule.
The forms adapter delivers a hydration-adoption input for changed drafts; those
changes must pass through the same draft/validation rules as ordinary editing.
Applications must select an explicit replacement policy to discard user edits.

There is no default replay of clicks or submissions made before activation.
Ordinary links and native forms continue to work when valid HTML is present.
Controls that require client logic may be rendered disabled until activation.
A future event-replay extension must define default-action timing, ordering, and
write duplication separately.

### 12.5 Islands

Each island has a distinct root, payload, lifetime, and activation strategy.
Supported strategies may include eager, visibility-triggered, idle, and explicit
host activation. Noninteractive page regions require no component runtime.
Shared state across islands must use an explicit coordinator/channel; islands
must not silently share an in-memory component tree. Failure or disposal of one
island must not invalidate unrelated roots.

## 13. Workers and optional WebAssembly

Workers run explicitly selected computation entry points. Main-thread interaction
remains local unless the application deliberately invokes a worker effect. A
worker message includes protocol version, session/owner/operation identifiers,
and an encoded request or outcome. Message decoding and obsolete-result checks
apply in both directions.

The transport may use structured clone for supported data or an explicit binary
codec. Functions and unsupported host objects must be rejected before sending.
Transferred buffers require explicit ownership transfer; sender APIs must prevent
use of detached storage. See [HTML structured data](https://html.spec.whatwg.org/multipage/structured-data.html).

Worker concurrency, pending capacity, startup errors, crashes, and restart policy
must be explicit. Restart creates a fresh worker session. Old replies cannot
complete tasks in that session. Retrying interrupted work requires application
authorization through the selected task policy, especially for remote mutations.

Cancellation messages cannot interrupt a worker stuck in synchronous computation.
Long computations must cooperate by yielding/checking cancellation or use a
dedicated worker that can be terminated. Termination cannot promise application
cleanup. These execution constraints follow the [HTML worker model](https://html.spec.whatwg.org/multipage/workers.html).

The WASM target must name its toolchain, Lean runtime subset, memory/word width,
host ABI, initialization, error mapping, and supported foreign operations. It may
reuse the native C path through an explicitly pinned toolchain. JavaScript/WASM
numeric and string conversions must be tested; WASM32 word-sized values cannot
silently stand in for browser ABI 64-bit values.

Threaded WASM may require cross-origin isolation; that requirement belongs to
the threaded deployment profile. It must not be imposed on the default JavaScript
application or on every unthreaded WASM module. Shipping a Lean compiler in a
worker is a separately sized and tested feature.

## 14. Security defaults and operational behavior

Text rendering must use text-node semantics. Attribute and property setters must
honor their types, and URL-bearing interfaces must reject executable schemes
unless an explicit trusted escape is selected. Raw HTML is a distinct API requiring
a configured sanitizer or deliberately trusted input. It must not be reachable
through ordinary text interpolation.

The JavaScript preset must work with external modules and listener APIs under
an enforced CSP that disallows inline script and dynamic string compilation.
Generated code must not use `eval`, `Function`, string timers, or inline handler
attributes. Raw-HTML support must integrate with an application-supplied Trusted
Types policy when required; the framework must not install a permissive default
policy. WASM has a separate CSP profile because compilation allowances differ.
See [CSP Level 3](https://www.w3.org/TR/CSP3/#directive-script-src) and
[Trusted Types](https://www.w3.org/TR/trusted-types/).

Hydration data must be data, never executable JavaScript. An external JSON response
with appropriate content type is supported. Inline JSON must use script-safe
serialization, including escaping `<` as `\u003C` so `</script>` cannot terminate
its data element. JSON string escaping alone is insufficient because HTML parsing
happens first. See [HTML script content restrictions](https://html.spec.whatwg.org/multipage/scripting.html#restrictions-for-contents-of-script-elements).

Server presets must keep private configuration outside public assets, validate
requests, require application authorization, and expose explicit cookie/CORS/CSRF
configuration. Cookie-authenticated state-changing requests need an application
selected same-origin/CSRF defense. Client types and checked Lean theorems do not
replace these runtime checks. The framework must not log request secrets or
complete model values by default.

Errors exposed to clients must omit private stack details. Development tools may
show mapped Lean stacks locally; production diagnostics use stable error IDs and
redacted context. Cache rules must distinguish public assets from personalized
HTML/data. Framework defaults must not publicly cache authenticated responses.

## 15. Checked properties and assurance reporting

Application-specific theorems are optional. Framework releases must identify the
properties they claim and the exact declarations that establish them. For an
invariant `I`, the basic obligation is initialization plus preservation under
every modeled accepted input:

```text
I(initialState)
∀ state input, I(state) → Accepted(state, input) → I(step(state, input))
```

The input model must include props, outcomes, hydration adoption, restoration,
and external callbacks where present. Proving only button-message transitions
is insufficient for a claim about all application transitions. The composed
application model includes child state and lifetime tables.

Priority theorem families are transition/invariant combinators, obsolete-result
exclusion, disposal idempotence, codec round trips, route construction/parsing,
and view-lowering/patch correspondence. Safety properties do not establish
eventual network success, fairness, bounded memory, or acceptable latency.

The exact Bazel assurance policy must expand alongside declarations and named
theorems. It must enumerate permitted axioms and exact expected uses of `unsafe`,
`partial`, opaque declarations, external implementations, and native targets.
The policy must not be weakened to make new code pass. Public theorem types must
be checked so a changed statement cannot silently satisfy an old expectation.
Substantial theorem families belong in corresponding theorem files/packages.

Covered module prefixes must follow actual import names, including source-relative
modules such as `IR.Model` outside the `Web` module prefix. Namespace membership
does not replace module coverage. The exact checker must continue to reject
uncovered imported modules.

An assurance output must list checked theorem names/types, transitive axioms,
runtime-sensitive definitions, foreign boundaries, target/compiler/runtime
versions, and the selected compatibility profile. The existing
`//:assurance_manifest` output remains an input to release assembly; a build
report may add browser/backend information without pretending that the native
assurance tool inspects generated JavaScript or the DOM.

Lean permits execution behavior that deserves separate attention, including
`partial`, `unsafe`, and panicking operations. Checked termination alone does not
establish responsive execution. See [Lean definition modifiers](https://lean-lang.org/doc/reference/latest/Definitions/Modifiers/)
and [Lean validation guidance](https://lean-lang.org/doc/reference/latest/ValidatingProofs/).

Until separately established, execution claims rely on the Lean compiler,
JavaScript emitter, runtime primitives, DOM adapter, foreign libraries, and
browser. Differential tests and browser tests supplement checked Lean theorems;
they do not convert a model theorem into a theorem about the whole execution path.

## 16. Repository, development workflow, and compatibility

### 16.1 Package organization

Public Lean APIs use namespace `Web` or its children and are exposed through
`lean/Web/Web.lean` and `//:lean_web`. Coherent families must receive their own
source directories and BUILD targets. A suggested allocation is:

| Directory | Responsibility | Namespace |
| --- | --- | --- |
| `lean/Web/Core/` | Transition interfaces, component descriptions, effect signatures | `Web.Core` or `Web` |
| `lean/Web/Html/` | Pure view values and typed browser-facing descriptions | `Web.Html` |
| `lean/Web/IR/` | View IR, lowering, reference interpretation | `Web.IR` |
| `lean/Web/Runtime/` | Scheduler and ownership model | `Web.Runtime` |
| `lean/Web/Browser/` | Browser bindings and interpreter interfaces | `Web.Browser` |
| `lean/Web/Codec/`, `lean/Web/Route/` | Serialization/validation and routing | `Web.Codec`, `Web.Route` |
| `lean/Web/Server/` | Rendering and server interfaces | `Web.Server` |
| `lean/Web/Syntax/` | Elaborators and generated declaration support | `Web.Syntax` |
| `lean/Web/Compiler/` | Pinned Lean adapter and JavaScript emission | `Web.Compiler` |
| `runtime/` | JavaScript implementation and browser adapters | Versioned runtime modules |
| `examples/`, `integration/` | Executable examples and standalone consumers | Application-specific |

This allocation does not require creating empty packages. Add dependencies when
used. Portable public interfaces may be exported by `Web`; target-specific
implementations are selected by the executable build graph and must not make a
browser entry depend on a native server interpreter.

The baseline Lean source root is `lean/Web`, so import names and namespaces must
be distinguished: `lean/Web/IR/Model.lean` has source-relative module name
`IR.Model`, while its declarations can use `Web.IR`. A package aggregate at
`lean/Web/IR/IR.lean` is module `IR.IR`. The public `Web` module reexports intended
APIs. Do not assume a physical directory implies an import named `Web.IR`.
Changing this convention requires a deliberate source-root migration in both
Bazel and Lake; it is not required by this specification.

Each source directory must own an explicit `srcs` list and dependency edges in
its BUILD file. Parents depend on child library targets, not child source files.
Use neighboring `Test`/`Theorems` files or their corresponding subdirectories as
the repository conventions require. All generated sources and assets must be
declared Bazel outputs.

### 16.2 Toolchain and dependency management

The baseline pins `rules_lean` at `945812c9b672f4eda9ac9ea87c2129d7a6842ce6` and
Bazel's Lean at `24bef91f9a20a45f074729e869461d374687de1c`; `lean-toolchain`
requests Lean release 4.31.0. The effective Lake/Lean executable's version and
revision must be checked: an executable launched without toolchain selection may
ignore that file. The requested release and Bazel revision must not be assumed
identical. Backend output is authoritative only for the exact Bazel compiler
revision it supports. Lake compatibility must be tested; successful editor
elaboration alone does not establish backend compatibility.

Lean, JavaScript, browser automation, asset tools, and WASM toolchains must have
pinned versions and integrity metadata. Build actions must not install packages
from mutable tags or fetch undeclared network inputs. Third-party libraries enter
through explicit dependency edges and applicable license review.

Normal Bazel builds use strict lockfiles. An intentional dependency change must
refresh each affected workspace with `--lockfile_mode=update`, retain the changed
lockfile, and rerun with strict mode. Dependency changes must include the
standalone consumer when its resolution is affected.

Lake library and test roots must match the authoritative Lean graph closely
enough for editor use and `lake build`. An optional convenience command may
invoke Bazel; it must not maintain a second independent asset/backend pipeline.

### 16.3 Development tools

A development command must coordinate incremental compilation, assets, a preview
server, mapped diagnostics, and browser reload. Full-stack mode also manages the
compiled application server. Production deployment must not require this process.

Browser stack traces and generated-code failures should map to Lean definitions
and source spans. The inspector should show message order, component identities,
state changes through selected projections, task ownership, and invalidated view
regions. Source-position metadata must not be used as runtime component identity.

The default reload strategy is a fresh mount. State-preserving reload is allowed
only when a versioned decoder establishes schema compatibility or an explicit
migration succeeds and preserves any required invariant. It disposes old
resources and starts a fresh session. Incompatible state resets visibly; it is
never cast into a changed dependent type.

Build caching must distinguish unrelated modules, view changes, and theorem
dependencies. The source graph should let a label edit avoid rebuilding unrelated
theorem modules. An optional development preview may use the last successfully
checked artifact while showing pending errors. Release assembly must require
all declared checks to pass and must not publish incomplete Lean proofs.

### 16.4 Extension and release policy

Effect interpreters, bindings, widgets, and asset integrations should be ordinary
packages using published APIs. Extensions must declare supported Lean/runtime
versions and targets. A capability provider cannot override core lifetime rules.

Before a stable release, the project must publish a compatibility table for Lean,
runtime ABI, view IR, hydration protocol, generated bindings, and server/wire
schemas. Breaking public APIs or serialized formats require an explicit version
change and migration/reset behavior. Internal compiler adapters may change with
the pinned toolchain, but generated artifacts must detect incompatible runtimes.

## 17. Implementation milestones and acceptance

### 17.1 Sequence and completion criteria

| Milestone | Deliverable | Required completion criteria |
| --- | --- | --- |
| M0: semantic foundation | Core state/plan/component model, reference views, scheduler model, package roots | Pure tests cover props, identity, ordering, disposal, and obsolete results; named core theorems enter the exact policy; public downstream import passes. |
| M1: browser execution | Pinned JS backend, primitives, minimal DOM adapter, static SPA output | Counter and keyed editable list execute from a file host with local transitions; compiler compatibility cases and unsupported-dependency failures pass; no compiler payload is required. |
| M2: complete browser model | Typed slots/outputs, tasks/subscriptions, forms, routes, codecs, FFI, `html!` | Out-of-order search, remount/disposal, IME/focus, foreign widget, host mounting, static direct navigation, and enforced CSP scenarios pass. |
| M3: compiled rendering and tools | View lowering, incremental patches, dynamic fallback, source maps, inspector, development command | Reference/optimized results agree; helper extraction preserves behavior; browser identity tests pass; measured release budgets pass. M1/M2 may use the reference path. |
| M4: native full stack | Native server adapter, static generation, SSR, hydration, islands | Shared page/API example passes native/browser route and codec checks, authorization/validation tests, hydration mismatch/adoption tests, and independent-island lifecycle tests. |
| M5: computation targets | Worker protocol and optional WASM backend/profile | Cross-target values, transfer ownership, worker restart, cancellation, width conversions, and selected isolation/CSP profiles pass. |
| M6: Node hosting | JS server modules and Node effect/HTTP adapter | Full-stack behavior suite passes on Node; unsupported native dependencies fail the build; shared frontend semantics remain identical. |

M0–M3 define the first complete browser-framework release. Native SSR, workers,
WASM, and Node are separately announced features. The sequence is a dependency
plan, not permission to omit specified behavior while claiming a completed
milestone. The exact choice of bundler and WASM toolchain is an implementation
selection: it must meet the declared artifact, reproducibility, ABI, and browser
requirements before the corresponding milestone completes.

### 17.2 Conformance scenarios

| ID | Scenario | Required result | Sections |
| --- | --- | --- | --- |
| C01 | Counter initialized at zero; increment/decrement; lower limit through props | Count remains within the limit, including after props adjustment; click needs no server request. | 3, 5, 15 |
| C02 | Pure numeric/text corpus on native and JS targets | Exact supported results for negative division, zero divisors, overflow, values around `2^32`, `2^53`, `2^64`, large integers, Unicode, invalid conversions, panic/default diagnostics, and compile-time/runtime platform-width choices. | 4 |
| C03 | Aliased arrays, nested values, captured globals, deep self/mutual tail calls | Updating one value leaves retained aliases unchanged; tail calls do not grow the JS stack per iteration. | 4 |
| C04 | Missing native/browser primitive and server dependency reached through closure/initializer | Build fails with entry point and dependency path; no runtime placeholder is emitted. | 3, 4 |
| C05 | Child props updates, output sequence, nested dispatch during DOM/foreign callbacks | Declared transaction order is preserved and reducers never reenter. | 5, 6 |
| C06 | Keyed list reorder, duplicate keys, removal and remount under the same key | Retained identities survive reorder; duplicates fail; old-generation callbacks cannot reach replacement state. | 5, 8 |
| C07 | Search requests resolve in reverse order, after cancellation, and during cleanup | Only the active revision is accepted; terminal outcome occurs at most once; cleanup completes despite callback/exception. | 6, 7 |
| C08 | Repeated subscription configuration and replacement; timer/debounce tests | One live registration per identity; obsolete callbacks ignored; virtual-time results deterministic. | 7 |
| C09 | Optimized/static/dynamic view paths; helper extraction; changed handler captures | Same abstract tree and routed behavior; no stale region or event closure. | 8 |
| C10 | Focused keyed inputs, emoji/combining text, selection direction, real IME, numeric drafts, cancelled/completed reset, validated submission, autofill, undo, and movement fallback | Drafts and selection follow the control's declared policy; each edit is delivered once; reset observes resulting values; unrelated renders preserve active editing; fallback defers editable-list order changes during composition. | 4, 8, 11 |
| C11 | Custom-element move with and without a move callback, ineligible movement, shadow-root events, foreign mount failure and host disposal | Explicit ownership and lifecycle behavior; all acquired resources released; stale handles rejected. | 6, 8, 10 |
| C12 | Trusted user interaction, prevented default, passive listener, consumed/expired activation | Synchronous policy works when browser permits; denial maps to a typed outcome; no synthetic-event assumption. | 6 |
| C13 | Route round trips, malformed/repeated query data, dot/encoded-dot segments, modified link clicks, deep static URL | Canonical parsing matches all targets; literal dynamic dot segments are rejected; native navigation preserved where specified; host fallback excludes assets/APIs. | 11 |
| C14 | Oversized/malformed wire data, refined invalid value, large integer serialization | Bounded decode failure or validated value; no unchecked refined state or precision loss. | 11, 14 |
| C15 | Native SSR page and explicit save endpoint | Local editing stays local; save validates/authorizes on the server; browser plans do not run during SSR. | 3, 11, 12 |
| C16 | Stale assets, wrong schema, table normalization, leading newlines, raw-text/textarea markers, missing chunk, foreign fallback, pre-hydration input, delayed island activated during real composition | Unrepresentable trees fail serialization; defined mismatch behavior; no guessed handlers; exposed drafts adopted before controlled writes/tasks; foreign mount respects its boundary. | 10, 12 |
| C17 | Escaped text/raw HTML boundary, closing-script payload, strict CSP/Trusted Types | No unintended script execution; configured security profiles work; private artifacts stay outside public output. | 12, 14 |
| C18 | Worker overload, clone failure, detached buffer, cancellation and restart | Bounded work, explicit errors, sender ownership enforcement, and rejection of old-session results. | 13 |
| C19 | Fresh reload, compatible migration, incompatible dependent state, replay | Valid state installation or visible reset; disposal succeeds; replay makes no external writes. | 7, 16 |
| C20 | Static, native, and Node deployment smoke tests; independent islands | Produced artifacts run without the development compiler; supported targets obey the same public semantics. | 3, 12, 17 |
| C21 | Pure preparation failure, partial DOM failure, throwing cleanup, queue overflow, and budgeted yielding | Defined cleanup/failure behavior, no effects from rejected preparation, FIFO preservation across yields, and independent sibling roots remain usable. | 6, 7 |
| C22 | Sequential task submissions, bounded concurrency and pending overflow, retry exhaustion, cancellation during a retry delay, and cancellation-message ordering | Submission order and configured limits hold; overflow is explicit; only selected failures retry within the attempt limit; cancellation stops further attempts; notifications follow commit order and occur at most once. Virtual time determines all delays. | 6, 7 |

The counter fixture must include a checked Lean proof for fixed-limit preservation
and a separate props-transition proof if that invariant is claimed. Race fixtures
must include both owner and operation generations. They cannot pass solely by
observing that `AbortController` was called.

One runnable application must combine keyed editable rows, independent child
state and outputs, asynchronous search, validation drafts, and a foreign widget.
Its scenarios must interleave editing and reordering with reversed task outcomes,
props changes, child removal, and widget disposal. Separate unit fixtures cannot
replace this integration check for interactions among the public interfaces.

Browser tests must pin Chromium, Firefox, and WebKit engine versions in the test
toolchain and publish the selected OS/browser matrix. Synthetic composition
events supplement, but do not replace, real IME checks on named operating systems.
Keyboard-only and assistive-technology checks must cover shipped reusable
controls. Unsupported features need explicit diagnostics or declared fallbacks.

### 17.3 Performance requirements

The M3 browser release must measure a counter, a 1,000-row keyed editable list,
a debounced search form, and a foreign widget. M4 adds an SSR page with multiple
islands to the measurement suite.
Measurements include transferred compressed bytes, startup-to-interactive time,
input-to-paint latency, peak/retained memory, DOM mutation counts, rebuild time,
and integration steps. Every result must identify device/CPU, OS, engine,
compression, network conditions, warm/cold state, repetitions, and dispersion.

Initial browser-release budgets are engineering targets, not measurements:

- Counter application plus required runtime: at most 100 KiB gzip of executable
  JavaScript, excluding source maps and optional developer tools.
- Counter startup: median at most 1 second after HTML arrival under a 10 Mbit/s,
  100 ms round-trip network profile on the designated release device.
- Local text editing and single-row changes: p95 input-to-next-paint at most
  100 ms over at least 100 interactions on that device.
- Scope resource counts return to baseline after 1,000 mount/dispose cycles.
  Retained heap must show no continuing growth trend after warmup and collection;
  noisy heap measurements alone cannot replace owned-resource counts.
- A single-row edit must not replace unaffected keyed DOM nodes. It may recompute
  a larger pure region when dependency precision is unavailable.

M3 must designate and retain a reproducible modest-device configuration; a desktop
CPU throttle alone must not be described as a physical low-end-device result.
If these budgets prove unsuitable, revise the specification explicitly with
measurements and rationale before changing release criteria. JS/WASM allocation
must follow representative workloads, not a rendering benchmark alone.

### 17.4 Repository validation

Each implementation checkpoint must run the checks appropriate to its changes:

```sh
bazel build //...
bazel test //...
lake build
```

The standalone consumer must also pass `bazel test //...` from
`integration/downstream`. Browser, server, and worker integration modules added
by milestones must each pass their own authoritative Bazel tests. New dependency
resolution must be validated with strict lockfiles after an intentional refresh.

Documentation-only changes require link/reference checks and diff review; they
do not establish any milestone implementation. Implementation checkpoints must
be committed with their passing checks and any remaining explicit limitations.
