"""How Leaf changes a page's words for the agent, and what it tells the agent it
changed: the one place something other than the agent writes a page's source. The
turn-end check (`turn_end_check.py`) names a stale passage, a page still saying what
no longer fits the work, and Leaf either makes the few words' fix the check's fork
gave (`fix`) or starts a repair fork on the passage (`prompt`, `REPAIRED`). Either
way the agent hears the words the page now reads differently (`published`), read
from the page's revisions (`reading`, `lines`, `changes`). The check imports this
module, and this module imports nothing from the check.

The fork fixes a stale passage itself only where a few words fix it, such as a lede
that still says work is running. Leaf repairs any other stale passage with a spawn
fork of the conversation, which works as the agent would, with the session's tools
and permissions (`turn_end_check.repair`, `carrier.py`), rather than by waking the
session: the user chose that because each wake spends a turn of the agent they are
working with on Leaf's bookkeeping. The user chose a plain spawn fork over the agent
Leaf first started, an agent type of Leaf's own that a tool guard kept to the page
and that started from a brief the check wrote, judging that machinery cardinality
without benefit. That agent's one measured gain was cheaper requests, about 30K input-token
equivalents a repair, where a fork reads the conversation from the main thread's
cache at each request: 13K for 3 requests on a 44K-token conversation, and about 35K
to 71K at the median conversation a stale passage woke the agent in. A fork holds
every fact the conversation does, as the woken agent did when it fixed 18 of 30 stale
passages a trial replayed, where the briefed agent fixed 13. So the check
only names a stale passage, and the repair fork judges, as the agent would, whether
the fix is its to make. The agent hears every word the repair fork changed, and what
the repair fork leaves undone reaches the agent as a finding does.

A stale finding may carry an edit: the page's words and the words to put
in their place. Leaf makes it (`fix`) only while no turn has opened since the fork
read the conversation, and only where the page shows the words once. The reading,
not the file's text, says which place in the source the user reads the words that
change from (`_place`), so a copy in the head, a script, a style, a comment or a
draft body the user rewrote is never the one changed. Leaf swaps just those words in
`index.html` (`fixed_source`), keeping the source's whitespace between them so a line
or paragraph break among them stays, checks that the page then reads as before but
for them, and publishes the save as an agent's is checked and published, putting the
source back where the check fails. A fix whose changing words cross markup, whose
new words hold a tag, that would drop a line break, or that Leaf can't otherwise
place goes to the repair fork instead. When Leaf publishes a fix, the
agent gets a one-line summary of the change so it can revert or carry it back to a
generator file if needed.

Every other stale passage, one the fork gave no edit for or whose edit Leaf couldn't
make, goes to the repair fork. While no turn has opened since the fork read the
conversation, Leaf starts one repair fork for each page with such passages
(`turn_end_check.repair`), so two never edit one page's source at once. Leaf's prompt
(`prompt`) names each passage as the check found it, says the repair fork is not the
agent and does only this repair, and carries its rules: find the passage without
reading the page whole, check that it is still stale, rewrite only what the finding
names in the page's own register, and change nothing where the fix needs a choice
only the agent or the user can make or a change to Leaf's own records. A page built
from another file is repaired too: the line telling the agent of the repair asks it
to carry the change into that file, as a fix's does. Once the repair fork ends, Leaf
publishes the source as an agent's save is published and tells the agent the words
the page reads differently than in the revision the repair started from
(`turn_end_check.repaired`), in a fix's form (`published`), with what the repair fork
says it left undone. The words come from
the page's revisions rather than from the repair fork's account, so the agent hears
what the page now says. Where it changed nothing, each finding reaches the agent as
the check found it, with why, and where Leaf fails to read the repair's report, the
agent hears which revision to compare the page with, since the source may hold edits
Leaf hasn't published. The module reports the repair once the repair fork ends,
whatever turns open meanwhile. A turn opened while it runs may edit the same page, a
rare overlap Leaf accepts: the line telling the agent of the repair then gives the
agent's own edits made meanwhile as the repair's.
"""

import re
from bisect import bisect_right
from html import escape
from itertools import chain, islice
from pathlib import Path

# The repair fork's answer (`turn_end_check.repaired`), which the last paragraph of
# its prompt asks for (`prompt`).
REPAIRED = {
    "type": "object",
    "properties": {
        "undone": {
            "anyOf": [
                {"type": "null"},
                {"type": "string", "minLength": 1, "pattern": r"\S"},
            ]
        }
    },
    "required": ["undone"],
    "additionalProperties": False,
}


def prompt(page_dir: Path, items: list[dict]) -> str:
    """What Leaf asks the repair fork to do on the stale passages `items` of the page
    at `page_dir`: each as the check found it, with the edit Leaf couldn't make where
    the check gave one, and the rules the fork follows."""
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
            f"The page's source is {source}, and Leaf publishes what you save there. "
            "Change only that file, or a file of the page's under "
            f"{page_dir / 'page'} where the passage is there, and leave Leaf's records "
            "in the page's directory alone.",
            "1. Find each passage: search the source for words the finding quotes or "
            "names, then read only the lines around the matches. A page can run to "
            "megabytes, so never read it whole.\n"
            "2. Check that what the finding calls out of date still is, against the page "
            "as it reads now. Where it isn't, or the fix needs a choice only the agent "
            "or the user can make, or a change to Leaf's records, such as a thread or "
            "a to-do, change nothing.\n"
            "3. Otherwise rewrite only what the finding names, with Edit, in the page's "
            "own register and markup. Keep every element and its id: change words, not "
            "structure.",
            "Reply with only this JSON object, no code fence: "
            '{"undone": "<what you left undone, and why>" or null}',
        ]
    )


def reading(page_dir: Path, events: list, revision: int):
    """The page at `revision` under the log, whose `passages` are its words as the
    user reads them, which `leaf thread create` quotes against."""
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
    """The words a page's text reads differently in `after` than in `before`, each a
    block to a line (`lines`), as `{"old", "new"}`. Blocks are matched first, then
    the words of each run of blocks that differ, with the blocks beside it, so a
    block added or removed is told with a word of its neighbour. Changes fewer than
    three words apart are told as one, and a word added or removed with the word
    before it, or after it at the start, so neither side is empty."""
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


def published(path: str, changes: list[dict], items: list[dict]) -> str:
    """The line telling the agent the words Leaf changed on the page at `path` and
    published, each `{"old", "new"}`, for the findings `items`."""
    said = [f'"{change["old"]}" to "{change["new"]}"' for change in changes]
    listed = said[0] if len(said) == 1 else f"{', '.join(said[:-1])} and {said[-1]}"
    summaries = "; ".join(item["summary"].rstrip(".") for item in items)
    return (
        f"Leaf's turn-end check changed {listed} in {path}/index.html and published it "
        f"({summaries}). Revert or edit it if wrong, and carry it into any file you "
        "build this page from."
    )


def fix(page_dir: Path, page, edit: dict) -> dict | None:
    """Make a stale passage's fix in `page`, an open transaction (`fixed_source`), and
    publish the page as an agent's save is checked and published; `{"old", "new"}`
    once made, or None, writing nothing, where Leaf can't make it."""
    from leaf.base.files import require_revision
    from leaf.base.refusals import Refused
    from leaf.records.publishing import (
        authored_files,
        authored_roots,
        replaced_authored_files,
    )
    from leaf.records.revisioning import activate_source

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
    """`source` with `edit`'s replacement in place of the words that change, where
    its page, read under `registry` and the log's changes (`logged_words`), shows the
    edit's words once, with `{"old", "new"}`; or None.

    The page's reading says where the words stand (`_place`) and checks the result:
    the page must read as before but for those words, with as many blocks. Only the
    words that change are swapped, and the source's own whitespace between them
    stays, so a line or paragraph break among them survives the swap. In a `<pre>`,
    where a line break shows, a fix that changes how many words stand beside or
    among one is refused, since which line each word belongs on is a guess. So is
    one whose new words hold a tag (`_TAG`): Leaf writes them as text, so a link the
    fork wrote would show as its markup, and the agent, told the words with the tag,
    wouldn't see that it does."""
    from leaf.source.anchor_capture import occurrences
    from leaf.source.passages import COLLAPSE, collapse, page_passages
    from leaf.source.structure import SourceDocument

    def read(html: str):
        return page_passages(SourceDocument(html), registry, **logged)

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
    """Where `document`'s source writes the `words` the user reads at `target` in
    `passages`, its page's reading, as the match and whether it stands in a `<pre>`;
    or None. Each place in the source's text that may write them gets a character of
    its own just before it, and the marked page's reading (`read`) says which mark
    stands at `target`. A copy in a script, a style, the head, a comment or a body
    the user rewrote shows nowhere, so it is never the one found.

    A place writes whole words, may write each character that isn't a letter or
    digit as a character reference, and the words' spaces as any whitespace; one
    that crosses markup is no place, since a fix of a word or two swaps words within
    one run of text. The marks are private-use characters neither the source nor
    the reading holds, and a page with more places than those is refused."""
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


# What opens a tag in HTML's tokenizer: `<` before a letter, `/`, `!` or `?`. Words
# the page shows as text may hold one too, as code does, and a fix to them is
# refused alike, leaving the finding to the agent.
_TAG = re.compile("<[A-Za-z/!?]")

# The supplementary private use areas, which `_place` draws its marks from.
_PRIVATE = re.compile("[\U000f0000-\U0010fffd]")


def _changed(words: str, put: str) -> tuple[int, int, str]:
    """Where in `words` the words `put` changes stand, and what replaces them, each
    widened to whole words: the span between the longest prefix and suffix the two
    share."""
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
