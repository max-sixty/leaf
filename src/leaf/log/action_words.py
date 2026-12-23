"""What the ids a widget action names say, read in the action's own document.

An action is recorded as ids: the widget, the unit it folds on, the options it
picked. They are words only to whoever still holds the document. The reading is
the action's own document, the revision it names or the message holding the widget
as it read when the user acted, under the vocabulary that document was
written in, so a later revision or edit that reworded or removed an option does not
change what the user chose. Deliveries,
the transcript, the served history and the undo offer state an action through this
one reading.

Done names no option: on a widget whose `awaits.value` verb records the pick
as a set of ids, Done says that verb's state when the user pressed it, worded by the
action that set it, or by Done's own document where the pick is authored. The pick
is derived from the log before Done rather than stamped at admission, so Done keeps
resting on its widget alone; one walk of the log serves every Done of a document.
An empty pick says nothing.

A child a user wrote through a `creates` verb is in no document; the action that
created it carries its words, and both readings take them from the latest such
action at or before the one read, since a withdrawn add frees its id for another.

Two readings of an element come out of that document. `says` is its whole words.
`name` is what the authoring contract calls it away from itself
(`passages.element_name`): a widget's `label` attribute (the registry's
`$attributes`), else plain markup's caption (`passages.caption_node`). It is the
rule the browser's `addressableName` reads off the live page, read here off the
document the action was made in.

A comment on a whole element names it by id too, and a thread an agent moves names
the element it moves to (`anchored_element`). Admission records with each message
whose anchor names an element what that element is in the revision the message was made
on (`element_words`). So a thread about the element, or moved onto it off words a
revision rewrote (`reanchor`), names it from the log (`thread_element`), after a later
revision takes it away too, as a quoted passage keeps its words.

An action setting a value record (`ActionWords.action`, form `set`) carries the value as
logged. The page states no words for it: the record is one attribute of the widget,
which no relation HTML defines ties to another element's words, so a pick from a
library's select reads as its option's `value`, not the words the option shows.
"""

from collections.abc import Callable
from functools import cached_property
from pathlib import Path
from typing import NamedTuple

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
    Spoken,
    collapse,
    created_words,
    element_name,
    enclosing_of,
    fitted,
)
from leaf.source.reading import SourceReading
from leaf.source.registry.contract import created_child, event_spec
from leaf.source.revision_artifact import read_revision

# revision → its immutable document read under the registry captured with it.
RevisionReader = Callable[[int], SourceReading]


# Bound what an event says of a whole element it names or a thread stands on, so an agent
# sees what a bare id points at without pulling a multi-KB element, such as a form.
SECTION_EXCERPT_CHARS = 400


def _nodes(content: list):
    for node in content:
        if not isinstance(node, str):
            yield node
            yield from _nodes(node["content"])


class _Element(NamedTuple):
    """One element of a document as an action names it: its tag and `name` where the
    document holds an element node with the id, and its words and enclosing ids
    (`Spoken`) where the passage reading keys the id."""

    tag: str | None
    name: str
    said: Spoken | None


class _Document:
    """One document an action names: its reading, read in full only where a question
    needs more than one element's facts (`element`)."""

    def __init__(self, reading: SourceReading, revision: int | None):
        self.reading = reading
        self.registry = reading.registry
        self.revision = revision

    @property
    def spoken(self) -> dict:
        return self.reading.spoken

    @property
    def by_id(self) -> dict:
        return self.reading.document.by_id

    @cached_property
    def nodes(self) -> dict:
        return {
            node["attrs"]["id"]: node
            for node in _nodes(self.reading.document.authoring.content)
            if node["attrs"].get("id")
        }

    @cached_property
    def marks(self) -> dict:
        return attribute_marks(self.by_id, self.spoken, self.registry)

    def element(self, identity: str) -> _Element:
        """What the document holds under one id. A page revision keeps the answer
        (`SourceReading.kept`), so a later read naming the same element of a revision
        `_Readings` has let go doesn't parse that revision again."""
        return self.reading.kept(("element", identity), lambda: self._element(identity))

    def _element(self, identity: str) -> _Element:
        said = self.spoken.get(identity)
        node = self.nodes.get(identity)
        if node is None:
            return _Element(None, "", said)
        return _Element(node["tag"], element_name(node, self.registry), said)

    @property
    def picks(self) -> dict[str, dict | None]:
        """Done id → the action holding its pick, for each Done this document
        answers in that a walk of the log has reached (`ActionWords._held`). A
        Done's pick rests only on the events before it, which a later event never
        changes in a log or its prefix (`ActionWords`), so a page revision keeps
        each pick (`SourceReading.kept`) and a later read doesn't parse that
        revision to find it again."""
        return self.reading.kept("picks", dict)

    def authored(self, widget: str, verb: str) -> list:
        """The ids the markup gives `widget`'s `verb` state (`markup_value`), kept
        as `element` is."""

        def read() -> list:
            spec = self.registry[self.element(widget).tag]["verbs"][verb]
            return markup_value(widget, spec, self.by_id, self.marks)

        return self.reading.kept(("authored", widget, verb), read)


class ActionWords:
    """Readings of each document a page's actions name, parsed once per document.

    `events` is the page's log or a prefix of it, and each action asked about is in
    it. A page revision keeps the Done picks one read finds (`_Document.picks`) for
    every later read, so a filtered log would leave a wrong pick there.

    `registry` is the active one, which thread markup reads under for the page's
    whole lifetime; a page revision keeps the registry captured with it."""

    def __init__(self, events: list, registry: dict, revisions: RevisionReader):
        self.events = events
        self.registry = registry
        self.revisions = revisions
        self.by_id = {event["id"]: event for event in events}
        self._documents: dict[int | str, _Document] = {}
        self._voices: dict[str, tuple[dict, list]] = {}

    @classmethod
    def on_disk(cls, page_dir: Path, events: list, registry: dict):
        """The words of actions on a stored page."""
        return cls(events, registry, lambda revision: read_revision(page_dir, revision))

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
                    SourceReading(fragment, self.registry), None
                )
            return self._documents[key]
        return self._version(document["revision"])

    def _version(self, revision: int) -> _Document:
        if revision not in self._documents:
            self._documents[revision] = _Document(self.revisions(revision), revision)
        return self._documents[revision]

    def element(self, revision: int, identity: str) -> dict | None:
        """What one element of a page revision is (`_described`)."""
        return _described(self._version(revision).element(identity))

    def _voice(self, event: dict) -> tuple[dict, list]:
        """The action whose document words `event`, and the ids it names there.

        An undo names its action's elements, and Done on a group its pick."""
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
        entry = self._declaration(event)
        verb = (entry.get("awaits") or {}).get("value")
        spec = entry.get("verbs", {}).get(verb)
        if (
            verb == event["verb"]
            or spec is None
            or spec["unit"] != "widget"
            or (spec.get("record") or {}).get("kind") != "attribute"
        ):
            return None
        return verb

    def _held(self, document: _Document, done: dict) -> dict | None:
        """The action holding `done`'s value verb state just before it, or None.

        One walk of the log finds the pick of every Done the document answers in,
        as `InForce` reads what each event changed: the fold of the document
        classifies the actions, then undos withdraw and the revisions up to the
        document's own restate where they fall. No revision restates a message's
        markup (`thread_markup_reading`). The document keeps each pick
        (`_Document.picks`), so the walk runs again only for a Done it hasn't
        reached."""
        picks = document.picks
        if done["id"] not in picks:
            picks.update(self._walk_picks(document))
            picks.setdefault(done["id"], None)
        return picks[done["id"]]

    def _walk_picks(self, document: _Document) -> dict[str, dict | None]:
        classified = state_projection(
            self.events,
            document.by_id,
            document.spoken,
            document.registry,
            document.revision,
        ).classified
        in_force = InForce(enclosing_of(document.spoken))
        picks = {}
        for event in self.events:
            if event["kind"] == "action":
                if event["id"] not in classified:
                    continue
                if self._document(event) is document and (
                    verb := self._value_verb(event)
                ):
                    widget = event["widget"]
                    picks[event["id"]] = in_force.winner((widget, widget, verb))
            elif "restated" in event and (
                document.revision is None or event["revision"] > document.revision
            ):
                continue
            in_force.step(event)
        return picks

    def _pick(self, done: dict) -> tuple[dict, list] | None:
        """What the widget's `awaits.value` verb held when `done` answered with
        another verb: the action holding it and its ids, or `done` and the ids its
        document authored. None where `_value_verb` names no such verb."""
        verb = self._value_verb(done)
        document = self._document(done)
        if verb is None or document is None:
            return None
        held = self._held(document, done)
        if held is not None:
            return held, sorted(held["detail"]["value"])
        return done, document.authored(done["widget"], verb)

    @cached_property
    def _creations(self) -> dict[str, list[tuple[int, str]]]:
        """id → (log position, words) for each child a user wrote, in log order.
        A withdrawn add frees its id for a later one."""
        creations: dict[str, list[tuple[int, str]]] = {}
        for position, event in enumerate(self.events):
            if event["kind"] == "action" and (
                child := created_child(event, event["meaning"].get("state", {}))
            ):
                identity, words = child
                creations.setdefault(identity, []).append((position, words))
        return creations

    @cached_property
    def _positions(self) -> dict[str, int]:
        return {event["id"]: position for position, event in enumerate(self.events)}

    def _created(self, action: dict, identity: str) -> str | None:
        """The words a user-written child had when `action` named it: those of the
        latest action creating that id at or before it, as the child
        shows them (`created_words`)."""
        at = self._positions.get(action["id"], len(self.events))
        for position, words in reversed(self._creations.get(identity, ())):
            if position <= at:
                return collapse(created_words(words))
        return None

    def says(self, event: dict) -> dict[str, str]:
        """id → what it says, for the elements one action names.

        An undo names its action's elements, and Done on a group its pick
        (`_voice`). A child a user wrote says the words its creating action gave
        it, and its sender encloses it. An element that only encloses another named
        one is left out: its words repeat theirs, and a list would otherwise travel
        whole with every row pressed in it. A widget that sends a form is named
        (`name`), since the form can hold the page. A long element says an excerpt. An
        action that sets its widget's words (`rewrite`) says nothing: the document holds
        the words it replaced, which would read as words that stand."""
        event, depends = self._voice(event)
        document = self._document(event)
        if document is None or rewrite(event) is not None:
            return {}
        if self.sends_form(event):
            return {event["widget"]: self.name(event, event["widget"])}
        named = {
            identity: said
            for identity in depends
            if (said := document.element(identity).said) is not None
        }
        written = {
            identity: words
            for identity in depends
            if identity not in named and (words := self._created(event, identity))
        }
        enclosing = {
            outer for element in named.values() for outer in element.within[:-1]
        }
        if written:
            enclosing.add(event["widget"])
        return {
            **{
                identity: fitted(element.words, SECTION_EXCERPT_CHARS)
                for identity, element in named.items()
                if element.words and identity not in enclosing
            },
            **written,
        }

    def action(self, event: dict) -> dict:
        """What an action did, in its record form's terms and its own document's
        words: the reading a history row and an undo offer both carry."""
        # A thread is read under today's registry. Only the log knows which
        # operation the same verb named when the user acted.
        spec = event["meaning"].get("state", {})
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
                "unit": self.name(event, event["meaning"]["unit"]),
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
            return {"form": "add", "words": self.name(event, event["meaning"]["unit"])}
        if self._value_verb(event):
            # Done, by the pick it answered with (`_voice`).
            _, picked = self._voice(event)
            return {"form": "answer", "chosen": [self.name(event, i) for i in picked]}
        return {"form": "verb", "verb": event["verb"]}

    def _declaration(self, event: dict) -> dict:
        """The registry entry the action's widget had in its own document."""
        document = self._document(event)
        tag = document.element(event["widget"]).tag if document else None
        return document.registry.get(tag, {}) if document and tag else {}

    def sends_form(self, action: dict) -> bool:
        """Whether the action's widget asks through a form (`awaits.submits`), whose
        values stand in the action's detail and in no element's words."""
        return bool((self._declaration(action).get("awaits") or {}).get("submits"))

    def records_unsent(self, action: dict) -> bool:
        """Whether the action's verb records work the user hasn't sent
        (`$verbs.unsent`), as the document they acted in declared it, so a later
        revision redeclaring the verb leaves earlier actions as they were."""
        spec = event_spec(self._declaration(action), action)
        return bool(spec and spec.get("unsent"))

    def name(self, event: dict, identity: str) -> str:
        """What the action's document calls one element it names: its title, else
        its words, else the words a user wrote it with, else the id itself."""
        event, _ = self._voice(event)
        document = self._document(event)
        if document is None:
            return identity
        element = document.element(identity)
        return (
            element.name
            or fitted(element.said.words if element.said else "", SECTION_EXCERPT_CHARS)
            or self._created(event, identity)
            or identity
        )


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


def _described(element: _Element) -> dict | None:
    """One element as a reader names it: its tag, its `name` and what it `says`, cut
    to what a reader shows (`anchor_context`), or None where the document holds no
    element under the id."""
    if element.tag is None or element.said is None:
        return None
    return {
        "tag": element.tag,
        "name": element.name,
        "says": fitted(
            element.said.words, len(element.name) + 1 + SECTION_EXCERPT_CHARS
        ),
    }


def element_words(reading: SourceReading, identity: str) -> dict | None:
    """What one element of the document `reading` reads is (`_described`)."""
    return _described(_Document(reading, None).element(identity))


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
    message whose anchor names it read it, which the message records (`element`).
    None where the thread is about no element or no message records it."""
    named = about_element(thread)
    if named is None:
        return None
    placing = _placing_message(thread, named)
    return placing.get("element") if placing is not None else None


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
    element = placing.get("element")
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
