load("//bazel/lean_web/private:application.bzl", _browser_entry = "browser_entry", _wasm_application = "wasm_application", _wasm_browser_entry = "wasm_browser_entry")
load("//bazel/lean_web/private:browser.bzl", _browser_test = "browser_test")
load("//bazel/lean_web/private:css.bzl", _lean_stylesheet = "lean_stylesheet")
load("//bazel/lean_web/private:javascript.bzl", _lean_js_module = "lean_js_module")
load("//bazel/lean_web/private:native-server.bzl", _native_server = "native_server")
load("//bazel/lean_web/private:pages.bzl", _lean_document = "lean_document", _static_pages = "static_pages")
load("//bazel/lean_web/private:site.bzl", _static_preview = "static_preview", _static_site = "static_site", _wasm_static_site = "wasm_static_site")

visibility("public")

browser_entry = _browser_entry
wasm_browser_entry = _wasm_browser_entry
wasm_application = _wasm_application
browser_test = _browser_test
lean_js_module = _lean_js_module
lean_document = _lean_document
lean_stylesheet = _lean_stylesheet
native_server = _native_server
static_pages = _static_pages
static_preview = _static_preview
static_site = _static_site
wasm_static_site = _wasm_static_site
