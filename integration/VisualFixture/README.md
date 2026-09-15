# A checked visual property

`Web.IR.Visual.stopButton.toView` generates an ordinary `Web.IR.View Bool` from a
`FixedButton`. The fixture compiles it through `lean_js_module`, converts it with
`createPatchBridge`, and mounts it with the framework renderer. Its click message
is `false`, which stops the fixture's running state. There is no independently
handwritten button or icon markup.

`IR/Visual/ModelTheorems.lean` contains the checked Lean theorem:

```lean
stop_visible (v : Viewport) (hw : 80 ≤ v.width) (hh : 80 ≤ v.height)
  (below : Observation Bool) :
  StopVisible v (render v (stopButton.display v) below)
```

It establishes 16-pixel margins, complete viewport containment, a nonempty white
16×16 icon, a black surrounding 48×48 button, and the Stop target at every button
pixel center. `below` may assign arbitrary colors and actions. `stop_handler`
checks the actual event binding in the interpreted framework tree. The exact
assurance policy includes these theorems and their full types.

The model uses integer-aligned opaque rectangle fills, explicit clips, and
back-to-front painting and hit lists. A pixel denotes a unit cell; hit testing
samples its center. Outside the viewport, observations return `none`.
`ModelsFixedButtons` states a reusable correspondence requirement for generated
fixed buttons with bounded positive dimensions, restricted to their button pixels.
Keyboard focus adds an external two-tone ring; that decoration is browser-tested
and is not part of the rectangle theorem. `stop_visible_in_browser`
transfers the result to any browser relation satisfying that requirement for
the observed frame. This requirement is an explicit hypothesis, not a checked
Lean theorem about Chromium, the JavaScript compiler, or the DOM adapter.

The sufficient implementation profile is Linux x86_64 Chromium/Blink/Skia,
headless software rendering, sRGB, device-pixel ratio and zoom 1, with coincident
layout and visual viewports at integer dimensions from 80 through 8192. Observe a
completed stable frame. The fixed containing block is the viewport; ancestors
introduce no transforms, clipping, opacity, filters, containment, or inertness.
The generated styles apply without overrides, forced colors, transitions,
animations, or pseudo-elements. Underlying content stays in a lower stacking
context; no top-layer elements, native popups, or later overlays cover the button.
Hit testing selects the enabled button; the decorative child does not intercept
pointer events. The host dispatches its generated event binding. Fonts, human
recognition, accessibility announcements, OS composition, focus decoration,
resize transients, and eventual presentation are outside this claim.

The layout assumptions follow [CSS positioning](https://www.w3.org/TR/css-position-3/).
The distinct viewports are described by [CSSOM View](https://www.w3.org/TR/cssom-view/).
Opaque replacement is the alpha-one case of
[source-over compositing](https://www.w3.org/TR/compositing-1/).
[CSS UI](https://www.w3.org/TR/css-ui-4/) describes appearance and pointer events.
[RenderingNG](https://developer.chrome.com/docs/chromium/renderingng-architecture)
separates layout, painting, rasterization, and input processing;
[SkCanvas](https://api.skia.org/classSkCanvas.html) exposes rectangle drawing.
Exact raster agreement for this restricted profile remains assumed.

Run `bazel test //lean/Web/IR/Visual:model_test //integration/VisualFixture:browser_test`.
The browser test uses the repository's pinned Chromium and checks eight viewport
sizes against two backgrounds: 36,864 pixel comparisons, 36,864 pixel-center hit
comparisons, and 16 pointer activations. Red icon and higher-overlay mutations
must fail those comparisons. Lean tests cover a changed action, outside pixels,
and failure of the margin property at width 79. Finite cases do not establish
universal browser correspondence. Retained [results](results/chromium.json)
identify the actual engine and host; they do not reuse the engine or results
quoted in the design discussion.
