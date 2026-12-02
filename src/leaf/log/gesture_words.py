"""What the ids a widget gesture names say, read in the gesture's own document.

A gesture is recorded as ids: the widget, the unit it folds on, the options it
picked. They are words only to whoever still holds the document. The reading is
the gesture's own document, the revision it names or the message holding the widget
as it read when the user made the gesture, under the vocabulary that document was
written in, so a later version or edit that reworded or removed an option does not
change what the user chose. Deliveries,
the transcript, the served history and the undo offer state a gesture through this
one reading.

Done names no option: on a widget whose `awaits.value` verb records the pick
as a set of ids, Done says that verb's state when the user pressed it, worded by the
action that set it, or by Done's own document where the pick is authored. The pick
is derived from the log before Done rather than stamped at admission, so Done keeps
resting on its widget alone; one walk of the log serves every Done of a document.
An empty pick says nothing.

A child a user wrote through a `creates` verb is in no document; the action that
created it carries its words, and both readings take them from the latest such
action at or before the gesture, since an undone add frees its id for another.

Two readings of an element come out of that document. `says` is its whole words.
`name` is what the authoring contract calls it away from itself
(`passages.element_name`): a widget's `label` attribute (the registry's
`$attributes`), else plain markup's caption (`passages.caption_node`). It is the
rule the browser's `addressableName` reads off the live page, read here off the
document the gesture was made in. A void native form control (such as `<input>`)
holds no words of its own, so both readings fall back to the words of its first
associated `<label>` (`for="id"` or enclosing `<label>`), matching the browser's
`HTMLInputElement.labels[0]`.

A comment on a whole element names it by id too, and a thread an agent moves names
the element it moves to. Where a later version took that element away, the thread
names it as the version of the message that placed the thread on it read it
(`element`), as a quoted passage keeps its words.

A gesture setting a value record (`gesture`, form `set`) carries the value as
logged. The page states no words for it: the record is one attribute of the widget,
which no relation HTML defines ties to another element's words, so a pick from a
library's select reads as its option's `value`, not the words the option shows.
"""

from collections.abc import Callable
from functools import cached_property
from pathlib import Path

from leaf.log.events import (
    InForce,
    ThreadStructure,
    event_document,
    logged_fragment,
    message_wording,
    thread_structure,
)
from leaf.log.projection import attribute_marks, markup_value, state_projection
from leaf.source.passages import (
    collapse,
    created_words,
    element_name,
    enclosing_of,
    fitted,
    named_words,
)
from leaf.source.reading import SourceReading
from leaf.source.registry.contract import event_spec
from leaf.source.revision_artifact import read_revision

# revision → its immutable document read under the registry captured with it.
RevisionReader = Callable[[int], SourceReading]


def revisions_on_disk(page_dir: Path) -> RevisionReader:
    return lambda revision: read_revision(page_dir, revision)


def _nodes(content: list):
    for node in content:
        if not isinstance(node, str):
            yield node
            yield from _nodes(node["content"])


# HTML §4.10.4 labelable elements (`<input type="hidden">` excluded below).
_LABELABLE = frozenset(
    {"button", "input", "meter", "output", "progress", "select", "textarea"}
)


def _is_labelable(node: dict | None) -> bool:
    """Whether `node` is an HTML §4.10.4 labelable element."""
    return (
        node is not None
        and node["tag"] in _LABELABLE
        and (
            node["tag"] != "input"
            or (node["attrs"].get("type") or "").lower() != "hidden"
        )
    )


def _label_target(label: dict) -> str | None:
    """The id of the control `<label>` labels: its `for` attribute, else its first
    labelable descendant's `id`."""
    if "for" in label["attrs"]:
        return label["attrs"]["for"] or None
    for child in _nodes(label["content"]):
        if _is_labelable(child):
            return child["attrs"].get("id") or None
    return None


class _Document:
    """One document a gesture names: its words, its element nodes, its vocabulary."""

    def __init__(
        self,
        contents: list[list],
        spoken_reading: dict,
        registry: dict,
        by_id: dict,
        revision: int | None,
    ):
        self.contents = contents
        self.spoken = spoken_reading
        self.registry = registry
        self.by_id = by_id
        self.revision = revision
        # Done id → the action holding its pick (`GestureWords._held`).
        self.held: dict[str, dict | None] | None = None

    @cached_property
    def nodes(self) -> dict:
        return {
            node["attrs"]["id"]: node
            for content in self.contents
            for node in _nodes(content)
            if node["attrs"].get("id")
        }

    def name(self, node: dict) -> str:
        return element_name(node, self.registry)

    @cached_property
    def labels(self) -> dict[str, str]:
        """control id → the words of its first associated `<label>`."""
        found: dict[str, str] = {}
        for content in self.contents:
            for node in _nodes(content):
                if node["tag"] != "label":
                    continue
                target = _label_target(node)
                if (
                    target
                    and target not in found
                    and _is_labelable(self.nodes.get(target))
                    and (words := named_words(node, self.registry))
                ):
                    found[target] = words
        return found

    @cached_property
    def marks(self) -> dict:
        return attribute_marks(self.by_id, self.spoken, self.registry)


class GestureWords:
    """Readings of each document a page's gestures name, parsed once per document.

    `registry` is the active one, which thread markup reads under for the page's
    whole lifetime; a page revision keeps the registry captured with it."""

    def __init__(self, events: list, registry: dict, revisions: RevisionReader):
        self.events = events
        self.registry = registry
        self.revisions = revisions
        self.by_id = {event["id"]: event for event in events}
        self._documents: dict[int | str, _Document] = {}
        self._voices: dict[str, tuple[dict, list]] = {}

    @cached_property
    def _threads(self) -> ThreadStructure:
        return thread_structure(self.events)

    def _document(self, event: dict) -> _Document | None:
        if event.get("meaning") is None:
            return None
        document = event_document(event)
        if document["kind"] == "thread":
            message = self._threads.holders.get(event["widget"])
            if message is None:
                return None
            wording = message_wording(
                self._threads, message, event.get("seq", self.events[-1]["seq"])
            )
            key = wording["id"]
            if key not in self._documents:
                fragment = logged_fragment(wording)
                if fragment is None:
                    return None
                self._documents[key] = _Document(
                    [fragment.authoring.content],
                    SourceReading(fragment, self.registry).spoken,
                    self.registry,
                    fragment.by_id,
                    None,
                )
            return self._documents[key]
        return self._version(document["revision"])

    def _version(self, revision: int) -> _Document:
        if revision not in self._documents:
            reading = self.revisions(revision)
            self._documents[revision] = _Document(
                [reading.document.authoring.content],
                reading.spoken,
                reading.registry,
                reading.document.by_id,
                revision,
            )
        return self._documents[revision]

    def element(self, revision: int, identity: str) -> dict | None:
        """What one element of a page version was: its tag, its `name` and what it
        `says`, or None where that version holds no element with the id."""
        document = self._version(revision)
        # The passage reading the revision holds keys every id it has, so an id the
        # version never held, such as one in an agent's message, walks no nodes.
        said = document.spoken.get(identity)
        if said is None or (node := document.nodes.get(identity)) is None:
            return None
        name = document.name(node)
        says = said.words
        if (not name or not says) and (label := document.labels.get(identity)):
            name = name or label
            says = says or label
        return {"tag": node["tag"], "name": name, "says": says}

    def _voice(self, event: dict) -> tuple[dict, list]:
        """The gesture whose document words `event`, and the ids it names there.

        An undo names its gesture's elements, and Done on a group its pick."""
        if event["kind"] == "undo":
            event = self.by_id.get(event["undoes"], event)
        if event["id"] not in self._voices:
            meaning = event.get("meaning") or {}
            pick = self._pick(event) if "answer" in meaning else None
            self._voices[event["id"]] = pick or (
                event,
                meaning.get("depends") or [event.get("widget")],
            )
        return self._voices[event["id"]]

    def _value_verb(self, event: dict) -> str | None:
        """The widget's `awaits.value` verb where `event` answers through another
        verb and that one records a set of ids on the widget, in `event`'s document."""
        if "answer" not in (event.get("meaning") or {}):
            return None
        entry = self.declaration(event)
        verb = (entry.get("awaits") or {}).get("value")
        spec = entry.get("verbs", {}).get(verb)
        if (
            verb == event["action"]
            or spec is None
            or spec["unit"] != "widget"
            or (spec.get("record") or {}).get("kind") != "attribute"
        ):
            return None
        return verb

    def _held(self, document: _Document) -> dict[str, dict | None]:
        """Done id → the action holding its value verb's state just before it, for
        each Done this document answers in.

        One walk of the log serves every Done of the document, as `InForce` reads
        what each event changed: the fold of the document classifies the actions,
        then undos withdraw and the document's version notes restate where they
        fall. No version restates a message's markup (`thread_markup_reading`)."""
        if document.held is None:
            classified = state_projection(
                self.events,
                document.by_id,
                document.spoken,
                document.registry,
                document.revision,
            ).classified
            in_force = InForce(enclosing_of(document.spoken))
            document.held = {}
            for event in self.events:
                if event["kind"] == "undo":
                    in_force.withdraw(event["undoes"])
                elif event["kind"] == "note":
                    if document.revision is not None and (
                        event["revision"] <= document.revision
                    ):
                        in_force.restate(event)
                elif event["kind"] == "action" and event["id"] in classified:
                    if self._document(event) is document and (
                        verb := self._value_verb(event)
                    ):
                        widget = event["widget"]
                        document.held[event["id"]] = in_force.winner(
                            (widget, widget, verb)
                        )
                    in_force.admit(event)
        return document.held

    def _pick(self, done: dict) -> tuple[dict, list] | None:
        """What the widget's `awaits.value` verb held when `done` answered with
        another verb: the action holding it and its ids, or `done` and the ids its
        document authored. None where `_value_verb` names no such verb."""
        verb = self._value_verb(done)
        document = self._document(done)
        if verb is None or document is None:
            return None
        held = self._held(document).get(done["id"])
        if held is not None:
            return held, sorted(held["detail"]["value"])
        spec = document.registry[document.nodes[done["widget"]]["tag"]]["verbs"][verb]
        return done, markup_value(done["widget"], spec, document.by_id, document.marks)

    @cached_property
    def _creations(self) -> dict[str, list[tuple[int, dict]]]:
        """id → (log position, action) for each `creates` action that wrote a child
        with that id, in log order. An undone add frees its id for a later one."""
        creations: dict[str, list[tuple[int, dict]]] = {}
        for position, event in enumerate(self.events):
            meaning = event.get("meaning") or {}
            if event["kind"] == "action" and "creates" in meaning:
                creations.setdefault(meaning["unit"], []).append((position, event))
        return creations

    @cached_property
    def _positions(self) -> dict[str, int]:
        return {event["id"]: position for position, event in enumerate(self.events)}

    def _created(self, gesture: dict, identity: str) -> str | None:
        """The words a user-written child had when `gesture` named it: those of the
        latest action creating that id at or before the gesture, as the child
        shows them (`created_words`)."""
        at = self._positions.get(gesture["id"], len(self.events))
        creators = [
            event
            for position, event in self._creations.get(identity, ())
            if position <= at
        ]
        if not creators:
            return None
        creator = creators[-1]
        # Admission stored the child's tag; only the name of the detail field that
        # carries its words is left to the creator's declaration.
        creates = (
            self.declaration(creator)
            .get("verbs", {})
            .get(creator["action"], {})
            .get("creates")
        )
        if not creates:
            return None
        return collapse(created_words(creator["detail"][creates["words"]]))

    def says(self, event: dict) -> dict[str, str]:
        """id → what it says, for the elements one gesture names.

        An undo names its gesture's elements, and Done on a group its pick
        (`_voice`). A child a user wrote says the words its creating action gave
        it, and its sender encloses it. An element that only encloses another named
        one is left out: its words repeat theirs, and a list would otherwise travel
        whole with every row pressed in it."""
        event, depends = self._voice(event)
        document = self._document(event)
        if document is None:
            return {}
        said = document.spoken
        named = {identity: said[identity] for identity in depends if identity in said}
        written = {
            identity: words
            for identity in depends
            if identity not in said and (words := self._created(event, identity))
        }
        enclosing = {
            outer for element in named.values() for outer in element.within[:-1]
        }
        if written:
            enclosing.add(event["widget"])
        return {
            **{
                identity: words
                for identity, element in named.items()
                if (words := element.words or document.labels.get(identity, ""))
                and identity not in enclosing
            },
            **written,
        }

    def gesture(self, event: dict) -> dict:
        """What an action did, in its record form's terms and its own document's
        words: the reading a history row and an undo offer both carry."""
        spec = self.declaration(event).get("verbs", {}).get(event["action"], {})
        record = spec.get("record") or {}
        detail = event["detail"]
        if record.get("kind") == "attribute":
            return {
                "form": "choice",
                "chosen": [self.name(event, i) for i in detail["value"]],
            }
        if record.get("kind") == "position":
            # A widget that orders its own members is named once, as the widget.
            return {
                "form": "move",
                "unit": self.name(event, detail[spec["unit"]]),
                **(
                    {"to": self.name(event, detail["value"])}
                    if detail["value"] != event["widget"]
                    else {}
                ),
            }
        if record.get("kind") == "body":
            return {"form": "edit"}
        if record.get("kind") == "value":
            return {"form": "set", "value": detail["value"]}
        if spec.get("creates"):
            return {"form": "add", "words": self.name(event, detail[spec["unit"]])}
        if self._value_verb(event):
            # Done, by the pick it answered with (`_voice`).
            _, picked = self._voice(event)
            return {"form": "answer", "chosen": [self.name(event, i) for i in picked]}
        return {"form": "verb", "verb": event["action"]}

    def declaration(self, event: dict) -> dict:
        """The registry entry the gesture's widget had in its own document."""
        document = self._document(event)
        node = document.nodes.get(event["widget"]) if document else None
        return document.registry.get(node["tag"], {}) if document and node else {}

    def records_unsent(self, action: dict) -> bool:
        """Whether the action's verb records work the user hasn't sent
        (`$verbs.unsent`), as the document they acted in declared it, so a later
        version redeclaring the verb leaves earlier actions as they were."""
        spec = event_spec(self.declaration(action), action)
        return bool(spec and spec.get("unsent"))

    def name(self, event: dict, identity: str) -> str:
        """What the gesture's document calls one element it names: its title, else
        its words, else the words a user wrote it with, else the id itself."""
        event, _ = self._voice(event)
        document = self._document(event)
        if document is None:
            return identity
        node = document.nodes.get(identity)
        return (
            (document.name(node) if node else "")
            or (said.words if (said := document.spoken.get(identity)) else "")
            or document.labels.get(identity, "")
            or self._created(event, identity)
            or identity
        )


# Bound section excerpts attached to section-anchored threads without a quote so an
# agent sees what a bare section id points at without pulling a multi-KB section.
SECTION_EXCERPT_CHARS = 400


def _placing_message(thread: dict, section: str) -> dict | None:
    """The latest message in `thread` whose anchor named `section`."""
    return next(
        (
            message
            for message in reversed(thread["msgs"])
            if (message.get("anchor") or {}).get("section") == section
        ),
        None,
    )


def thread_element(thread: dict, words: GestureWords) -> dict | None:
    """The element `thread` is about (`anchor`, or `detached_from` when detached), as
    the version of the message that placed the thread on it read it
    (`GestureWords.element`). None for a thread about words or a datum, a page-level
    thread, or one whose placing version holds no such element."""
    about = thread["detached_from"] or thread["anchor"]
    if not about or "quote" in about or "datum" in about:
        return None
    section = about.get("section")
    if not section:
        return None
    placing = _placing_message(thread, section)
    if placing is None or "revision" not in placing:
        return None
    return words.element(placing["revision"], section)


def anchor_context(thread: dict, words: GestureWords) -> dict[str, str] | None:
    """The heading and bounded excerpt of the section a whole-section thread points
    at (`anchor`, or `detached_from` when detached), or None where the thread already
    carries words or targets a narrower anchor."""
    about = thread["detached_from"] or thread["anchor"]
    if not about or any(key in about for key in ("quote", "datum", "visual", "part")):
        return None
    section = about.get("section")
    if not section:
        return None
    placing = _placing_message(thread, section)
    if placing is not None and (placing.get("drawing") or {}).get("says"):
        return None
    element = thread_element(thread, words)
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
