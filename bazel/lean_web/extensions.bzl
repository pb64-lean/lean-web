load("//bazel/lean_web/private:browser.bzl", _browsers = "browsers")
load("//bazel/lean_web/private:native-server.bzl", _native_runtime = "native_runtime")

visibility("public")

browsers = _browsers
native_runtime = _native_runtime
