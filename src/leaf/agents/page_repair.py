"""How Leaf changes a page's words for the agent, the one place where something other
than the agent writes a page's source. The turn-end check (`turn_end_check.py`) names
each stale passage, one that no longer fits the work, and Leaf changes it in one of two
ways while no turn has opened since the check read the conversation:

- A fix (`fix`), where the check gave the words to change and their replacement and Leaf
  can place them. Leaf swaps those words in `index.html` and activates the page as it
  activates an agent's save, restoring the source if the page's check refuses it.
- A repair fork, for the stale passages left on a page (`prompt`,
  `turn_end_check.repair`). It is a spawn fork (`instructions.py`), which works with the
  session's tools and permissions and judges, as the agent would, whether each fix is
  its to make. One is started per page, so two never edit the same source. When it ends,
  Leaf activates the page (`turn_end_check.repaired`).

Either way one line tells the agent which words changed (`activated`), so that it can
revert them or carry them into a file it builds the page from. For a repair, those words
come from comparing the page's revisions (`changes`) rather than from the fork's
account. A passage neither one changed reaches the agent as the check found it, with
why. Where Leaf can't read the repair's report, the agent hears which revision to
compare the page with, since the source may hold edits Leaf hasn't activated.

If the user or the agent opens a turn while a repair runs, both may edit the page, and
the line then gives the agent's own edits as the repair's. Leaf accepts this rare
overlap.

The maintainer chose a fork over waking the session, since each wake spends a turn of
the agent the user is working with. They also chose a plain spawn fork over an agent
type of Leaf's own, which would have had a brief and a guard on its tools. The agent
type cost fewer tokens for each repair. In a trial, though, it fixed fewer passages than
an agent that held the conversation, and the maintainer judged it more machinery than it
was worth.
"""

import re
from bisect import bisect_right
from html import escape
from itertools import chain, islice
from pathlib import Path

from leaf.agents import instructions

# The repair fork's answer (`turn_end_check.repaired`), which the last paragraph of
# its prompt asks for (`prompt`).
REPAIRED = {
    "type": "object",
    "properties": {"undone": {"anyOf": [{"type": "null"}, instructions.WORDS]}},
    "required": ["undone"],
    "additionalProperties": False,
}


def prompt(page_dir: Path, items: list[dict]) -> str:
    """What Leaf asks the repair fork: the rules it follows, and each stale passage in
    `items` as the check found it, with the fix Leaf couldn't make where the check
    gave one."""
    source = page_dir / "index.html"
    found = []
    for item in items:
        quoted = (
            f' It rests on these words of the conversation: "{item["quote"]}"'
            if item["quote"]
            else ""
        )
        edit = item.get("edit")
        tried = (
            f" The check's fix, which Leaf couldn't make: \"{edit['words']}\" to "
            f'"{edit["replacement"]}".'
            if edit
            else ""
        )
        found.append(f"- {item['summary']}{quoted}{tried}")
    return "\n\n".join(
        [
            f"Leaf started you, a fork of this conversation, to repair the page at "
            f"{page_dir}. You are not the agent: do only this repair, then answer. "
            "Leaf tells the agent what you changed.",
            "Leaf's turn-end check found the page out of date here:\n"
            + "\n".join(found),
            f"The page's source is {source}, and Leaf activates what you save there. "
            "Change only that file, or a file of the page's under "
            f"{page_dir / 'page'} where the passage is there, and leave Leaf's records "
            "in the page's directory alone.",
            "1. Find each passage: search the source for words the finding quotes or "
            "names, then read only the lines around the matches. A page can run to "
            "megabytes, so never read it whole.\n"
            "2. Check that what the finding calls out of date still is, against the page "
            "as it reads now. Where it isn't, or the fix needs a choice only the agent "
            "or the user can make, or a change to Leaf's records, such as a thread or "
            "a task, change nothing.\n"
            "3. Otherwise rewrite only what the finding names, with Edit, in the page's "
            "own register and markup. Keep every element and its id: change words, not "
            "structure.",
            "Reply with only this JSON object, no code fence: "
            '{"undone": "<what you left undone, and why>" or null}',
        ]
    )


def reading(page_dir: Path, events: list, revision: int):
    """The page at `revision` with the log applied. Its `passages` are the words the
    user reads, with each popover's words where it stands."""
    from leaf.log.projection import page_reading
    from leaf.source.revision_artifact import read_revision
    from leaf.source.vocabulary import require_registry

    version = read_revision(page_dir, revision).under(require_registry(page_dir))
    return page_reading(version, events, revision)


def lines(passages) -> str:
    """`passages`' words with each block's on a line of its own."""
    chars = list(passages.text)
    for index in passages.breaks:
        chars[index] = "\n"
    return "".join(chars)


def changes(before: str, after: str) -> list[dict]:
    """The words that differ between two texts of a page, each with a block to a line
    (`lines`), as `{"old", "new"}`. Blocks are matched first, then the words within
    each run of blocks that differ. Changes fewer than three words apart count as one.
    An addition or a removal carries a neighbouring word, so neither side is empty."""
    from difflib import SequenceMatcher

    a, b = before.split("\n"), after.split("\n")
    found = []
    blocks = SequenceMatcher(None, a, b, autojunk=False).get_opcodes()
    for tag, i1, i2, j1, j2 in blocks:
        if tag == "equal":
            continue
        old = " ".join(a[max(i1 - 1, 0) : i2 + 1]).split()
        new = " ".join(b[max(j1 - 1, 0) : j2 + 1]).split()
        spans: list[list[int]] = []
        for kind, w1, w2, v1, v2 in SequenceMatcher(
            None, old, new, autojunk=False
        ).get_opcodes():
            if kind == "equal":
                continue
            if spans and w1 - spans[-1][1] < 3:
                spans[-1][1], spans[-1][3] = w2, v2
            else:
                spans.append([w1, w2, v1, v2])
        for w1, w2, v1, v2 in spans:
            if w1 == w2 or v1 == v2:
                if w1 > 0 and v1 > 0:
                    w1, v1 = w1 - 1, v1 - 1
                else:
                    w2, v2 = min(w2 + 1, len(old)), min(v2 + 1, len(new))
            found.append({"old": " ".join(old[w1:w2]), "new": " ".join(new[v1:v2])})
    return found


def activated(path: str, changes: list[dict], items: list[dict]) -> str:
    """The line telling the agent which words Leaf changed on the page at `path`, each
    `{"old", "new"}`, for the findings `items`."""
    said = [f'"{change["old"]}" to "{change["new"]}"' for change in changes]
    listed = said[0] if len(said) == 1 else f"{', '.join(said[:-1])} and {said[-1]}"
    summaries = "; ".join(item["summary"].rstrip(".") for item in items)
    return (
        f"Leaf's turn-end check changed {listed} in {path}/index.html and activated it "
        f"({summaries}). Revert or edit it if wrong, and carry it into any file you "
        "build this page from."
    )


def fix(page_dir: Path, page, edit: dict) -> dict | None:
    """Make a stale passage's fix in `page`, an open transaction (`fixed_source`), and
    activate the page as an agent's save is activated. Returns the words changed as
    `{"old", "new"}`, or None where Leaf can't make the fix, leaving the source as it
    was."""
    from leaf.base.files import require_revision
    from leaf.base.refusals import Refused
    from leaf.records.revisioning import activate_source
    from leaf.records.stamping import (
        authored_files,
        authored_roots,
        replaced_authored_files,
    )

    if activate_source(page_dir, transaction=page).error:
        return None
    view = reading(page_dir, page.events, require_revision(page_dir))
    previous = authored_files(*authored_roots(page_dir))
    made = fixed_source(
        previous["index.html"].decode(), view.registry, view.logged_words, edit
    )
    if made is None:
        return None
    fixed, change = made
    try:
        with replaced_authored_files(
            page_dir, {**previous, "index.html": fixed.encode()}, previous
        ):
            if error := activate_source(page_dir, transaction=page).error:
                raise Refused(error)
    except Refused:
        return None
    return change


def fixed_source(source: str, registry: dict, logged: dict, edit: dict):
    """`source` with `edit` made, and the words changed as `{"old", "new"}`, or None
    where Leaf can't make it safely.

    The page must show the edit's words exactly once, as it reads under `registry` and
    the log's changes (`logged_words`). Only the words that differ are swapped, keeping
    the source's whitespace between them, so a line or paragraph break survives. The
    page must then read as before apart from those words, with as many blocks.

    Two fixes are refused because their result would be a guess or would mislead:

    - In a `<pre>`, where line breaks show, one whose new words differ in number from
      the old, where the old words hold or touch a line break, since it doesn't say which
      line each word belongs on.
    - One whose new words hold a tag (`_TAG`). Leaf writes the words as text, so the
      tag would show on the page."""
    from leaf.source.anchor_capture import occurrences
    from leaf.source.passages import COLLAPSE, collapse, page_passages
    from leaf.source.structure import SourceDocument

    def read(html: str):
        return page_passages(
            SourceDocument(html), registry, **logged, popovers_open=True
        )

    words, put = collapse(edit["words"]), collapse(edit["replacement"])
    passages = read(source)
    found = [at for at, _ in occurrences(passages, words, 0, len(passages.text))]
    if words == put or len(found) != 1:
        return None
    start, end, new = _changed(words, put)
    if _TAG.search(new):
        return None
    old, target = words[start:end], found[0] + start
    placed = _place(SourceDocument(source), old, target, passages, read)
    if placed is None:
        return None
    place, preformatted = placed
    parts = new.split(" ") if new else []
    gaps = COLLAPSE.findall(place.group())
    before, after = source[: place.start()], source[place.end() :]
    beside = [
        *gaps,
        before[len(before.rstrip()) :],
        after[: len(after) - len(after.lstrip())],
    ]
    if (
        preformatted
        and len(parts) != len(gaps) + 1
        and any("\n" in gap or "\r" in gap for gap in beside)
    ):
        return None
    spaces = [*gaps, *[" "] * len(parts)][: max(len(parts) - 1, 0)]
    swapped = [escape(part, quote=False) for part in parts[:1]]
    for part, gap in zip(parts[1:], spaces, strict=True):
        swapped += [gap, escape(part, quote=False)]
    fixed = source[: place.start()] + "".join(swapped) + source[place.end() :]
    reading = read(fixed)
    shown = collapse(passages.text[:target] + new + passages.text[found[0] + end :])
    if reading.text != shown or len(reading.breaks) != len(passages.breaks):
        return None
    return fixed, {"old": old, "new": new}


def _place(document, words: str, target: int, passages, read):
    """Where the source writes the `words` that the user reads at `target` in
    `passages`, as the match and whether it is in a `<pre>`, or None.

    The source can hold several copies of the words, and some never show, such as one
    in a script, the head, a comment or a body the user rewrote. So a mark, a
    private-use character the page doesn't hold, goes just before each copy, and the
    marked page is read again (`read`). The copy whose mark comes out at `target` is
    the one the user reads. A page with more copies than there are free marks is
    refused.

    A copy is matched as whole words within one run of text, never across markup. Its
    punctuation may be written as character references, and its spaces as any
    whitespace."""
    from leaf.source.passages import COLLAPSE

    source = document.html
    tags, preformatted = [], []
    for element in document.tree.find_all(True):
        location = element.source_location
        if location is None:
            continue
        tags += [
            document.offsets(span)
            for span in (location.start_tag, location.end_tag)
            if span is not None
        ]
        if element.tag == "pre" and location.end_tag is not None:
            preformatted.append(
                (
                    document.offsets(location.start_tag)[1],
                    document.offsets(location.end_tag)[0],
                )
            )
    tags.sort()

    def free(place: re.Match) -> bool:
        """Whether a place stands in the source's text rather than inside a tag."""
        index = bisect_right(tags, (place.start(), len(source))) - 1
        return index < 0 or tags[index][1] <= place.start()

    pattern = COLLAPSE.pattern.join(
        "".join(
            re.escape(ch) if ch.isalnum() else f"(?:&#?\\w+;|{re.escape(ch)})"
            for ch in word
        )
        for word in words.split(" ")
    )
    # Whole words: no letter or digit just outside them, where `_` may stand as
    # Markdown emphasis.
    edges = (
        "(?<![^\\W_])" if words[0].isalnum() else "",
        "(?![^\\W_])" if words[-1].isalnum() else "",
    )
    places = [
        place
        for place in re.finditer(edges[0] + pattern + edges[1], source)
        if free(place)
    ]
    held = set(source) | set(passages.text)
    private = chain(range(0xF0000, 0xFFFFE), range(0x100000, 0x10FFFE))
    marks = list(
        islice((mark for mark in map(chr, private) if mark not in held), len(places))
    )
    if len(marks) < len(places):
        return None
    marked, last = [], 0
    for mark, place in zip(marks, places, strict=True):
        marked += [source[last : place.start()], mark]
        last = place.start()
    by_mark = dict(zip(marks, places, strict=True))
    seen = 0
    for found in _PRIVATE.finditer(read("".join([*marked, source[last:]])).text):
        if found.group() not in by_mark:
            continue
        if found.start() - seen == target:
            place = by_mark[found.group()]
            return (
                place,
                any(a <= place.start() and place.end() <= b for a, b in preformatted),
            )
        seen += 1
    return None


# What opens a tag in HTML's tokenizer: `<` before a letter, `/`, `!` or `?`. Code shown
# as text can hold one too, so a fix whose new words include such code is also refused.
_TAG = re.compile("<[A-Za-z/!?]")

# The supplementary private use areas, which `_place` draws its marks from.
_PRIVATE = re.compile("[\U000f0000-\U0010fffd]")


def _changed(words: str, put: str) -> tuple[int, int, str]:
    """The span of `words` that `put` changes, and its replacement: what lies between
    the longest prefix and suffix the two share, widened to whole words."""
    prefix = 0
    while prefix < min(len(words), len(put)) and words[prefix] == put[prefix]:
        prefix += 1
    suffix = 0
    while (
        suffix < min(len(words), len(put)) - prefix
        and words[-1 - suffix] == put[-1 - suffix]
    ):
        suffix += 1
    start = words.rfind(" ", 0, prefix) + 1
    end = words.find(" ", len(words) - suffix)
    end = len(words) if end < 0 else end
    return start, end, put[start : len(put) - (len(words) - end)].strip()
