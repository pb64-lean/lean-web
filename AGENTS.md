# Repository guidance

Use Bazel as the authoritative build and keep Lake's library and test roots in
sync for editor support. Public Lean APIs use the `Web` namespace and are
exported through `Web.lean` and `//:lean_web`.

Add explicit source lists and dependency edges to BUILD files. Keep the Lean
core small and add dependencies only when used. Pin external dependencies to
immutable revisions; the downstream fixture owns its own root configuration.

Keep the exact assurance policy current as declarations and theorem contracts
are introduced. Do not use proof holes or weaken the policy to pass a build.
Document current behavior and distinguish models, proofs, and runtime effects.

Validate `bazel build //...`, `bazel test //...`, `lake build`,
`lake exe web_test`, and `bazel test //...` in `integration/downstream`.
Normal Bazel builds use strict lockfiles. Refresh each affected lockfile with
`--lockfile_mode=update` after intentional dependency changes, then validate
again with `--lockfile_mode=error`.
