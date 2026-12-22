"""Two faults the runs met, on the smallest Leaf pages that show them.

Words the person sent come back as unsent, in the next form or in Leaf's comment box. On Me
offers one of a form's two answers.

    uv run --frozen python dev/real-job/leaf-faults.py

It runs the Leaf of the checkout it is started from. Each line printed says what the page
holds after the author's next save, or what On Me offers.
"""

import json
import tempfile
from contextlib import contextmanager
from pathlib import Path

from leaf_dev import ROOT
from leaf_dev.arms import run_leaf
from leaf_dev.browser import headless_shell, on_tab, unfold_row
from leaf_dev.serving import read_page_state

NOTE = "Curry on Friday, please"


def page_of(body: str) -> str:
    return (
        '<!doctype html><html lang="en"><head><title>Dinners</title></head><body><main>'
        f"<h1>Dinners</h1>{body}</main></body></html>"
    )


def ask(name: str, note: str) -> str:
    return (
        f'<lf-playground id="{name}" label="Which dinners?"><form>'
        f'<label for="{note}">Want something else?</label>'
        f'<textarea id="{note}" name="note"></textarea>'
        "<button>Save this week</button></form></lf-playground>"
    )


JAR = (
    '<lf-playground id="jar" label="Does the label mention nuts?"><form>'
    '<button name="action" value="clear">No nuts on the label</button>'
    '<button name="action" value="nuts">Nuts, or may contain nuts</button>'
    "</form></lf-playground>"
)


@contextmanager
def served(browser, root: Path, name: str, body: str):
    """The page open in a tab, and how its author saves another version of it."""
    page, state = root / name, root / "state"

    def leaf(*args):
        return run_leaf(ROOT, state, *args, check=True).stdout

    leaf("page", "init", "--package", "playground", str(page))
    (page / "index.html").write_text(page_of(body))
    started = leaf("server", "start", "--lifetime", "persistent", str(page))
    tab = browser.new_page(viewport={"width": 1280, "height": 800})
    tab.goto(json.loads(started)["url"])
    tab.wait_for_timeout(1500)

    def save(text: str) -> None:
        (page / "index.html").write_text(page_of(text))
        read_page_state(ROOT, state, page)
        tab.wait_for_timeout(2500)

    try:
        yield tab, save
    finally:
        leaf("server", "stop", str(page))


def send(tab) -> None:
    tab.locator("textarea[name=note]").fill(NOTE)
    tab.locator("form button").first.click()
    tab.wait_for_selector("[data-lf-playground-chosen*=Curry]", state="attached")
    tab.wait_for_timeout(1500)


def main() -> None:
    with (
        tempfile.TemporaryDirectory(prefix="page-") as directory,
        headless_shell() as b,
    ):
        root = Path(directory)
        with served(b, root, "same", ask("ask-1", "note")) as (tab, save):
            send(tab)
            save(ask("ask-2", "note"))
            held = tab.locator("#ask-2 textarea").input_value()
            print(
                f"sent note, next question reuses its field's id: field holds {held!r}"
            )
        with served(b, root, "gone", ask("ask-1", "note")) as (tab, save):
            send(tab)
            save("<p>Curry is on Friday.</p>")
            unfold_row(tab)
            boxes = tab.locator("leaf-text").evaluate_all(
                "all => all.map(e => e.value)"
            )
            print(f"sent note, its form gone: Leaf's comment box holds {boxes}")
        with served(b, root, "jar", JAR) as (tab, _):
            on_tab(tab, "On Me").click()
            tab.wait_for_timeout(1000)
            offered = [
                words
                for words in ("No nuts on the label", "Nuts, or may contain nuts")
                if tab.locator(".lf-chrome button", has_text=words).count()
            ]
            print(f"a form with two answers: On Me offers {offered}")


if __name__ == "__main__":
    main()
