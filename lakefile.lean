import Lake
open Lake DSL

package «lean-web» where
  version := v!"0.1.0"
  description := "Web library for Lean 4"
  license := "Apache-2.0"

@[default_target]
lean_lib Web where
  srcDir := "lean/Web"

lean_exe web_test where
  srcDir := "lean/Web"
  root := `Test.Main
