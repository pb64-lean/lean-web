# Counter

A Lean-authored page running in a Wasm worker. Lean owns the model, event handlers,
view, stylesheet, document, and browser effects. `wasm_application` generates the
dispatch export and browser bootstrap; `static_preview` runs the native Lean server.

```sh
bazel run //examples/Counter:serve -- 8765
```

Open <http://localhost:8765/examples/counter>. The server listens on `0.0.0.0`.

```sh
bazel test //examples/Counter/...
```

The browser test covers Chromium, Firefox, and WebKit, including a narrow viewport
and ordinary HTTP. Set `--test_env=LEAN_WEB_COUNTER_URL=http://HOST:PORT/examples/counter`
to run it against a separately running server.
