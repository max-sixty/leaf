"""Draw every margin entry's face as Leaf draws it, and show the faces side by side.

    uv run leaf-dev margin-entries [--base [REF]]

The command writes a page on which each face (`SECTIONS`) is the one entry of a margin
row, has Leaf draw it on this working tree, and with `--base` on the merge base with
`main` (or REF) too (`leaf_dev.arms`), through `leaf_dev.visits`, the loop `placement
pins` and `stills` share, and crops each face:

- threads, seeded as events: a thread, one the agent is at work on, one waiting on the
  user's answer, one with an unread reply, one with an unread question, three on one
  paragraph, and three with one unread;
- a question waiting on the user, and the same question selected once the user has
  arrived at it with `m`; a choice queued for the agent, one gone stale, and one the
  agent is at work on;
- contributed controls, registered as a widget's `Contribute` registers them: one in
  each behavior, tone and rank, a glyph face, a count, an open disclosure, one under
  the pointer and one with the keyboard's focus.

The page is held as an agent session holds it (`states.watched`), so the agent's start
on an update stands as Working. Delivered, an update a session's turn took in, needs a
session's claim on the page, which no tool here stages, so the page shows none; its
captions say what Leaf draws for it. The comment box that rests over the row the user
is on is left out of the captures taken after the user acts.

It writes `.tmp/margin-entries/report/index.html`, a Leaf page with a figure for each
face, under the heading of its kind, saying what it shows, and where Leaf draws two
faces alike, that it does. Every crop is the same size, cut around its face's bottom
centre and shown at twice the size Leaf draws it, so the faces stand on one baseline: a
face that sits high or low, or a badge that leaves its corner, shows against the faces
around it. With `--base`, a face the base draws otherwise shows the base's crop on its
right and is marked changed, and the page's head links each one. Each run rewrites the
page, so a running `--user` preview of it shows the new run as a revision; each run's
crops stay in their own directory under `.tmp/margin-entries/`. It prints the page's
path and the command that previews it.
"""

import json
import os
import shutil
import tempfile
from dataclasses import dataclass
from html import escape
from io import BytesIO
from pathlib import Path

import click
from PIL import Image, ImageChops

from leaf.source.render_probes import wait_until_ready
from leaf_dev import ROOT, gallery
from leaf_dev.arms import Arm, base_option, choose_arms, run_directory
from leaf_dev.browser import (
    Window,
    headless_shell,
    linux_font_environment,
    screenshot,
    settle,
)
from leaf_dev.in_page import contributions
from leaf_dev.states import State, as_agent, watched
from leaf_dev.visits import Visit, visits

OUT = ROOT / ".tmp" / "margin-entries"
# The page every run rewrites, so a preview of it follows each run as a revision.
REPORT = OUT / "report"
# Device pixels per CSS pixel, so a face stays sharp drawn at its own size.
SCALE = 2
# Tall enough to hold every face's row without scrolling.
WINDOW = Window((1440, 2600))
# Every crop's size in CSS pixels, and how far below its face's bottom edge it ends:
# the room left above the face holds the badges on its top edge.
TILE = (72, 60)
BELOW = 12


@dataclass(frozen=True)
class Face:
    """A face, `says` naming what it shows: a thread or a receipt its `events` seed,
    the agent at work on the update `working` names, or a control a contribution
    registers, as the `control` choices `contributions.contribute_controls` takes."""

    name: str
    says: str
    events: tuple[dict, ...] = ()
    control: dict | None = None
    working: str | None = None


def comment(id: str, target: str) -> dict:
    return {
        "kind": "comment",
        "id": id,
        "author": "user",
        "revision": 1,
        "text": "Is this the right call?",
        "anchor": {"element": target},
    }


def reply(id: str, parent: str, question: bool = False) -> dict:
    return {
        "kind": "reply",
        "id": id,
        "author": "agent",
        "agent": "Claude",
        "revision": 1,
        "parent": parent,
        "responds": parent,
        **({"question": True} if question else {}),
        "text": "Keep it or drop it?" if question else "It is.",
    }


def choice(id: str, widget: str, **fields) -> dict:
    return {
        "kind": "action",
        "id": id,
        "author": "user",
        "revision": 1,
        "widget": widget,
        "verb": "choose",
        "detail": {"value": [f"{widget}-keep"]},
        "answered": True,
        **fields,
    }


THREADS = (
    Face(
        "thread",
        "A thread. Delivered, which only an agent session holding the page draws, draws"
        " it the same: a thread's icon wears the accent already",
        (comment("thread-1", "thread"),),
    ),
    Face(
        "working",
        "Working: a thread the agent is at work on, drawn as any thread at rest; its"
        " words and one arrival pulse say so",
        (comment("working-1", "working"),),
        working="working-1",
    ),
    Face(
        "your-turn",
        "Your turn: the agent asked, and the user has read it",
        (
            comment("turn-1", "your-turn"),
            reply("turn-2", "turn-1", question=True),
            {
                "kind": "read",
                "author": "user",
                "messages": [{"message": "turn-2", "version": "turn-2"}],
            },
        ),
    ),
    Face(
        "unread",
        "News: an unread reply",
        (comment("unread-1", "unread"), reply("unread-2", "unread-1")),
    ),
    Face(
        "unread-question",
        "An unread question: the dot in the user's green",
        (
            comment("asked-1", "unread-question"),
            reply("asked-2", "asked-1", question=True),
        ),
    ),
    Face(
        "three",
        "Three threads on one paragraph",
        tuple(comment(f"three-{n}", "three") for n in range(3)),
    ),
    Face(
        "three-unread",
        "Count and news: three threads, one with an unread reply",
        (
            *(comment(f"three-unread-{n}", "three-unread") for n in range(3)),
            reply("three-unread-r", "three-unread-0"),
        ),
    ),
)
# An unanswered question, whose row shows that it waits on the user; first on the
# page of all that waits on the user, so `m` arrives at it and selects its marker
# (`SELECTED`).
ASKED = Face("waiting-on-me", "A question waiting on the user")
SELECTED = Face("selected", "The question the user arrived at with m, selected")
CHOICES = (
    Face(
        "queued",
        "A choice queued for the agent (Sent, in the old catalogue)",
        (choice("queued-1", "queued-options"),),
    ),
    Face(
        "stale",
        "A choice no agent took in, gone stale: the clock every stalled receipt wears,"
        " as Waiting for delivery and Turn ended did",
        # Old enough that no agent would still take it in.
        (choice("stale-1", "stale-options", ts="2026-01-01T00:00:00Z"),),
    ),
    Face(
        "on-it",
        "A choice the agent is at work on: its dot in the accent (Working · fallback,"
        " in the old catalogue)",
        (choice("on-it-1", "on-it-options"),),
        working="on-it-1",
    ),
)


def control(
    name: str,
    label: str,
    icon: str | None,
    behavior: str = "disclosure",
    rank: str = "reading",
    tone: str = "neutral",
    *,
    says: str | None = None,
    expanded: bool = False,
    glyph: str | None = None,
    count: int | None = None,
) -> Face:
    """A contributed control's face: its entry, an open disclosure where `expanded`.
    It says its rank, tone and behavior unless `says` says more."""
    return Face(
        name,
        says or f"{rank} · {tone} · {behavior}",
        control={
            "id": name,
            "label": label,
            "icon": icon,
            "glyph": glyph,
            "behavior": behavior,
            "rank": rank,
            "tone": tone,
            "expanded": expanded,
            "count": count,
        },
    )


# A rank orders the entries within a row and draws nothing on a face.
RANKED = "drawn as {} is: a rank orders a row's entries and draws nothing"
CONTRIBUTED = (
    control("save", "Save", "check", "action", "complete", "positive"),
    control("cancel", "Cancel", "cross", "action", "escape", "negative"),
    control(
        "accept",
        "Accept",
        "check",
        "action",
        "primary",
        "positive",
        says="primary · positive · action, " + RANKED.format("complete"),
    ),
    control(
        "reject",
        "Reject",
        "cross",
        "action",
        "secondary",
        "negative",
        says="secondary · negative · action, " + RANKED.format("escape"),
    ),
    control("reading", "Thread", "comment"),
    control("overflow", "More", "more", rank="overflow"),
    control("status", "Changed", "change", "status"),
    control("glyph", "Thinking", None, says="A glyph for a face", glyph="🤔"),
    control("count", "Three readings", "comment", says="A count badge", count=3),
    control("open", "Open", "inbox", says="An open disclosure", expanded=True),
    control("pointed", "Pointed", "inbox", says="Under the pointer"),
    control("focused", "Focused", "inbox", says="With the keyboard's focus"),
)
# The updates the agent is at work on.
WORKING = tuple(
    update for faces in (THREADS, CHOICES) for face in faces if (update := face.working)
)
# Faces drawn once the user has done something, each captured after its act: the
# question `m` arrives at, a control under the pointer, and one the keyboard is on.
LATER = (SELECTED.name, "pointed", "focused")
SECTIONS = (
    ("Threads", THREADS),
    ("Questions and choices", (ASKED, SELECTED, *CHOICES)),
    ("Contributed controls", CONTRIBUTED),
)
# Room around each block, so no face's crop holds its neighbour's, and whole-pixel
# lines, so each row and its face stand on whole pixels.
SPACED = (
    "<style>main > * { margin-block: 0; padding-block: 24px; }"
    " main * { line-height: 24px; }</style>"
)


def fixture() -> str:
    """The page every face's row stands beside: a labelled question the user is asked
    and one for each choice, each standing on its group, and a paragraph for each thread
    and each contributed control. The question comes first, ahead of the thread that
    waits on the user's answer."""

    def question(group: str, options: str, says: str) -> str:
        return (
            f'<lf-group id="{group}" label="{escape(says)}?">'
            f"<h2>{escape(says)}?</h2>"
            f'<lf-options id="{options}"><lf-option id="{options}-keep">Keep'
            f'</lf-option><lf-option id="{options}-drop">Drop</lf-option>'
            "</lf-options></lf-group>"
        )

    blocks = [
        question(ASKED.name, f"{ASKED.name}-options", ASKED.says),
        *(question(face.name, f"{face.name}-options", face.says) for face in CHOICES),
        *(f'<p id="{face.name}">{escape(face.says)}</p>' for face in THREADS),
        *(f'<p id="{face.name}">{escape(face.says)}</p>' for face in CONTRIBUTED),
    ]
    return gallery.page(
        "Margin entries", "Every margin entry's face.", "\n".join(blocks), head=SPACED
    )


# The face each named row shows, `{left, top, right, bottom}`, or null where the row
# shows none.
FACE_BOXES = """(names) => Object.fromEntries(names.map((name) => {
  const face = [...document.querySelectorAll(
    `[data-lf-margin-for="${name}"] .lf-margin-entry`,
  )].find((node) => node.checkVisibility());
  const box = face?.getBoundingClientRect();
  return [name, box ? {left: box.left, top: box.top, right: box.right, bottom: box.bottom} : null];
}))"""


def tile(box: dict) -> tuple[int, int, int, int]:
    """The crop around a face, in device pixels: `TILE` wide and tall, centred on the
    face and ending `BELOW` under its bottom edge, so every face stands on one
    baseline."""
    width, height = (SCALE * side for side in TILE)
    left = round(SCALE * (box["left"] + box["right"]) / 2 - width / 2)
    bottom = round(SCALE * (box["bottom"] + BELOW))
    return left, bottom - height, left + width, bottom


def capture(browser, arms: dict[str, Arm], source: Path, scratch: Path, out: Path):
    """Have each arm draw every face, and return each arm's commit and its crop of
    each face, by name, under `out`; a face an arm drew no row for has none."""
    names = [
        face.name for _, faces in SECTIONS for face in faces if face.name not in LATER
    ]
    crops: dict[str, tuple[str, dict[str, Path]]] = {}

    def stage(page) -> None:
        contributions.contribute_controls(page, [face.control for face in CONTRIBUTED])
        contributions.drawn.wait(page, [face.name for face in CONTRIBUTED])
        # The page held, as an agent session holds it, so the agent's start stands.
        client = watched()
        for update in WORKING:
            as_agent("task", "status", update, "running", "--text", "On it")
        wait_until_ready(page, client.state(), through="state")

    def point(page) -> str:
        page.hover('[data-lf-margin-for="pointed"] .lf-margin-entry')
        return "pointed"

    def focus(page) -> str:
        page.mouse.move(0, 0)
        page.focus('[data-lf-margin-for="focused"] .lf-margin-entry')
        # A step away and back, so the ring is the one the keyboard draws.
        page.keyboard.press("Tab")
        page.keyboard.press("Shift+Tab")
        return "focused"

    def arrive(page) -> str:
        page.keyboard.press("m")
        page.wait_for_selector(
            f'[data-lf-margin-for="{ASKED.name}"] [data-lf-target-selected]'
        )
        return ASKED.name

    def read(arm: str, visit: Visit) -> None:
        visit.doing = "read"
        page = visit.page
        cut = {}

        def shot(rows: dict[str, str]) -> None:
            """Crop the face each of `rows` names, by its row, from one capture."""
            boxes = page.evaluate(FACE_BOXES, list(rows.values()))
            with Image.open(BytesIO(screenshot(page))) as window:
                for name, row in rows.items():
                    if boxes[row] is None:
                        continue
                    cut[name] = out / arm / f"{name}.png"
                    window.crop(tile(boxes[row])).save(cut[name])

        shot({name: name for name in names})
        # The comment box rests beside the place the user is on, over its row, which
        # these captures leave out.
        page.add_style_tag(
            content=".lf-anchored-comment-box { display: none !important }"
        )
        for name, act in zip(LATER, (arrive, point, focus), strict=True):
            row = act(page)
            settle(page)
            shot({name: row})
        crops[arm] = (visit.commit, cut)

    with visits(
        browser,
        arms,
        State("margin-entries", str(source), window=WINDOW),
        source,
        scratch,
        window=WINDOW,
        scheme="light",
        scale=SCALE,
        steps=(("stage", stage),),
        read=read,
    ) as each:
        for _, visit in each:
            if visit.error:
                raise visit.error
    return crops


def differs(one: Path, other: Path) -> bool:
    with Image.open(one) as a, Image.open(other) as b:
        return (
            a.size != b.size
            or ImageChops.difference(a.convert("RGB"), b.convert("RGB")).getbbox()
            is not None
        )


# Each face's figure, wide enough for two crops side by side, in rows that span the
# width the page has.
STYLE = """<style>
  .faces {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(19rem, 1fr));
    gap: var(--lf-sp-4);
  }
  .faces > figure {
    margin: 0;
  }
  .faces img + img {
    margin-inline-start: var(--lf-sp-2);
  }
</style>"""


def report(crops: dict[str, tuple[str, dict[str, Path]]]) -> Path:
    """Write the page of every face's crops into REPORT, replacing the last run's, and
    return its path."""
    media = REPORT / "media"
    shutil.rmtree(media, ignore_errors=True)
    media.mkdir(parents=True)
    head_commit, head = crops["head"]
    base_commit, base = crops.get("base", ("", None))
    arms = [head] if base is None else [head, base]
    # Twice the size Leaf draws them, as the crops hold them, so a face's detail shows.
    width, height = (SCALE * side for side in TILE)

    def image(path: Path | None, alt: str) -> str:
        if path is None:
            return f'<img width="{width}" height="{height}" alt="No row: {alt}">'
        source = gallery.media(media, path.read_bytes())
        return f'<img src="{source}" width="{width}" height="{height}" alt="{alt}">'

    changed = {
        face.name
        for _, faces in SECTIONS
        for face in faces
        if base is not None
        and (
            (face.name in head) != (face.name in base)
            or (face.name in head and differs(head[face.name], base[face.name]))
        )
    }
    sections = "\n".join(
        f"<section><h2>{title}</h2>\n"
        '<div class="faces" data-width="available">\n'
        + "\n".join(
            f'<figure id="{face.name}">'
            + "".join(
                image(arm.get(face.name), escape(face.says, quote=True))
                for arm in (arms if face.name in changed else arms[:1])
            )
            + f"<figcaption>{escape(face.says)}"
            + (" <strong>(changed)</strong>" if face.name in changed else "")
            + "</figcaption></figure>"
            for face in faces
        )
        + "\n</div>\n</section>"
        for title, faces in SECTIONS
    )
    against = (
        ""
        if base is None
        else f", beside the base, {base_commit[:10]}: a face the base draws otherwise"
        " shows the base's crop on its right"
    )
    summary = (
        ""
        if base is None
        else "<p>No face changed.</p>"
        if not changed
        else "<p>Changed: "
        + ", ".join(f'<a href="#{name}">{name}</a>' for name in sorted(changed))
        + ".</p>"
    )
    page = REPORT / "index.html"
    page.write_text(
        gallery.page(
            "Margin entries",
            "Every margin entry's face, as Leaf draws it.",
            f"""<header>
<h1>Margin entries</h1>
<p>Every face a margin row wears, as Leaf draws it on this tree
({head_commit[:10]}){against}. Each crop is cut to one size around its face's bottom
centre and shown at twice the size Leaf draws it, so the faces stand on one
baseline. Regenerate with <code>uv run leaf-dev margin-entries --base</code>.</p>
{summary}
</header>
{sections}""",
            head=STYLE,
        ),
        encoding="utf-8",
    )
    return page


@click.command("margin-entries")
@base_option()
def margin_entries(base) -> None:
    """Draw every margin entry's face, and write a Leaf page of them side by side."""
    os.environ.update(linux_font_environment())
    out = run_directory(OUT)
    with tempfile.TemporaryDirectory(prefix="leaf-margin-entries-") as built:
        scratch = Path(built)
        source = scratch / "entries.html"
        source.write_text(fixture(), encoding="utf-8")
        source.with_suffix(".jsonl").write_text(
            "".join(
                json.dumps(event) + "\n"
                for _, faces in SECTIONS
                for face in faces
                for event in face.events
            ),
            encoding="utf-8",
        )
        arms = choose_arms(base, scratch)
        for arm in arms:
            (out / arm).mkdir()
        with headless_shell() as browser:
            crops = capture(browser, arms, source, scratch, out)
    page = report(crops)
    click.echo(page)
    click.echo(f"uv run leaf-dev preview --source {page} --slot margin-entries --user")
