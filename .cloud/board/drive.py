"""Use the board as a person would, on both versions, and write down what each act left.

    uv run python .cloud/board/drive.py BASE ENGINE WINDOW [ACT...]

Each act starts from a freshly built page. After every gesture it reads where the card
went, what the log recorded, where the view stands, what holds focus and which tooltip
is open, then what the next key would do.
"""

import json
import os
import random
import sys
import tempfile
import traceback
from pathlib import Path

from leaf_dev.arms import choose_arms
from leaf_dev.browser import WINDOWS, launch, load, tab
from leaf_dev.serving import served_page, serving_source

HERE = Path(__file__).parent
OUT = Path(os.environ.get("OFFLOAD_OUT", HERE / "out"))
OUT.mkdir(parents=True, exist_ok=True)

READ = """() => {
  const chain = [];
  let node = document.activeElement;
  while (node) { chain.push(node); node = node.shadowRoot?.activeElement; }
  const last = chain.at(-1);
  const host = chain.map((n) => n.closest?.("lf-card")?.id || (n.getRootNode().host?.closest?.("lf-card")?.id)).find(Boolean);
  const all = [];
  const walk = (root) => { for (const n of root.querySelectorAll("*")) { all.push(n); if (n.shadowRoot) walk(n.shadowRoot); } };
  walk(document);
  const tips = all.filter((n) => (n.getAttribute("role") === "tooltip" || n.localName === "lf-tooltip") && n.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && n.getBoundingClientRect().width).map((n) => (n.textContent.trim() || n.shadowRoot?.textContent.trim() || n.localName).slice(0, 80));
  const dialogs = all.filter((n) => ["dialog", "listbox", "menu"].includes(n.getAttribute("role")) || n.localName === "dialog").filter((n) => n.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && n.getBoundingClientRect().width).map((n) => (n.getAttribute("role") || n.localName) + ":" + (n.getAttribute("aria-label") || n.textContent.trim().slice(0, 40)));
  const live = all.filter((n) => n.hasAttribute("aria-live") || n.getAttribute("role") === "status").map((n) => n.textContent.trim()).filter(Boolean).map((t) => t.slice(0, 160));
  return {
    y: Math.round(scrollY),
    focus: last === document.body ? "body" : `${last?.localName}${last?.id ? "#" + last.id : ""} "${(last?.getAttribute("aria-label") || last?.textContent || "").trim().slice(0, 40)}"${host ? " in " + host : ""}`,
    ring: !!last?.matches?.(":focus-visible"),
    tips, dialogs, live,
    columns: Object.fromEntries([...document.querySelectorAll("lf-column")].map((c) => [c.id, [...c.querySelectorAll("lf-card")].map((x) => x.id)])),
  };
}"""

BOX = """(id) => { const r = document.getElementById(id).getBoundingClientRect();
  return { top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), width: Math.round(r.width), seen: r.top < innerHeight && r.bottom > 0 }; }"""


NEXT = """(id) => { const c = document.getElementById(id); const n = c.nextElementSibling;
  const at = (x) => x && `${x.id} top=${Math.round(x.getBoundingClientRect().top)}`;
  return `${at(n)} (${at(c)})`; }"""


def log(page) -> list[dict]:
    path = served_page.get().directory / "events.jsonl"
    return [json.loads(line) for line in path.read_text().splitlines()]


def moves(page) -> list[str]:
    out = []
    for event in log(page):
        kind = event.get("kind") or event.get("type")
        if kind in {"revision", "init", "observation"}:
            continue
        body = {
            k: v
            for k, v in event.items()
            if k in {"widget", "verb", "detail", "value", "undoes", "events", "data", "says"}
        }
        out.append(f"{kind} {json.dumps(body)[:200]}")
    return out


class Drive:
    """One page with its notes."""

    def __init__(self, page, arm: str, engine: str, window: str, act: str):
        self.page, self.arm, self.act = page, arm, act
        self.name = f"{engine}-{window}-{act}-{arm}"
        self.touch = window == "phone"
        self.last = None

    def where(self, card: str) -> str:
        columns = self.page.evaluate(READ)["columns"]
        return next(f"{c}[{ids.index(card)}]" for c, ids in columns.items() if card in ids)

    def note(self, said: str, card: str | None = None, still: bool = False) -> dict:
        self.page.wait_for_timeout(450)
        read = self.page.evaluate(READ)
        columns = read.pop("columns")
        line = f"  [{self.arm}] {said}"
        if card:
            place = next((f"{c}[{ids.index(card)}]" for c, ids in columns.items() if card in ids), "GONE")
            box = self.page.evaluate(BOX, card)
            line += f" | {card} at {place} top={box['top']} {'seen' if box['seen'] else 'OUT OF VIEW'}"
        line += f" | y={read['y']} focus={read['focus']}{' ring' if read['ring'] else ''}"
        for key in ("tips", "dialogs", "live"):
            if read[key]:
                line += f" {key}={read[key]}"
        found = moves(self.page)
        line += f" | log={len(found)}{' last=' + found[-1] if found else ''}"
        print(line, flush=True)
        if still:
            self.still(said)
        return {**read, "columns": columns}

    def still(self, said: str) -> None:
        name = "".join(ch if ch.isalnum() else "-" for ch in said.lower())[:40].strip("-")
        (OUT / f"{self.name}-{name}.png").write_bytes(self.page.screenshot())

    def centre(self, selector: str) -> tuple[float, float]:
        box = self.page.locator(selector).first.bounding_box()
        assert box, selector
        return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2

    def show(self, selector: str, share: float = 0.5) -> None:
        """Scroll the page by script until the element stands `share` of the way down."""
        self.page.evaluate(
            """([s, share]) => { const r = document.querySelector(s).getBoundingClientRect();
            scrollBy({ top: r.top - innerHeight * share, behavior: "instant" }); }""",
            [selector, share],
        )
        self.page.wait_for_timeout(250)

    def grab(self, card: str, words: bool = False) -> tuple[float, float]:
        """The card's grip, or a point on its words, where a person may press to drag it."""
        if not words:
            return self.centre(f"#{card} button")
        box = self.page.locator(f"#{card}").bounding_box()
        return box["x"] + min(150, box["width"] / 2), box["y"] + min(60, box["height"] / 2)

    def drag(self, card: str, to: tuple[float, float], steps: int = 12, pause: int = 12, drop: bool = True, words: bool = False) -> None:
        mouse = self.page.mouse
        x, y = self.grab(card, words)
        mouse.move(x, y)
        self.page.wait_for_timeout(60)
        mouse.down()
        self.page.wait_for_timeout(pause)
        for n in range(1, steps + 1):
            mouse.move(x + (to[0] - x) * n / steps, y + (to[1] - y) * n / steps)
            if pause:
                self.page.wait_for_timeout(pause)
        if drop:
            mouse.up()

    def into(self, card: str, share: float = 0.25) -> tuple[float, float]:
        """A point in the upper part of `card`, where a drop puts another before it."""
        box = self.page.locator(f"#{card}").bounding_box()
        return box["x"] + box["width"] / 2, box["y"] + box["height"] * share

    def press(self, *keys: str, said: str | None = None, card: str | None = None, still=False) -> dict:
        for key in keys:
            self.page.keyboard.press(key)
            self.page.wait_for_timeout(120)
        return self.note(said or "press " + " ".join(keys), card, still)


ACTS = {}


def act(source: str, *, windows=("macbook", "phone")):
    def keep(function):
        ACTS[function.__name__] = (function, source, windows)
        return function

    return keep


@act("sort", windows=("macbook",))
def mouse_ten(d: Drive) -> None:
    """Ten cards by mouse: slow, fast, across two columns, and from far down the page."""
    random.seed(4)
    plan = [
        ("c2", "c13", "slow, next column", 14, 14),
        ("c3", "c23", "slow, two columns", 14, 14),
        ("c14", "c1", "fast", 3, 0),
        ("c21", "c5", "fast, two columns", 2, 0),
        ("c6", "c4", "same column, up", 10, 10),
        ("c8", "c17", "low on the page", 12, 12),
        ("c19", "c30", "lower", 12, 12),
        ("c29", "c9", "lowest, two columns", 12, 12),
        ("c30", "c10", "lowest, fast", 3, 0),
        ("c10", "c18", "lowest, slow", 14, 14),
    ]
    for card, target, said, steps, pause in plan:
        d.show(f"#{card}")
        before = d.page.evaluate("scrollY")
        d.drag(card, d.into(target), steps, pause)
        d.note(f"{card} onto {target} ({said}) from y={before}", card, still=said.startswith("lowest,"))


@act("sort", windows=("macbook",))
def mouse_then_keys(d: Drive) -> None:
    """Drop a card far down, then press the keys a person might press next."""
    for keys in (("Enter",), ("Tab",), ("Shift+Tab",), ("Space",), ("ArrowDown",), ("Escape",), ("PageDown",)):
        d.show("#c8")
        d.drag("c8", d.into("c17"))
        d.note("dropped c8 on c17", "c8")
        d.press(*keys, card="c8", still=keys[0] in {"Enter", "Tab"})
        d.press("Escape", said="Escape after it", card="c8")
        d.page.keyboard.press("Escape")
        d.show("#c8")
        d.drag("c8", d.into("c9"))
        d.note("put c8 back", "c8")


@act("sort", windows=("macbook",))
def keys(d: Drive) -> None:
    """Tab to a grip, lift, move, drop; then again; then give up half way."""
    d.show("#c1")
    d.page.locator("#before").focus()
    d.press("Tab", card="c1", still=True)
    d.press("Enter", card="c1", still=True)
    d.press("ArrowDown", "ArrowDown", card="c1")
    d.press("ArrowRight", card="c1", still=True)
    d.press("Enter", said="drop with Enter", card="c1")
    d.press("Enter", said="lift again at once", card="c1")
    d.press("ArrowLeft", card="c1")
    d.press("Escape", said="give up", card="c1", still=True)
    d.press("Space", said="lift with Space", card="c1")
    d.press("ArrowRight", "ArrowDown", card="c1")
    d.press("Space", said="drop with Space", card="c1")
    d.press("Tab", said="Tab on", card="c1")
    d.press("Enter", "ArrowRight", "Tab", said="lift, move, then Tab away", card="c1")


@act("sort", windows=("macbook",))
def change_mind(d: Drive) -> None:
    """Escape in the middle of a drag, a drop outside, and undo after a drop."""
    d.show("#c8")
    d.drag("c8", d.into("c17"), drop=False)
    d.note("held over c17", "c8", still=True)
    d.press("Escape", said="Escape while held", card="c8", still=True)
    d.page.mouse.up()
    d.note("let go after Escape", "c8")
    d.drag("c8", (720, 5))
    d.note("dropped above the board", "c8")
    d.show("#c8")
    d.drag("c8", d.into("c17"))
    d.note("dropped c8 on c17", "c8")
    d.press("Control+z", said="Control+z", card="c8")
    d.press("Meta+z", said="Meta+z", card="c8")
    d.press("u", said="u", card="c8", still=True)


@act("sort", windows=("macbook",))
def switch(d: Drive) -> None:
    """Mouse and keys mixed: a drag while a card is lifted by key, and the reverse."""
    d.show("#c1")
    d.page.locator("#before").focus()
    d.press("Tab", "Enter", "ArrowDown", said="lift c1 by key, one down", card="c1")
    d.drag("c4", d.into("c12"))
    d.note("drag c4 to c12 meanwhile", "c4", still=True)
    d.note("what became of c1", "c1")
    d.press("ArrowDown", said="ArrowDown", card="c1")
    d.press("Escape", said="Escape", card="c1")
    d.drag("c5", d.into("c13"), drop=False)
    d.press("ArrowDown", said="ArrowDown while held by mouse", card="c5")
    d.page.mouse.up()
    d.note("let go", "c5")
    d.press("Enter", said="Enter", card="c5")
    d.press("ArrowDown", said="ArrowDown", card="c5")
    d.press("Enter", said="Enter", card="c5")


@act("sort", windows=("macbook",))
def click_only(d: Drive) -> None:
    """A press that never moves, on the words and on the grip."""
    d.show("#c2")
    x, y = d.grab("c2")
    d.page.mouse.click(x, y)
    d.note("click the words", "c2", still=True)
    d.page.mouse.dblclick(x, y)
    d.note("double-click a word", "c2")
    print("   selected:", d.page.evaluate("String(getSelection())"))
    d.page.mouse.click(20, 400)
    d.page.locator("#c2 button").first.click()
    d.note("click the grip", "c2", still=True)
    d.press("Enter", card="c2")
    d.press("Escape", card="c2")


@act("sort", windows=("macbook",))
def by_words(d: Drive) -> None:
    """Drag a card by its words, slow and fast, near the top and far down."""
    for card, target, steps, pause in (("c2", "c13", 12, 12), ("c9", "c18", 12, 12), ("c10", "c29", 3, 0)):
        d.show(f"#{card}")
        before = d.page.evaluate("scrollY")
        d.drag(card, d.into(target), steps, pause, words=True)
        d.note(f"{card} by its words onto {target} from y={before}", card, still=card == "c9")
        print("   selected:", repr(d.page.evaluate("String(getSelection())"))[:90])


WATCH = """() => { globalThis.__told = []; const t0 = performance.now();
  const say = (what) => __told.push(`${Math.round(performance.now() - t0)} ${what}`);
  for (const type of ["pointerdown", "pointerup", "pointercancel", "dragstart", "dragend", "drop", "keydown", "focusin", "focusout"])
    addEventListener(type, (e) => say(`${type}${e.key ? " " + e.key : ""} ${e.target.id || e.target.closest?.("lf-card")?.id || e.target.localName || "window"}`), true);
  const frame = () => { if (__told.at(-1)?.endsWith("frame") === false) say("frame"); requestAnimationFrame(frame); }; requestAnimationFrame(frame); }"""


@act("sort", windows=("macbook",))
def quick_hands(d: Drive) -> None:
    """The next input straight after a drop, with nothing waited for."""
    d.page.evaluate(WATCH)

    def told(label: str) -> None:
        print(f"      {label}:", " · ".join(d.page.evaluate("__told.splice(0).slice(-26)")))

    for key in ("Enter", "Tab", "Escape", "ArrowDown", "u"):
        d.show("#c8")
        d.page.evaluate("__told.length = 0")
        d.drag("c8", d.into("c17"))
        d.page.keyboard.press(key)
        d.note(f"dropped c8 on c17, then {key} at once", "c8", still=key in {"Enter", "Tab"})
        told(key)
        d.page.keyboard.press("Escape")
        d.page.wait_for_timeout(200)
        if d.where("c8").startswith("col-next"):
            d.show("#c8")
            d.drag("c8", d.into("c9"))
            d.page.wait_for_timeout(300)
    d.show("#c8")
    d.page.evaluate("__told.length = 0")
    second = d.into("c15")
    d.drag("c8", d.into("c17"))
    d.drag("c7", second, 3, 0)
    d.note("dropped c8, then c7 at once", "c7")
    told("second drag")
    d.note("and c8", "c8")
    d.show("#after", 0.9)
    d.drag("c20", d.into("c30"))
    d.page.mouse.click(700, 500)
    d.note("dropped c20, then clicked a card's words at once", "c20")
    told("click elsewhere")


@act("answers", windows=("macbook",))
def answer_mouse(d: Drive) -> None:
    """Sort cards that stand for questions, then press keys and undo."""
    d.show("#plan", 0.1)
    for card, column, steps, pause in (
        ("c1", "plan-now", 12, 12),
        ("c5", "plan-next", 3, 0),
        ("c3", "plan-later", 12, 12),
        ("c12", "plan-now", 12, 12),
        ("c1", "plan-later", 12, 12),
    ):
        d.show(f"#{card}")
        before = d.page.evaluate("scrollY")
        x = d.centre(f"#{column}")[0]
        d.drag(card, (x, d.grab(card)[1] + 6), steps, pause)
        d.note(f"{card} to {column} from y={before}", card, still=card == "c12")
    d.press("Enter", said="Enter", card="c1")
    d.press("Escape", said="Escape", card="c1")
    d.press("u", said="u", card="c1", still=True)
    d.show("#c7")
    d.drag("c7", (d.centre("#plan-now")[0], d.grab("c7")[1]), drop=False)
    d.press("Escape", said="Escape while held", card="c7")
    d.page.mouse.up()
    d.note("let go", "c7")


@act("answers", windows=("macbook",))
def answer_keys(d: Drive) -> None:
    d.show("#plan", 0.1)
    d.page.locator("#c2 button").first.focus()
    d.note("focus c2's grip", "c2")
    d.press("Enter", "ArrowRight", "ArrowRight", said="lift, two right", card="c2", still=True)
    d.press("Enter", said="drop", card="c2")
    d.press("Enter", "ArrowLeft", "Enter", said="one left again", card="c2")
    d.press("u", said="u", card="c2")


@act("sort", windows=("phone",))
def phone_sort(d: Drive) -> None:
    """Twenty cards by the card's own button on a phone."""
    d.show("#c1", 0.3)
    d.note("the board on a phone", "c1", still=True)
    order = ["c1", "c2", "c3", "c4", "c5", "c6", "c7", "c8", "c9", "c10", "c11", "c13", "c15", "c17", "c19", "c21", "c23", "c25", "c27", "c29"]
    travelled = 0
    for n, card in enumerate(order):
        y0 = d.page.evaluate("scrollY")
        d.show(f"#{card}", 0.3)
        y1 = d.page.evaluate("scrollY")
        travelled += abs(y1 - y0)
        buttons = [b for b in d.page.locator(f"#{card} .lf-board-destination").all() if b.is_visible()]
        if n == 0:
            print("   buttons:", [b.inner_text() for b in buttons])
        chosen = buttons[n % len(buttons)]
        said = chosen.inner_text()
        under = d.page.evaluate(NEXT, card)
        chosen.tap()
        d.note(f"{card} sent to {said}, from y={y1}, card below it was {under}", card, still=n in (0, 1, 19))
        print("      now under the finger's old place:", d.page.evaluate(NEXT, order[min(n + 1, 19)]))
    print("   scrolled between cards:", travelled)


def touch(d: Drive, kind: str, x: float, y: float) -> None:
    client = d.page.context.new_cdp_session(d.page) if not hasattr(d, "cdp") else d.cdp
    d.cdp = client
    client.send(
        "Input.dispatchTouchEvent",
        {"type": kind, "touchPoints": [] if kind in {"touchEnd", "touchCancel"} else [{"x": x, "y": y}]},
    )


@act("sort", windows=("phone",))
def phone_drag(d: Drive) -> None:
    """A finger's drag, by the grip and by the words (Chromium only: WebKit has no touch protocol)."""
    if d.page.context.browser.browser_type.name != "chromium":
        print("   no touch drag here")
        return
    d.show("#c3", 0.4)
    for said, point in (("the words", d.grab("c3", words=True)), ("the grip", d.centre("#c3 button"))):
        x, y = point
        for hold in (0, 700):
            touch(d, "touchStart", x, y)
            d.page.wait_for_timeout(hold)
            for n in range(1, 16):
                touch(d, "touchMove", x, y + 14 * n)
                d.page.wait_for_timeout(16)
            d.note(f"finger on {said}, held {hold} ms, moved 210 down", "c3", still=True)
            touch(d, "touchEnd", 0, 0)
            d.note("lifted the finger", "c3")
            d.show("#c3", 0.4)


def run(base: str, engine: str, window: str, names: list[str]) -> None:
    wanted = {
        name: row
        for name, row in ACTS.items()
        if window in row[2] and (not names or name in names)
    }
    with tempfile.TemporaryDirectory() as scratch_name:
        scratch = Path(scratch_name)
        arms = choose_arms(base, scratch)
        with launch(engine) as browser:
            for name, (function, source, _) in wanted.items():
                print(f"\n== {name} · {engine} · {window}: {(function.__doc__ or '').splitlines()[0] if function.__doc__ else ''}")
                for arm, version in arms.items():
                    with (
                        serving_source(version.directory, HERE / f"{source}.html", scratch / f"{arm}-{name}") as address,
                        tab(browser, WINDOWS[window], motion="no-preference") as page,
                    ):
                        errors = []
                        page.on("pageerror", lambda e: errors.append(str(e)[:200]))
                        page.on("console", lambda m: errors.append(m.text[:200]) if m.type == "error" else None)
                        try:
                            load(page, address)
                            function(Drive(page, arm, engine, window, name))
                        except Exception:
                            print(f"  [{arm}] FAILED\n" + traceback.format_exc()[-900:])
                            page.screenshot(path=OUT / f"FAILED-{engine}-{window}-{name}-{arm}.png")
                        if errors:
                            print(f"  [{arm}] page errors: {errors[:4]}")


if __name__ == "__main__":
    run(sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4:])
