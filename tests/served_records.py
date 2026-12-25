"""Shared gesture sequence for `tests/model/test_model_folds.py`.

Node runtime tests read served records from the live Bun server via
`tests/served-records.ts` (`tests/served.mjs`). This module remains only for
`test_model_folds.py`'s `gesture_sequence` check until the Python model fold
tests retire.
"""

from interact_support import model_layer
from model_folds import leaf_page, served_reading

from leaf.log.event_log import EventRefused


def gesture_sequence() -> dict:
    """One real log through edits, undo, a refused duplicate, and two revisions.

    The duplicate undo represents a second tab winning the race: the first tab
    may still draw its pending undo when the log reveals the other's. Retraction
    then replaces the surviving edit, and the next revision must carry that fact.
    """
    authored = {1: "Authored words.", 2: "Rewritten words.", 3: "Rewritten words."}
    documents = {
        revision: leaf_page(
            "Gesture sequence",
            f'<lf-draft id="draft-ops"{(" restated" if revision == 2 else "")}>'
            f"<pre>{value}</pre></lf-draft>",
        )
        for revision, value in authored.items()
    }
    edits = ("First edit.", "Second edit.", "Authored words.")
    commands: list[dict] = [
        {
            "kind": "action",
            "widget": "draft-ops",
            "verb": "edit",
            "detail": {"value": value},
            "answered": True,
            "attempt": f"sequence-edit-{index:03}",
        }
        for index, value in enumerate(edits, 1)
    ]
    # The earlier edits still stand, so the draft still holds words.
    withdrawal = {
        "kind": "undo",
        "undoes": "e3",
        "answered": True,
        "attempt": "sequence-undo-003",
    }
    commands.append(withdrawal)
    commands.extend(
        {
            "kind": "version",
            "author": "agent",
            "version": revision - 1,
            "revision": revision,
            "text": "Rewrote the draft" if revision == 2 else "Unrelated edit",
            **({"restated": ["draft-ops"]} if revision == 2 else {}),
        }
        for revision in (2, 3)
    )
    states = [
        served_reading(
            {rev: source for rev, source in documents.items() if rev <= revision},
            commands[:through],
        )
        for through, revision in (
            (0, 1),
            (1, 1),
            (2, 1),
            (3, 1),
            (4, 1),
            (5, 2),
            (6, 3),
        )
    ]
    states.append(served_reading(documents, commands, view_revision=1))
    duplicate = {**withdrawal, "attempt": "sequence-duplicate-undo"}
    try:
        served_reading({1: documents[1]}, [*commands[:4], duplicate])
    except EventRefused as error:
        assert error.findings[0].code == "withdrawn-event", str(error)
    else:
        raise AssertionError("The duplicate undo must be refused")
    layer = model_layer()
    return {
        "declaration": layer["lf-draft"],
        "stamped": layer["$states"]["lf-draft"],
        "authored": authored,
        "commands": commands,
        "states": states,
        "refused": duplicate,
    }
