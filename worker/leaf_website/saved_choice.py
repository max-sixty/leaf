"""`answer-choice`, the demo agent's one command for a press on a page's own control.

The agent supplies the words, which take judgment: what the visitor chose, and what an
agent would do next in the visitor's own project. Where they go follows from the page
and its log, so this decides that. It writes them where the visitor pressed, in place of
the control's earlier answer, and then ends the press's task. So no press ends with
nothing on the page.
"""

import html
import subprocess
import sys
from pathlib import Path

import click
import turbohtml

from leaf.agents.presence import read_work
from leaf.base.event_reader import read_events
from leaf.source.structure import splice

LONGEST = 110
"""The most characters both arguments take together. A playground keeps five lines after
its button on screen on a phone (`packages/playground/defaults.css`), and the words
around the arguments fill about half of them."""


def paragraph(chose: str, would: str) -> str:
    chose, would = (
        html.escape(words.strip().rstrip("."), quote=False) for words in (chose, would)
    )
    return (
        f'<p class="demo-choice">You chose {chose}. In your own project, the agent would '
        f"{would}. This is a demo, so nothing else changes here. "
        '<a href="https://leaf.page/#install">Get Leaf for your own agent</a>.</p>'
    )


def with_answer(source: str, press: dict, answer: str) -> str:
    """`source` with `answer` after the last button of the form `press` sent, as the last
    thing inside the option it picked, or else right after its control. A deck turns to
    its next card once one is answered, and is often as tall as the window, so a control
    in a deck has its answer above the deck."""
    page = turbohtml.parse(source, scripting=True, source_locations=True)
    control = page.select_one(f'[id="{press["widget"]}"]')
    deck = control.closest("lf-deck")
    picked = [
        option
        for option in control.find_all("lf-option")
        if option.attrs.get("id") in press["detail"].get("value", ())
    ]
    if deck is not None:
        control = deck
        at = deck.source_location.start_tag.start_offset
    elif buttons := control.select("form button"):
        at = buttons[-1].source_location.end_tag.end_offset
    elif picked:
        at = picked[-1].source_location.end_tag.start_offset
    else:
        at = control.source_location.end_tag.end_offset
    earlier = control.select(".demo-choice")
    for beside in (control.previous_siblings, control.next_siblings):
        nearest = next((e for e in beside if isinstance(e, type(control))), None)
        if nearest is not None and nearest.has_class("demo-choice"):
            earlier.append(nearest)
    edits = [(at, at, f"\n{answer}")]
    for element in earlier:
        location = element.source_location
        edits.append((location.start_tag.start_offset, location.end_tag.end_offset, ""))
    return splice(source, edits)


@click.command()
@click.argument("control")
@click.argument("chose")
@click.argument("would")
def main(control: str, chose: str, would: str) -> None:
    """Answer the visitor's press on CONTROL, the event's `widget`, and end its task:
    "You chose CHOSE. In your own project, the agent would WOULD." """
    if (length := len(chose) + len(would)) > LONGEST:
        raise click.ClickException(
            f"both together take at most {LONGEST} characters, and these are {length}"
        )
    page_dir = Path.cwd()
    events = {event["id"]: event for event in read_events(page_dir)}
    owed = {
        event["widget"]: event
        for answer in read_work(page_dir, list(events.values())).answers
        if answer["answer"]["kind"] == "status"
        for event in (events[answer["input"]],)
    }
    if control not in owed:
        waiting = ", ".join(owed) or "none"
        raise click.ClickException(
            f"no press on {control!r} waits for an answer; controls whose press does: {waiting}"
        )
    press = owed[control]
    index = page_dir / "index.html"
    index.write_text(
        with_answer(index.read_text(encoding="utf-8"), press, paragraph(chose, would)),
        encoding="utf-8",
    )
    sys.exit(
        subprocess.run(["leaf", "task", "status", ".", press["id"], "done"]).returncode
    )
