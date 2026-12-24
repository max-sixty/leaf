"""What the page said of the elements an event names, kept with the event.

An event records ids, which are words only to whoever still holds its document: the
revision it names, or the message holding the widget. Admission holds that document, so
it records in the event's `facts` what a later reader would otherwise reopen the
document for (`event_contracts.recorded_facts`). A later revision or edit that rewords
or removes an option therefore changes nothing the user chose, and no description of an
event opens an earlier version. The served history, the undo offer, deliveries and `leaf page state`
all read these facts, whose schema (`$events.kinds.comment` in
`browser/runtime/kernel-registry.json`) says what each one holds. For an action or
report (`widget_facts`):

- An element's name is what the authoring contract calls it (`passages.element_name`): a
  widget's `label` (the registry's `$attributes`), else plain markup's caption. It is
  the rule the browser's `addressableName` reads off the live page.
- An element that encloses another named one, or that a move puts a unit into, has only
  a name: its words are those of everything in it, so a list would otherwise travel
  whole with every row pressed in it, and a column with every card moved to it. A widget
  whose members an action picks has only a name too, whether or not it picks any, and so
  does one whose unsent work changes: the work is in the action's `detail`, and one drag
  of a slider can record many changes. So does one whose own words the action sets
  (`rewrite`), since the new words are in its `detail`.
- Done names no option, so it says the ones its widget's `awaits.value` verb held as the
  user pressed it, in the words of the action that set them, or of Done's own document
  where the pick is authored, and what the user wrote beside them (`own_words`). An
  empty pick says nothing.

An action setting a value record (`action`, form `set`) carries the value as logged. The
page states no words for it: the record is one attribute of the widget, which no relation
HTML defines ties to another element's words, so a pick from a library's select reads as
its option's `value`, not the words the option shows.
"""

import re
from collections.abc import Iterable
from difflib import SequenceMatcher

from leaf.log.projection import (
    StateProjection,
    attribute_marks,
    logged_words,
    markup_value,
    rewritten_bodies,
)
from leaf.source.passages import Passages, element_name, fitted
from leaf.source.reading import SourceReading

# Bound what an event says of a whole element it names or a thread stands on, so an agent
# sees what a bare id points at without pulling a multi-KB element, such as a form.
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


def _in_force(
    reading: SourceReading, projection: StateProjection, acted_on: str | None = None
) -> Passages:
    """The words of `reading`'s document as the user reads them, with each draft they
    rewrote and suggestion they decided as it stands in `projection`. A move changes no
    words, so a list still says the members its document puts in it. The widget an
    action is made on (`acted_on`) reads as undecided: a second decision is on all the
    suggestion proposed, and the first took some of those words off the page."""
    logged = logged_words(projection)
    logged["decided"].pop(acted_on, None)
    return reading.decided_passages(**logged)


def described(
    reading: SourceReading, projection: StateProjection, identity: str
) -> dict | None:
    """One element as a thread about it names it: `tag`, `name`, and `says`, its words
    in force (`_in_force`) cut to what a reader shows (`anchor_context`). None where
    the document holds no element under the id."""
    node = _named_nodes(reading, [identity]).get(identity)
    if node is None or identity not in reading.spoken:
        return None
    name = element_name(node, reading.registry)
    return {
        "tag": node["tag"],
        "name": name,
        "says": fitted(
            _in_force(reading, projection).said(identity),
            len(name) + 1 + SECTION_EXCERPT_CHARS,
        ),
    }


def widget_facts(
    event: dict, reading: SourceReading, projection: StateProjection, received: int
) -> dict:
    """The `facts` of an action or report made in `reading`'s document, whose state just
    before it is `projection`. The agent has received the log through `received`."""
    widget, meaning, by_id = event["widget"], event["meaning"], reading.document.by_id
    entry = reading.registry[by_id[widget]["tag"]]
    acted = entry["verbs"][event["verb"]]
    value = (entry.get("awaits") or {}).get("value")
    spec = entry["verbs"].get(value) or {}
    facts: dict
    if (
        "answer" in meaning
        and meaning["depends"] == [widget]
        and event["verb"] != value
        and spec.get("unit") == "widget"
        and (spec.get("record") or {}).get("kind") == "attribute"
    ):
        if held := projection.actions.get((widget, widget, value)):
            pick, _spec = held
            picked, words = sorted(pick["detail"]["value"]), own_words(pick)
            said = {
                key: {
                    i: words for i, words in pick["facts"][key].items() if i in picked
                }
                for key in ("says", "names")
            }
        else:
            marks = attribute_marks(by_id, reading.spoken, reading.registry)
            picked, words = markup_value(widget, spec, by_id, marks), []
            said = _said(picked, reading, _in_force(reading, projection), set())
        facts = {**said, "picked": picked, **({"words": words} if words else {})}
    elif (now := rewrite(event)) is not None:
        unit = meaning["unit"]
        _verb, stood = rewritten_bodies(projection.actions).get(
            unit, (None, markup_value(unit, acted, by_id, {}))
        )
        facts = {
            "says": {},
            "names": element_names(reading, [widget]),
            "words": _changed(stood, now),
        }
        # This save takes the place of one the agent hasn't received, so it also names
        # what that one changed.
        held, _spec = projection.actions.get(
            (widget, unit, event["verb"]), (None, None)
        )
        if held and held["seq"] > received:
            changed = {*facts["words"], *held["facts"].get("words", [])}
            facts["words"] = [p for p in _paragraphs(now) if p in changed]
    else:
        passages = _in_force(reading, projection, widget)
        depends, record = meaning["depends"], meaning["state"]["record"] or {}
        named_only = (
            {event["detail"]["value"]} if record.get("kind") == "position" else set()
        )
        if acted.get("unsent") or record.get("kind") == "attribute":
            named_only.add(widget)
        facts = _said(depends, reading, passages, named_only)
        # A list a move names and nothing titles goes by its words, cut to fit.
        for i in named_only - {widget, *facts["names"]}:
            if words := passages.said(i):
                facts["names"][i] = fitted(words, SECTION_EXCERPT_CHARS)
    if acted.get("unsent"):
        facts["sent"] = False
    return facts


def _paragraphs(text: str) -> list[str]:
    return re.split(r"\n\s*\n", text.strip())


def _changed(was: str, now: str) -> list[str]:
    """The paragraphs of `now` that `was` doesn't hold where they stand."""
    old, new = _paragraphs(was), _paragraphs(now)
    steps = SequenceMatcher(None, old, new, autojunk=False).get_opcodes()
    return [p for step in steps if step[0] != "equal" for p in new[step[3] : step[4]]]


def _said(
    ids: list[str], reading: SourceReading, passages: Passages, named_only: set[str]
) -> dict:
    """What `ids`, elements an event names, say in `passages` and are called. An
    element in `named_only` or enclosing another of `ids` says nothing, and a long one,
    such as a form, says an excerpt."""
    named_only = named_only.union(*(passages.enclosing.get(i, ())[:-1] for i in ids))
    says = {
        i: fitted(words, SECTION_EXCERPT_CHARS)
        for i in ids
        if i not in named_only and (words := passages.said(i))
    }
    return {
        "says": says,
        "names": {
            i: name
            for i, name in element_names(reading, ids).items()
            if name != says.get(i)
        },
    }


def names(event: dict) -> dict[str, str]:
    """id → what the document of an action or report calls each element it names: its
    name, else its words."""
    return {**event["facts"]["says"], **event["facts"]["names"]}


def own_words(event: dict) -> list[str]:
    """What the user answered with in their own words (`$verbs.words`) in an action, or
    in the pick a Done confirms. A verb with no record may name a field of its own
    `words`."""
    recorded = (event["meaning"].get("state") or {}).get("record")
    return event["detail" if recorded else "facts"].get("words", [])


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
        return {
            "form": "choice",
            "chosen": [*chosen(detail["value"]), *own_words(event)],
        }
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
    if "picked" in event["facts"]:
        return {
            "form": "answer",
            "chosen": [*chosen(event["facts"]["picked"]), *own_words(event)],
        }
    return {"form": "verb", "verb": event["verb"]}


def rewrite(event: dict) -> str | None:
    """The words an action sets as its widget's own, as saving a draft does, or None."""
    state = (event.get("meaning") or {}).get("state") or {}
    sets = (state.get("record") or {}).get("kind") == "body"
    return event["detail"]["value"] if sets else None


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
