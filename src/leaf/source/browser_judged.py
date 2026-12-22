"""Whether a thread message's markup places a widget only a browser can judge
(`places_judged_widget`), read from its document and registry alone.

A widget's module can read content the static check only proves exists: a body of data
(`content: data`), such as a chart's Plot expression, a diagram's Mermaid source or a
diff, in a notation only the widget's module reads; page media an attribute names, such
as a screenshot pair whose two widths have to match; or native controls it reads as the
browser does, such as a playground's slider, whose step decides which values it holds,
and the `<output for>` that shows one. A page widget's module, below `/page/`, is code no
static check has read. No static reading can say whether that code throws or whether the
module can read that content. `page check` runs every page in a browser
(`pages/render_check/page_code.py`); a message is run the same way before it posts only
where it places such a widget, since most messages place none and each would wait on a
browser.

This module imports nothing of the browser run, so a message that needs no browser
loads none of it."""

from leaf.base.schema import MEDIA_DIR
from leaf.source.registry.contract import MODULES, body_is_data
from leaf.source.structure import SourceDocument

# Whatever they carry: a control that lacks its `name` is a mistake to report.
NATIVE_CONTROLS = "input, select, textarea, output"


def places_judged_widget(document: SourceDocument, registry: dict) -> bool:
    """Whether the document places a widget whose module reads what no static check
    has: a page widget's own code, a data widget's body, the page media its
    attributes name, or the native controls it holds. A widget the document never places
    never loads."""
    modules = registry[MODULES]
    if any(
        getattr(around, "tag", None) in modules
        for control in document.tree.select(NATIVE_CONTROLS)
        for around in control.ancestors
    ):
        return True
    return any(
        modules[record["tag"]].startswith("page/")
        or body_is_data(registry[record["tag"]])
        or any(
            isinstance(value, str) and value.startswith(f"/{MEDIA_DIR}/")
            for value in record["attrs"].values()
        )
        for record in document.lf_elements
        if record["tag"] in modules
    )
