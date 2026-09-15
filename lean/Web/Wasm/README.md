# Wasm applications

`Web.Wasm.Application.Settings` joins a Lean component to browser startup. A
settings value selects the component, its typed effect interpreter, the browser
application description, and the routes that the generated host may handle:

```lean
import Wasm.Application
import Wasm.Browser
import Wasm.BrowserEvents

namespace Example

def routes : Web.Wasm.Application.RoutePolicy := .patterns #[
  { segments := #[] },
  { segments := #[.literal "items", .parameter] }
]

def application : Web.Browser.Application.Description Props
    (Web.ComponentState Props Model) Msg Output where
  host := "#app"
  props := propsFromEnvironment
  routes := routes
  presentation := present
  output := handleOutput

def settings : Web.Wasm.Application.Settings Web.Wasm.Browser.effects
    Props Model Msg Output where
  component := component
  interpreter := Web.Wasm.Browser.interpreter
  application := application

end Example
```

Use `Web.Wasm.Browser` tasks for facilities such as timers, storage, `fetch`,
random bytes, and scoped DOM handles. `Web.Wasm.Http.interpreter` adapts the
framework's higher-level `Web.Http` requests to the browser fetch provider.
`Web.Wasm.Route.interpreter` runs `Web.Route.navigationEffects` on the application's
router, including push/replace navigation, fragments, current location, and scoped
location subscriptions. When a component subscribes with `Web.Route.locationChanges`,
call `Web.Route.navigationCommitted location.sequence` after updating its state to
commit history and restore focus/scroll. Without a location subscription, the
application commits after receiving its route props. Generated applications supply
the navigation host module automatically.
Every `Web.Wasm.Browser` host call used by the application must also be allowed
by the build's `capabilities` list.

Effect signatures remain typed when an application needs more than one family
of operations. Combine their signatures and interpreters in the same order:

```lean
abbrev effects :=
  Web.Wasm.Browser.effects.sum Web.Wasm.Browser.Events.effects

def interpreter : Web.Wasm.EffectInterpreter effects :=
  Web.Wasm.EffectInterpreter.sum
    Web.Wasm.Browser.interpreter
    Web.Wasm.Browser.Events.interpreter
```

Lift browser tasks with `.left` and event subscriptions with `.right` for this
sum. `Web.Wasm.Browser.Events.element`, `.document`, and `.window` create typed
subscription sources; add and remove them through the component's
`Directive.setSubscription` and `Directive.removeSubscription` values. The
[`WasmEffectsFixture`](../../../integration/WasmEffectsFixture/Main.lean) shows
timer cancellation, subscriptions, and a combined interpreter.

An HTML event binding can request additional browser properties by name. Paths
start at the dispatched event; `.target` and `.currentTarget` select common
sources:

```lean
{ eventType := .custom "scroll"
  reads := [.target "top" "scrollTop"]
  handle := fun event => (event.property? "top").map Msg.scrolled }
```

`CustomData.properties` contains the copied JSON values. Property reads happen
during browser event dispatch, before messages reach Lean. The
[`WasmEventReadsFixture`](../../../integration/WasmEventReadsFixture/Main.lean)
uses scroll positions, media state, and nested custom-event values with both
worker and main-thread execution.

`Html.Immediate.Selector.callback` supports arbitrary pure Lean selectors when
`execution = "main"`. Selection runs during the native browser event against the
retained binding for the displayed view. Its result handler uses that same
binding when the browser operation completes. Worker execution supports
`.rules` and reports an unsupported profile for `.callback`. The
[`WasmCallbackFixture`](../../../integration/WasmCallbackFixture/Main.lean)
shows arithmetic input validation and state-dependent drag and clipboard data.

The public `wasm_application` macro generates the resident Lean dispatcher,
compiles it with the Lean runtime, creates the browser entry, and assembles the
site. Application limits belong in the Lean `Settings`; the macro carries them
into the generated main-thread or worker host automatically.

A minimal target is:

```starlark
load("@lean_web//bazel/lean_web:defs.bzl", "static_preview", "wasm_application")

wasm_application(
    name = "dist",
    imports = ["Example.Main"],
    declaration = "Example.settings",
    deps = [":Main"],
    template = ":page",
    styles = [":styles"],
    capabilities = ["timer"],
)

static_preview(
    name = "serve",
    site = ":dist",
    args = ["--host", "0.0.0.0"],
)
```

The default `execution = "worker"` runs the Lean dispatcher in a module worker.
Set `execution = "main"` when the application must run the dispatcher on the
window thread. `application.host` must identify the mount element emitted by
the Lean document; the generated host reads that selector from the same Lean
settings declaration. Source maps are generated only when `source_maps = True`
and are included in the public site only when `publish_source_maps = True`.

`Web.Wasm.Application.Environment.runtime` contains the loaded runtime metadata.
Set `Settings.props` when application props need that extended environment; the
default adapter supplies the base `Web.Browser.Application.Environment`.

Build and serve the generated directory with the native Lean preview server:

```sh
bazel build //path/to/app:dist
bazel run //path/to/app:serve -- 8080
```

Use `native_server` when the same process must also serve application routes or
an API. The [Counter](../../../examples/Counter/README.md) is a compact complete
application; the [Harbor workspace](../../../examples/Workspace/README.md) pairs
the Wasm client with a persistent native Lean server.
