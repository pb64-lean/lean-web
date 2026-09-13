load("@aspect_rules_js//js:defs.bzl", "js_test")

visibility("//bazel/lean_web")

def _browser_repository_impl(ctx):
    nix_build = ctx.which("nix-build")
    if not nix_build:
        fail("Browser tests require nix-build on PATH")
    nix_file = ctx.path(ctx.attr.nix_file)
    ctx.watch(nix_file)
    for dependency in ctx.attr.nix_file_deps:
        ctx.watch(ctx.path(dependency))
    paths = []
    attributes = ["playwright-driver", "playwright-driver.browsers"]
    if ctx.os.name == "linux":
        attributes.append("mesa.drivers")
    for attribute in attributes:
        result = ctx.execute([
            nix_build,
            "-I", "nixpkgs=" + str(nix_file),
            "-E", "import <nixpkgs> { config = {}; overlays = []; }",
            "-A", attribute,
            "--out-link", str(ctx.path("." + attribute)),
        ], timeout = 3600, quiet = True)
        if result.return_code:
            fail("Pinned browser build failed: " + result.stderr)
        paths.append(result.stdout.strip().split("\n")[-1])
    package = json.decode(ctx.read(paths[0] + "/package.json"))
    if package["version"] != "1.50.1":
        fail("Expected Playwright 1.50.1, received " + package["version"])
    ctx.file("tools.json", json.encode({
        "driver": paths[0] + "/index.mjs",
        "browsers": paths[1],
        "playwright": package["version"],
        "mesa": paths[2] if len(paths) > 2 else "",
    }))
    ctx.file("BUILD.bazel", 'exports_files(["tools.json"], visibility = ["//visibility:public"])\n')

_browser_repository = repository_rule(
    implementation = _browser_repository_impl,
    attrs = {
        "nix_file": attr.label(default = Label("@rules_lean//:nixpkgs.nix"), allow_single_file = True),
        "nix_file_deps": attr.label_list(default = [Label("@rules_lean//:nixpkgs.json")], allow_files = True),
    },
)

def _browser_extension_impl(ctx):
    _browser_repository(name = "lean_web_browsers")
    return ctx.extension_metadata(reproducible = True)

browsers = module_extension(implementation = _browser_extension_impl)

def browser_test(name, src, data = [], env = {}, node_options = [], **kwargs):
    tools = Label("@lean_web_browsers//:tools.json")
    kwargs.setdefault("copy_data_to_bin", False)
    js_test(
        name = name,
        entry_point = src,
        node_options = ["--preserve-symlinks"] + node_options,
        data = data + [tools],
        env = dict(env, LEAN_WEB_BROWSER_TOOLS = "$(rootpath %s)" % tools),
        **kwargs
    )
