load("@aspect_rules_js//js:defs.bzl", "js_test")

def node_test(name, src, data = [], node_options = [], **kwargs):
    kwargs.setdefault("copy_data_to_bin", False)
    js_test(
        name = name,
        entry_point = src,
        data = data,
        node_options = ["--preserve-symlinks", "--test"] + node_options,
        **kwargs
    )
