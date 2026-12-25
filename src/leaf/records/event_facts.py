"""What Leaf reports about a logged event, read the same way wherever one is reported.

A delivery adds these facts to each event it carries, and `leaf page state` adds
them to each event it prints: every action in force, and every message in a
thread it reads, as the message now reads. So a session that missed a delivery,
or compacted after it, reads what the delivery told the agent, under the same
names (root `AGENTS.md`, "Validate once and share readings"). What a delivery asks
of the agent at the time, its `answer`, `handling`, `waiting` and `settled`, is the
delivery's own.

- `subject`: what the event changes, a widget, a thread or the page.
- `threads`: every thread whose history the event changes
  (`thread_context.thread_memberships`).
- `says` and `names`: the elements an event names, in the words and names admission
  recorded (`action_words`), and on a comment the names of the elements on screen as
  the user wrote it. `words` is what the user answered with in their own words, on a
  Done and an undo, which have none in their own `detail`. An undo carries its
  action's. An action that sets its widget's words (`action_words.rewrite`) carries
  at most that widget's name, since the new words are in its `detail`, and in `words`
  the paragraphs the user changed since the agent last received the log. A
  section-anchored thread's heading and bounded excerpt live on the thread itself
  (`action_words.anchor_context`).
- `picked`: on a Done and its undo, the ids of the options it confirmed, an empty list
  where the user pressed it with none picked.
- `withdrawn`: on an undo, the event it withdrew, less what the log keeps of it for
  Leaf's own readers.
- `was`, with `suggestion` where it applies: on the user's rewrite of their own
  message, the words it replaced, those of the event its `base` names. A message read
  as it now reads keeps its latest rewrite's in `edited` instead.
- `unsent`: on the user's message or rewrite about a widget, the work they hadn't
  sent there when they wrote, which admission recorded (`event_contracts.unsent_work`).
  A message read as it now reads takes it from its latest rewrite.
"""

from typing import Any

from leaf.log.action_words import names, own_words, rewrite
from leaf.records.read_state import content_version
from leaf.source.registry.kernel import verb_writers

# What the log keeps of an event for Leaf's own readers.
KEPT_FOR_LEAF = {"attempt", "attention", "facts", "meaning", "says"}


def _subject(event: dict, threads: list[str], by_id: dict[str, dict]) -> dict:
    """Name what one event changes without using prose as an identifier."""
    if event["kind"] in verb_writers():
        return {"kind": "widget", "id": event["widget"]}
    if event["kind"] == "undo":
        original = by_id.get(event["undoes"])
        if original is not None:
            return _subject(original, threads, by_id)
    if threads:
        return {"kind": "thread", "id": threads[0]}
    return {"kind": "page"}


def event_facts(work, inputs: list[dict]) -> dict[str, dict[str, Any]]:
    """The facts of `inputs`, events or folded messages of the page's work reading
    `work`, by id."""
    by_id = {event["id"]: event for event in work.events}
    found = {}
    for event in inputs:
        threads = work.memberships.get(event["id"], [])
        facts: dict[str, Any] = {
            "subject": _subject(event, threads, by_id),
            "threads": threads,
        }
        acted = by_id[event["undoes"]] if event["kind"] == "undo" else event
        if acted["kind"] in verb_writers():
            facts |= {
                "says": acted["facts"]["says"],
                "names": names(acted),
                "words": None
                if "words" in event.get("detail", {})
                else own_words(acted),
            }
            if rewrite(event) is not None:
                facts["words"] = event["facts"].get("words")
            if "picked" in acted["facts"]:
                facts["picked"] = acted["facts"]["picked"]
        else:
            facts["names"] = event.get("facts", {}).get("names")
        if acted is not event:
            facts["withdrawn"] = {
                key: field for key, field in acted.items() if key not in KEPT_FOR_LEAF
            }
        # The agent answering a rewrite needs to see what it replaced, and whether
        # those words are a suggestion's exact replacement text.
        if event["kind"] == "edit" and event["author"] != "agent":
            facts["was"] = by_id[event["base"]]["text"]
            facts["suggestion"] = by_id[event["message"]].get("suggestion")
        version = by_id[content_version(event)]
        facts["unsent"] = version.get("facts", {}).get("unsent")
        found[event["id"]] = {
            key: fact
            for key, fact in facts.items()
            if fact or key in ("subject", "threads", "was", "picked")
        }
    return found
