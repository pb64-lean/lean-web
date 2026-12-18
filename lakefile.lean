import Lake
open Lake DSL

package «lean-web» where
  version := v!"0.1.0"
  description := "Web library for Lean 4"
  license := "Apache-2.0"

require «http-lean» from git "https://github.com/pb64-lean/http-lean.git" @
  "e3e5da90a74cfe741142a93526646bbeaf4916d1"
require «http2-lean» from git "https://github.com/pb64-lean/http2-lean.git" @
  "5350b5c1be849925dad797f0bd4966588a3839ed"
require «lean-process» from git "https://github.com/pb64-lean/lean-process.git" @
  "4693efbab1ae4c8f4aded81cf591f7c6756b7b45"
require «lean-wasm» from git "https://github.com/pb64-lean/lean-wasm.git" @
  "c3be4a3618ff67ed53f3bcc82c7a83755ed38131"
require «tls13-lean» from git "https://github.com/pb64-lean/tls13-lean.git" @
  "025ec49c68e3a6ef5f1745d3e3e52258b44a54c7"
require «ws-lean» from git "https://github.com/pb64-lean/ws-lean.git" @
  "c848e3c04b9072aeba560b3b2940fdf63f033207"

@[default_target]
lean_lib Web where
  srcDir := "lean/Web"
  roots := #[`Web, `Css, `Core, `Html, `IR, `Runtime, `Compiler, `Browser, `Policy, `Codec, `Forms, `Route, `Http, `Remote, `Render, `Server, `Worker, `Syntax]
  globs := #[
    .one `Web,
    .one `Browser.Browser,
    .one `Browser.Application.Model,
    .one `Browser.Application.Exports,
    .one `Browser.Event,
    .one `Browser.EventCodec,
    .one `Browser.Exports,
    .one `Browser.Forms,
    .one `Browser.Html,
    .one `Browser.Value,
    .one `Browser.IR,
    .one `Browser.IRExports,
    .one `Browser.Program,
    .one `Browser.Task,
    .one `Browser.Tree,
    .one `Codec.Model,
    .one `Codec.ModelTheorems,
    .one `Codec.Number,
    .one `Codec.Parser,
    .one `Codec.Serialize,
    .one `Codec.Types,
    .one `Css.Values,
    .one `Css.Selectors,
    .one `Css.Properties,
    .one `Css.Model,
    .one `Css.Html,
    .one `Css.Css,
    .one `Core.Core,
    .one `Core.Effect,
    .one `Core.Plan,
    .one `Core.PlanTheorems,
    .one `Core.Task,
    .one `Core.TaskTheorems,
    .one `Core.Transition,
    .one `Core.TransitionTheorems,
    .one `Forms.Types,
    .one `Forms.Codec,
    .one `Forms.Model,
    .one `Forms.ModelTheorems,
    .one `Forms.Controls,
    .one `Html.Forms,
    .one `Html.Immediate,
    .one `Html.Pattern,
    .one `Html.ImmediateTheorems,
    .one `Html.Raw,
    .one `Html.RawTheorems,
    .one `Html.Map,
    .one `Html.Layer,
    .one `Html.Model,
    .one `Html.ModelTheorems,
    .one `Html.Security,
    .one `Html.Types,
    .one `IR.Model,
    .one `IR.Visual.Model,
    .one `IR.Visual.ModelTheorems,
    .one `IR.ModelTheorems,
    .one `IR.Patch,
    .one `IR.PatchTheorems,
    .one `IR.Selector,
    .one `IR.SelectorTheorems,
    .one `IR.Keyed,
    .one `IR.KeyedTheorems,
    .one `IR.Transition,
    .one `IR.TransitionTheorems,
    .one `Policy.Policy,
    .one `Policy.Types,
    .one `Policy.Queue,
    .one `Policy.QueueTheorems,
    .one `Policy.Debounce,
    .one `Policy.Retry,
    .one `Policy.Timer,
    .one `Policy.TimerProvider,
    .one `Route.Route,
    .one `Route.Bridge,
    .one `Route.Encoding,
    .one `Route.Exports,
    .one `Route.Provider,
    .one `Route.Protocol,
    .one `Route.Model,
    .one `Route.Schema,
    .one `Route.Policy,
    .one `Route.Navigation,
    .one `Route.Theorems,
    .one `Http.Types,
    .one `Http.Client,
    .one `Http.Protocol,
    .one `Http.Provider,
    .one `Http.Http,
    .one `Remote.Types,
    .one `Remote.Model,
    .one `Remote.Bridge,
    .one `Remote.Theorems,
    .one `Remote.Remote,
    .one `Remote.Exports,
    .one `Remote.Provider,
    .one `Render.Types,
    .one `Render.Native.Raw,
    .one `Render.Serialize,
    .one `Render.Envelope,
    .one `Render.Model,
    .one `Render.ModelTheorems,
    .one `Render.Paths,
    .one `Render.Page,
    .one `Render.Hydration,
    .one `Render.Browser,
    .one `Render.Exports,
    .one `Wasm.View,
    .one `Wasm.ViewUpdate,
    .one `Wasm.Input,
    .one `Wasm.CapturedBindings,
    .one `Wasm.BindingIndex,
    .one `Wasm.PreparedView,
    .one `Wasm.Effect,
    .one `Wasm.Component,
    .one `Wasm.Runtime,
    .one `Wasm.Tree,
    .one `Wasm.TreeApplication,
    .one `Wasm.TreeHydration,
    .one `Wasm.Hydration,
    .one `Wasm.Application,
    .one `Wasm.Browser,
    .one `Wasm.Dom,
    .one `Wasm.BrowserEvents,
    .one `Wasm.Http,
    .one `Wasm.Route,
    .one `Wasm.Resources,
    .one `Wasm.Window,
    .one `Server.Types,
    .one `Server.Model,
    .one `Server.ModelTheorems,
    .one `Server.Endpoint,
    .one `Worker.Types,
    .one `Worker.Model,
    .one `Worker.Protocol,
    .one `Worker.Theorems,
    .one `Worker.Bridge,
    .one `Worker.Worker,
    .one `Worker.Exports,
    .one `Worker.Provider,
    .one `Server.Native.Scope,
    .one `Server.Native.Selector,
    .one `Server.Native.Transport,
    .one `Server.Native.Body,
    .one `Server.Native.Handler,
    .one `Server.Native.Server,
    .one `Server.Native.DocumentStream,
    .one `Server.Native.WebSocket,
    .one `Server.Native.Render,
    .one `Server.Native.Endpoint,
    .one `Server.Native.Static,
    .one `Server.Native.Site,
    .one `Runtime.Delivery,
    .one `Runtime.DeliveryTheorems,
    .one `Runtime.Component,
    .one `Runtime.Identity,
    .one `Runtime.IdentityTheorems,
    .one `Runtime.Operation,
    .one `Runtime.OperationTheorems,
    .one `Runtime.Queue,
    .one `Runtime.QueueTheorems,
    .one `Runtime.Runtime,
    .one `Runtime.Tree,
    .one `Runtime.TreeComposition,
    .one `Runtime.TreePrepare,
    .one `Runtime.TreeTheorems,
    .one `Runtime.TreeTypes,
    .one `Runtime.TreeView,
    .one `Syntax.Css,
    .one `Syntax.Html,
    .one `Syntax.Component,
    .one `Syntax.Tree,
    .one `Syntax.Syntax,
    .one `Compiler.Capability,
    .one `Compiler.CapabilityTypes,
    .one `Compiler.Emit,
    .one `Compiler.Foreign,
    .one `Compiler.Pinned,
    .one `Compiler.Profile,
    .one `Compiler.SourceMap
  ]

lean_exe web_test where
  srcDir := "lean/Web"
  root := `Test.Main

lean_exe core_test where
  srcDir := "lean/Web"
  root := `Core.Test.Main

lean_exe runtime_test where
  srcDir := "lean/Web"
  root := `Runtime.Test.Main

lean_exe runtime_tree_test where
  srcDir := "lean/Web"
  root := `Runtime.Test.Tree

lean_exe html_test where
  srcDir := "lean/Web"
  root := `Html.ModelTest

lean_exe ir_test where
  srcDir := "lean/Web"
  root := `IR.ModelTest

lean_exe capability_test where
  srcDir := "lean/Web"
  root := `Compiler.CapabilityTest

lean_exe compiler_test where
  srcDir := "lean/Web"
  root := `Compiler.PinnedTest

lean_exe compiler_emit_test where
  srcDir := "lean/Web"
  root := `Compiler.EmitTest

lean_exe source_map_test where
  srcDir := "lean/Web"
  root := `Compiler.SourceMapTest

lean_exe immediate_test where
  srcDir := "lean/Web"
  root := `Html.ImmediateTest

lean_exe raw_test where
  srcDir := "lean/Web"
  root := `Html.RawTest

lean_exe worker_test where
  srcDir := "lean/Web"
  root := `Worker.ModelTest

lean_exe patch_test where
  srcDir := "lean/Web"
  root := `IR.PatchTest

lean_exe remote_test where
  srcDir := "lean/Web"
  root := `Remote.Test.Main

lean_exe server_model_test where
  srcDir := "lean/Web"
  root := `Server.Test.Main

lean_exe render_test where
  srcDir := "lean/Web"
  root := `Render.ModelTest

lean_exe wasm_view_test where
  srcDir := "lean/Web"
  root := `Wasm.ViewTest

lean_exe wasm_http_test where
  srcDir := "lean/Web"
  root := `Wasm.HttpTest

lean_exe wasm_dom_test where
  srcDir := "lean/Web"
  root := `Wasm.DomTest

lean_exe forms_editable_test where
  srcDir := "lean/Web"
  root := `Forms.EditableTest

lean_exe wasm_resources_test where
  srcDir := "lean/Web"
  root := `Wasm.ResourcesTest

lean_exe wasm_window_test where
  srcDir := "lean/Web"
  root := `Wasm.WindowTest

lean_exe wasm_captured_bindings_test where
  srcDir := "lean/Web"
  root := `Wasm.CapturedBindingsTest

lean_exe wasm_runtime_test where
  srcDir := "lean/Web"
  root := `Wasm.RuntimeTest

lean_exe native_scope_test where
  srcDir := "lean/Web"
  root := `Server.Native.ScopeTest

lean_exe native_body_test where
  srcDir := "lean/Web"
  root := `Server.Native.BodyTest

lean_exe compiler_profile where
  srcDir := "lean/Web"
  root := `Compiler.Tool.Profile

lean_exe static_preview where
  srcDir := "lean/Web"
  root := `Server.Tool.Preview

lean_exe browser_test where
  srcDir := "lean/Web"
  root := `Browser.BrowserTest

lean_exe policy_test where
  srcDir := "lean/Web"
  root := `Policy.Test.Main

lean_exe codec_test where
  srcDir := "lean/Web"
  root := `Codec.ModelTest

lean_exe forms_test where
  srcDir := "lean/Web"
  root := `Forms.ModelTest

lean_exe route_test where
  srcDir := "lean/Web"
  root := `Route.Test.Main

lean_exe syntax_test where
  srcDir := "lean/Web"
  root := `Syntax.SyntaxTest

lean_exe syntax_tree_test where
  srcDir := "lean/Web"
  root := `Syntax.TreeTest

lean_exe wasm_tree_test where
  srcDir := "integration"
  root := `WasmTreeFixture.ProgramTest

lean_exe wasm_composition_test where
  srcDir := "integration"
  root := `WasmCompositionFixture.ProgramTest

lean_lib BrowserTestFixture where
  srcDir := "lean/Web"
  roots := #[`Browser.Test.Fixture, `Browser.Test.Provider]
  globs := #[.one `Browser.Test.Fixture, .one `Browser.Test.Provider]

lean_lib ServerTestFixture where
  srcDir := "lean/Web"
  roots := #[`Server.Test.Cases]
  globs := #[.one `Server.Test.Cases]

lean_lib IntegrationFixture where
  srcDir := "integration"
  roots := #[`HttpClientFixture.Program, `CssFixture.Program, `CssFixture.Styles, `CssFixture.Names, `CapabilityFixture.Program, `CompilerFixture.Program, `BrowserFixture.Program, `BrowserFixture.Provider, `TreeBrowserFixture.Program, `TreeBrowserFixture.Provider, `PolicyFixture.Program, `PolicyFixture.Provider,
    `StringFixture.Program, `ServerModelFixture.NetCases, `CodecFixture.Program, `RouteFixture.Program, `SyntaxFixture.Program,
    `VisualFixture.Program, `SourceMapFixture.Program, `ImmediateFixture.Program, `RemoteFixture.Program, `OptimizedFixture.Program,
    `DevFixture.Program, `DevFixture.Provider, `DevFixture.State, `DevFixture.StateProvider, `SystemInputFixture.Program, `BenchmarkFixture.Program, `HydrationFixture.Program, `HydrationFixture.Provider, `RenderFixture.Program, `RenderFixture.Provider,
    `NativeServerFixture.Program, `FullStackFixture.Program, `RawHtmlFixture.Program,
    `WasmComputationFixture.Work, `WasmComputationFixture.Main, `WasmIncrementalFixture.Main,
    `WasmEditableFixture.Main, `WasmEditableFixture.Page,
    `WasmResourcesFixture.Main, `WasmResourcesFixture.Page,
    `WasmForeignFixture.Main, `WasmForeignFixture.Page,
    `WasmFilesFixture.Main, `WasmFilesFixture.Page,
    `WasmEffectsFixture.Main, `WasmEffectsFixture.Page, `WasmImmediateFixture.Main, `WasmImmediateFixture.Page,
    `WasmRetentionFixture.Main, `WasmRetentionFixture.Page,
    `WasmCallbackFixture.Main, `WasmCallbackFixture.Page,
    `WasmEventReadsFixture.Main, `WasmEventReadsFixture.Page,
    `WasmIslandsFixture.Main, `WasmIslandsFixture.Page, `WasmStreamFixture.Main,
    `WasmRouteFixture.Main, `WasmRouteFixture.Page,
    `WasmHydrationFixture.Model, `WasmHydrationFixture.Main, `WasmHydrationFixture.Page,
    `WasmCompositionFixture.Editor, `WasmCompositionFixture.Program, `WasmCompositionFixture.Page,
    `WasmHttpFixture.Main, `WasmHttpFixture.Page, `WasmTreeFixture.Program, `WasmTreeFixture.Page, `WorkerFixture.Program]
  globs := #[.one `HttpClientFixture.Program, .one `CssFixture.Program, .one `CssFixture.Styles, .one `CssFixture.Names, .one `CapabilityFixture.Program, .one `CompilerFixture.Program, .one `BrowserFixture.Program, .one `BrowserFixture.Provider, .one `TreeBrowserFixture.Program, .one `TreeBrowserFixture.Provider,
    .one `PolicyFixture.Program, .one `PolicyFixture.Provider, .one `StringFixture.Program, .one `ServerModelFixture.NetCases, .one `CodecFixture.Program,
    .one `RouteFixture.Program, .one `SyntaxFixture.Program, .one `SourceMapFixture.Program,
    .one `VisualFixture.Program, .one `ImmediateFixture.Program, .one `RemoteFixture.Program, .one `OptimizedFixture.Program,
    .one `DevFixture.Program, .one `DevFixture.Provider, .one `DevFixture.State, .one `DevFixture.StateProvider, .one `SystemInputFixture.Program, .one `BenchmarkFixture.Program, .one `HydrationFixture.Program, .one `HydrationFixture.Provider, .one `RenderFixture.Program, .one `RenderFixture.Provider,
    .one `NativeServerFixture.Program, .one `FullStackFixture.Program, .one `RawHtmlFixture.Program,
    .one `WasmComputationFixture.Work, .one `WasmComputationFixture.Main, .one `WasmIncrementalFixture.Main,
    .one `WasmEditableFixture.Main, .one `WasmEditableFixture.Page,
    .one `WasmResourcesFixture.Main, .one `WasmResourcesFixture.Page,
    .one `WasmForeignFixture.Main, .one `WasmForeignFixture.Page,
    .one `WasmFilesFixture.Main, .one `WasmFilesFixture.Page,
    .one `WasmEffectsFixture.Main, .one `WasmEffectsFixture.Page, .one `WasmImmediateFixture.Main, .one `WasmImmediateFixture.Page,
    .one `WasmRetentionFixture.Main, .one `WasmRetentionFixture.Page,
    .one `WasmCallbackFixture.Main, .one `WasmCallbackFixture.Page,
    .one `WasmEventReadsFixture.Main, .one `WasmEventReadsFixture.Page,
    .one `WasmIslandsFixture.Main, .one `WasmIslandsFixture.Page, .one `WasmStreamFixture.Main,
    .one `WasmRouteFixture.Main, .one `WasmRouteFixture.Page,
    .one `WasmHydrationFixture.Model, .one `WasmHydrationFixture.Main, .one `WasmHydrationFixture.Page,
    .one `WasmCompositionFixture.Editor, .one `WasmCompositionFixture.Program, .one `WasmCompositionFixture.Page,
    .one `WasmHttpFixture.Main, .one `WasmHttpFixture.Page, .one `WasmTreeFixture.Program, .one `WasmTreeFixture.Page, .one `WorkerFixture.Program]

lean_exe capability_fixture_native where
  srcDir := "integration"
  root := `CapabilityFixture.Native

lean_exe compiler_fixture_native where
  srcDir := "integration"
  root := `CompilerFixture.Native

lean_exe dev_state_test where
  srcDir := "integration"
  root := `DevFixture.StateNative

lean_exe string_fixture_native where
  srcDir := "integration"
  root := `StringFixture.Native

lean_exe codec_fixture_native where
  srcDir := "integration"
  root := `CodecFixture.Native

lean_exe route_fixture_native where
  srcDir := "integration"
  root := `RouteFixture.Native

lean_exe syntax_fixture_native where
  srcDir := "integration"
  root := `SyntaxFixture.Native

lean_exe remote_fixture_native where
  srcDir := "integration"
  root := `RemoteFixture.Native

lean_exe optimized_fixture_native where
  srcDir := "integration"
  root := `OptimizedFixture.Native

lean_exe server_model_fixture_native where
  srcDir := "integration"
  root := `ServerModelFixture.Native

lean_exe hydration_fixture_native where
  srcDir := "integration"
  root := `HydrationFixture.Native

lean_exe render_fixture_native where
  srcDir := "integration"
  root := `RenderFixture.Native

lean_exe native_server_fixture where
  srcDir := "integration"
  root := `NativeServerFixture.Main

target wsDeflate pkg : System.FilePath := do
  let some ws ← findPackageByName? `«ws-lean» | error "Missing ws-lean package"
  let source ← inputTextFile (ws.dir / "native" / "ws_deflate.c")
  let header ← inputTextFile (ws.dir / "native" / "ws_deflate.h")
  buildLeanO (pkg.irDir / "native" / "ws_deflate.o")
    (source.zipWith (fun file _ => file) header) (traceArgs := #["-std=c17", "-fPIC", "-O2"])

lean_exe native_websocket_fixture where
  srcDir := "integration"
  root := `NativeWebSocketFixture.Main
  moreLinkObjs := #[wsDeflate]
  moreLinkArgs := #["-lz"]

lean_exe keyed_test where
  srcDir := "lean/Web"
  root := `IR.KeyedTest

lean_exe ssr_benchmark_native where
  srcDir := "integration"
  root := `BenchmarkFixture.SSRNative

lean_exe full_stack_fixture_server where
  srcDir := "integration"
  root := `FullStackFixture.Main

target htmlFragment pkg : System.FilePath := do
  let lib := pkg.staticLibDir / nameToStaticLib "html_fragment"
  let fragment := pkg.dir / "lean/Web/Render/Native/fragment.c"
  let work := pkg.buildDir / "lexbor"
  let archive := work / "lexbor-3.0.0.tar.gz"
  let digest := "eafaa79ef9871f0bbb1978eda8677d184f7ecdcaa203d7cd25b3f86e32c014c2"
  let port := if System.Platform.isWindows then "windows_nt" else "posix"
  let dirs := #["core", "dom", "html", "ns", "tag", s!"ports/{port}/lexbor/core"]
  Job.async do
    let lean ← getLeanInstall
    let source := work / "lexbor-3.0.0" / "source"
    let flags := #["-O2", "-fPIC", "-DLEXBOR_STATIC", "-I", source.toString, "-I", lean.includeDir.toString]
    let fragmentFlags := #["-std=c17", "-Wall", "-Wextra", "-Werror"]
    addLeanTrace
    addPlatformTrace
    addPureTrace (digest, dirs, flags, fragmentFlags) "Lexbor"
    addTrace (← computeTrace (TextFilePath.mk fragment))
    buildFileUnlessUpToDate' lib do
      unless ← archive.pathExists do
        download "https://github.com/lexbor/lexbor/archive/refs/tags/v3.0.0.tar.gz" archive
      let hash ← captureProc { cmd := "sha256sum", args := #[archive.toString] }
      unless hash.startsWith (digest ++ " ") do
        IO.FS.removeFile archive
        error "Lexbor SHA-256 mismatch"
      if ← source.pathExists then IO.FS.removeDirAll source
      untar archive work
      let mut files := #[fragment]
      for dir in dirs do
        let paths ← (source / "lexbor" / dir).walkDir
        files := files ++ (paths.filter (·.extension == some "c")).qsort (·.toString < ·.toString)
      let mut objects := #[]
      for file in files do
        let obj := work / "obj" / s!"{objects.size}.o"
        let args := if file == fragment then flags ++ fragmentFlags else flags
        compileO obj file (lean.ccFlags ++ args) lean.cc
        objects := objects.push obj
      compileStaticLib lib objects lean.ar
    return lib

lean_exe raw_fixture_native where
  srcDir := "integration"
  root := `RawHtmlFixture.Native
  moreLinkObjs := #[htmlFragment]
  moreLinkArgs := #["-lm"]

lean_exe worker_fixture_native where
  srcDir := "integration"
  root := `WorkerFixture.Native

lean_exe visual_test where
  srcDir := "lean/Web"
  root := `IR.Visual.ModelTest

lean_lib WorkspaceExample where
  srcDir := "examples"
  roots := #[`Workspace.Styles, `Workspace.Page, `Workspace.Model, `Workspace.Types, `Workspace.View, `Workspace.App, `Workspace.Client, `Workspace.Main, `Workspace.Server.Storage, `Workspace.Server.Native]
  globs := #[.one `Workspace.Styles, .one `Workspace.Page, .one `Workspace.Model, .one `Workspace.Types, .one `Workspace.View, .one `Workspace.App, .one `Workspace.Client, .one `Workspace.Main, .one `Workspace.Server.Storage, .one `Workspace.Server.Native]

lean_lib CounterExample where
  srcDir := "examples"
  roots := #[`Counter.Model, `Counter.View, `Counter.App, `Counter.Main, `Counter.Styles, `Counter.Page]
  globs := #[.one `Counter.Model, .one `Counter.View, .one `Counter.App, .one `Counter.Main, .one `Counter.Styles, .one `Counter.Page]

lean_exe counter_model_test where
  srcDir := "examples"
  root := `Counter.ModelTest

lean_exe workspace_model_test where
  srcDir := "examples"
  root := `Workspace.ModelTest

lean_exe workspace_app_test where
  srcDir := "examples"
  root := `Workspace.AppTest

lean_exe workspace_main_test where
  srcDir := "examples"
  root := `Workspace.MainTest

lean_exe workspace_client_test where
  srcDir := "examples"
  root := `Workspace.ClientTest

lean_exe workspace_wasm_test where
  srcDir := "examples"
  root := `Workspace.WasmTest

lean_exe workspace_server where
  srcDir := "examples"
  root := `Workspace.Server.Main

lean_exe css_values_test where
  srcDir := "lean/Web"
  root := `Css.ValuesTest

lean_exe css_selectors_test where
  srcDir := "lean/Web"
  root := `Css.SelectorsTest

lean_exe css_properties_test where
  srcDir := "lean/Web"
  root := `Css.PropertiesTest

lean_exe css_model_test where
  srcDir := "lean/Web"
  root := `Css.ModelTest

lean_exe css_syntax_test where
  srcDir := "lean/Web"
  root := `Syntax.CssTest

lean_exe http_client_test where
  srcDir := "lean/Web"
  root := `Http.ModelTest

lean_lib WorkspaceServerTestSupport where
  srcDir := "examples"
  roots := #[`Workspace.Server.Test.Support]
  globs := #[.one `Workspace.Server.Test.Support]

lean_exe workspace_server_test where
  srcDir := "examples"
  root := `Workspace.Server.Test.Main

lean_exe render_stream_fixture where
  srcDir := "integration"
  root := `RenderFixture.StreamServer

lean_exe wasm_stream_fixture where
  srcDir := "integration"
  root := `WasmStreamFixture.Server

lean_exe wasm_view_update_test where
  srcDir := "lean/Web"
  root := `Wasm.ViewUpdateTest

lean_exe prepared_view_test where
  srcDir := "lean/Web"
  root := `Wasm.PreparedViewTest

lean_exe prepared_tree_test where
  srcDir := "lean/Web"
  root := `Wasm.PreparedTreeTest
