#include <lean/lean.h>
#include <lexbor/html/html.h>
#include <lexbor/dom/interfaces/character_data.h>
#include <lexbor/html/interfaces/template_element.h>

struct traversal {
    size_t remaining;
    size_t max_depth;
    const char *error;
};

static lean_object *text(const lxb_char_t *value, size_t length) {
    return lean_mk_string_from_bytes((const char *)(value == NULL ? (const lxb_char_t *)"" : value), length);
}

static lean_object *namespace_name(lxb_dom_node_t *node) {
    size_t length = 0;
    const lxb_char_t *name = lxb_ns_by_id(node->owner_document->ns, node->ns, &length);
    return text(name, length);
}

static lean_object *children(lxb_dom_node_t *first, size_t depth, struct traversal *state) {
    lean_object *result = lean_mk_empty_array();
    for (lxb_dom_node_t *node = first; node != NULL && state->error == NULL; node = node->next) {
        if (state->remaining == 0 || depth >= state->max_depth) {
            state->error = "HTML fragment tree limit exceeded";
            break;
        }
        state->remaining--;
        lean_object *value;
        if (node->type == LXB_DOM_NODE_TYPE_TEXT || node->type == LXB_DOM_NODE_TYPE_CDATA_SECTION) {
            lxb_dom_character_data_t *data = lxb_dom_interface_character_data(node);
            value = lean_alloc_ctor(0, 1, 0);
            lean_ctor_set(value, 0, text(data->data.data, data->data.length));
        } else if (node->type == LXB_DOM_NODE_TYPE_ELEMENT) {
            lxb_dom_element_t *element = lxb_dom_interface_element(node);
            lean_object *attributes = lean_mk_empty_array();
            for (lxb_dom_attr_t *attr = element->first_attr; attr != NULL; attr = attr->next) {
                if (state->remaining == 0) {
                    state->error = "HTML fragment attribute limit exceeded";
                    break;
                }
                state->remaining--;
                size_t length = 0;
                lean_object *item = lean_alloc_ctor(0, 3, 0);
                lxb_dom_node_t *attr_node = lxb_dom_interface_node(attr);
                const bool qualified = attr_node->ns == LXB_NS_XLINK || attr_node->ns == LXB_NS_XML || attr_node->ns == LXB_NS_XMLNS;
                lean_ctor_set(item, 0, qualified ? namespace_name(attr_node) : lean_mk_string(""));
                const lxb_char_t *name = lxb_dom_attr_qualified_name(attr, &length);
                lean_ctor_set(item, 1, text(name, length));
                const lxb_char_t *contents = lxb_dom_attr_value(attr, &length);
                lean_ctor_set(item, 2, text(contents, length));
                attributes = lean_array_push(attributes, item);
            }
            size_t length = 0;
            const lxb_char_t *name = lxb_dom_element_local_name(element, &length);
            lxb_dom_node_t *first_child = node->first_child;
            if (node->ns == LXB_NS_HTML && node->local_name == LXB_TAG_TEMPLATE) {
                lxb_dom_document_fragment_t *content = lxb_html_interface_template(node)->content;
                first_child = content == NULL ? NULL : lxb_dom_interface_node(content)->first_child;
            }
            value = lean_alloc_ctor(1, 4, 0);
            lean_ctor_set(value, 0, namespace_name(node));
            lean_ctor_set(value, 1, text(name, length));
            lean_ctor_set(value, 2, attributes);
            lean_ctor_set(value, 3, children(first_child, depth + 1, state));
        } else {
            continue;
        }
        result = lean_array_push(result, value);
    }
    return result;
}

LEAN_EXPORT lean_obj_res lean_web_parse_html_fragment(b_lean_obj_arg host, b_lean_obj_arg input,
                                                     size_t max_depth, size_t max_nodes) {
    lxb_html_document_t *document = lxb_html_document_create();
    struct traversal state = {max_nodes, max_depth, NULL};
    lean_object *nodes = NULL;
    if (document == NULL) {
        state.error = "HTML parser allocation failed";
    } else {
        document->dom_document.scripting = true;
        lxb_dom_element_t *context = lxb_dom_document_create_element(&document->dom_document,
            (const lxb_char_t *)lean_string_cstr(host), lean_string_size(host) - 1, NULL);
        lxb_dom_node_t *fragment = context == NULL ? NULL : lxb_html_document_parse_fragment(document,
            context, (const lxb_char_t *)lean_string_cstr(input), lean_string_size(input) - 1);
        if (fragment == NULL) state.error = "HTML fragment parsing failed";
        else nodes = children(fragment->first_child, 0, &state);
        lxb_html_document_destroy(document);
    }
    lean_object *result = lean_alloc_ctor(state.error == NULL ? 1 : 0, 1, 0);
    if (state.error != NULL) {
        if (nodes != NULL) lean_dec(nodes);
        lean_ctor_set(result, 0, lean_mk_string(state.error));
    } else {
        lean_ctor_set(result, 0, nodes);
    }
    return result;
}
