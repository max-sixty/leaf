"""How Leaf reads what a repair changed on a page: the words the page reads
differently, which the agent hears (`page_repair.changes`). Where Leaf's fix or
repair lands in the source, as the turn-end check makes it, is in
`test_turn_end_check.py`."""

import pytest

from leaf.agents import page_repair as page_repair_model


@pytest.mark.parametrize(
    ("before", "after", "changes"),
    [
        # Changes fewer than three words apart are told as one.
        (
            "Plan\nThe build runs on main today.",
            "Plan\nThe build passed on main at 14:05.",
            [{"old": "runs on main today.", "new": "passed on main at 14:05."}],
        ),
        # A word added is told with the word before it.
        ("Ship it now.", "Ship it right now.", [{"old": "it", "new": "it right"}]),
        # A block added is told with the last word of the block before it.
        (
            "Plan\nShip dark.",
            "Plan\nShip dark.\nThen flip the flag.",
            [{"old": "dark.", "new": "dark. Then flip the flag."}],
        ),
        # Changes far apart are told apart.
        (
            "One two three four five six seven.",
            "Uno two three four five six siete.",
            [{"old": "One", "new": "Uno"}, {"old": "seven.", "new": "siete."}],
        ),
    ],
)
def test_the_repairs_words_are_the_pages_changes(before, after, changes):
    """The words a repair changed are those the page reads differently, each block a
    line, with enough of its neighbours that neither side of a change is empty."""
    assert page_repair_model.changes(before, after) == changes
