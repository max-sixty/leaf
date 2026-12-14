"""Synthetic pages `leaf-dev bench` generates (`COLLECTIONS`), each scaling one
collection with `n` while holding the rest fixed.
"""

import json
import shutil
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import NamedTuple

from leaf_dev.example_data import (
    data_file,
    file_bindings,
    file_companions,
    named_source,
)

# The steps each of `side_documents`' sources holds, two lines a step: a few percent of
# a 4 MB document, long enough that a walk of every document's rows on each tab
# opened shows at 256, and short enough to keep the daily run to minutes.
DOCUMENT_STEPS = 1024
# A word every line of `steps` holds, which `matches` searches for.
WORD = "value"
# One fixed ask placed ahead of growing non-widget content so click/tab inputs still
# have an option to exercise while widgets stay constant.
ONE_ASK = (
    '<lf-group id="q0" label="Question"><h3 id="q0-h">Question</h3>'
    '<lf-options id="o0" multiple>'
    '<lf-option id="o0-1">One</lf-option><lf-option id="o0-2">Two</lf-option>'
    "</lf-options></lf-group>"
)


def ask(g: int, options: int = 4, settled: bool = False) -> str:
    """Section `g`: a heading, a paragraph and a question section of `options` options,
    which asks the user unless `settled`."""
    return (
        f'<section id="s{g}"><h2>Section {g}</h2><p>Some words about section {g}.</p>'
        f'<lf-group id="q{g}" label="Question {g}"><h3 id="q{g}-h">Question {g}</h3>'
        f'<lf-options id="o{g}" multiple{" settled" if settled else ""}>'
        + "".join(
            f'<lf-option id="o{g}-{i}" label="Option {i}"><strong>Option {i}</strong> a short description.'
            "</lf-option>"
            for i in range(1, options + 1)
        )
        + "</lf-options></lf-group></section>"
    )


def one_file_patch(id: str, step: int = 1) -> str:
    """One file's patch, sixteen lines with four changed by `step`, which `lf-diff`
    draws with a comment control on each line."""
    return (
        f'<lf-diff id="{id}"><pre>\n'
        "diff --git a/steps.py b/steps.py\n--- a/steps.py\n+++ b/steps.py\n"
        "@@ -1,16 +1,16 @@\n"
        + "".join(
            f"-step_{g} = {g}\n+step_{g} = {g} + {step}\n"
            if g % 4 == 3
            else f" step_{g} = {g}\n"
            for g in range(16)
        )
        + "</pre></lf-diff>"
    )


PATCH = one_file_patch("patch")


def diff_sections(n: int) -> str:
    """`n` sections, each a heading and a patch of its own text (`one_file_patch`), so
    diffs, their rows, their parses and headings all grow with `n`."""
    return page(
        "Diffs",
        "".join(
            f'<section id="s{g}"><h2>Patch {g}</h2>{one_file_patch(f"patch-{g}", g)}'
            "</section>"
            for g in range(1, n + 1)
        ),
    )


# The patches `seated_sections` holds, each of whose lines seats the threads on it.
SEATS = 64


def seated_sections(_n: int) -> str:
    """`SEATS` sections, each a heading and a patch of its own (`one_file_patch`), whose
    lines seat the threads `line_comment` opens on them."""
    return page(
        "Seated threads",
        "".join(
            f'<section id="s{g}"><h2>Patch {g}</h2>{one_file_patch(f"seat-{g}", g)}'
            "</section>"
            for g in range(1, SEATS + 1)
        ),
    )


def long_patch(n: int) -> str:
    """One file's patch of `n` unchanged lines in one widget, whose lines the threads
    `long_line_comment` opens all stand on, so the threads on one widget's data grow
    with `n` as its rows do."""
    return page(
        "One patch",
        '<section id="s1"><h2>Patch</h2><lf-diff id="lines"><pre>\n'
        "diff --git a/steps.py b/steps.py\n--- a/steps.py\n+++ b/steps.py\n"
        f"@@ -1,{n} +1,{n} @@\n"
        + "".join(f" step_{g} = {g}\n" for g in range(n))
        + "</pre></lf-diff></section>",
    )


def ask_sections(n: int) -> str:
    """`PATCH`, then `n` sections, each an `ask`, so widgets, obligations on the user,
    headings and margin pins all grow with `n`. A comment box opened on a line of the
    patch stands in the page's flow, so opening it moves every section and pin below."""
    return page("Questions", PATCH + "".join(ask(g) for g in range(1, n + 1)))


def history_sections(_n: int) -> str:
    """`PATCH`, 16 sections that ask, and a 17th whose question is settled and so
    doesn't ask. A read lists a question that doesn't ask now only if it once asked,
    which it learns from what the log records of each replaced version
    (`replaced_versions`), so its cost grows with the log rather than with the
    versions' documents."""
    sections = "".join(ask(g) for g in range(1, 17)) + ask(17, settled=True)
    return page("Questions", PATCH + sections)


def decks(n: int) -> str:
    """Each deck has two questions, so the On Me walk reveals its second card."""
    return page(
        "Decks",
        "".join(
            f'<lf-deck id="deck-{deck}">'
            + "".join(ask(2 * deck + card, options=2) for card in (1, 2))
            + "</lf-deck>"
            for deck in range(n)
        ),
    )


def board_sections(boards: int, cards: int, done: int = 0) -> str:
    """`boards` sections, each an `lf-board` of `cards` cards to do and `done` done."""

    def column(b: int, name: str, count: int) -> str:
        return (
            f'<lf-column id="b{b}-{name}" label="{name.title()}">'
            + "".join(
                f'<lf-card id="b{b}-{name}{j}" label="Card {j}"><strong>Card {j}</strong> of board {b}.</lf-card>'
                for j in range(1, count + 1)
            )
            + "</lf-column>"
        )

    return page(
        "Boards",
        "".join(
            f'<section id="s{b}"><h2>Board {b}</h2><lf-board id="b{b}">'
            + column(b, "todo", cards)
            + column(b, "done", done)
            + "</lf-board></section>"
            for b in range(1, boards + 1)
        ),
    )


def draft_sections(n: int) -> str:
    """`n` sections, each a heading and a question asking for an edit of a required
    `lf-draft` of a few Markdown blocks, so drafts, obligations on the user and
    headings grow with `n`."""
    return page(
        "Drafts",
        "".join(
            f'<section id="s{g}"><h2>Draft {g}</h2>'
            f'<lf-group id="q{g}" label="Edit release note {g}?">'
            f'<lf-draft id="d{g}" required><pre>\n'
            f"Release note {g}: adds `--dry-run` to every mutating command.\n\n"
            f"- Prints each change step {g} would make.\n"
            "- Writes nothing.\n\n"
            f"See **section {g}** for the flags it takes.</pre></lf-draft>"
            "</lf-group></section>"
            for g in range(1, n + 1)
        ),
    )


def playground_sections(n: int) -> str:
    """`n` sections, each a question holding a playground: a range and a text field in
    its aside, a preset, a preview whose card reads both, and an instruction."""
    return page(
        "Playgrounds",
        "".join(
            f'<section id="s{g}"><h2>Card {g}</h2>'
            f'<lf-group id="q{g}" label="Which card {g}?">'
            f'<lf-playground id="p{g}"><aside>'
            f'<label id="radius-{g}">Radius <input type="range" name="radius" min="0"'
            ' max="24" value="10" /></label>'
            f'<label id="title-{g}">Title <input name="title" value="Field note" /></label>'
            "</aside>"
            f'<lf-playground-preset id="preset-{g}" label="Round">'
            '<lf-playground-setting for="radius" value="20"></lf-playground-setting>'
            "</lf-playground-preset>"
            f'<article id="card-{g}"><p>A card with <output for="radius"></output>px'
            " corners.</p></article>"
            "<lf-playground-output>Build the card with"
            ' <output for="radius"></output>px corners.</lf-playground-output>'
            "</lf-playground></lf-group></section>"
            for g in range(1, n + 1)
        ),
    )


def suggestion_sections(n: int) -> str:
    """`n` sections, each a heading and a suggestion that rewrites a few words, so each
    paints the words that moved and offers Accept and Reject in the margin. Odd
    sections rewrite words inside a paragraph, and even ones a whole paragraph, whose
    retired slot folds away."""

    def suggestion(g: int) -> str:
        old, new = "runs the migration every night", "runs the migration once a week"
        if g % 2:
            return (
                f'<p>Step {g} <lf-suggestion id="sug-{g}"><lf-old>{old}</lf-old>'
                f"<lf-new>{new}</lf-new></lf-suggestion> before the release, with"
                " enough words for a line or two of reading.</p>"
            )
        return (
            f'<lf-suggestion id="sug-{g}"><lf-old><p>Step {g} {old} before the'
            f" release.</p></lf-old><lf-new><p>Step {g} {new} before the"
            " release.</p></lf-new></lf-suggestion>"
        )

    return page(
        "Suggestions",
        "".join(
            f'<section id="s{g}"><h2>Section {g}</h2>{suggestion(g)}</section>'
            for g in range(1, n + 1)
        ),
    )


def gloss_paragraphs(n: int) -> str:
    """`n` paragraphs with one inline gloss each."""
    return page(
        "Glosses",
        "".join(
            f"<p>Step {g} starts with a <lf-gloss{' id=bench-gloss' if g == 1 else ''}>"
            "walking skeleton"
            "<span popover>A narrow end-to-end path through the real system.</span>"
            "</lf-gloss> before the full rollout.</p>"
            for g in range(1, n + 1)
        ),
    )


def sample_sections(n: int) -> str:
    """Mix live windows with quoted and interactive inline samples."""

    def sample(g: int) -> str:
        if g % 2:
            return (
                f'<lf-sample id="sample-{g}" label="Practice {g}" window>'
                f'<template id="practice-{g}" data-sample>'
                f"<h1>Practice {g}</h1><p>Try this in its own Leaf window.</p>"
                "</template></lf-sample>"
            )
        interactive = " interactive" if g % 4 else ""
        return (
            f'<lf-sample id="sample-{g}" label="Practice {g}"{interactive}>'
            f"<p>Read practice {g} in this page.</p></lf-sample>"
        )

    return page("Samples", "".join(sample(g) for g in range(1, n + 1)))


def dial_sections(n: int) -> str:
    """One dial governs all n sections, each with a gist and a foldable gap."""
    return page(
        "Reading depths",
        '<p class="lf-lede">One dial governs the findings below.</p>'
        '<lf-dial id="bench-dial">'
        + "".join(
            f'<section id="dial-section-{g}"><h2>Finding {g}</h2>'
            f'<p class="gist">Cache misses explain slowdown {g}.</p>'
            f'<p class="detail">The cache key changed in release {g}, so every read went to the database.</p>'
            "<p>Rolling back the key restored the hit rate within minutes.</p>"
            "<details><summary>Method</summary><p>Compare the hit rates before and after.</p></details>"
            "</section>"
            for g in range(1, n + 1)
        )
        + "</lf-dial>",
    )


def call_diff(g: int) -> dict:
    """Call diff `g`, CallDiff's native JSON for one entry point whose call tree keeps
    two calls and changes a third, removed with its callee and added with another, at
    lines of `PATCH`'s `steps.py`."""

    def call(name: str, status: str, line: int, *children: dict) -> dict:
        return {
            "key": name,
            "label": f"{name}()",
            "status": status,
            "kind": "call",
            "file": "steps.py",
            "line": line,
            "children": list(children),
        }

    tree = call(
        f"run_{g}",
        "same",
        1,
        call("step_1", "same", 2),
        call("step_3", "removed", 4, call("step_2", "removed", 3)),
        call("step_3", "added", 4, call("step_5", "added", 6)),
        call("step_8", "same", 9),
    )
    return {
        "mode": "diff",
        "from": "HEAD~",
        "to": "HEAD",
        "trees": [{"entry": f"run_{g}", "tree": tree}],
    }


def call_diff_sections(n: int) -> str:
    """`PATCH`, then `n` sections, each a heading and an `lf-call-diff` of its own
    source (`call_diff`) linked to the patch: call diffs and headings grow with `n`."""
    return page(
        "Call diffs",
        PATCH
        + "".join(
            f'<section id="s{g}"><h2>Calls {g}</h2>'
            f'<lf-call-diff id="cd{g}" source="c{g}" diff="patch"></lf-call-diff>'
            "</section>"
            for g in range(1, n + 1)
        ),
    )


def trace_comparisons(n: int) -> str:
    """Real comparison controls with a shared empty manifest, so image and archive
    size contribute no startup growth."""
    return page(
        "Recording comparisons",
        "".join(
            f'<lf-trace-compare id="recordings-{i}">'
            f'<lf-trace id="before-{i}" label="Before" source="recording"></lf-trace>'
            f'<lf-trace id="after-{i}" label="After" source="recording"></lf-trace>'
            "</lf-trace-compare>"
            for i in range(n)
        ),
    )


def traces(n: int) -> str:
    """`TRACES` recordings of one shared journey, each with its timeline, image and
    saved tree and `n` authored moments, which take each capture in turn: a
    recording's moments are its rows, labels and steps, so its inputs' costs grow with
    them. The media they name isn't served, so each image's Viewer stops at its failed
    load."""
    record = trace_journey()
    archive = record["archive"]["sha256"]
    prefix = f"trace-{archive}-"
    targets = [
        f"{prefix}phase-{action['id'].removeprefix(prefix)}-{phase}"
        for action in record["actions"]
        for phase in action["phases"]
    ] + [
        f"{prefix}image-{image['id'].removeprefix(prefix)}"
        for image in record["images"]
        if image["kind"] == "frame"
    ]
    moments = "".join(
        f'<lf-trace-bookmark label="Moment {m}" target="{targets[m % len(targets)]}">'
        "</lf-trace-bookmark>"
        for m in range(n)
    )
    return page(
        "Recordings",
        "".join(
            f'<section id="s{i}"><h2>Recording {i}</h2>'
            f'<lf-trace id="trace-{i}" source="journey">{moments}</lf-trace></section>'
            for i in range(TRACES)
        ),
    )


# How many recordings `traces` holds.
TRACES = 4


def trace_journey() -> dict:
    """The trace gallery's recording, which `traces` binds."""
    source = named_source("playwright-trace-gallery").with_suffix(".data.json")
    return json.loads(source.read_text())["release-journey"]


def prose_sections(n: int, contents: bool = False) -> str:
    """`n` sections of headings and paragraphs after one ask, each naming `WORD`: the
    document grows, and the widgets don't. With `contents`, the page is a reading
    column with an `lf-toc` after its title: a row, a marker and a heading the reading
    position follows for each section, so the map's fitting and the reading position
    grow with the outline."""
    sections = "".join(
        f'<section id="s{g}"><h2>Section {g}</h2>'
        f"<p>Some words about the {WORD} of section {g}, enough for a line or two.</p>"
        f'<p>Another paragraph in section {g} with a <a href="#s1">link</a>.</p>'
        "</section>"
        for g in range(1, n + 1)
    )
    if contents:
        return page(
            "Prose",
            '<lf-toc id="contents"></lf-toc>' + ONE_ASK + sections,
            "layout-column",
        )
    return page("Prose", ONE_ASK + sections)


def steps(count: int, name: str = "") -> str:
    """`count` steps of Python, two lines each, every line naming `WORD`, and each
    step's comment naming the file it stands in, `name`."""
    return "".join(
        f'def step_{g}(value):  # {name}step {g}\n    return value * {g} + "{g}"\n'
        for g in range(count)
    )


def document_lines(n: int) -> str:
    """One ask and a text document of `n` × 64 lines of Python, written in its `<pre>`:
    the document's text grows, and the widgets don't."""
    document = (
        '<lf-text-document id="listing" label="steps.py">'
        f'<pre><code class="language-python">{steps(n * 32)}</code></pre>'
        "</lf-text-document>"
    )
    return page("Document", ONE_ASK + document)


def documents(n: int) -> int:
    """How many documents `side_documents(n)` holds: the one shown, one in a closed
    tab for each eight of `n`, and one more, so a page of 8 has the two closed tabs
    `reveal` opens and 256 holds about thirty."""
    return 2 + n // 8


def side_documents(n: int) -> str:
    """A page of a side list of tabs, each holding a text document bound to a
    source of its own (`document_sources`), the first tab's shown and the rest closed.
    The documents grow in number and each stays as long, so a cost that grows with
    the documents the page holds, such as every source sent on a write to one
    (`data`), grows with `n`, and one that grows with the length of the document
    opened stays level and shows only beside another arm. The text is Python, whose
    syntax colour paints most words, as the colour a tab keeps is what `browse`
    reads."""
    tabs = "".join(
        f'<lf-tab id="t{d}" label="Document {d}"><lf-text-document id="d{d}" '
        f'source="s{d}" label="document_{d}.py" class="language-python"></lf-text-document>'
        "</lf-tab>"
        for d in range(documents(n))
    )
    return page("Documents", f'<lf-tabs id="docs" list="side">{tabs}</lf-tabs>')


def side_asks(n: int) -> str:
    """A side list of `n` tabs, each holding one section's ask, so each tab marks the
    state of the obligation its panel holds. A click on an option redraws every tab's
    mark, so the CPU of that click reads what counting each panel's obligations costs
    (#5722)."""
    tabs = "".join(
        f'<lf-tab id="t{g}" label="Tab {g}">{ask(g)}</lf-tab>' for g in range(1, n + 1)
    )
    return page("Asks", f'<lf-tabs id="tabs" list="side">{tabs}</lf-tabs>')


def tab_sets(n: int) -> str:
    """`n` sections, each a boxed tab set of three tabs, so what each set costs as it
    draws, opens a tab and lays out grows with `n`, where `side_asks` grows the tabs of
    one set."""
    sets = "".join(
        f'<section id="s{g}"><h2>Section {g}</h2><lf-tabs id="tabs{g}">'
        + "".join(
            f'<lf-tab id="t{g}-{t}" label="Tab {t}"><p>Tab {t} of set {g}, with a '
            f'<a href="#s1">link</a>.</p></lf-tab>'
            for t in range(1, 4)
        )
        + "</lf-tabs></section>"
        for g in range(1, n + 1)
    )
    return page("Tab sets", sets)


def document_text(d: int, first: str | None = None) -> str:
    """Document `d`'s text: DOCUMENT_STEPS steps, with its first line `first` where
    given, as an agent's write changes one line of it."""
    text = steps(DOCUMENT_STEPS, f"document {d}, ")
    if first is None:
        return text
    return first + text[text.index("\n") :]


def document_sources(n: int) -> dict[str, str]:
    """Each source `side_documents(n)` binds, by name, with its document's text."""
    return {f"s{d}": document_text(d) for d in range(documents(n))}


def code_blocks(n: int) -> str:
    """One ask and `n` sections, each an `lf-code` block of eight lines of Python with
    a highlighted line and two notes, as a walkthrough's are: the blocks grow, and the
    other widgets don't."""
    blocks = "".join(
        f'<section id="s{g}"><h2>Section {g}</h2><p>Some words about block {g}.</p>'
        f'<lf-code id="c{g}" hi="3">'
        f'<pre><code class="language-python">{steps(4, f"block {g} ")}</code></pre>'
        f'<lf-note id="c{g}-n1" at="2">What step one returns, in block {g}.</lf-note>'
        f'<lf-note id="c{g}-n2" at="6">The third step, for block {g}.</lf-note>'
        "</lf-code></section>"
        for g in range(1, n + 1)
    )
    return page("Code", ONE_ASK + blocks)


def table_rows(n: int) -> str:
    """One ask and a table of `n` rows of four cells, one of them code, as the largest
    real pages' tables are: the table's cells grow, and the widgets and headings don't."""
    rows = "".join(
        f"<tr><td>Row {r}</td><td><code>branch-{r}</code></td><td>{r} days</td>"
        f"<td>Some words about row {r}.</td></tr>"
        for r in range(n)
    )
    table = (
        "<table><thead><tr><th>Row</th><th>Branch</th><th>Age</th><th>Note</th></tr>"
        f"</thead><tbody>{rows}</tbody></table>"
    )
    return page("Rows", ONE_ASK + table)


def page(title: str, body: str, layout: str = "") -> str:
    """A page of `body` under its title, in a `main` carrying `layout`'s classes."""
    main = f'<main class="{layout}">' if layout else "<main>"
    return (
        f'<!doctype html><html lang="en"><head><title>{title}</title></head><body>'
        f'{main}<article id="document"><h1>{title}</h1>{body}</article></main>'
        "</body></html>"
    )


def pick(g: int, *options: int, revision: int = 1) -> dict:
    """The user choosing `options` in section `g`'s ask."""
    return {
        "kind": "action",
        "author": "user",
        "revision": revision,
        "widget": f"o{g}",
        "action": "choose",
        "detail": {"value": [f"o{g}-{i}" for i in options]},
        # Each ask takes several options, so a pick leaves it open until Done.
        "answered": False,
    }


def move(b: int, j: int, k: int) -> dict:
    """The user moving card `j` of board `b` to its Done column, to the `k`th place
    there, since ranks order a column as strings do."""
    return {
        "kind": "action",
        "author": "user",
        "revision": 1,
        "widget": f"b{b}",
        "action": "move",
        "detail": {"unit": f"b{b}-todo{j}", "value": f"b{b}-done", "rank": f"{k:05d}i"},
    }


def comment(t: int) -> dict:
    """The user opening thread `t` on one of `prose_sections(64)`."""
    return {
        "kind": "comment",
        "author": "user",
        "revision": 1,
        "id": f"c{t}",
        "text": f"A question {t} about this section?",
        "anchor": {"section": f"s{t % 64 + 1}"},
    }


# The user's comment on the words of `ask_sections`' first paragraph, which the page
# paints as a passage mark: a highlight range, where a comment on a whole section
# outlines its element.
PASSAGE_COMMENT = {
    "kind": "comment",
    "author": "user",
    "revision": 1,
    "id": "c-passage",
    "text": "Why these words?",
    "anchor": {"section": "s1", "quote": "Some words about section 1."},
}


def passage_comment(t: int) -> dict:
    """The user's comment on the words of section `t` of `prose_sections`, a passage
    mark like `PASSAGE_COMMENT`."""
    return {
        "kind": "comment",
        "author": "user",
        "revision": 1,
        "id": f"p{t}",
        "text": f"Why these words in section {t}?",
        "anchor": {
            "section": f"s{t}",
            "quote": f"Some words about the {WORD} of section {t},",
        },
    }


def crowd_comment(t: int) -> dict:
    """The user's comment `t` on section 1 of `prose_sections`, so every one stands at
    one margin entry, whose preview lists them."""
    return {
        "kind": "comment",
        "author": "user",
        "revision": 1,
        "id": f"q{t}",
        "text": f"Question {t} on section 1?",
        "anchor": {"section": "s1"},
    }


# The lines `one_file_patch` leaves as they were, each a datum both sides share.
CONTEXT_LINES = [line for line in range(1, 17) if (line - 1) % 4 != 3]


def long_line_comment(t: int) -> dict:
    """The user opening thread `t` on line `t + 1` of `long_patch`'s one widget."""
    return {
        "kind": "comment",
        "author": "user",
        "revision": 1,
        "id": f"l{t}",
        "text": f"A question {t} about this line?",
        "anchor": {
            "section": "lines",
            "datum": json.dumps(
                ["steps.py", "both", t + 1, t + 1], separators=(",", ":")
            ),
        },
    }


def line_comment(t: int) -> dict:
    """The user opening thread `t` on a line of one of `seated_sections`' patches, which
    the patch seats under that line, each thread on a line of its own."""
    line = CONTEXT_LINES[t // SEATS % len(CONTEXT_LINES)]
    return {
        "kind": "comment",
        "author": "user",
        "revision": 1,
        "id": f"c{t}",
        "text": f"A question {t} about this line?",
        "anchor": {
            "section": f"seat-{t % SEATS + 1}",
            "datum": json.dumps(
                ["steps.py", "both", line, line], separators=(",", ":")
            ),
        },
    }


def answer(t: int) -> dict:
    """The agent answering thread `t`."""
    return {
        "kind": "reply",
        "author": "agent",
        "agent": "Codex",
        "parent": f"c{t}",
        "revision": 1,
        "text": f"Answer {t}.",
    }


def exchange(m: int) -> list[dict]:
    """Message `m` after thread 0's comment: the agent's answer, which asks the user
    a question in turn, or the user's reply, which asks one back; and after each
    fourth, the agent's summary of the four."""
    if m % 2:
        message = {
            **answer(0),
            "id": f"m{m}",
            "text": f"Answer {m}, and a question: which way?",
            "obligation": True,
        }
    else:
        message = {
            "kind": "reply",
            "author": "user",
            "id": f"m{m}",
            "parent": "c0",
            "text": f"This way. Why {m}?",
        }
    if m % 4:
        return [message]
    summary = {
        "kind": "summary",
        "author": "agent",
        "agent": "Codex",
        "session": "bench",
        "thread": "c0",
        "from": f"m{m - 3}",
        "through": f"m{m}",
        "text": f"Messages {m - 3} to {m}, in a line.",
    }
    return [message, summary]


def atlas_sections(n: int) -> str:
    # Independent plans keep the amount of work one plan's Show latest reaches fixed.
    scopes = (
        f'<section id="plan-{i}"><h2>Importer plan {i}</h2>'
        f'<div id="overview-{i}">'
        '<button type="button" class="atlas-refresh" disabled>Show latest</button></div>'
        f'<lf-atlas-plan id="scope-{i}" overview="overview-{i}">'
        f'<lf-atlas-task id="task-{i}" status="blocked"><strong>Parser review</strong>'
        f'<lf-atlas-worker id="worker-{i}" state="working" on="task-{i}">'
        '<strong slot="name">Parser worker</strong><div>Checking declarations.'
        f'<lf-atlas-tree id="tree-{i}" source="atlas-worktrees"></lf-atlas-tree>'
        "</div></lf-atlas-worker></lf-atlas-task></lf-atlas-plan></section>"
        for i in range(n)
    )
    return page("Atlas plans", "".join(scopes))


def atlas_data(n: int) -> dict:
    if not n:
        return {}
    data = json.loads(data_file(named_source("command-hub")).read_text())
    record = data["atlas-worktrees"]["tree-w-1"]
    return {"atlas-worktrees": {f"tree-{i}": record for i in range(n)}}


class Collection(NamedTuple):
    """A page that holds `n` of one collection and a fixed amount of the rest: its
    authored markup, the events its log holds after it, how many versions of the
    page are saved before the log, and the value of each source it binds. Its
    optional file builder supplies page-owned modules and bound files from the
    measured arm."""

    authored: Callable[[int], str]
    log: Callable[[int], list[dict]] = lambda _: []
    versions: Callable[[int], int] = lambda _: 1
    data: Callable[[int], Mapping[str, object]] = lambda _: {}
    files: Callable[[Path, int, Path], None] | None = None

    def sources(self, n: int) -> list[str]:
        """Each saved version's markup, oldest first: the authored page, its heading
        numbered where there are several."""
        authored, versions = self.authored(n), self.versions(n)
        if versions == 1:
            return [authored]
        return [
            authored.replace("</h1>", f", version {version}</h1>", 1)
            for version in range(1, versions + 1)
        ]


def atlas_files(source: Path, _n: int, arm: Path) -> None:
    original = named_source("command-hub", root=arm)
    for parent, copy in zip(
        file_companions(original), file_companions(source), strict=True
    ):
        if parent.is_dir():
            shutil.copytree(parent, copy)
        elif parent.is_file():
            shutil.copyfile(parent, copy)


def editor_bindings(n: int) -> dict[str, str]:
    bindings = (f"notes-{i}" for i in range(n))
    return {binding: f"{binding}.md" for binding in bindings}


def file_editor_sections(n: int) -> str:
    return page(
        "File editors",
        "".join(
            f'<lf-file-editor id="editor-{binding}" binding="{binding}"></lf-file-editor>'
            for binding in editor_bindings(n)
        ),
    )


def file_editor_files(source: Path, n: int, arm: Path) -> None:
    """Every editor starts with the example's words in its own file, so one save
    does not wake the other editors' file watches."""
    example = named_source("file-editor", root=arm)
    sample = (
        file_companions(example).editable / file_bindings(example)["research-notes"]
    )
    files = file_companions(source)
    files.editable.mkdir()
    bindings = editor_bindings(n)
    for path in bindings.values():
        shutil.copyfile(sample, files.editable / path)
    files.bindings.write_text(json.dumps(bindings))


def tree_files(n: int) -> dict[str, dict[str, list[dict[str, str]]]]:
    """A file list of `n` files, four to a folder and four folders to an area, as a
    repository's nest, under the source name the file trees bind."""
    return {
        "files": {
            "files": [
                {"path": f"src/area{f // 16}/module{f // 4}/file{f}.py"}
                for f in range(n)
            ]
        }
    }


def flat_files(n: int) -> dict[str, dict[str, list[dict[str, str]]]]:
    """One folder beside `n` loose files, as a repository's top level, under the source
    name the file trees bind, so a fold's cost shows whether it grows with the files."""
    files = [{"path": "docs/guide.md"}, *({"path": f"file{f}.py"} for f in range(n))]
    return {"files": {"files": files}}


def file_trees(n: int) -> str:
    """`n` file trees over one list of a fixed length, so what an input in one tree
    costs stays level as the page grows."""
    return page(
        "File trees",
        "".join(
            f'<lf-file-tree id="tree-{i}" source="files" aria-label="Files {i}">'
            "</lf-file-tree>"
            for i in range(n)
        ),
    )


def prose_texts(n: int) -> dict[str, dict[str, str]]:
    """Two texts of a Markdown document of `n` paragraphs under headings, the later one
    with its middle paragraph reworded, under the source names the prose diffs bind, so
    the diff folds the unchanged stretches either side of the change."""

    def text(changed: str) -> str:
        return "\n\n".join(
            (f"## Part {p // 8}\n\n" if p % 8 == 0 else "")
            + f"Paragraph {p} {changed if p == n // 2 else 'says'} {WORD}s it holds."
            for p in range(n)
        )

    return {
        "prose-before": {"name": "notes.md", "text": text("says")},
        "prose-after": {"name": "notes.md", "text": text("now says")},
    }


def prose_diffs(n: int) -> str:
    """`n` prose diffs of one pair of texts, so what an input in one diff costs stays
    level as the page grows."""
    return page(
        "Prose diffs",
        "".join(
            f'<lf-prose-diff id="prose-{i}" before="prose-before" after="prose-after">'
            "</lf-prose-diff>"
            for i in range(n)
        ),
    )


# Every page `leaf-dev bench` generates, by the collection that grows with `n`.
COLLECTIONS: dict[str, Collection] = {
    "asks": Collection(ask_sections),
    # The same with one passage mark, whose style every input may restyle page-wide.
    "asks-marked": Collection(ask_sections, lambda _: [PASSAGE_COMMENT]),
    "code": Collection(code_blocks),
    "document": Collection(document_lines),
    "prose": Collection(prose_sections),
    # The same with a passage mark in every section.
    "passages": Collection(
        prose_sections, lambda n: [passage_comment(t) for t in range(1, n + 1)]
    ),
    # Every thread at one place: its margin entry's preview lists them all.
    "crowd": Collection(
        lambda _: prose_sections(4),
        lambda n: [crowd_comment(t) for t in range(1, n + 1)],
    ),
    "rows": Collection(table_rows),
    # Prose beside a reading map of its sections.
    "contents": Collection(lambda n: prose_sections(n, contents=True)),
    "documents": Collection(side_documents, data=document_sources),
    "asktabs": Collection(side_asks),
    "tabsets": Collection(tab_sets),
    "widgets": Collection(
        ask_sections, lambda n: [pick(g, g % 4 + 1) for g in range(1, n + 1)]
    ),
    "boards": Collection(
        lambda n: board_sections(n, 3),
        lambda n: [move(b, 1, 1) for b in range(1, n + 1)],
    ),
    # A move records the authored cards it lies among, here the n done already.
    "cards": Collection(
        lambda n: board_sections(1, n, done=n),
        lambda n: [move(1, j, j) for j in range(1, n + 1)],
    ),
    "drafts": Collection(draft_sections),
    "decks": Collection(decks),
    "file-editors": Collection(file_editor_sections, files=file_editor_files),
    "file-trees": Collection(file_trees, data=lambda _: tree_files(64)),
    # One file tree whose list grows in folders and files.
    "file-list": Collection(lambda _: file_trees(1), data=tree_files),
    # One file tree whose list grows in loose files beside one folder.
    "flat-list": Collection(lambda _: file_trees(1), data=flat_files),
    "prose-diffs": Collection(prose_diffs, data=lambda _: prose_texts(64)),
    # One prose diff whose texts grow in paragraphs.
    "prose-diff": Collection(lambda _: prose_diffs(1), data=prose_texts),
    "glosses": Collection(gloss_paragraphs),
    "suggestions": Collection(suggestion_sections),
    "playgrounds": Collection(playground_sections),
    "atlas": Collection(atlas_sections, data=atlas_data, files=atlas_files),
    "charts": Collection(
        lambda n: page(
            "Charts",
            "".join(
                f'<lf-chart id="chart-{i}" data-height="220"><pre>'
                '{ariaLabel: "Weekly reviews", marks: [Plot.lineY('
                '[12, 18, 16, 24, 20, 29], {stroke: "var(--lf-series-1)"})]}'
                "</pre></lf-chart>"
                for i in range(n)
            ),
        )
    ),
    "samples": Collection(sample_sections),
    "shots": Collection(
        lambda n: page(
            "Screenshot comparisons",
            "".join(
                f'<lf-shot id="shot-{index}" alt="Run list before and after"'
                ' before="/media/051bee487bfb5d13.png"'
                ' after="/media/a99a1b63048502d0.png"></lf-shot>'
                for index in range(n)
            ),
        )
    ),
    "dials": Collection(dial_sections),
    "diagrams": Collection(
        lambda n: page(
            "Diagrams",
            "".join(
                f'<lf-diagram id="diagram-{d}"><pre>flowchart LR\n'
                "  Read[Read request] --&gt; Check{Valid?}\n"
                "  Check --&gt;|yes| Run[Run request]\n"
                "  Check --&gt;|no| Reject[Reject request]</pre></lf-diagram>"
                for d in range(n)
            ),
        )
    ),
    "diffs": Collection(diff_sections),
    "calldiffs": Collection(
        call_diff_sections,
        data=lambda n: {f"c{g}": call_diff(g) for g in range(1, n + 1)},
    ),
    "trace-comparisons": Collection(
        trace_comparisons,
        data=lambda _: {
            "recording": {
                "archive": {"sha256": "0" * 64, "format": 10},
                "viewerUrl": "https://example.com/trace",
                "streams": [],
                "pages": [],
                "actions": [],
                "images": [],
            }
        },
    ),
    "traces": Collection(traces, data=lambda _: {"journey": trace_journey()}),
    "options": Collection(
        lambda n: page("Options", ask(1, options=n)),
        lambda n: [pick(1, *range(1, n + 1))],
    ),
    "threads": Collection(
        lambda _: prose_sections(64),
        lambda n: [event for t in range(n) for event in (comment(t), answer(t))],
    ),
    # One widget's rows and a thread on each, so placing them reads one widget's data
    # as often as the threads ask.
    "lines": Collection(long_patch, lambda n: [long_line_comment(t) for t in range(n)]),
    "seated": Collection(
        seated_sections,
        lambda n: [event for t in range(n) for event in (line_comment(t), answer(t))],
    ),
    "messages": Collection(
        lambda _: prose_sections(64),
        lambda n: [comment(0), *(e for m in range(1, n) for e in exchange(m))],
    ),
    "events": Collection(
        lambda _: ask_sections(16),
        lambda n: [pick(k % 16 + 1, k % 4 + 1) for k in range(n)],
    ),
    "revisions": Collection(
        history_sections,
        lambda n: [pick(1, 1, revision=n)],
        lambda n: n,
    ),
    "batch": Collection(
        lambda _: prose_sections(64), lambda n: list(map(comment, range(n)))
    ),
}
# The pages the browser reads by default; any other page is one more name here.
AXES = ("asks", "document", "prose", "rows", "threads")
