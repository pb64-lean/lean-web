"""Resolved module sources for isolated development builds."""

def _snapshot_impl(ctx):
    tar = ctx.which("tar")
    if tar == None:
        fail("Source snapshots require GNU tar on PATH")
    ctx.watch(tar)
    ctx.symlink(tar, "tar")
    outputs = ["tar"]
    for module_file, name in ctx.attr.modules.items():
        root = ctx.path(module_file).dirname
        ctx.watch_tree(root)
        output = name + ".tar"
        result = ctx.execute([
            str(tar),
            "--sort=name",
            "--mtime=@0",
            "--owner=0",
            "--group=0",
            "--numeric-owner",
            "--exclude=./.git",
            "--exclude=./.lake",
            "--exclude=./bazel-*",
            "-cf", str(ctx.path(output)),
            "-C", str(root),
            ".",
        ])
        if result.return_code != 0:
            fail("Cannot archive %s: %s" % (name, result.stderr))
        outputs.append(output)
    ctx.file("BUILD.bazel", "exports_files(%s)\n" % repr(outputs))

_snapshot = repository_rule(
    implementation = _snapshot_impl,
    attrs = {"modules": attr.label_keyed_string_dict(mandatory = True)},
    environ = ["PATH"],
)

def _snapshots_impl(ctx):
    for module in ctx.modules:
        for snapshot in module.tags.snapshot:
            _snapshot(name = snapshot.name, modules = snapshot.modules)

module_snapshots = module_extension(
    implementation = _snapshots_impl,
    tag_classes = {
        "snapshot": tag_class(attrs = {
            "name": attr.string(mandatory = True),
            "modules": attr.label_keyed_string_dict(mandatory = True),
        }),
    },
)

def _runfile(ctx, file):
    return file.short_path[3:] if file.short_path.startswith("../") else ctx.workspace_name + "/" + file.short_path

def _inputs_impl(ctx):
    files = [ctx.file.extractor]
    modules = []
    for target, name in ctx.attr.modules.items():
        archive = target[DefaultInfo].files.to_list()
        if len(archive) != 1:
            fail("Expected one source archive for %s" % name)
        files.extend(archive)
        modules.append({"name": name, "archive": _runfile(ctx, archive[0])})
    output = ctx.actions.declare_file(ctx.label.name + ".json")
    ctx.actions.write(output, json.encode({"extractor": _runfile(ctx, ctx.file.extractor), "modules": modules}) + "\n")
    return [DefaultInfo(files = depset([output]), runfiles = ctx.runfiles(files = files + [output]))]

module_source_inputs = rule(
    implementation = _inputs_impl,
    attrs = {
        "extractor": attr.label(allow_single_file = True, mandatory = True),
        "modules": attr.label_keyed_string_dict(mandatory = True, allow_files = True),
    },
)
