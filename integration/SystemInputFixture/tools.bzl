def _system_tools_impl(ctx):
    nix_build = ctx.which("nix-build")
    if not nix_build:
        fail("System input tests require nix-build")
    nix_file = ctx.path(ctx.attr.nix_file)
    ctx.watch(nix_file)
    for dependency in ctx.attr.nix_file_deps:
        ctx.watch(ctx.path(dependency))
    expression = """
let p = import <nixpkgs> {};
in p.writeText "system-input-tools.json" (builtins.toJSON {
  xorg = "${p.xorg.xorgserver}";
  xdotool = "${p.xdotool}";
  setxkbmap = "${p.xorg.setxkbmap}";
  ibus = "${p.ibus-with-plugins.override { plugins = [p.ibus-engines.hangul]; }}";
  hangul = "${p.ibus-engines.hangul}";
  atspi = "${p.at-spi2-core}";
  glib = "${p.glib.bin}";
  glibLibrary = "${p.glib.out}";
  dbus = "${p.dbus}";
  python = "${p.python3.withPackages (ps: [ps.pygobject3 ps.dbus-python])}";
  orca = "${p.orca}";
  schemas = "${p.gsettings-desktop-schemas}";
  versions = {
    xorg = p.xorg.xorgserver.version;
    ibus = p.ibus.version;
    hangul = p.ibus-engines.hangul.version;
    atspi = p.at-spi2-core.version;
    orca = p.orca.version;
  };
})
"""
    result = ctx.execute([
        nix_build,
        "-I", "nixpkgs=" + str(nix_file),
        "-E", expression,
        "--out-link", str(ctx.path(".system-tools")),
    ], timeout = 3600, quiet = True)
    if result.return_code:
        fail("Pinned system input tools failed: " + result.stderr)
    output = result.stdout.strip().split("\n")[-1]
    ctx.file("tools.json", ctx.read(output))
    ctx.file("BUILD.bazel", 'exports_files(["tools.json"], visibility = ["//visibility:public"])\n')

_system_tools = repository_rule(
    implementation = _system_tools_impl,
    attrs = {
        "nix_file": attr.label(default = Label("@rules_lean//nix:default.nix"), allow_single_file = True),
        "nix_file_deps": attr.label_list(default = [
            Label("@rules_lean//nix:lean-overlay.nix"),
            Label("@rules_lean//nix:sources.json"),
        ], allow_files = True),
    },
)

def _system_input_impl(ctx):
    _system_tools(name = "lean_web_system_input")
    return ctx.extension_metadata(reproducible = True)

system_input = module_extension(implementation = _system_input_impl)
