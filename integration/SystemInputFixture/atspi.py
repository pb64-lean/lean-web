import sys
import json
import gi

gi.require_version("Atspi", "2.0")
from gi.repository import Atspi, GLib

Atspi.init()
loop = GLib.MainLoop()
GLib.timeout_add(150, lambda: loop.quit())
loop.run()


def descendants(node, depth=0):
    yield node
    if depth < 25:
        for index in range(node.get_child_count()):
            yield from descendants(node.get_child_at_index(index), depth + 1)


controls = []
acted = False
for node in descendants(Atspi.get_desktop(0)):
    attributes = node.get_attributes()
    if "id" not in attributes:
        continue
    interfaces = node.get_interfaces()
    if len(sys.argv) > 1 and attributes["id"] == sys.argv[1]:
        assert "Action" in interfaces
        assert Atspi.Action.do_action(node, 0)
        acted = True
    item = {
        "name": node.get_name(),
        "role": node.get_role_name(),
        "attributes": attributes,
        "description": node.get_description(),
        "states": [state.value_nick for state in node.get_state_set().get_states()],
        "interfaces": interfaces,
    }
    if "Text" in interfaces:
        item["text"] = Atspi.Text.get_text(node, 0, -1)
    if "Action" in interfaces:
        item["actions"] = [Atspi.Action.get_action_name(node, index) for index in range(Atspi.Action.get_n_actions(node))]
    controls.append(item)
if len(sys.argv) > 1:
    assert acted, "The requested accessible action was unavailable"
print(json.dumps(controls, ensure_ascii=False))
