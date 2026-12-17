"""Capture authored anchor requests against the page's structure, and check a visual
part an agent names against what the page drew of its visual.

The browser is the only reader of anchored words: it finds a stored quote in the page
it draws (`readings/anchor-resolution.js`, `resolveAnchor`), and where it can't place
the words once, it shows the thread on the quote's section, or in Threads where the
anchor names none. So a capture here checks only what the files settle, the section an
agent names, and stores the quote it was given. The file's reading of the page
(`passages.page_passages`) stands in for the drawn page only as evidence. Where it finds
the words once, the anchor stores the words around them there, as a selection stores
its neighbours, so the page tells that copy from any other it draws or a later revision
adds, and the section around them where the agent named none, so the thread has an
element to stand on. Where it finds them zero or several times, the agent gets a note
(`unplaced-quote`) and the anchor stores no neighbours.

A section can also draw words from a data source's value, as a bound file's preview
does. No revision holds those words, so the reading counts them in the value
(`value_copies`), toward the note and to find the threads whose words a change to the
data dropped (`source.dropped_quotes`). An anchor stores no neighbours from them, since
the page looks for a quote in data only when the quote has none (`quoteInData`).

The file's reading needn't match the browser's. A stored side the page doesn't show
beside a copy rules that copy out, and a sole copy wins whatever its sides say
(`findQuote`). So where the two readings differ, a thread on words the page shows
several times stands on its section, and the agent may get a note about words the page
places."""

from collections.abc import Callable
from typing import NamedTuple

from leaf.base.findings import Finding
from leaf.source.passages import collapse, file_words, page_passages
from leaf.source.registry.contract import visual_parts
from leaf.source.registry.kernel import kernel_passages
from leaf.source.structure import SourceDocument

# How many characters of each side a capture stores, as a selection's does.
CONTEXT = kernel_passages()["context"]


def enclosing_section(owner: list, lo: int, hi: int):
    """The innermost id in this reading that encloses every character of [lo, hi):
    the file's side of the section `selectionAnchor` takes from the nearest id around
    the passage's common ancestor."""
    first, last = owner[lo], owner[hi - 1]
    shared = 0
    while shared < min(len(first), len(last)) and first[shared] == last[shared]:
        shared += 1
    return first[shared - 1] if shared else None


def occurrences(passages, quote: str, lo: int, hi: int) -> list[tuple[int, int]]:
    """Where `quote`, collapsed, stands in the reading's text[lo:hi], as absolute
    [start, end) spans in order, each past the last, so copies that overlap are one,
    the first, as in the browser's `findQuote`. A copy across a fence is no copy, since
    the page has words there this text doesn't, but it takes its place in order: the
    next copy starts past it. An empty quote names no passage."""
    wanted = collapse(quote)
    found: list[tuple[int, int]] = []
    at = passages.text.find(wanted, lo, hi) if wanted else -1
    while at != -1:
        end = at + len(wanted)
        if not any(at < fence < end for fence in passages.fences):
            found.append((at, end))
        at = passages.text.find(wanted, end, hi)
    return found


def copies(passages, quote: str, section: str | None) -> list[tuple[int, int]]:
    """Where the file's reading finds `quote` (`occurrences`), within `section` where
    one is named, or nowhere where the section holds no words the file reads, as a
    widget's data body doesn't."""
    span = passages.spans.get(section) if section else (0, len(passages.text))
    return occurrences(passages, quote, *span) if span else []


def value_copies(value, quote: str) -> int:
    """How many times the data `value` holds `quote`: the file's side of the words a
    widget draws from a source, as `copies` is of a revision's. Each text in the value
    reads as written or as a Markdown file shows it (`passages.file_words`), whichever
    holds more copies, since a document draws its text as either."""
    wanted = collapse(quote)
    if isinstance(value, dict):
        return sum(value_copies(item, wanted) for item in value.values())
    if isinstance(value, list):
        return sum(value_copies(item, wanted) for item in value)
    if not isinstance(value, str) or not wanted:
        return 0
    return max(collapse(value).count(wanted), file_words(value).count(wanted))


def shown_inside(passages, section: str) -> set[str]:
    """The ids of the elements inside `section`, itself included, that the reading
    shows: none under a slot a decision retired."""
    return {
        element
        for element, around in passages.enclosing.items()
        if section in around and element not in passages.retired
    }


def data_copies(drawn: dict, quote: str) -> int:
    """How many times the data `drawn` holds `quote` (`value_copies`): the readings
    of the sources each element inside a section binds, by element id
    (`data.drawn_readings`)."""
    return sum(
        value_copies(reading["value"], quote)
        for readings in drawn.values()
        for reading in readings.values()
    )


def _context(passages, lo: int, hi: int) -> tuple[str, str]:
    """The words before `lo` and after `hi` in the whole reading, each reaching only to
    the nearest fence, trimmed and cut to `CONTEXT`: the file's side of the neighbours
    `selectionAnchor` stores. The section the anchor names scopes where the copy may
    stand, never what surrounds it, so a passage closing its section still stores the
    next section's words."""
    text, fences = passages.text, passages.fences
    before = text[max([0, *[f for f in fences if f <= lo]]) : lo].strip(" ")
    after = text[hi : min([len(text), *[f for f in fences if f >= hi]])].strip(" ")
    return before[-CONTEXT:], after[:CONTEXT]


def capture_anchor(
    document: SourceDocument,
    registry,
    quote: str,
    section: str | None,
    decided=None,
    rewrites=None,
    part: str | None = None,
    additions: dict | None = None,
    drawn: Callable[[set[str]], dict] | None = None,
) -> tuple[dict, Finding | None]:
    """The anchor a target makes, written the way a selection's is, and the note to
    give beside the thread, or None. Raises ValueError with what to do about a
    structural target the files refuse: a `section` this revision doesn't hold, one a
    decision took off the page, or a `part` its visual doesn't declare. A refusal names
    what the reading found and a recourse in the reader's terms; only a refusal about a
    CLI-only input, such as `--part`, names its flag.

    A quote is never refused for its words, since only the drawn page says whether it
    shows them (`resolveAnchor`). Where the file's reading finds the words once, the
    anchor holds that copy's neighbours, and its section where the agent named none:
    the innermost id enclosing it. Where the reading finds them zero or several times,
    the anchor holds the quote and `section`, and the note says where the page shows
    the thread if the drawn page doesn't show the words once either. The data drawn
    inside `section` counts too (`data_copies`), which `drawn` reads for the ids of
    the elements it is asked about (`data.drawn_readings`): where the data holds the
    words once and the section's own words don't, the page finds them there
    (`quoteInData`), so the anchor holds no neighbours and gets no note.

    A `part` passes here where its visual's declaration admits the id; whether the page
    draws it is `drawn_part`'s to say, since only a drawing of the page knows.

    `decided` and `rewrites` make this the reading the user is looking at rather
    than the revision as authored: a slot their decision retired is off the page, and a
    body their edit rewrote holds their words. `additions` supplies the declared
    children of events in force, so user-created elements are reachable before
    an author incorporates them in source."""
    if part and not section:
        raise ValueError("--part needs --section to name its visual")
    if part and quote:
        raise ValueError("--part names a visual box; use it without --quote")
    passages = page_passages(document, registry, decided, rewrites, additions)
    retired, gone = passages.retired, passages.gone
    if section:
        # Against the structure, not the text: an element anchor is the one a click makes
        # on a diagram or an image, and those hold no text to look for.
        if section not in passages.enclosing:
            raise ValueError(f"no element id {section!r} in this revision")
        if section in retired:
            assert decided is not None
            sid = retired[section]
            raise ValueError(
                f"§ {section} left the page when the user chose to {decided[sid]} "
                f"§ {sid} — a decision retires the slot its outcome names, and an anchor "
                "on it would reach nobody. Anchor on the settled text instead."
            )
        if section in gone:
            raise ValueError(
                f"§ {section} settled to nothing when the user chose to {gone[section]} "
                "it — the decision removed everything it held from the page, and an anchor "
                "on it would reach nobody. Anchor on the surrounding text instead."
            )
    if part:
        record = document.by_id.get(section)
        available = visual_parts(record or {}, registry)
        if not available:
            raise ValueError(
                f"§ {section} declares no commentable visual parts in this revision"
            )
        if part not in available:
            raise ValueError(f"§ {section} has no visual part {part!r}; {available}")
        return {"section": section, "visual": part}, None
    if not quote:
        return {"section": section}, None

    wanted = collapse(quote)
    if not wanted:
        raise ValueError("the quote holds no words; quote the words the passage shows")
    hits = copies(passages, wanted, section)
    if len(hits) == 1:
        prefix, suffix = _context(passages, *hits[0])
        return {
            "section": section or enclosing_section(passages.owner, *hits[0]),
            "quote": wanted,
            "prefix": prefix,
            "suffix": suffix,
        }, None
    anchor = {"section": section or None, "quote": wanted}
    found = len(hits) + (
        data_copies(drawn(shown_inside(passages, section)), wanted)
        if drawn and section
        else 0
    )
    # No neighbours: the agent named words, not one copy of them, so the page takes
    # the words where it shows them once (`findQuote`, an absent side).
    if found == 1:
        return anchor, None
    return anchor, Finding(
        "unplaced-quote",
        values={"section": section, "quote": wanted, "found": found},
    )


class Drawing(NamedTuple):
    """What one drawing of a revision read of each visual, by the visual's id, as the
    render reading keeps it (`render_reading.READING`, `visuals`); None where no
    browser could draw the page. `when` names the drawing in a message's words, such
    as "when the page was last checked"."""

    visuals: dict[str, dict] | None
    when: str


def drawn_part(section: str, part: str, drawing: Drawing) -> Finding | None:
    """What `drawing` says of a thread on `part` in the visual `section`, whose
    declaration admits the id (`capture_anchor`), as the browser resolves its anchor
    (`resolveAnchor`): the note to give beside the thread, or None.

    - The visual drew the part: None.
    - It didn't, and the page puts the thread on the whole visual until the visual
      draws the part (`whole`): a note naming the parts it drew, or None where it
      lists no parts, as a chart lists none of the points it finds by id when asked,
      since there is no list to offer.
    - It didn't, and the page would show the thread nowhere: a ValueError naming the
      parts it drew and the way to put the thread on the whole visual, which every
      visual takes, so the agent can always post.
    - No drawing read the visual: a note saying the part went unchecked."""
    visual = (drawing.visuals or {}).get(section)
    if visual is None:
        return Finding("unchecked-part", values={"section": section, "part": part})
    drew = _drew(visual)
    if part in drew or (visual["whole"] and not drew):
        return None
    if visual["whole"]:
        return Finding(
            "part-on-whole",
            values={
                "section": section,
                "part": part,
                "when": drawing.when,
                "drew": drew,
            },
        )
    named = (
        f"it drew {', '.join(drew)}. Name one of those, or leave"
        if drew
        else "it drew no part at all. Leave"
    )
    raise ValueError(
        f"§ {section} drew no part {part!r} {drawing.when}; {named} out --part to put "
        "the thread on the whole visual"
    )


def _drew(visual: dict) -> list[str]:
    """The ids of the parts a visual drew, as a drawing read it (`Drawing`)."""
    return [drawn["id"] for drawn in visual["parts"]]


def _shown_nowhere(part: str, visual: dict) -> bool:
    """Whether the page shows a thread on `part` nowhere, as a drawing read `visual`:
    the visual didn't draw the part and doesn't put such a thread on the whole visual
    (`whole`)."""
    return not visual["whole"] and part not in _drew(visual)


def undrawn_threads(threads: dict, visuals: dict[str, dict]) -> list[Finding]:
    """A finding for each open thread in `threads` (`events.build_threads`) that
    stands on a part the page shows it nowhere on, as a drawing read the page's
    `visuals` (`Drawing`): a part its visual didn't draw, where the visual doesn't put
    such a thread on the whole visual. `thread create --part` and `thread reply --part`
    refuse such a part (`drawn_part`), while a revision that stops drawing a part can
    leave a thread there, and this tells the agent of each, however it came there. A
    visual the drawing didn't read says nothing of its threads."""
    found = []
    for thread in threads.values():
        anchor = thread["anchor"] or {}
        visual = visuals.get(anchor.get("section"))
        part = anchor.get("visual")
        if thread["resolved"] or part is None or visual is None:
            continue
        if _shown_nowhere(part, visual):
            values = {
                "thread": thread["id"],
                "section": anchor["section"],
                "part": part,
                "drew": _drew(visual),
            }
            found.append(Finding("undrawn-part", values=values))
    return found
