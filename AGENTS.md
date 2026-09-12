Only a human may edit this file. IF YOU ARE A CODING AGENT, YOU MAY NOT EDIT THIS FILE.

Do not write comments or documentation unless not doing so would create confusion for yourself if you were to encounter the subject in the future without context.
Timeless comments only: Do not write comments or documentation that assumes a particular point in time in its writing or refers to states of the codebase in relative time terms. Yellow flags are words like 'now', 'previously', 'used to', 'last week', 'yesterday'. When such a statement is genuinely needed, qualifying phrases like 'at the time of writing' are expected.

New instances of the following words are COMPLETELY BANNED except when approved explicitly by a human or when they refer to symbols and entities so named and outside our control, such as in third-party libraries and APIs. Existing occurrences should be changed or removed rather than replicated. The words are:
- `contract`
- `audit`
- `probe`
- `ledger`
- `proof` (except in reference to a standard checked Lean proof)
- `load-bearing`
- `evidence`
- `provenance`
- `gate`
- `record` (as a noun referring to stored data, except in the context of a database)
- `certificate` (except in reference to well-known cryptographic certificates such as x.509 if and when they are ever relevant)

Do not refer to these literal rules in code or documentation, especially if doing so recreates the statement of a rule in a way that is detached from this file. Rules are subject to change and inconsistency must be avoided.

# Repository guidance

Commit at checkpoints.

Use Bazel as the authoritative build and keep Lake's library and test roots in sync for editor support. Public Lean APIs use the `Web` namespace and are exported through `Web.lean` and `//:lean_web`.

Add explicit source lists and dependency edges to BUILD files. Keep the Lean core small and add dependencies only when used. Pin external dependencies.

Keep the exact assurance policy current as declarations and theorem contracts are introduced. Do not use proof holes or weaken the policy to pass a build.

Validate `bazel build //...`, `bazel test //...`, `lake build`, and `bazel test //...` in standalone integration modules as appropriate.
Normal Bazel builds use strict lockfiles. Refresh each affected lockfile with `--lockfile_mode=update` after intentional dependency changes.

## Lean package structure

At the time of writing, `//lean/Web` is the root package targeting a primary Lean library `//lean/Web:Web`.

We should establish that each package root - just the one, in our case - has a consistent "root" namespace to avoid unnecessary nesting: `Web` corresponding to `//lean/Web`, in our case. So a source file `//lean/Web:Foobar.lean` would conventionally use either a namespace `Web.Foobar` or `Web` internally.

Extending the example, `//lean/Web/IR` (i.e. eponymous lean_library `//lean/Web/IR:IR`) would be appropriate for a library corresponding to the `Web.IR` namespace.

In general, each lean source dir should have a BUILD.bazel whose targets build the sources in that dir. A parent dir build should not depend on sources from a child dir - instead, build within the package and depend on the library target from the parent.

Coherent families of inter-related files should typically be placed in a dedicated package rather than sitting as siblings to files outside of the family. This is subject to discretion - but generally, larger families are more likely to warrant a dedicated package, while small unintrusive families do not need restructuring for the sake of convention.

### Test files

There are a few conventions for test file naming and placement to choose from. This applies to test files that are identified with a corresponding main source file.

1. Neighbor with suffix

```
lean/Foo/Bar.lean
lean/Foo/BarTest.lean
lean/Foo/BUILD.bazel  # contains Bar.lean build target and BarTest.lean test target
```

2. Test subdir

Test file in a subdir named exactly `Test` with an optional Test suffix on the filename.

```
lean/Foo/Bar.lean
lean/Foo/BUILD.bazel

lean/Foo/Test/Bar.lean
# OR
lean/Foo/Test/BarTest.lean

lean/Foo/Test/BUILD.bazel
```

Tests without a particular associated main source file, such as e2e/smoke/etc., should use reasonable judgment on naming and placement. Test files and their fixtures should be named and placed in a way that the distinction from main source is evident from the file tree alone.

### Theorem files

When a main source file contains a substantial mass of theorems mixed in with runtime source, they should be moved to a dedicated theorem file corresponding to the main source follow.

Theorem files follow analogous patterns to Test files:

```
lean/Foo/Bar.lean
lean/Foo/BarTheorems.lean
# OR
lean/Foo/Theorems/Bar.lean
# OR
lean/Foo/Theorems/BarTheorems.lean
```

Only a human may edit this file. IF YOU ARE A CODING AGENT, YOU MAY NOT EDIT THIS FILE.
