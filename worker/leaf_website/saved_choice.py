"""`answer-choice`, the demo agent's one command for a press on a page's own control.

The agent supplies the words, which take judgment: what the visitor chose, and what an
agent would do next in the visitor's own project. Where they go follows from the page
and its log, so this decides that. It writes them where the visitor pressed, in place of
the control's earlier answer, and then ends the press's task, where it opened one: a
press that only asks the agent to act (`workflows.requests`) owes nothing.

A turn can also end a press's task with `leaf task status`, or end with no word on a press
that owes nothing. The site then writes the answer itself, in words that fit any press
(`answer_wordless`), so no press ends with nothing on the page.
"""

import html
import subprocess
import sys
from collections.abc import Collection
from operator import itemgetter
from pathlib import Path

import click
import turbohtml

from leaf.agents.presence import read_work
from leaf.base.event_reader import read_events
from leaf.records.workflows import requests
from leaf.source.structure import splice

LONGEST = 110
"""The most characters both arguments take together. A playground keeps five lines after
its button on screen on a phone (`packages/playground/defaults.css`), and the words
around the arguments fill about half of them."""

SITES_WORDS = (
    "Your choice is saved on this page. In your own project, an agent would act on it "
    "there. To ask the demo agent about it, comment here."
)
"""What the site says to a press its agent gave no words for. They are true whether the
turn failed, did nothing, or changed the page."""


def written(press: dict, said: str, *, after: bool) -> str:
    """The markup of an answer that says `said`: a paragraph, or `after` a control, a box the visitor can
    close. The box is named for its press, so the next press's answer is another box,
    open again. A `<form method="dialog">` wouldn't close it, since Leaf's root cancels
    that submission in every form it draws."""
    control = press["widget"]
    words = (
        f"{html.escape(said, quote=False)} "
        '<a href="https://leaf.page/#install">Get Leaf for your own agent</a>.'
    )
    if not after:
        return (
            f'<p class="demo-choice" data-control="{control}" '
            f'data-press="{press["id"]}">{words}</p>'
        )
    name = f"answer-{press['id']}"
    return (
        f'<dialog open id="{name}" class="demo-choice demo-choice-after" '
        f'data-control="{control}" data-press="{press["id"]}"><p>{words}</p>'
        f'<button command="close" commandfor="{name}">Close</button></dialog>'
    )


def _tags(
    element: turbohtml.Element,
) -> tuple[turbohtml.SourceSpan, turbohtml.SourceSpan]:
    """Where the source writes `element`'s start and end tags."""
    location = element.source_location
    assert location is not None and location.end_tag is not None
    return location.start_tag, location.end_tag


def with_answer(source: str, press: dict, said: str) -> str:
    """`source` with an answer that says `said` after the last button of the form `press` sent, as the
    last thing inside the option it picked, or else right after its control. A deck turns
    to its next card once one is answered, and is often as tall as the window, so a
    control in a deck has its answer above the deck. A control may fill the window too, so
    an answer right after one stays in view until the visitor closes it
    (`hosted-agent/overrides.css`)."""
    page = turbohtml.parse(source, scripting=True, source_locations=True)
    control = page.select_one(f'[id="{press["widget"]}"]')
    assert control is not None
    deck = control.closest("lf-deck")
    picked = [
        option
        for option in control.find_all("lf-option")
        if option.attrs.get("id") in press["detail"].get("value", ())
    ]
    after = False
    if deck is not None:
        at = _tags(deck)[0].start_offset
    elif buttons := control.select("form button"):
        at = _tags(buttons[-1])[1].end_offset
    elif picked:
        at = _tags(picked[-1])[1].start_offset
    else:
        at = _tags(control)[1].end_offset
        after = True
    answered = [control] if deck is None else deck.select("[id]")
    replaced = {element.attrs["id"] for element in answered}
    edits = [(at, at, f"\n{written(press, said, after=after)}")]
    for element in page.select(".demo-choice"):
        if element.attrs.get("data-control") in replaced:
            start, end = _tags(element)
            edits.append((start.start_offset, end.end_offset, ""))
    return splice(source, edits)


def answer_wordless(page_dir: Path, since: int, waiting: Collection[str]) -> list[dict]:
    """Answer each control's latest press from `since` on, a turn's first input, that the
    turn left with no words on the page, and return those presses. `waiting` names the
    input the next turn is to take."""
    log = read_events(page_dir)
    events = {event["id"]: event for event in log}
    ended = [
        events[event["item"]]
        for event in log
        if event["kind"] == "task_status"
        and event["state"] == "done"
        and event["item"] in events
    ]
    asking = requests(read_work(page_dir, log).durable)
    presses = {
        press["widget"]: press
        for press in sorted([*asking, *ended], key=itemgetter("seq"))
        if press["kind"] == "action"
        and press["verb"] != "decide"
        and press["meaning"]["scope"] == "page"
        and press["seq"] >= since
        and press["id"] not in waiting
    }
    index = page_dir / "index.html"
    source = index.read_text(encoding="utf-8")
    page = turbohtml.parse(source, scripting=True)
    wordless = [
        press
        for control, press in presses.items()
        if page.select_one(f'[id="{control}"]') is not None
        and page.select_one(f'[data-press="{press["id"]}"]') is None
    ]
    for press in wordless:
        source = with_answer(source, press, SITES_WORDS)
    if wordless:
        index.write_text(source, encoding="utf-8")
    return wordless


@click.command()
@click.argument("control")
@click.argument("chose")
@click.argument("would")
def main(control: str, chose: str, would: str) -> None:
    """Answer the visitor's press on CONTROL, the event's `widget`, and end any task it
    opened:
    "You chose CHOSE. In your own project, the agent would WOULD." """
    if (length := len(chose) + len(would)) > LONGEST:
        raise click.ClickException(
            f"both together take at most {LONGEST} characters, and these are {length}"
        )
    page_dir = Path.cwd()
    events = {event["id"]: event for event in read_events(page_dir)}
    work = read_work(page_dir, list(events.values()))
    # Each control's latest press that only asks the agent to act.
    asking = {
        event["widget"]: event
        for event in sorted(requests(work.durable), key=itemgetter("seq"))
        if event["meaning"]["scope"] == "page"
    }
    owed = {
        event["widget"]: event
        for answer in work.answers
        if answer["answer"]["kind"] == "status"
        for event in (events[answer["input"]],)
    }
    presses = asking | owed
    if control not in presses:
        waiting = ", ".join(presses) or "none"
        raise click.ClickException(
            f"no press on {control!r} waits for an answer; controls whose press does: {waiting}"
        )
    press = presses[control]
    index = page_dir / "index.html"
    chose, would = (words.strip().rstrip(".") for words in (chose, would))
    said = (
        f"You chose {chose}. In your own project, the agent would {would}. This is a "
        "demo, so nothing else changes here."
    )
    index.write_text(
        with_answer(index.read_text(encoding="utf-8"), press, said), encoding="utf-8"
    )
    if control in owed:
        sys.exit(
            subprocess.run(
                ["leaf", "task", "status", ".", press["id"], "done"]
            ).returncode
        )
