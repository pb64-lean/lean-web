# Harbor workspace

A shared task-management website built from compiled Lean components. It includes
project pages, personal tasks, activity, search, combined filters, sorting, list
and board views, task editing, completion, deletion with undo, and a responsive
layout with keyboard navigation.

From the repository root:

```sh
bazel run //examples/Workspace:server -- --host 0.0.0.0 --port 8081
```

Open `http://localhost:8081/`, or use the server machine's address from another
device. The server creates a seeded workspace at
`~/.local/share/lean-web/workspace.json`. Use `--data /absolute/path/workspace.json`
to select a different file. Changes survive a server restart. Use one server
process per data file.

This example has one shared workspace and no sign-in. Everyone who can reach the
server can edit it. “My tasks” selects Maya's assignments; it does not establish
a user identity. Projects and team members are predefined.

The production browser application is authored in Lean, including its document
and stylesheet. The `wasm_application` build macro generates the dispatcher,
worker bootstrap, WebAssembly bundle, and deployable site from the application
settings in `Main.lean`. The HTTP client uses the generic Wasm effect interpreter;
the Wasm site needs no custom browser provider or handwritten browser entry.

Both browser and server use the Lean model. `Server/Native.lean` serves requests;
`Server/Storage.lean` serializes writes and replaces the data file atomically.
Concurrent edits return a conflict; refreshing keeps the unsaved draft so it can
be reviewed and submitted again.

The native server serves the API and declared public assets. Build the standalone
deployment with `bazel build //examples/Workspace:server_artifact`. Copy the whole
`bazel-bin/examples/Workspace/Server/server_artifact` directory, including its
native runtime, and start its launcher:

```sh
/path/to/server_artifact/run --host 0.0.0.0 --port 8081 --data /path/to/workspace.json
```

Keep the data file outside the site's public directory. Build metadata, source
maps, and server code remain private.

```sh
bazel test //examples/Workspace/...
lake build WorkspaceExample workspace_model_test workspace_app_test workspace_main_test workspace_client_test
```

Tests cover the Lean model and transitions, file persistence and concurrent
writes, and complete browser flows in Chromium, Firefox, and WebKit. Stylesheet
comparisons use `Test/reference.css` across viewport sizes and interaction states. In the UI,
`/` or Ctrl/Cmd+K focuses search, `N` opens a task, and Escape closes a dialog.
