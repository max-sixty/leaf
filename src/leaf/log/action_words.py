"""What an event's document said of the elements the event names, kept with the event.

An event records ids, which are words only to whoever still holds its document: the
revision it names, or the message holding the widget. Admission holds that document, so
it records there and then, in the event's `facts`, what a later reader would need it
for. A later revision or edit that rewords or removes an option therefore changes
nothing the user chose, and no reading of the log opens an earlier version. The served
history, the undo offer, deliveries and `leaf page state` all read these facts.

On an action or report (`widget_facts`):

- `says` holds the whole words of each element it names, by id. An element that only
  encloses another named one is left out, since its words repeat theirs and a list
  would otherwise travel whole with every row pressed in it. A child the user wrote
  through a `creates` verb is in no document, so its words are those they typed.
- `names` holds what the authoring contract calls an element (`passages.element_name`):
  a widget's `label` (the registry's `$attributes`), else plain markup's caption. It is
  the rule the browser's `addressableName` reads off the live page. An element with
  neither goes by its words, so `names` lists only a name that `says` doesn't hold.
- `picked` is on a Done, which names no option: the ids its widget's `awaits.value` verb
  held as the user pressed it, whose words are those of the action that set them, or of
  Done's own document where the pick is authored. An empty pick says nothing.
- `sent` is false where the verb records work the user hasn't sent (`$verbs.unsent`), as
  the document they acted in declared it.

On a message or a rewrite of one (`event_contracts.recorded_facts`):

- `element` is the element its anchor names (`described`), so a thread about the
  element, or moved onto it off words a revision rewrote (`moved`), names it after a
  later revision takes it away too, as a quoted passage keeps its words.
- `names` holds the name of each element on screen as the user wrote (`viewing`).
- `unsent` holds the work the user hadn't sent on the widgets the message is about.

An action setting a value record (`action`, form `set`) carries the value as logged. The
page states no words for it: the record is one attribute of the widget, which no relation
HTML defines ties to another element's words, so a pick from a library's select reads as
its option's `value`, not the words the option shows.
"""

from collections.abc import Iterable

from leaf.log.projection import StateProjection, attribute_marks, markup_value
from leaf.source.passages import collapse, created_words, element_name, fitted
from leaf.source.reading import SourceReading
from leaf.source.registry.contract import created_child

# Bound excerpts attached to threads on a whole element without a quote so an agent
# sees what a bare element id points at without pulling a multi-KB element.
SECTION_EXCERPT_CHARS = 400


def _nodes(content: list):
    for node in content:
        if not isinstance(node, str):
            yield node
            yield from _nodes(node["content"])


def _named_nodes(reading: SourceReading, ids: Iterable[str]) -> dict[str, dict]:
    wanted = set(ids)
    return {
        identity: node
        for node in _nodes(reading.document.authoring.content)
        if (identity := node["attrs"].get("id")) in wanted
    }


def element_names(reading: SourceReading, ids: Iterable[str]) -> dict[str, str]:
    """What the document calls each of `ids` that it names (`passages.element_name`)."""
    return {
        identity: name
        for identity, node in _named_nodes(reading, ids).items()
        if (name := element_name(node, reading.registry))
    }


def described(reading: SourceReading, identity: str) -> dict | None:
    """One element as a thread about it names it: its tag, its `name` and what it
    `says`, cut to what a reader shows (`anchor_context`), or None where the document
    holds no element under the id."""
    node = _named_nodes(reading, [identity]).get(identity)
    if node is None or identity not in reading.spoken:
        return None
    name = element_name(node, reading.registry)
    return {
        "tag": node["tag"],
        "name": name,
        "says": fitted(
            reading.spoken[identity].words, len(name) + 1 + SECTION_EXCERPT_CHARS
        ),
    }


def widget_facts(
    event: dict, reading: SourceReading, projection: StateProjection
) -> dict:
    """The `facts` of an action or report made in `reading`'s document, whose state just
    before it is `projection`."""
    widget, meaning, by_id = event["widget"], event["meaning"], reading.document.by_id
    entry = reading.registry[by_id[widget]["tag"]]
    value = (entry.get("awaits") or {}).get("value")
    spec = entry["verbs"].get(value) or {}
    if (
        "answer" in meaning
        and event["verb"] != value
        and spec.get("unit") == "widget"
        and (spec.get("record") or {}).get("kind") == "attribute"
    ):
        if held := projection.actions.get((widget, widget, value)):
            pick, _spec = held
            picked = sorted(pick["detail"]["value"])
            said = {
                key: {
                    i: words for i, words in pick["facts"][key].items() if i in picked
                }
                for key in ("says", "names")
            }
        else:
            marks = attribute_marks(by_id, reading.spoken, reading.registry)
            picked = markup_value(widget, spec, by_id, marks)
            said = _said(widget, picked, reading, {})
        facts = {**said, "picked": picked}
    else:
        # The children the user wrote: those in force, and the one this action creates.
        written = {
            unit: child["facts"]["says"].get(unit, "")
            for (_widget, unit, _verb), (child, spec) in projection.actions.items()
            if spec.get("creates")
        }
        if child := created_child(event, meaning["state"]):
            written[child[0]] = collapse(created_words(child[1]))
        facts = _said(widget, meaning["depends"], reading, written)
    if entry["verbs"][event["verb"]].get("unsent"):
        facts["sent"] = False
    return facts


def _said(widget: str, ids: list[str], reading: SourceReading, written: dict) -> dict:
    """What `ids`, elements an event on `widget` names, say and are called. `written`
    holds the words of the children the user wrote, by id."""
    spoken = reading.spoken
    words = {i: spoken[i].words for i in ids if i in spoken}
    enclosing = {outer for i in words for outer in spoken[i].within[:-1]}
    if added := {i: written[i] for i in ids if i not in words and written.get(i)}:
        words |= added
        enclosing.add(widget)
    says = {i: said for i, said in words.items() if said and i not in enclosing}
    # An enclosing element that a move names goes by its words where it has no name.
    called = {**words, **element_names(reading, ids)}
    return {
        "says": says,
        "names": {
            i: name
            for i, name in called.items()
            if name and name != says.get(i) and not (i == widget and i in enclosing)
        },
    }


def names(event: dict) -> dict[str, str]:
    """id → what the document of an action or report calls each element it names: its
    name, else its words."""
    return {**event["facts"]["says"], **event["facts"]["names"]}


def action(event: dict) -> dict:
    """What an action did, in its record form's terms and its own document's words: the
    reading a history row and an undo offer both carry."""
    # Only the log knows which operation the same verb named when the user acted.
    meaning, detail, called = event["meaning"], event["detail"], names(event)
    spec = meaning["state"]
    record = spec["record"] or {}

    def chosen(ids: list[str]) -> list[str]:
        return [called.get(i, i) for i in ids]

    if record.get("kind") == "attribute":
        return {"form": "choice", "chosen": chosen(detail["value"])}
    if record.get("kind") == "position":
        [unit] = chosen([meaning["unit"]])
        # A widget that orders its own members is named once, as the widget.
        if detail["value"] == event["widget"]:
            return {"form": "move", "unit": unit}
        [to] = chosen([detail["value"]])
        return {"form": "move", "unit": unit, "to": to}
    if record.get("kind") == "body":
        return {"form": "edit"}
    if record.get("kind") == "value":
        return {"form": "set", "value": detail["value"]}
    if spec["creates"]:
        [words] = chosen([meaning["unit"]])
        return {"form": "add", "words": words}
    if "picked" in event["facts"]:
        return {"form": "answer", "chosen": chosen(event["facts"]["picked"])}
    return {"form": "verb", "verb": event["verb"]}


def _placing_message(thread: dict, element: str) -> dict | None:
    """The latest message in `thread` whose anchor named `element`."""
    return next(
        (
            message
            for message in reversed(thread["msgs"])
            if (message.get("anchor") or {}).get("element") == element
        ),
        None,
    )


def _placed_element(message: dict) -> dict | None:
    return message.get("facts", {}).get("element")


def anchored_element(anchor: dict | None) -> str | None:
    """The id of the whole element `anchor` names, or None for an anchor on words or
    a datum, or none."""
    if not anchor or "quote" in anchor or "datum" in anchor:
        return None
    return anchor.get("element") or None


def _standing(thread: dict) -> dict | None:
    """Where `thread` stands, or, while it is detached, the anchor it opened on."""
    return thread["anchor"] or thread["root"].get("anchor")


def about_element(thread: dict) -> str | None:
    """The id of the element `thread` is about (`_standing`), or None
    (`anchored_element`)."""
    return anchored_element(_standing(thread))


def thread_element(thread: dict) -> dict | None:
    """The element `thread` is about (`about_element`), as the revision of the latest
    message whose anchor names it read it, which the message records (`facts.element`).
    None where the thread is about no element or no message records it."""
    named = about_element(thread)
    if named is None:
        return None
    placing = _placing_message(thread, named)
    return _placed_element(placing) if placing is not None else None


def anchor_context(thread: dict) -> dict[str, str] | None:
    """The heading and bounded excerpt of the element a thread on a whole element
    points at (`_standing`), or None where the thread already carries words or targets
    a narrower anchor."""
    about = _standing(thread)
    if not about or any(key in about for key in ("quote", "datum", "part", "name")):
        return None
    named = about.get("element")
    if not named:
        return None
    placing = _placing_message(thread, named)
    if placing is None or (placing.get("drawing") or {}).get("says"):
        return None
    element = _placed_element(placing)
    if element is None:
        return None
    result: dict[str, str] = {}
    name = element["name"]
    says = element["says"]
    if name:
        result["name"] = name
    body = says[len(name) :].lstrip() if name and says.startswith(name) else says
    if body:
        result["excerpt"] = fitted(body, SECTION_EXCERPT_CHARS)
    return result or None
