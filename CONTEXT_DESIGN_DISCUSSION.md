====

Consider the question of designing the ideal framework for Web development in Lean 4: imagine the goal is to write web frontend code in Lean, not just serve a static built dist over http; consider related historical works such as Elm, both for their design successes and failures leading to learnings; consider the existing Lean-adjacent projects that might inform build and runtime architecture, such as WASM or even any JS projects; consider whether Lean's meta-programming capabilities ought to be leveraged such as in creating a React-like DSL; and, after extending consideration to any additional prior works you judge to be informative for this design, and taking the whole collection to be reference points but not requirements that constrain the design, which should be ideal in light of all things considered, give your proposed best design for the Lean Web development framework.

====

## Recommendation

I would build a **Lean-native, JavaScript-first frontend framework with pure state transitions, scoped components, an extensible effect system, and a compiled incremental renderer**. Lean’s metaprogramming should make that architecture convenient to write, while leaving its ordinary Lean definitions available for inspection, testing, and proof.

The application’s event handling, state transitions, validation, and rendering logic would execute in the browser. Running Lean’s elaborator or theorem prover in the browser would be an optional application feature—not a prerequisite for displaying a button.

The essential distinction is between the framework’s **semantic model** and its **execution strategy**:

> Developers should reason about an explicit state machine and a pure view. The framework should compile those descriptions into efficient browser operations without introducing a second, incompatible programming model.

This is neither “Elm implemented in Lean” nor “React with stronger types.” It borrows selectively from both, but Lean changes what the framework can expose, generate, and verify.

## 1. What the precedents actually teach

### Elm: retain the reasoning model, reconsider the boundaries

Elm’s central success is the separation of model, view, and update. It makes state changes explicit and gives application behavior a small, understandable structure. That is particularly valuable in Lean: the transition function is simultaneously executable application logic and an object about which one can state mathematical properties. ([Elm Guide][1])

I would not interpret Elm’s history as a simple success-or-failure verdict. Its design choices create different advantages and costs for different applications. Its documented JavaScript integration mechanisms—flags, ports, and custom elements—provide controlled boundaries, but are narrower than a general typed foreign-function interface. Its architecture guidance also deliberately discourages importing a React-style component decomposition into every application. ([Elm Guide][2])

For Lean, I would retain the functional discipline but reject two possible restrictions: requiring substantial message-plumbing merely to package a reusable stateful control, and requiring every browser-library integration to pass through a relatively coarse messaging boundary.

There should still be ordinary pure view functions. A paragraph does not need a component lifecycle. But an editor, combobox, media player, or independently loading panel often does.

### React, Halogen, and reactive compilers: separate the useful ideas

React’s component model is useful, but its hook-order rules and state identity conventions are not necessary consequences of component programming. React explicitly associates state with position, component type, and keys; its ordinary hooks impose restrictions on where calls occur. Lean should make identity and state ownership explicit rather than reproduce an order-sensitive hook protocol. ([React][3])

PureScript Halogen supplies another useful reference: typed child slots, inputs, outputs, queries, and lifecycle behavior. I would adopt much of that semantic clarity without requiring developers to handwrite all the machinery for routine components. ([PureScript Halogen][4])

Svelte and Solid suggest that efficient updates need not mean repeatedly constructing and comparing an entire virtual tree. But dependency tracking deserves caution: Svelte’s explanation of its move toward runes shows how earlier compile-time dependency analysis could fail after an apparently harmless extraction into a helper function. The lesson is not simply “use signals”; it is **never sacrifice semantic correctness for optimistic dependency inference**. ([Svelte][5])

### Existing Lean projects establish several different possibilities

These projects should not be conflated:

| Project                                              | Relevant contribution                                                                                                              | What it does not, by itself, establish                                                                                                |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| **ProofWidgets4**                                    | Lean-side HTML-like syntax, typed component descriptions, and interaction with JavaScript/React widgets.                           | That arbitrary application logic authored in Lean runs independently in the browser. ([GitHub][6])                                    |
| **Verso**                                            | A substantial example of Lean-based extensible authoring syntax and elaboration.                                                   | A general client-side application runtime. ([GitHub][7])                                                                              |
| **Historical `lean.js` and `lean4-wasm-in-browser`** | Emscripten/browser execution paths; the latter runs Lean 4 in a browser worker.                                                    | That every frontend should ship a compiler, proof environment, or the same runtime payload. ([GitHub][8])                             |
| **Lean4web**                                         | Browser access to Lean through an editor and server architecture.                                                                  | The same deployment model as a self-contained Lean-authored frontend. ([GitHub][9])                                                   |
| **Qed**                                              | A particularly direct precedent: Lean-IR-to-JavaScript compilation, JSX-like components, pure reducers, and incremental rendering. | Established production maturity or an end-to-end proof that emitted JavaScript preserves every relevant Lean behavior. ([GitHub][10]) |

Qed makes several parts of this proposal concrete rather than merely hypothetical. I would examine its implementation and theorem statements closely before deciding what to reuse. However, a framework written in Lean, together with native/JavaScript comparison tests, is not automatically a verified compiler-and-browser execution chain. That distinction should govern the proposed framework’s claims.

## 2. Compilation: JavaScript by default, WebAssembly where justified

The build architecture should look approximately like this:

```text
Lean application + optional view/component syntax
                    │
       elaboration, checking, view lowering
                    ▼
      Executable IR + view/source metadata
                    │
          ┌─────────┴──────────┐
          ▼                    ▼
     ES modules          Optional WASM modules
          │              or computation workers
          ▼
 Browser runtime + DOM adapter

Optional server build: shared views/contracts → SSR or static HTML
```

### Why JavaScript should be the default

For ordinary frontend work, the browser’s object model and surrounding library ecosystem are the dominant integration surfaces. I would optimize the default target for those surfaces: DOM operations, browser events, JavaScript libraries, dynamic imports, and conventional browser debugging.

This is an architectural judgment, **not a claim that JavaScript is universally faster than WebAssembly**. Emscripten explicitly supports interaction between compiled code and JavaScript; WASM can certainly participate in a DOM application. The question is which boundary should be paid on every ordinary UI operation. ([Emscripten][11])

WASM should remain first-class for substantial computation, existing native Lean libraries, and applications that intentionally host Lean itself. Workers should exchange typed data at deliberate boundaries, rather than forcing every keystroke through a worker round trip.

Crucially, the size of a browser-hosted Lean compiler is not a valid estimate of the minimum size of an ahead-of-time-compiled Lean application. The former includes capabilities the latter need not contain.

### This requires a real compiler backend

Lean’s documented compilation pipeline produces intermediate representations and ultimately C; its elaboration infrastructure also records information useful to tools. A serious JavaScript target should integrate with that pipeline, not translate surface syntax or recognize only programs written inside a special UI DSL. ([Lean][12])

I would use a version-pinned backend adapter at a suitable computational-IR boundary, before unnecessary target-specific assumptions become entrenched. Ideally, that integration point would become maintained upstream infrastructure. Until then, compatibility testing against supported Lean versions is an explicit project responsibility.

The backend’s semantic contract must cover exact `Nat` and `Int` arithmetic, fixed-width integers, a documented browser `USize` width, strings, closures, inductive values, tail calls, and runtime primitives. JavaScript representations may differ, but they must not silently change source-language meaning. Scala.js is instructive here: its interoperability and semantic documentation treat these boundaries as substantive language-engineering concerns. ([Scala.js][13])

Memory management also requires care. Lean’s reference-counting implementation enables destructive updates when ownership permits them. A JavaScript backend cannot simply discard that machinery and then mutate arrays that may still be shared. It needs persistent representations or a justified ownership/copy-on-write strategy. ([Lean][14])

Unsupported reachable native functions must cause a build error with a dependency path—not become runtime stubs.

### Ship applications, not development environments

The browser should receive reachable executable code and the runtime support it actually needs. Lean erases proofs and types during execution-oriented compilation; the application should not ship `.olean` files, the elaborator, or a proof search engine merely because proofs were checked during its build. Computational dependencies, of course, can still be substantial. ([Lean][15])

Build-time metaprogramming, browser code, worker code, and server code should have distinct dependency boundaries. A server-only implementation or secret-bearing module accidentally reachable from a client entry point should be rejected.

## 3. Programming model: pure transitions with scoped ownership

At the semantic core, I would expose something like:

```lean
init   : Model
update : Model → Msg → Model × Plan Caps Msg
view   : Model → Html Msg
```

These are schematic API types. `Plan` describes effects to perform; `Caps` identifies the capabilities available to those effects.

The framework should then provide components with explicit props, owned state, messages, typed outputs, and lifecycle scopes. Component syntax may generate those definitions, but the definitions—not the syntax—are the stable foundation.

### Local state without a mandatory global message hierarchy

A parent should be able to instantiate a text editor and receive a typed “document committed” output without incorporating every selection movement and composition event into its own message type.

Conversely, state involved in a shared invariant should have a shared owner. Two fields that must change atomically belong in one transition domain, even when rendered by different components.

Private state must not mean semantically invisible state. The complete application model includes the runtime-managed tree of component states; encapsulation determines who can access that state, not whether it exists in the specification.

### Identity and lifecycle are part of the semantics

Stateful collections need explicit stable keys. Duplicate keys should be diagnosed, and array indices should not be silently substituted for semantic identity.

An event or asynchronous completion should target a component instance **and its generation**, not merely a reusable textual key. Otherwise, a response belonging to a destroyed component can accidentally reach a newly mounted component with the same key.

Props changes also need defined transition behavior. They should not sometimes update a component and sometimes act only as initializers, depending on undocumented conventions.

The runtime should provide a clear ordering contract: transitions are atomic, reentrant notifications are queued, and effects are not executed merely because a view was evaluated. Rendering optimizations may coalesce work only where that contract permits.

### Effects should be open and lifetime-aware

I would use an extensible typed effect interface: libraries can define operations and provide browser, server, and test interpreters without modifying the framework’s core.

The usual developer-facing abstraction can be a typed task with ordinary Lean `do` notation. The important property is that effects remain distinguishable from pure transitions and have explicit results, failures, ownership, and cancellation policies.

A component scope owns its listeners, timers, subscriptions, pending tasks, and foreign handles. Unmounting disposes that scope.

For asynchronous search, for example, the standard abstraction should implement cancellation **and** generation checking. Aborting the old request is useful, but the reducer must still reject an obsolete completion. Browser cancellation support is a mechanism, not the application’s entire race-prevention argument. ([MDN Web Docs][16])

The framework should also expose explicit policies such as latest-result-wins, sequential execution, debouncing, and bounded concurrency. These should not have to be reconstructed in each application.

One browser-specific qualification matters: some operations depend on user activation. Event adapters must support synchronous browser policy—such as cancelling a default action—and gesture-dependent operations without indiscriminately moving everything behind an asynchronous queue. ([MDN Web Docs][17])

## 4. Metaprogramming: yes to a DSL, no to a second hidden language

I would absolutely use Lean’s syntax and elaboration facilities. Lean already supports extensible notation, macros, and type-directed elaboration; those are appropriate tools for removing repetitive UI code. ([Lean][18])

But the DSL should satisfy three conditions: embedded expressions are ordinary Lean; generated definitions remain inspectable; and developers can bypass the sugar without changing frameworks.

A small example illustrates the intended relationship. Here, `html!` and `Html` are **proposed framework APIs**, while the transition function is ordinary Lean:

```lean
inductive Action where
  | increment
  | decrement

def step (limit count : Nat) : Action → Nat
  | .increment => if count < limit then count + 1 else count
  | .decrement => count - 1

def view (limit count : Nat) : Html Action := html!
  <div>
    <button type="button"
            onClick={.decrement}>−</button>
    <output>{count}</output>
    <button type="button"
            disabled={decide (count ≥ limit)}
            onClick={.increment}>+</button>
  </div>
```

The useful behavioral statement is:

$$
\forall\,\ell,c,a,\quad
c\leq\ell \;\Longrightarrow\; \operatorname{step}(\ell,c,a)\leq\ell.
$$

Together with initialization at zero, this establishes the upper-bound invariant for a fixed limit. Disabling the button improves the interface, but the transition itself enforces the property. A limit that can change requires a corresponding props transition—for example, clamping the count.

This illustrates the desired hierarchy: use an appropriate type first, write clear executable logic second, and prove additional properties where valuable.

### What syntax should generate

A `component` declaration could generate named `State`, `Msg`, `update`, and output definitions. Named actions are preferable to identities derived from source position. An `invariant` declaration could generate proof obligations against those definitions and use ordinary tactics for straightforward cases.

HTML elaboration should check attribute and event types, preserve source locations, and support editor completion. It should distinguish DOM properties from attributes rather than treating everything as a string.

The same facilities can generate codecs, route constructors, and repetitive foreign bindings. They should not pretend that arbitrary propositions can automatically become executable validators: a refinement needs a suitable decision procedure or a supplied validator with a correctness argument.

CSS should remain compatible with the existing web. Typed classes or scoped styles can be optional conveniences; a large compulsory CSS proof language would solve the wrong problem.

## 5. Rendering: compiled increments with a simple reference meaning

I would not make a general virtual DOM the mandatory execution strategy. Instead, the view compiler should produce a small intermediate representation containing static templates, dynamic text and properties, conditional branches, keyed collections, component boundaries, and explicitly foreign-owned subtrees.

That representation should have a straightforward pure interpretation. Its optimized implementation can create static nodes once and update selected bindings.

This follows the useful direction demonstrated by compiled and fine-grained systems, without requiring application state to become an unrestricted network of mutable signals. ([SolidJS Documentation][19])

### Dependency precision must be conservative

The framework cannot promise perfect dependency inference over arbitrary Lean functions.

My rule would be: use precise dependencies when justified, permit explicit selectors when useful, and conservatively recompute a larger region when analysis is uncertain. Extracting a helper function must never make the UI stale.

Internal caches or signals are implementation details. They must not create another writable source of application truth.

Ordinary dynamically constructed `Html` should remain supported through a less specialized path. Otherwise, the framework would quietly replace “write frontend code in Lean” with “write only the Lean fragments our template compiler understands.”

### Correct HTML is not enough

A useful renderer theorem states that incremental updates produce the tree prescribed by the reference semantics. But that does not settle all browser behavior.

Focus, selection, input composition, DOM identity, custom-element lifetimes, listener disposal, and event targeting require additional laws and browser-level tests. A renderer that produces identical markup while repeatedly destroying an input element is not correct for practical purposes.

These concerns should influence the model from the beginning, rather than be treated as miscellaneous bugs after tree reconciliation is “proved correct.”

## 6. Interoperability must be an ordinary supported path

A Lean frontend framework that cannot comfortably use a browser API, npm package, editor, charting library, or Web Component will make users pay for ecosystem gaps.

I would provide typed high-level wrappers, a lower-level foreign-function interface for library authors, and an explicitly unchecked boundary for cases that cannot yet be described safely. These are different assurance levels, not different application architectures.

Scala.js’s separation between ordinary language values and JavaScript interoperability types is a useful reference. The Lean framework should likewise make conversion and representation boundaries explicit. ([Scala.js][13])

WebIDL and TypeScript declarations can help generate bindings, but declarations are not proofs that foreign implementations behave correctly. Wrappers must handle nullable values, exceptions, callbacks, promise rejection, numeric conversions, and resource disposal.

Opaque browser handles should live in owned resource scopes. There is no reason to serialize every in-process interaction through JSON; serialization belongs at actual transport or persistence boundaries.

Interoperability should work in both directions. A Lean application can host a React editor, and an existing JavaScript application can mount a Lean component. In either case, subtree ownership must be explicit: two renderers must not independently mutate the same descendants.

Capability annotations are also not a security sandbox against hostile JavaScript. They are useful code-level contracts whose trust assumptions must remain visible.

## 7. Verification: substantial benefits, precisely bounded claims

The framework should support ordinary typed development without requiring application-specific proofs. Stronger assurance should be available incrementally.

The most valuable initial targets are business-state and protocol properties: a workflow cannot enter an illegal state; an obsolete result cannot replace current data; a submitted value satisfies validation; a selection refers to an existing item.

For a state invariant \(I\), the familiar argument is:

$$
I(s_0)
\quad\land\quad
\forall s,e,\ I(s)\Rightarrow I(\operatorname{step}(s,e))
$$

which yields preservation along finite executions. The important engineering work is ensuring that the modeled inputs include props changes, effect completions, restored state, and other real entry points—not only button messages.

### Boundary validation is part of the argument

External data must be decoded and checked before receiving a refined type. A foreign cast from JSON into a dependent record does not establish its invariant.

Forms particularly need a separation between **editing drafts**, **validated domain values**, and **wire representations**. An empty numeric field or an unfinished composition sequence can be a legitimate editing state without being a valid domain value. A good framework derives connections between those representations rather than insisting they are identical.

Similarly, safety and liveness are different. One can establish that stale responses are never accepted without establishing that the network eventually returns a response.

### Lean checking does not mean “the application cannot crash”

Lean permits `partial` and `unsafe` definitions. More subtly, its reference manual documents operations whose logical interpretation supplies an inhabited default while runtime evaluation can panic—for example, unchecked array indexing. Thus even apparently total pure code is not a blanket runtime no-crash guarantee. ([Lean][20])

Termination also does not imply acceptable latency, bounded memory, or immunity to resource exhaustion.

The build should therefore produce an **assurance manifest**: which properties were checked, which axioms and executable assumptions they depend on, which foreign boundaries exist, and which compiler/runtime versions were used. Lean’s own proof-validation guidance emphasizes transitive axiom dependencies and the distinction between kernel checking and other trusted machinery. ([Lean][21])

The compiler backend, runtime primitives, DOM adapter, foreign code, and browser remain relevant to the execution claim. Writing a compiler in Lean does not itself prove that compiler correct.

I would prioritize proofs of transition combinators, codec laws, routing laws, and renderer transformations; maintain a simple reference interpreter; and use differential native/JavaScript/WASM testing plus real-browser testing. Compiler verification or translation validation can progressively reduce the trusted boundary. Until then, the framework should describe that boundary honestly.

## 8. Production architecture and development experience

### Optional full-stack integration, explicit distribution

Ur/Web demonstrates the value of coordinating types across client, server, and database boundaries. I would borrow the idea of shared typed contracts, but not require a monolithic deployment or obscure where communication occurs. A remote operation should remain visibly remote. ([Adam Chlipala][22])

A Lean frontend must work from static hosting when its functionality permits. It should not require an always-connected Lean server.

Server rendering and static generation should nevertheless be first-class options. Shared pure views make them natural, while an islands architecture allows static content to remain static and only interactive regions to load client code. Astro supplies a useful precedent for that deployment distinction. ([Astro Docs][23])

Hydration must be a defined protocol: deterministic identities, validated and versioned payloads, explicit initialization data, and no accidental execution of browser-only commands during server rendering. Time, randomness, locale, and fetched data need deliberate handling. Arbitrary closures and operating-system handles are not hydration data.

Typed routes should establish construction/parsing laws. They do not establish that a remote resource exists or that a user is authorized to access it.

### Native browser behavior is a product requirement

The standard library should include serious support for forms, focus, keyboard interaction, composition events, accessibility semantics, loading and error states, and ordinary links and navigation.

Types and diagnostics can prevent some mistakes. They should not be marketed as a complete accessibility proof.

Security defaults should include escaped text, an explicit raw-HTML boundary, and compatibility with restrictive content-security policies. Client-side proofs never replace server-side authorization or validation.

### Lake should coordinate the workflow

Lake already serves as Lean’s build and dependency tool. The framework should extend that workflow with browser assets and package integration rather than demand two disconnected build systems. ([Lean][24])

The result should feel like one project: pinned Lean and JavaScript dependencies, incremental builds, a development server, source-mapped browser exceptions, and editor diagnostics that point to Lean source.

Hot reload should preserve state only when the schema remains compatible or a checked migration exists. A changed dependent state type cannot safely inherit arbitrary old runtime values merely because a component name matches.

Developer tools should expose message traces, state transitions, effect ownership, and rendering invalidations. Effect replay should replay recorded outcomes—not accidentally repeat real purchases or network writes.

Proof work also needs sensible caching. Editing a label should not routinely re-run unrelated expensive proofs. Interactive previews can tolerate incomplete work while making its status clear; production checks enforce the project’s declared assurance policy.

Finally, extensibility is an architectural requirement. New browser APIs, effect interpreters, foreign bindings, and development tools should generally be implementable as ordinary packages. A small stable core and published compatibility policy are more valuable than requiring central approval for every integration.

## 9. What I would build first

The initial deliverable should be a complete vertical slice, not an impressive syntax demonstration.

I would first establish the semantic core, a straightforward reference renderer, the browser host interface, and a JavaScript backend with a demanding semantic test suite. C-to-WASM execution is useful as a bring-up route or comparison implementation, but it should not predetermine the public API.

The first substantial example should combine an editable keyed list, asynchronous search, preserved drafts, component disposal, and a foreign widget. That exercises identity, concurrency, ownership, interoperation, and actual browser behavior much better than a counter alone.

Only then would I prioritize sophisticated view compilation, broader server rendering, and increasingly ambitious verified optimizations.

Evaluation should include transferred code size, startup time, memory, input latency on modest devices, long-running sessions, build latency, and integration effort—not just a large-list rendering benchmark. My preference for JavaScript is an architectural starting judgment; the allocation of work between JavaScript and WASM should ultimately follow representative measurements.

## Final judgment

The best Lean web framework would make **ordinary application structure align with proof structure**, without making proofs compulsory or confusing a proved model with an automatically proved execution environment.

Its defining combination should be Elm-like explicit transitions, Halogen-like typed component boundaries, compiled incremental rendering, open browser interoperability, and Lean-native elaboration that generates inspectable code. JavaScript should be the default application target; WASM should be a deliberate computational and compatibility option; server rendering should be useful but optional.

Most importantly, Lean’s contribution should extend beyond stronger frontend types. It should let developers move smoothly from “this UI works in examples” to “this transition preserves the property that matters,” while keeping the resulting program recognizable, interoperable, and practical to ship.

[1]: https://guide.elm-lang.org/architecture/ "https://guide.elm-lang.org/architecture/"
[2]: https://guide.elm-lang.org/interop/ "https://guide.elm-lang.org/interop/"
[3]: https://react.dev/learn/preserving-and-resetting-state "https://react.dev/learn/preserving-and-resetting-state"
[4]: https://purescript-halogen.github.io/purescript-halogen/guide/05-Parent-Child-Components.html "https://purescript-halogen.github.io/purescript-halogen/guide/05-Parent-Child-Components.html"
[5]: https://svelte.dev/blog/runes "https://svelte.dev/blog/runes"
[6]: https://github.com/leanprover-community/ProofWidgets4 "https://github.com/leanprover-community/ProofWidgets4"
[7]: https://github.com/leanprover/verso "https://github.com/leanprover/verso"
[8]: https://github.com/leanprover/lean.js "https://github.com/leanprover/lean.js"
[9]: https://github.com/leanprover-community/lean4web "https://github.com/leanprover-community/lean4web"
[10]: https://github.com/JacobAsmuth/qed "https://github.com/JacobAsmuth/qed"
[11]: https://emscripten.org/docs/porting/connecting_cpp_and_javascript/Interacting-with-code.html "https://emscripten.org/docs/porting/connecting_cpp_and_javascript/Interacting-with-code.html"
[12]: https://lean-lang.org/doc/reference/latest/Elaboration-and-Compilation/ "https://lean-lang.org/doc/reference/latest/Elaboration-and-Compilation/"
[13]: https://www.scala-js.org/doc/interoperability/types.html "https://www.scala-js.org/doc/interoperability/types.html"
[14]: https://lean-lang.org/doc/reference/latest/Run-Time-Code/Reference-Counting/ "https://lean-lang.org/doc/reference/latest/Run-Time-Code/Reference-Counting/"
[15]: https://lean-lang.org/doc/reference/latest/Interacting-with-Lean/ "https://lean-lang.org/doc/reference/latest/Interacting-with-Lean/"
[16]: https://developer.mozilla.org/en-US/docs/Web/API/AbortController "https://developer.mozilla.org/en-US/docs/Web/API/AbortController"
[17]: https://developer.mozilla.org/en-US/docs/Web/Security/User_activation "https://developer.mozilla.org/en-US/docs/Web/Security/User_activation"
[18]: https://lean-lang.org/doc/reference/latest/Notations-and-Macros/ "https://lean-lang.org/doc/reference/latest/Notations-and-Macros/"
[19]: https://docs.solidjs.com/advanced-concepts/fine-grained-reactivity "https://docs.solidjs.com/advanced-concepts/fine-grained-reactivity"
[20]: https://lean-lang.org/doc/reference/latest/Definitions/Modifiers/ "https://lean-lang.org/doc/reference/latest/Definitions/Modifiers/"
[21]: https://lean-lang.org/doc/reference/latest/ValidatingProofs/ "https://lean-lang.org/doc/reference/latest/ValidatingProofs/"
[22]: https://adam.chlipala.net/papers/UrWebPOPL15/UrWebPOPL15.pdf "https://adam.chlipala.net/papers/UrWebPOPL15/UrWebPOPL15.pdf"
[23]: https://docs.astro.build/en/concepts/islands/ "https://docs.astro.build/en/concepts/islands/"
[24]: https://lean-lang.org/doc/reference/latest/Build-Tools-and-Distribution/Lake/ "https://lean-lang.org/doc/reference/latest/Build-Tools-and-Distribution/Lake/"

====

What would be the particular arrangement for build steps versus runtime considerations - e.g., would the Lean IR produce a static object at build time that would be wrapped in JS and served by a typical http server, or would there be a Lean server run directly whose endpoints serve various pages, closer to common nodejs runtime frameworks?

====

**I would build the browser application ahead of time, and make an application server optional. For an all-Lean full-stack application, I would favor a native, compiled Lean server alongside the compiled browser application.** A Node-hosted server would be an alternative deployment target, not a requirement.

Those are not competing architectures. They answer different questions:

* **Compilation:** What executable code is produced from the Lean source?
* **Deployment:** Which processes execute that code, and which requests do they handle?

The central clarification is that **statically served files can contain a fully interactive application**. What would distinguish this framework from “a Lean server serving a static dist” is that the frontend’s actual behavior—not merely the server or build configuration—would be authored in Lean.

## 1. The concrete compilation arrangement

I would organize an application into browser, shared, and server entry points, with separate dependency graphs. Conceptually:

```text
                    Lean source
       components, transitions, routes, contracts
                           │
              Elaborate and check at build time
                           │
              Executable intermediate code
                           │
           ┌───────────────┴────────────────┐
           │                                │
     Browser entry point              Server entry point
     + shared dependencies            + shared dependencies
           │                                │
      JavaScript backend              Native Lean backend
           │                                │
     JavaScript modules                 C → objects → link
     + browser adapter                      │
           │                         Server executable
           ▼                                ▼
   Executes in the browser         Executes on the server
```

The browser backend would be an addition to Lean’s compilation infrastructure. Lean’s documented native pipeline already translates its intermediate representation into C, then compiles that to native code. The framework would use that existing path for the native server. ([Lean][1])

An illustrative full-stack build would produce:

```text
build/
  public/
    assets/
      app.<hash>.mjs
      runtime.<hash>.mjs
      styles.<hash>.css

  server/
    app-server

  manifests/
    assets.json
    routes.json
```

The server executable and manifests would not be placed in the publicly served directory. A static-only build would instead include an HTML entry document and omit the server executable.

### Not a native object “wrapped in JavaScript”

For the default browser target, the compiler would emit **JavaScript functions implementing the Lean program**, together with runtime support and a browser adapter. It would not emit a native `.o` file and somehow make that browser-executable by wrapping it in JavaScript.

For example, a Lean definition such as:

```lean
update : Model → Msg → Model × Effects Msg
```

would become executable JavaScript that computes the next state when a message arrives. The compiler might also produce static templates and binding tables, but those would accompany—not replace—the application’s executable logic.

There is already a direct precedent: Qed describes a Lean-IR-to-JavaScript pipeline producing application modules, runtime primitives, and DOM bindings. Its documented output can be served as ordinary files. That establishes the relevance of this arrangement, without settling the maturity or correctness of every implementation detail. ([GitHub][2])

With a WASM target, the arrangement would instead be a `.wasm` module plus JavaScript loading and host bindings. The module would still contain executable application code, rather than a precomputed page. WebAssembly explicitly supports this JavaScript-hosted execution model. ([MDN Web Docs][3])

## 2. What happens in a static-only deployment

For a frontend that does not require its own application backend, I would support this deployment:

```text
Ordinary HTTP file server
          │
          │ HTML, JavaScript, CSS
          ▼
       Browser
          │
          ├── Initializes application state
          ├── Runs compiled Lean event handlers
          ├── Runs compiled Lean state transitions
          ├── Updates the DOM
          └── Calls external APIs when explicitly requested
```

In this mode, the HTTP server knows nothing about Lean, components, or state transitions. Its role is to deliver files.

Suppose the user clicks an increment button. The proposed runtime would handle it entirely in the browser:

```text
DOM click
   → typed message
   → compiled Lean update function
   → new browser-local state
   → incremental DOM update
```

There would be no request to a Lean server to perform the increment, and no Lean elaboration or proof checking at that point.

Thus, **the artifact is static in the deployment sense, but the application is dynamic in the execution sense**. This fully satisfies the goal of writing frontend code in Lean.

For client-side routes, the deployment would also need an explicit policy for direct navigation: either generated HTML at those paths or a host fallback to the application entry document. I would make that part of the static deployment output rather than an undocumented hosting assumption.

## 3. What changes when there is a Lean application server

For applications requiring request-specific HTML, authentication, database access, or private computations, I would add a server program.

The preferred all-Lean arrangement would be:

```text
                           HTTP requests
                                │
                                ▼
                    Compiled Lean application server
                                │
             ┌──────────────────┼───────────────────┐
             ▼                  ▼                   ▼
        Page handlers       API handlers       Asset delivery
        Produce HTML        Produce data       Or delegated
             │                  │              to a file host
             └──────────────────┴───────────────────┘
                                │
                                ▼
                             Browser
                 Runs the compiled Lean frontend
```

Yes: **this server would have endpoints that serve different pages, in the sense you associate with Node-based runtime frameworks**. It would run request handlers and generate responses at request time.

But “run a Lean server” would mean running a previously compiled application executable, not keeping the Lean compiler active and elaborating the application for each request. Lake already supports building Lean programs into executables that can subsequently be run directly. ([Lean][4])

There is also relevant native infrastructure now: Lean’s documented `Std.Http` provides an HTTP/1.1 server, asynchronous request handling, streaming bodies, and a `Server.serve` entry point. A framework could build its native adapter on that foundation rather than inventing the HTTP layer from scratch. ([Lean][5])

### Why I would favor a native server for the all-Lean preset

My earlier “JavaScript-first” recommendation principally concerned **browser execution**. It does not imply that JavaScript must also be the backend target.

For the all-Lean full-stack preset, I would favor the native server because it uses Lean’s existing native compilation path and avoids making all backend dependencies conform to a JavaScript backend. It also lets the project remain independent of Node in production.

I would nevertheless support a second server target:

```text
Lean server entry point
        → JavaScript backend
        → server modules
        → Node HTTP adapter
```

Here, the request handlers would still be authored in Lean; Node would supply the execution and HTTP environment. Node’s HTTP API provides the requisite request/response server interface. ([Node.js][6])

That target would be useful when JavaScript-library integration or a JavaScript-only deployment environment is decisive. It would require supported implementations of the server’s effects and foreign dependencies—not merely a different output filename.

**The server target should not change the component programming model.** Shared view functions, contracts, and validation logic would remain shared source, compiled for the relevant targets.

## 4. The precise build-time/runtime division

For the proposed framework, I would assign responsibilities as follows:

| Responsibility                     | Build time                                        | Runtime                                       |
| ---------------------------------- | ------------------------------------------------- | --------------------------------------------- |
| Component and HTML DSL             | Expand and elaborate syntax; generate definitions | Execute generated code                        |
| Types and proofs                   | Check definitions and declared properties         | No routine rechecking                         |
| State transitions                  | Compile transition functions                      | Apply them to actual user messages            |
| Rendering                          | Compile templates and update operations           | Instantiate views and update dynamic bindings |
| Routes                             | Compile route matching and URL construction       | Match actual URLs and parameters              |
| Data validation                    | Generate or compile validators                    | Validate actual external data                 |
| Static generation                  | Execute selected page renderers with build inputs | Serve the resulting HTML                      |
| Server-side rendering              | Compile page handlers and renderers               | Execute them for incoming requests            |
| Authentication and database access | Check and compile the relevant code               | Execute against current requests and data     |

The distinction between **compiling a function** and **executing that function** is especially important.

Given:

```lean
view : Model → Html Msg
```

the build normally compiles `view`; it does not evaluate every possible future model. Static generation can additionally execute `view initialModel` during the build, while server-side rendering can execute it with request-specific state later.

Likewise, a validator’s correctness proof belongs at build time, but the validator itself must run when untrusted data arrives. Lean’s execution-oriented compilation erases proofs and types; it does not thereby eliminate the computational checks the application needs. ([Lean][7])

### A server-rendered request, end to end

Consider an initial request for `/projects/42`.

The native Lean server would match the route, authenticate the request where necessary, load the permitted project data, construct an initial page model, and render HTML. It would return that HTML with an explicitly selected, serializable initialization payload and references to the browser modules.

The browser would then load those modules and **hydrate** the rendered interface: establish the application state and event wiring while adopting the existing HTML. This is the same general server-rendering/hydration division documented by React, though the proposed renderer would have its own implementation and correctness obligations. ([React][8])

Subsequent local interactions—expanding a section, editing a draft, changing a selection—would execute locally. A save operation would explicitly call a server endpoint, whose result would return as a message to the browser application.

I would not make the server retain every component’s state and process every UI event by default. That would be a different, server-driven interaction architecture. It could be an optional mode, but it would not be the foundation of the Lean frontend framework.

## 5. Development mode is a separate concern

During development, a framework command would coordinate the Lean compiler, incremental builds, asset processing, a preview server, and browser reloads. In full-stack mode it would also restart or update the application server.

That development process should not dictate the production deployment. A compiler running behind a development server does not mean a compiler must run behind the production website.

For ordinary production applications, neither the browser nor the server would require the Lean elaborator. They would require the runtime support needed by their compiled code. Hosting an interactive theorem prover would be a deliberate exception.

## Bottom line

The particular arrangement I recommend is:

| Application kind             | Build products                                    | Production execution                 |
| ---------------------------- | ------------------------------------------------- | ------------------------------------ |
| Frontend-only                | Browser JavaScript, CSS, HTML                     | Ordinary file host plus browser      |
| All-Lean full-stack          | Browser assets plus native Lean server executable | Lean application server plus browser |
| JavaScript-hosted full-stack | Browser assets plus compiled server JavaScript    | Node adapter plus browser            |

**The frontend is always a real program compiled from Lean. The application server is added when the application needs server-side behavior; it does not substitute for frontend execution.** This gives the framework both a genuinely server-independent frontend mode and a conventional, endpoint-driven full-stack mode, without forcing either deployment model on every application.

[1]: https://lean-lang.org/doc/reference/latest/Elaboration-and-Compilation/ "Elaboration and Compilation"
[2]: https://github.com/JacobAsmuth/qed "GitHub - JacobAsmuth/qed: A formally-verified web frontend framework in Lean 4 · GitHub"
[3]: https://developer.mozilla.org/en-US/docs/WebAssembly/Guides/Concepts "WebAssembly concepts - WebAssembly | MDN"
[4]: https://lean-lang.org/functional_programming_in_lean/Hello___-World___/Starting-a-Project/ "Starting a Project"
[5]: https://lean-lang.org/doc/api/Std/Http.html "Std.Http"
[6]: https://nodejs.org/api/http.html "HTTP | Node.js v26.8.2 Documentation"
[7]: https://lean-lang.org/doc/reference/latest/Interacting-with-Lean/ "Interacting with Lean"
[8]: https://react.dev/reference/react-dom/client/hydrateRoot "hydrateRoot – React"
