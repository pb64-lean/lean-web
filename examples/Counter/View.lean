import Counter.Model
import Forms.Controls
import Html.Model
import Syntax.Html
import Wasm.Application

open scoped Web.Syntax

namespace Web.Examples.Counter

private def heading (eyebrow title : String) : Html Msg :=
  html! div {
    p [class := "eyebrow"] { {Html.text eyebrow} },
    h2 { {Html.text title} }
  }

private def info (label id value : String) : Html Msg :=
  html! div { dt { {Html.text label} }, dd [id := id] { {Html.text value} } }

private def counter (model : Model) : Html Msg :=
  html! article [class := "counter-card"] {
    div [class := "card-heading"] {
      {heading "Application state" "Exact integer counter"},
      button [id := "reset", class := "secondary", type := "button",
        prop disabled := model.count == 0, on click := fun _ => some Msg.reset] { "Reset" }
    },
    output [id := "count", class := "count", attr "aria-label" := "Current count"] { {Html.text (toString model.count)} },
    p [id := "summary", class := "summary"] { {Html.text model.summary} },
    div [class := "controls", attr "aria-label" := "Counter controls"] {
      button [id := "decrement", class := "action", type := "button", prop disabled := !model.canStep,
        on click := fun _ => some Msg.decrement] {
        span [attr "aria-hidden" := "true"] { "−" }, span { "Decrease" }
      },
      button [id := "increment", class := "action primary", type := "button", prop disabled := !model.canStep,
        on click := fun _ => some Msg.increment] {
        span [attr "aria-hidden" := "true"] { "+" }, span { "Increase" }
      }
    },
    label [class := "step-control", for := "step"] {
      span { "Step size" },
      {Forms.textInput { identity := "step", state := model.stepField.editing, handle := some ∘ Msg.editStep }
        ([ ("id", "step"), ("type", "number"), ("inputmode", "numeric"), ("min", "1"), ("max", "1000"),
           ("aria-invalid", if model.canStep then "false" else "true"), ("aria-describedby", "application-error") ].map
          fun (name, value) => .text ⟨none, name⟩ (some value))}
    },
    p [id := "application-error", class := "error", role := "alert", boolAttr "hidden" := model.errorMessage.isEmpty] { {Html.text model.errorMessage} }
  }

private def inspection (environment : Wasm.Application.Environment) (model : Model) : Html Msg :=
  let runtime := environment.runtime
  html! aside [class := "inspection", attr "aria-label" := "Runtime inspection"] {
    div [class := "card-heading"] { {heading "Loaded artifact" "Runtime inspection"} },
    dl {
      {info "Lean" "lean-version" (runtime.map (·.leanVersion) |>.getD "—")},
      {info "Target" "target" (runtime.map (·.target) |>.getD "—")},
      {info "Memory" "memory" (runtime.map (fun value => s!"{value.memoryBytes / 1048576} MiB") |>.getD "—")},
      {info "Threads" "threads" (if runtime.any (·.threads) then "enabled" else "disabled")},
      {info "Conformance" "conformance" (if model.conformance then "passed" else "failed")},
      {info "Host bridge" "host-bridge" (if model.hostReady then "Lean + browser round trip passed" else "Checking browser effects…")},
      {info "Modules" "modules" (runtime.map (fun value => toString value.moduleCount) |>.getD "—")},
      {info "Revision" "revision" (runtime.map (·.revision) |>.getD "—")}
    },
    div [class := "trace"] {
      h3 { "Transition trace" },
      ol [id := "trace", attr "aria-live" := "polite"] {
        {Html.fragment (model.trace.map fun text => html! li { {Html.text text} })}
      }
    }
  }

def view (environment : Wasm.Application.Environment) (model : Model) : Html Msg :=
  html! div {
    header [class := "site-header"] {
      a [class := "brand", href := "#top", attr "aria-label" := "Lean Wasm runtime lab home"] {
        span [class := "brand-mark", attr "aria-hidden" := "true"] { "λ" }, span { "lean-wasm" }
      },
      span [class := "build-tag"] { "AOT · wasm32" }
    },
    main [id := "top"] {
      section [class := "hero", attr "aria-labelledby" := "hero-title"] {
        p [class := "eyebrow"] { "Lean 4 in the browser" },
        h1 [id := "hero-title"] { "Native Lean semantics,", br, span { "compiled to WebAssembly." } },
        p [class := "lede"] {
          "This page loads an application statically linked with Lean's runtime and ", code { "Std" },
          ". Its state, views, styles, and browser effects are defined in Lean. Every transition is computed in this tab."
        },
        div [class := "runtime-state ready"] {
          span [id := "runtime-indicator", class := "indicator", attr "aria-hidden" := "true"],
          span [id := "runtime-status", role := "status", attr "aria-live" := "polite"] { "Lean runtime ready" }
        }
      },
      section [id := "application", class := "workspace", attr "aria-label" := "Interactive Lean application",
        attr "aria-busy" := "false", attr "data-ready" := "true", attr "data-runtime" := (environment.runtime.map (fun value => if value.execution == .worker then "worker" else "main") |>.getD "main"),
        attr "data-count" := toString model.count, attr "data-step" := toString model.step,
        attr "data-host-effect" := (if model.hostReady then "true" else "false")] {
        {counter model}, {inspection environment model}
      }
    },
    footer {
      p { "The browser receives generated JavaScript glue and WebAssembly. It does not receive Lean source, ",
        code { ".olean" }, ", or ", code { ".ir" }, " files." }
    }
  }

end Web.Examples.Counter
