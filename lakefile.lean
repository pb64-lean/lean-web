import Lake
open Lake DSL

package «lean-web» where
  version := v!"0.1.0"
  description := "Web library for Lean 4"
  license := "Apache-2.0"

@[default_target]
lean_lib Web where
  srcDir := "lean/Web"
  roots := #[`Web, `Core, `Html, `IR, `Runtime, `Compiler]
  globs := #[
    .one `Web,
    .one `Core.Core,
    .one `Core.Effect,
    .one `Core.Plan,
    .one `Core.PlanTheorems,
    .one `Core.Task,
    .one `Core.TaskTheorems,
    .one `Core.Transition,
    .one `Core.TransitionTheorems,
    .one `Html.Map,
    .one `Html.Model,
    .one `Html.ModelTheorems,
    .one `Html.Types,
    .one `IR.Model,
    .one `IR.ModelTheorems,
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

lean_lib IntegrationFixture where
  srcDir := "integration"
  roots := #[`CompilerFixture.Program]
  globs := #[.one `CompilerFixture.Program]

lean_exe compiler_fixture_native where
  srcDir := "integration"
  root := `CompilerFixture.Native
