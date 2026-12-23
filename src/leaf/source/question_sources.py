"""The widgets a document declares that can ask the user, read from its markup and
vocabulary alone.

A widget asks by declaring `awaits` (`entry_asks`), unless it stands in an
exhibit, where it is shown rather than asked (`structure.shown_in`). Its prompt is the
name of the group the author declares round it, or else its own (`widget_groups`). Every
reading of a document's questions against the log starts from its asking widgets and
their prompts (`QuestionSources`, `questions.page_question_readings`), and the
log records which of them asked in a revision once another replaces it (`asking_ids`).
Nothing here reads the log."""

from typing import NamedTuple

from leaf.source.passages import element_name
from leaf.source.registry.contract import matches_when
from leaf.source.structure import (
    SourceDocument,
    enclosing_widgets,
    sends_form,
    shown_in,
)


def entry_asks(entry: dict) -> bool:
    """Whether a widget can originate a question when its predicate holds."""
    return entry.get("awaits") is not None


def asks(record: dict, registry: dict) -> bool:
    """Whether a widget's markup makes it ask the user, by what its declaration's `awaits`
    says of the element (`$awaits` in `browser/registry.json`): its authored attributes
    match `when` and, where it declares `submits`, it holds a form the user can send."""
    awaits = (registry.get(record["tag"]) or {}).get("awaits")
    return (
        awaits is not None
        and matches_when(record["attrs"], awaits.get("when"))
        and (not awaits.get("submits") or sends_form(record, registry))
    )


def group_tags(registry: dict) -> list[str]:
    """The tags the vocabulary declares a named group (`reading-role: group`), such as
    the default package's `lf-group`."""
    return sorted(
        tag
        for tag, entry in registry.items()
        if isinstance(entry, dict) and entry.get("reading-role") == "group"
    )


def widget_groups(document: SourceDocument, registry: dict):
    """Each widget in `document` that can ask, as its record
    (`SourceDocument.lf_elements`) and its question: the innermost named group round
    it (`group_tags`), or None. The group's resolved name (`passages.element_name`: its
    `label`, else its opening heading or `<hgroup>`) is the widget's prompt, and the
    group is where the question stands and going to it starts while it holds no other
    (`records/work/place.js` in the browser). Python reads only the authored
    source, so a group the runtime draws holds no question. A widget set among words
    (`inline`), such as a suggestion, has none: its sentence and its own words name it.

    A named group is one of Leaf's own elements, so it is in the chain of Leaf
    elements the element index records round each widget
    (`structure.enclosing_widgets`), and this reads it from there rather than walking
    the document.

    The author declares the question's region on an element of Leaf's own, and Leaf
    reads no arbitrary heading outside a group and no ARIA to find one: the group
    bounds the question, and derives its name from its opening heading (or `label`
    override) without inferring a region around an ungrouped widget."""
    groups = set(group_tags(registry))
    for record in document.lf_elements:
        entry = registry.get(record["tag"]) or {}
        if not entry_asks(entry):
            continue
        group = None
        if not entry.get("inline"):
            group = next(
                (held for held in enclosing_widgets(record) if held["tag"] in groups),
                None,
            )
        yield record, group


class QuestionSources(NamedTuple):
    """The widgets one document declares that can ask the user, read under one
    vocabulary.

    `asking` holds each declared widget, with whether it stands inside an exhibit
    (`structure.shown_in`).
    `prompts` maps each one's id to its prompt: `text`, the words naming it, its group's
    name (`widget_groups`) or else its own, and `target`, the id of the element going
    to it starts at, its group or else itself.

    These depend on the document and the vocabulary alone, so a stored revision's
    reading holds them across requests (`reading.SourceReading`), and each reading
    against the log, such as admission's before and after an event, reads only what
    the log decides."""

    asking: tuple[tuple[dict, bool], ...]
    prompts: dict[str, dict]


def question_sources(source, registry: dict) -> QuestionSources:
    """Read `QuestionSources` from a page document or a thread structure,
    whose fragments each hold one message's markup."""
    documents = (
        list(source.fragments.values()) if hasattr(source, "fragments") else [source]
    )

    asking = []
    prompts = {}
    for document in documents:
        for record, group in widget_groups(document, registry):
            asking.append((record, shown_in(record, registry)))
            if identity := record["attrs"].get("id"):
                owner = group or record
                node = document.authoring.node_of(owner) or owner
                prompts[identity] = {
                    "text": element_name(node, registry),
                    "target": (group["attrs"].get("id") if group else None) or identity,
                }
    return QuestionSources(tuple(asking), prompts)


def asking_ids(sources: QuestionSources, registry: dict) -> frozenset[str]:
    """The ids of the widgets in `sources` that ask the user: each outside an exhibit
    whose markup makes it ask (`asks`)."""
    return frozenset(
        record["attrs"]["id"]
        for record, shown in sources.asking
        if not shown and "id" in record["attrs"] and asks(record, registry)
    )
