"""Event admission, registry and layer contracts, and page checks under a page's
vocabulary, with the helpers their test modules share."""

from interact_support import element_declaration


def _stateful_page_declaration(page_dir, tag="lf-local"):
    declaration = element_declaration(tag, upgrade=True)
    widgets = page_dir / "page" / "widgets"
    widgets.mkdir(parents=True, exist_ok=True)
    (widgets / f"{tag}.js").write_text("export function upgrade() {}\n")
    declaration["attributes"]["properties"]["value"] = {"type": "string"}
    state = {
        "unit": "widget",
        "record": {"kind": "value", "attr": "value"},
    }
    declaration["verbs"] = {"first": state}
    return declaration


def _value_verb(attr):
    """A widget-unit verb that records one attribute's value."""
    return {"unit": "widget", "record": {"kind": "value", "attr": attr}}


def __getattr__(name: str):
    """What the tests still running Leaf's Python server import from here
    (`old_server_support`)."""
    import old_server_support

    return getattr(old_server_support, name)
