"""Draw every margin entry's face as Leaf draws it, and show the faces side by side.

    uv run leaf-dev margin-entries [--base [REF]]

The command writes a page on which each face (`SECTIONS`) is the one entry of a margin
row, has Leaf draw it on this working tree, and with `--base` on the merge base with
`main` (or REF) too (`leaf_dev.arms`), through `leaf_dev.visits`, the loop `placement
pins` and `stills` share, and crops each face:

- threads, seeded as events: a thread, one waiting on the user's answer, one with an
  unread reply, one with an unread question, three on one paragraph, and three with
  one unread;
- a question waiting on the user, and the same question selected once the user has
  arrived at it with `m` (the comment box that then rests over its marker is hidden
  for that capture); a choice queued for the agent, and one gone stale;
- contributed controls, registered as a widget's `Contribute` registers them: one in
  each behavior, tone and rank, a glyph face, a count, an open disclosure, and the
  agent's Delivered and Working faces. A thread's marker wears those two only while an
  agent session holds the page, which a generated page has none of, so here a control
  carries the receipt that paints them.

It writes `.tmp/margin-entries/report/index.html`, a Leaf page with a figure for each
face, under the heading of its kind: this tree's crop, with `--base` the base's on its
right, and what it shows. Every crop is the same size, cut around its face's bottom
centre and shown at twice the size Leaf draws it, so the faces stand on one baseline: a
face that sits high or low, or a badge that leaves its corner, shows against the faces
around it. With `--base`, a face whose crops differ is marked changed, and the page's
head links each one. Each run rewrites the page, so a running `--user` preview of it
shows the new run as a revision; each run's crops stay in their own directory under
`.tmp/margin-entries/`. It prints the page's path and the command that previews it.
"""

import json
import os
import shutil
import tempfile
from dataclasses import dataclass, field
from html import escape
from pathlib import Path

import click
from PIL import Image, ImageChops

from leaf_dev import ROOT, gallery
from leaf_dev.arms import Arm, base_option, choose_arms, run_directory
from leaf_dev.browser import (
    Window,
    headless_shell,
    linux_font_environment,
    screenshot,
    settle,
)
from leaf_dev.states import State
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
    or a control a contribution registers with `entry`."""

    name: str
    says: str
    events: tuple[dict, ...] = ()
    entry: dict = field(default_factory=dict)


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
    Face("thread", "A thread", (comment("thread-1", "thread"),)),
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
        "An unread reply",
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
        "Three threads, one with an unread reply",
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
    Face("queued", "A choice queued for the agent", (choice("queued-1", "queued"),)),
    Face(
        "stale",
        "A choice no agent took in, gone stale",
        # Old enough that no agent would still take it in.
        (choice("stale-1", "stale", ts="2026-01-01T00:00:00Z"),),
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
    workflow: str | None = None,
    **entry,
) -> Face:
    """A contributed control's face: its entry, an open disclosure where `expanded`,
    and with a receipt the agent has taken in, in `workflow`'s state, where it has one.
    It says its rank, tone and behavior unless `says` says more."""
    return Face(
        name,
        says or f"{rank} · {tone} · {behavior}",
        entry={
            "label": label,
            "behavior": behavior,
            "rank": rank,
            "tone": tone,
            **({"icon": icon} if icon else {}),
            **(
                {"relation": {"kind": "element", "id": name, "expanded": True}}
                if expanded
                else {}
            ),
            **(
                {
                    "workflowReceipt": {
                        "id": name,
                        "subject": {"kind": "widget", "id": name},
                        "state": workflow,
                        "reason": None,
                        "taken_in": True,
                        "detail": None,
                    }
                }
                if workflow
                else {}
            ),
            **entry,
        },
    )


CONTRIBUTED = (
    control("save", "Save", "check", "action", "complete", "positive"),
    control("cancel", "Cancel", "cross", "action", "escape", "negative"),
    control("accept", "Accept", "check", "action", "primary", "positive"),
    control("reject", "Reject", "cross", "action", "secondary", "negative"),
    control("reading", "Thread", "comment"),
    control("overflow", "More", "more", rank="overflow"),
    control("status", "Sent", "sent", "status"),
    control("glyph", "Thinking", None, says="A glyph for a face", glyph="🤔"),
    control("count", "Three readings", "comment", says="A count badge", count=3),
    control("open", "Open", "inbox", says="An open disclosure", expanded=True),
    control("delivered", "Delivered", "comment", says="Delivered", workflow="waiting"),
    control("working", "Working", "comment", says="Working", workflow="running"),
)
SECTIONS = (
    ("Threads", THREADS),
    ("Questions and choices", (ASKED, SELECTED, *CHOICES)),
    ("Contributed controls", CONTRIBUTED),
)
# Room around each block, so no face's crop holds its neighbour's.
SPACED = "<style>main > * { margin-block: 0; padding-block: 24px; }</style>"


def fixture() -> str:
    """The page every face's row stands beside: a labelled question the user is asked
    and one for each choice, whose rows are their group's and their options' own, and
    a paragraph for each thread and each contributed control. The question comes
    first, ahead of the thread that waits on the user's answer."""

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
        *(question(f"{face.name}-ask", face.name, face.says) for face in CHOICES),
        *(f'<p id="{face.name}">{escape(face.says)}</p>' for face in THREADS),
        *(f'<p id="{face.name}">{escape(face.says)}</p>' for face in CONTRIBUTED),
    ]
    return gallery.page(
        "Margin entries", "Every margin entry's face.", "\n".join(blocks), head=SPACED
    )


# Registers each contributed control's contribution on its paragraph, through the
# module the render check reads Leaf's own functions from.
CONTRIBUTE = """async (faces) => {
  const boot = document.querySelector('script[data-lf-entry]').dataset.lfEntry;
  const {registerContribution} =
    await import(new URL('runtime/check-api.js', new URL(boot, location.href)));
  for (const [name, entry] of faces)
    registerContribution({
      key: `face-${name}`,
      target: document.getElementById(name),
      read: () => ({entries: [{key: name, ...entry}]}),
      activate: () => {},
    });
}"""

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
    """The crop around a face, in CSS pixels: `TILE` wide and tall, centred on the face
    and ending `BELOW` under its bottom edge, so every face stands on one baseline."""
    width, height = TILE
    middle = (box["left"] + box["right"]) / 2
    left = round(middle - width / 2)
    bottom = round(box["bottom"] + BELOW)
    return left, bottom - height, left + width, bottom


def capture(browser, arms: dict[str, Arm], source: Path, scratch: Path, out: Path):
    """Have each arm draw every face, and return each arm's commit and its crop of
    each face, by name, under `out`; a face an arm drew no row for has none."""
    names = [
        face.name for _, faces in SECTIONS for face in faces if face is not SELECTED
    ]
    crops: dict[str, tuple[str, dict[str, Path]]] = {}

    def contribute(page) -> None:
        page.evaluate(CONTRIBUTE, [[face.name, face.entry] for face in CONTRIBUTED])
        page.wait_for_function(
            "(names) => names.every((name) => document.querySelector("
            '`[data-lf-margin-for="${name}"] .lf-margin-entry`))',
            arg=[face.name for face in CONTRIBUTED],
        )

    def read(arm: str, visit: Visit) -> None:
        visit.doing = "read"
        page = visit.page
        drawn = out / arm / "drawn.png"
        drawn.write_bytes(screenshot(page))
        boxes = {
            name: (drawn, box) for name, box in page.evaluate(FACE_BOXES, names).items()
        }
        # The user arrives at the question that waits on them, which selects its
        # marker. The comment box rests beside the question once they have, over the
        # marker, so this capture hides it.
        page.add_style_tag(
            content=".lf-anchored-comment-box { display: none !important }"
        )
        page.keyboard.press("m")
        page.wait_for_selector(
            f'[data-lf-margin-for="{ASKED.name}"] [data-lf-target-selected]'
        )
        settle(page)
        arrived = out / arm / "arrived.png"
        arrived.write_bytes(screenshot(page))
        boxes[SELECTED.name] = (
            arrived,
            page.evaluate(FACE_BOXES, [ASKED.name])[ASKED.name],
        )
        cut = {}
        for name, (shot, box) in boxes.items():
            if box is None:
                continue
            left, top, right, bottom = tile(box)
            with Image.open(shot) as window:
                window.crop(
                    (SCALE * left, SCALE * top, SCALE * right, SCALE * bottom)
                ).save(out / arm / f"{name}.png")
            cut[name] = out / arm / f"{name}.png"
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
        steps=(("contribute", contribute),),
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


# Each face's figure, wide enough for its crops side by side, in rows that span the
# width the page has.
STYLE = """<style>
  .faces {{
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax({width}px, 1fr));
    gap: var(--lf-sp-4);
  }}
  .faces > figure {{
    margin: 0;
  }}
  .faces img + img {{
    margin-inline-start: var(--lf-sp-2);
  }}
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
                image(arm.get(face.name), escape(face.says, quote=True)) for arm in arms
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
        else f", each beside the base's, {base_commit[:10]}, on its right"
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
            head=STYLE.format(width=len(arms) * (width + 8)),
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
