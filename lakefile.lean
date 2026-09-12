import Lake
open Lake DSL

package «lean-web» where
  version := v!"0.1.0"
  description := "Web library for Lean 4"
  license := "Apache-2.0"

@[default_target]
lean_lib Web where
  srcDir := "lean/Web"
  roots := #[`Web, `Core, `Html, `IR, `Runtime, `Compiler, `Browser, `Policy, `Codec, `Forms, `Route, `Syntax]
  globs := #[
    .one `Web,
    .one `Browser.Browser,
    .one `Browser.Event,
    .one `Browser.Exports,
    .one `Browser.Forms,
    .one `Browser.Html,
    .one `Browser.Program,
    .one `Browser.Task,
    .one `Browser.Tree,
    .one `Codec.Model,
    .one `Codec.ModelTheorems,
    .one `Codec.Number,
    .one `Codec.Parser,
    .one `Codec.Serialize,
    .one `Codec.Types,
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
    .one `Html.Map,
    .one `Html.Model,
    .one `Html.ModelTheorems,
    .one `Html.Security,
    .one `Html.Types,
    .one `IR.Model,
    .one `IR.ModelTheorems,
    .one `Policy.Policy,
    .one `Policy.Types,
    .one `Policy.Queue,
    .one `Policy.QueueTheorems,
    .one `Policy.Debounce,
    .one `Policy.Retry,
    .one `Policy.Timer,
    .one `Route.Route,
    .one `Route.Bridge,
    .one `Route.Encoding,
    .one `Route.Exports,
    .one `Route.Model,
    .one `Route.Navigation,
    .one `Route.Theorems,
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
    .one `Syntax.Html,
    .one `Syntax.Component,
    .one `Syntax.Syntax,
    .one `Compiler.Emit,
    .one `Compiler.Foreign,
    .one `Compiler.Pinned,
    .one `Compiler.Profile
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

lean_exe compiler_test where
  srcDir := "lean/Web"
  root := `Compiler.PinnedTest

lean_exe compiler_emit_test where
  srcDir := "lean/Web"
  root := `Compiler.EmitTest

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
  roots := #[`Browser.Test.Fixture]
  globs := #[.one `Browser.Test.Fixture]

lean_lib IntegrationFixture where
  srcDir := "integration"
  roots := #[`CompilerFixture.Program, `BrowserFixture.Program, `TreeBrowserFixture.Program, `PolicyFixture.Program,
    `StringFixture.Program, `CodecFixture.Program, `RouteFixture.Program, `SyntaxFixture.Program]
  globs := #[.one `CompilerFixture.Program, .one `BrowserFixture.Program, .one `TreeBrowserFixture.Program,
    .one `PolicyFixture.Program, .one `StringFixture.Program, .one `CodecFixture.Program,
    .one `RouteFixture.Program, .one `SyntaxFixture.Program]

lean_exe compiler_fixture_native where
  srcDir := "integration"
  root := `CompilerFixture.Native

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
