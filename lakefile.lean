import Lake
open Lake DSL

package «lean-web» where
  version := v!"0.1.0"
  description := "Web library for Lean 4"
  license := "Apache-2.0"

require «http-lean» from git "https://github.com/pb64-lean/http-lean.git" @
  "6fa3cb38444ec7875c7d52e8de53082fc3e94222"
require «lean-process» from git "https://github.com/pb64-lean/lean-process.git" @
  "58552baaf63760c521214291584be2b218b3b439"

post_update pkg do
  let some http := (← getWorkspace).packages.find? (fun dependency =>
      dependency.baseName == Lean.Name.mkSimple "http-lean")
    | error "HTTP dependency is missing"
  let patch ← IO.FS.realPath (pkg.dir / "third_party" / "http-lean.patch")
  let run (args : Array String) := IO.Process.output {
    cmd := "git", args := #["-C", http.dir.toString, "apply"] ++ args ++ #[patch.toString] }
  let checked ← run #["--check"]
  if checked.exitCode == 0 then
    let applied ← run #[]
    unless applied.exitCode == 0 do error applied.stderr
  else
    let applied ← run #["--reverse", "--check"]
    unless applied.exitCode == 0 do error "HTTP dependency differs from the pinned patch"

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
    .one `Browser.Exports,
    .one `Browser.Forms,
    .one `Browser.Html,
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
    .one `Forms.Model,
    .one `Forms.ModelTheorems,
    .one `Forms.Controls,
    .one `Html.Forms,
    .one `Html.Immediate,
    .one `Html.ImmediateTheorems,
    .one `Html.Raw,
    .one `Html.RawTheorems,
    .one `Html.Map,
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
    .one `Route.Model,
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
    .one `Render.Serialize,
    .one `Render.Envelope,
    .one `Render.Model,
    .one `Render.ModelTheorems,
    .one `Render.Paths,
    .one `Render.Page,
    .one `Render.Browser,
    .one `Render.Exports,
    .one `Server.Types,
    .one `Server.Model,
    .one `Server.ModelTheorems,
    .one `Server.Task,
    .one `Worker.Types,
    .one `Worker.Model,
    .one `Worker.Protocol,
    .one `Worker.Theorems,
    .one `Worker.Bridge,
    .one `Worker.Worker,
    .one `Worker.Exports,
    .one `Worker.Provider,
    .one `Server.JavaScript.Bridge,
    .one `Server.JavaScript.Exports,
    .one `Server.Native.Scope,
    .one `Server.Native.Selector,
    .one `Server.Native.Transport,
    .one `Server.Native.Body,
    .one `Server.Native.Handler,
    .one `Server.Native.Server,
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
    .one `Runtime.TreePrepare,
    .one `Runtime.TreeTheorems,
    .one `Runtime.TreeTypes,
    .one `Runtime.TreeView,
    .one `Syntax.Css,
    .one `Syntax.Html,
    .one `Syntax.Component,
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

lean_exe native_scope_test where
  srcDir := "lean/Web"
  root := `Server.Native.ScopeTest

lean_exe native_body_test where
  srcDir := "lean/Web"
  root := `Server.Native.BodyTest

lean_exe compiler_profile where
  srcDir := "lean/Web"
  root := `Compiler.Tool.Profile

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
    `NativeServerFixture.Program, `FullStackFixture.Program, `RawHtmlFixture.Program, `WorkerFixture.Program, `NodeFixture.Program, `NodeFixture.Provider]
  globs := #[.one `HttpClientFixture.Program, .one `CssFixture.Program, .one `CssFixture.Styles, .one `CssFixture.Names, .one `CapabilityFixture.Program, .one `CompilerFixture.Program, .one `BrowserFixture.Program, .one `BrowserFixture.Provider, .one `TreeBrowserFixture.Program, .one `TreeBrowserFixture.Provider,
    .one `PolicyFixture.Program, .one `PolicyFixture.Provider, .one `StringFixture.Program, .one `ServerModelFixture.NetCases, .one `CodecFixture.Program,
    .one `RouteFixture.Program, .one `SyntaxFixture.Program, .one `SourceMapFixture.Program,
    .one `VisualFixture.Program, .one `ImmediateFixture.Program, .one `RemoteFixture.Program, .one `OptimizedFixture.Program,
    .one `DevFixture.Program, .one `DevFixture.Provider, .one `DevFixture.State, .one `DevFixture.StateProvider, .one `SystemInputFixture.Program, .one `BenchmarkFixture.Program, .one `HydrationFixture.Program, .one `HydrationFixture.Provider, .one `RenderFixture.Program, .one `RenderFixture.Provider,
    .one `NativeServerFixture.Program, .one `FullStackFixture.Program, .one `RawHtmlFixture.Program, .one `WorkerFixture.Program, .one `NodeFixture.Program, .one `NodeFixture.Provider]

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

lean_exe keyed_test where
  srcDir := "lean/Web"
  root := `IR.KeyedTest

lean_exe ssr_benchmark_native where
  srcDir := "integration"
  root := `BenchmarkFixture.SSRNative

lean_exe full_stack_fixture_server where
  srcDir := "integration"
  root := `FullStackFixture.Main

lean_exe site_fixture_server where
  srcDir := "integration"
  root := `FullStackFixture.SiteMain

lean_exe raw_fixture_native where
  srcDir := "integration"
  root := `RawHtmlFixture.Native

lean_exe worker_fixture_native where
  srcDir := "integration"
  root := `WorkerFixture.Native

lean_exe visual_test where
  srcDir := "lean/Web"
  root := `IR.Visual.ModelTest

lean_lib WorkspaceExample where
  srcDir := "examples"
  roots := #[`Workspace.Styles, `Workspace.Model, `Workspace.Types, `Workspace.View, `Workspace.App, `Workspace.Server, `Workspace.Client, `Workspace.Main, `Workspace.Server.Storage, `Workspace.Server.Native]
  globs := #[.one `Workspace.Styles, .one `Workspace.Model, .one `Workspace.Types, .one `Workspace.View, .one `Workspace.App, .one `Workspace.Server, .one `Workspace.Client, .one `Workspace.Main, .one `Workspace.Server.Storage, .one `Workspace.Server.Native]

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
