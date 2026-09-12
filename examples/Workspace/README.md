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

`Model.lean` defines the data format, validation, and revision-checked mutations.
`App.lean` handles component transitions and typed effects; `View.lean` constructs
the rendered interface. Both browser and server use the compiled Lean model.
`provider.mjs` supplies cancellable HTTP requests, while `server.mjs` serializes
writes and replaces the data file atomically. Concurrent edits return a conflict;
refreshing keeps the unsaved draft so it can be reviewed and submitted again.

The same server serves the API and declared public assets. The standalone
deployment output is `bazel-bin/examples/Workspace/server`; copy the whole
directory and run it with Node 22.16:

```sh
node /path/to/server/server/main.mjs --site /path/to/server --host 0.0.0.0 --port 8081 --data /path/to/workspace.json
```

Keep the data file outside the site's public directory. Build metadata, source
maps, and server code remain private.

```sh
bazel test //examples/Workspace:all
lake build WorkspaceExample workspace_model_test workspace_app_test
```

Tests cover the Lean model and transitions, file persistence and concurrent
writes, and complete browser flows in Chromium, Firefox, and WebKit. In the UI,
`/` or Ctrl/Cmd+K focuses search, `N` opens a task, and Escape closes a dialog.
