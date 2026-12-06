"""How Leaf changes a page's words for the agent: where a few words' fix lands in
the source, or that it lands nowhere (`page_repair.fix`), and the words the page reads
differently after a repair, which the agent hears (`page_repair.changes`)."""

import pytest
from interact_support import DRAFTED, PAGE, edit

from leaf.agents import page_repair as page_repair_model
from leaf.base.files import require_revision
from leaf.base.leases import page_locked
from leaf.log import event_log as events_model
from leaf.records.revisioning import activate_source
from leaf.records.transaction import PageTransaction


def _fix(page_dir, words: str, replacement: str) -> dict | None:
    """The fix of `words` to `replacement` on the page at `page_dir`, published as its
    server publishes it, as the turn-end check makes one (`page_repair.fix`)."""
    activate_source(page_dir)
    with page_locked(page_dir), PageTransaction(page_dir) as page:
        return page_repair_model.fix(
            page_dir, page, {"words": words, "replacement": replacement}
        )


def _reads(page_dir) -> str:
    """The page's words as the user reads them."""
    events = events_model.read_events(page_dir)
    reading = page_repair_model.reading(page_dir, events, require_revision(page_dir))
    return reading.passages().text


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


@pytest.mark.parametrize(
    ("head", "body", "words", "replacement", "after"),
    [
        # The title holds the same words, but the user reads the heading's.
        (
            "<title>Backfill: running</title>",
            "<h3>Backfill: <span>running</span></h3>",
            "Backfill: running",
            "Backfill: done",
            "<h3>Backfill: <span>done</span></h3>",
        ),
        # A gloss's explanation, which the page shows only when opened, beside a
        # paragraph with the same words.
        (
            "",
            "<p>Path <lf-gloss>gloss<span popover>A thin path, built Monday.</span></lf-gloss></p>"
            "<p>Built Monday.</p>",
            "A thin path, built Monday.",
            "A thin path, built Tuesday.",
            "<p>Path <lf-gloss>gloss<span popover>A thin path, built Tuesday.</span></lf-gloss></p>"
            "<p>Built Monday.</p>",
        ),
        # The source writes a character as a reference.
        (
            "",
            "<p>Ship &amp; flip on Monday.</p>",
            "Ship & flip on Monday.",
            "Ship and flip on Monday.",
            "<p>Ship and flip on Monday.</p>",
        ),
        # Only the words that change are swapped, so a line break the source keeps
        # in preformatted text beside them stays.
        (
            "",
            "<pre>step one: build\nstep two: deploy</pre>",
            "build step two",
            "test step two",
            "<pre>step one: test\nstep two: deploy</pre>",
        ),
        # Changing words the break stands among keep it, a line in preformatted
        # text and a paragraph in a draft's Markdown.
        (
            "",
            "<pre>step one: build\nstep two: deploy</pre>",
            "build step two",
            "test phase two",
            "<pre>step one: test\nphase two: deploy</pre>",
        ),
        (
            "",
            '<lf-draft id="plan-note"><pre>\nShip quietly.\n\nNext we verify.\n</pre>'
            "</lf-draft>",
            "Ship quietly. Next we verify.",
            "Ship loudly. Then we verify.",
            '<lf-draft id="plan-note"><pre>\nShip loudly.\n\nThen we verify.\n</pre>'
            "</lf-draft>",
        ),
        # A gloss's explanation, here naming it, and words the page writes beside a
        # character from a private use area, as an icon font's.
        (
            "",
            "<p>Path <lf-gloss>gloss<span popover>Read the tip then go.</span></lf-gloss></p>",
            "Read the tip then go.",
            "Read the hint then go.",
            "<p>Path <lf-gloss>gloss<span popover>Read the hint then go.</span></lf-gloss></p>",
        ),
        (
            "",
            "<p>Prompt \U000f0001 ready. We can't ship.</p>",
            "We can't ship.",
            "We don't ship.",
            "<p>Prompt \U000f0001 ready. We don't ship.</p>",
        ),
        # In preformatted text, a fix that changes how many words stand beside or
        # among a line break, since which line each belongs on is a guess.
        (
            "",
            "<pre>step one: build\nstep two: deploy</pre>",
            "build step two",
            "rebuild two",
            None,
        ),
        (
            "",
            "<pre>make build\nmake deploy</pre>",
            "build make",
            "build --fast make",
            None,
        ),
        # Outside one, a line break is a space.
        (
            "",
            "<p>The plan\nships today.</p>",
            "The plan ships today.",
            "The plan ships.",
            "<p>The plan\nships.</p>",
        ),
        # Copies the user never reads: a title, a script, a style and a comment, and
        # a number inside a longer one. The words the page shows cross markup, so
        # Leaf places none of these fixes.
        (
            "<title>Ship soon Monday</title>",
            "<h3>Ship <em>soon</em> Monday</h3>",
            "Ship soon Monday",
            "Ship on Tuesday",
            None,
        ),
        (
            "<style>.wide { max-width: 30rem }</style>",
            "<h3>Cutoff: <b>30</b>rem days</h3>",
            "Cutoff: 30rem days",
            "Cutoff: 14rem days",
            None,
        ),
        (
            "",
            "<!-- old -> Ship soon Monday --><h3>Ship <em>soon</em> Monday</h3>",
            "Ship soon Monday",
            "Ship on Tuesday",
            None,
        ),
        (
            "",
            "<h3>Cutoff <b>3</b>0 days</h3><p>Due in 2030.</p>",
            "Cutoff 30 days",
            "Cutoff 14 days",
            None,
        ),
    ],
    ids=[
        "title",
        "tip",
        "reference",
        "spacing",
        "line",
        "paragraph",
        "named",
        "private",
        "dropped",
        "inserted",
        "wrapped",
        "markup",
        "style",
        "comment",
        "longer",
    ],
)
def test_leaf_changes_the_words_the_user_reads_or_nothing(
    claimed, head, body, words, replacement, after
):
    """Leaf changes the one place in the source the user reads the words from, or,
    where it finds none, nothing at all."""
    source = PAGE.replace("<title>t</title>", head or "<title>t</title>").replace(
        "<h2>Plan</h2>", f"<h2>Plan</h2>\n{body}"
    )
    (claimed / "index.html").write_text(source)
    change = _fix(claimed, words, replacement)
    written = (claimed / "index.html").read_text()
    if after is None:
        assert change is None and written == source
        return
    assert change is not None
    assert written == source.replace(body, after)
    assert replacement in _reads(claimed)


@pytest.mark.parametrize(
    ("words", "replacement"),
    [
        # Words the page doesn't show.
        ("Nothing is running.", "A build is running."),
        # Words the page shows more than once.
        ("risk", "danger"),
        # A changing word that crosses markup: the colon number inside the code span
        # and the full stop outside it.
        (
            "The cutoff lives in jobs/backfill.py:88.",
            "The cutoff lives in jobs/backfill.py:90!",
        ),
        # Replacement words written as markup, which Leaf writes as text alone, so
        # a link would show as its tag.
        ("Ship dark.", 'Ship <a href="https://example.com/pull/12">#12</a>.'),
        ("Ship dark.", "Ship <code>--dark</code>."),
    ],
    ids=["unshown", "repeated", "crossing", "link", "code"],
)
def test_a_fix_leaf_cant_place_leaves_the_source(claimed, words, replacement):
    """A fix Leaf can't place, as for words the page doesn't show once, words that
    cross markup or new words written as markup, changes nothing."""
    source = (claimed / "index.html").read_text()
    assert _fix(claimed, words, replacement) is None
    assert (claimed / "index.html").read_text() == source


def test_a_body_the_user_rewrote_keeps_their_words(claimed):
    """The user's edit stands in the draft's authored body on the page, so the
    authored words are a copy they don't read, which Leaf leaves alone."""
    (claimed / "index.html").write_text(DRAFTED)
    activate_source(claimed)
    edit(claimed, "Adds --dry-run to every mutating command now.")
    source = (claimed / "index.html").read_text()
    assert (
        _fix(claimed, "to every mutating command now.", "to each command now.") is None
    )
    assert (claimed / "index.html").read_text() == source


def test_a_fix_keeps_the_sources_line_endings(claimed):
    crlf = PAGE.replace("\n", "\r\n").encode()
    (claimed / "index.html").write_bytes(crlf)
    assert _fix(claimed, "Ship dark.", "Ship behind a flag.") is not None
    assert (claimed / "index.html").read_bytes() == crlf.replace(
        b"Ship dark.", b"Ship behind a flag."
    )
