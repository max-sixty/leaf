"""Second round: what the first drive left open, on main, the author's version and the branch.

    uv run python .cloud/board/chase.py BASE AUTHOR ENGINE [ACT...]
"""

import sys
import tempfile
import traceback
from pathlib import Path

import drive
from drive import BOX, HERE, NEXT, OUT, WATCH, Drive

from leaf_dev.arms import choose_arms, new_arm
from leaf_dev.browser import WINDOWS, launch, load, tab
from leaf_dev.serving import served_page, serving_source

ACTS = {}


def act(source, arms=("base", "head"), engines=("chromium", "firefox", "webkit"), window="macbook"):
    def keep(function):
        ACTS[function.__name__] = (function, source, arms, engines, window)
        return function

    return keep


def told(d, label, last=40):
    print(f"      {label}:", " · ".join(d.page.evaluate(f"__told.splice(0).slice(-{last})")), flush=True)


# ---- Firefox's stuck card, one step taken away at a time ----


def stuck(d, escape: bool, above: bool, wait: int = 450) -> None:
    d.page.evaluate(WATCH)
    d.show("#c8")
    if escape:
        d.drag("c8", d.into("c17"), drop=False)
        d.page.keyboard.press("Escape")
        d.page.mouse.up()
        d.note("held, Escape, let go", "c8")
    if above:
        d.drag("c8", (720, 5))
        d.page.wait_for_timeout(wait)
        d.note("dropped at the window's top edge", "c8")
        d.show("#c8")
    d.page.evaluate("__told.length = 0")
    print("      y before:", d.page.evaluate("scrollY"), "grip at", d.grab("c8"), "target", d.into("c17"))
    d.drag("c8", d.into("c17"))
    d.note(f"dropped c8 on c17 (escape {escape}, above {above})", "c8", still=True)
    told(d, "timeline")
    print("      held class:", d.page.evaluate("document.querySelectorAll('.lf-ghost, .lf-inhand').length"))
    d.press("Control+z", said="Control+z", card="c8")


@act("sort")
def stuck_escape_only(d):
    stuck(d, True, False)


@act("sort")
def stuck_above_only(d):
    stuck(d, False, True)


@act("sort")
def stuck_both(d):
    stuck(d, True, True)


@act("sort")
def stuck_low_target(d):
    """A drop near the window's foot, with nothing before it: does the edge scroll run away?"""
    d.page.evaluate(WATCH)
    d.show("#c8", 0.5)
    for n in range(3):
        d.page.evaluate("__told.length = 0")
        d.drag("c8", (720, 880))
        d.note(f"dropped at the window's foot, {n}", "c8")
        told(d, "timeline", 14)
        d.show("#c8", 0.5)
        d.drag("c8", d.into("c5"))
        d.note("back beside c5", "c8")
        d.show("#c8", 0.5)


# ---- main: a drop followed at once by a click ----


@act("sort", engines=("chromium", "firefox"))
def drop_then_click(d):
    for n, card in enumerate(("c7", "c8", "c9", "c10")):
        d.show(f"#{card}")
        d.drag(card, d.into("c18"))
        d.page.mouse.click(700, 420)
        d.page.wait_for_timeout(100)
        at_once = len(drive.log(d.page))
        d.page.wait_for_timeout(1500)
        print(f"  [{d.arm}] {n}: log after 0.1 s {at_once}, after 1.6 s {len(drive.log(d.page))}, {card} at {d.where(card)}", flush=True)


# ---- a long column beside empty ones ----


@act("long", arms=("base", "author", "head"))
def long_column(d):
    d.show("#c26")
    before = d.page.evaluate("scrollY")
    box = d.page.locator("#col-1").bounding_box()
    d.drag("c26", (box["x"] + box["width"] / 2, d.grab("c26")[1]), drop=False)
    d.note(f"held over the empty column from y={before}", "c26", still=True)
    d.page.mouse.up()
    d.note("dropped", "c26", still=True)
    d.press("Enter", card="c26")
    d.press("Escape", card="c26")
    d.show("#c24")
    before = d.page.evaluate("scrollY")
    d.drag("c24", (box["x"] + box["width"] / 2, d.grab("c24")[1]))
    d.note(f"dropped c24 there from y={before}", "c24")
    d.press("Tab", said="then Tab", card="c24")
    d.show("#c22")
    before = d.page.evaluate("scrollY")
    d.drag("c22", (box["x"] + box["width"] / 2, d.grab("c22")[1]))
    d.note(f"dropped c22 there from y={before}", "c22")
    d.press("ArrowRight", said="then ArrowRight", card="c22")
    d.press("Space", said="then Space", card="c22")


# ---- the author's version: what a key does after a drop ----


@act("sort", arms=("base", "author", "head"))
def keys_after(d):
    for key in ("Enter", "Tab", "Shift+Tab", "Space"):
        d.show("#c8")
        d.drag("c8", d.into("c17"))
        y = d.page.evaluate("scrollY")
        d.page.wait_for_timeout(400)
        d.press(key, said=f"dropped c8 at y={y}, then {key}", card="c8")
        d.page.keyboard.press("Escape")
        d.page.keyboard.press("Escape")
        d.show("#c8")
        d.drag("c8", d.into("c9"))
        d.page.wait_for_timeout(400)


# ---- the wait of one frame ----

# Every rendering callback a page asks for after `__slow` is set waits that long: a frame
# that comes late, as one does behind a long task.
SLOW = """() => { const real = requestAnimationFrame.bind(window); globalThis.__slow = 0;
  globalThis.requestAnimationFrame = (f) => __slow ? real(() => setTimeout(() => real(f), __slow)) : real(f); }"""
DROPS = """() => { const t0 = performance.now(); globalThis.__drops = [];
  const say = (w) => __drops.push(`${(performance.now() - t0).toFixed(1)} ${w} y=${Math.round(scrollY)}`);
  addEventListener("pointerup", () => { say("up"); queueMicrotask(() => say("up+micro")); setTimeout(() => say("up+task")); requestAnimationFrame(() => say("frame")); }, true);
  addEventListener("focusin", (e) => say("focusin " + (e.target.closest?.("lf-card")?.id ?? e.target.id ?? e.target.localName)), true);
  new MutationObserver((list) => { for (const m of list) for (const n of m.addedNodes) if (n.localName === "lf-card") say(`${n.id} into ${m.target.id}`); }).observe(document.querySelector("lf-board"), { childList: true, subtree: true });
}"""


def drop_slowly(d, card: str, to: str, wait: int):
    """Drop `card`, with the next frame `wait` ms away."""
    d.drag(card, d.into(to), drop=False)
    d.page.wait_for_timeout(150)
    d.page.evaluate("(ms) => { __slow = ms; }", wait)
    d.page.mouse.up()


@act("race")
def slow_frame(d):
    """What the user does before a late frame comes, and what the late focus does to it."""
    page = d.page
    page.evaluate("() => { __slow = 0; }")

    def end(said, card):
        page.wait_for_timeout(700)
        page.evaluate("() => { __slow = 0; }")
        d.note(said, card)
        page.wait_for_timeout(200)

    drop_slowly(d, "c1", "c12", 500)
    page.locator("#notes").click(no_wait_after=True)
    page.keyboard.type("bring", delay=120)
    page.keyboard.type(" wellies", delay=120)
    end("dropped c1, then typed 'bring wellies' in the note", "c1")
    print("      the note holds:", repr(page.locator("#notes").input_value()))

    drop_slowly(d, "c2", "c13", 500)
    x, y = d.grab("c3")
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x + 60, y + 4)
    end("dropped c2, then holding c3", "c3")
    page.keyboard.press("Escape")
    d.note("Escape while c3 is held", "c3")
    page.mouse.up()
    d.note("let go", "c3")
    d.note("and c2", "c2")

    drop_slowly(d, "c11", "c22", 500)
    page.keyboard.press("Tab")
    page.wait_for_timeout(60)
    print("      Tab before the frame:", page.evaluate("document.activeElement.id || document.activeElement.closest('lf-card')?.id || document.activeElement.localName"))
    end("dropped c11, then Tab", "c11")

    drop_slowly(d, "c12", "c23", 500)
    page.keyboard.press("Escape")
    end("dropped c12, then Escape", "c12")

    drop_slowly(d, "c21", "c13", 500)
    page.locator("#after").click(no_wait_after=True)
    end("dropped c21, then followed a link", "c21")


@act("race")
def another_tab(d):
    """Another tab moves the card inside the frame; and the agent takes the card away."""
    page = d.page
    other = page.context.new_page()
    load(other, served_page.get().address)
    other.locator("#c1 .lf-grip").focus()
    drop_slowly(d, "c1", "c12", 900)
    for key in ("Enter", "ArrowRight", "ArrowRight", "Enter"):
        other.keyboard.press(key)
        other.wait_for_timeout(40)
    page.wait_for_timeout(1500)
    page.evaluate("() => { __slow = 0; }")
    d.note("dropped c1 as another tab moved it to the last column", "c1")
    other.close()

    served = served_page.get()
    drop_slowly(d, "c2", "c13", 1500)
    page.evaluate("() => { const c = document.getElementById('c2'); globalThis.__c2 = c; c.remove(); }")
    page.wait_for_timeout(2200)
    page.evaluate("() => { __slow = 0; }")
    print("      card gone before the frame:", page.evaluate("document.activeElement.localName"), served.directory.name)


@act("answers", arms=("base", "author", "head"))
def answer_frames(d):
    """When a card that stands for a question reaches its column, against the frame and the focus."""
    page = d.page
    page.evaluate(DROPS)
    for card in ("c12", "c11"):
        d.show(f"#{card}")
        page.evaluate("__drops.length = 0")
        x = d.centre("#plan-now")[0]
        d.drag(card, (x, d.grab(card)[1] + 6), drop=False)
        d.note(f"holding {card} low over This week", card, still=card == "c12")
        page.evaluate("__drops.length = 0")
        page.mouse.up()
        d.note(f"dropped {card}", card, still=card == "c12")
        print("      ", " · ".join(page.evaluate("__drops")))
        d.press("Enter", card=card)
        d.press("Escape", card=card)


@act("answers", engines=("chromium",), arms=("head",))
def answer_slow_cpu(d):
    """The same drop on a machine 6 and 20 times slower."""
    page = d.page
    page.evaluate(DROPS)
    cdp = page.context.new_cdp_session(page)
    for rate, cards in ((6, ("c12", "c10")), (20, ("c11", "c9"))):
        for card in cards:
            cdp.send("Emulation.setCPUThrottlingRate", {"rate": 1})
            d.show(f"#{card}")
            x = d.centre("#plan-now")[0]
            d.drag(card, (x, d.grab(card)[1] + 6), drop=False)
            page.wait_for_timeout(300)
            cdp.send("Emulation.setCPUThrottlingRate", {"rate": rate})
            page.evaluate("__drops.length = 0")
            page.mouse.up()
            page.wait_for_timeout(1500)
            d.note(f"dropped {card} at {rate}x slower", card)
            print("      ", " · ".join(page.evaluate("__drops")))
    cdp.send("Emulation.setCPUThrottlingRate", {"rate": 1})


@act("sort")
def tooltip_after(d):
    """The pointer rests on the grip it just dropped."""
    d.show("#c8")
    x, y = d.grab("c17")
    d.drag("c8", (x, y))
    d.page.wait_for_timeout(1600)
    d.note("dropped c8 with the pointer on its new grip, 2 s later", "c8", still=True)
    d.page.mouse.move(x + 3, y + 2)
    d.page.wait_for_timeout(1500)
    d.note("the pointer moved a little on it", "c8", still=True)


# ---- a board with both kinds of card ----


@act("mixed", engines=("chromium",))
def mixed(d):
    d.show("#plan", 0.05)
    d.note("both kinds of card", "c1", still=True)
    title = d.page.locator("#c3 strong")
    title.hover()
    d.page.wait_for_timeout(1200)
    d.note("resting on a question's title", "c3", still=True)
    title.click()
    d.page.wait_for_timeout(600)
    d.note("clicked it", "c3", still=True)
    d.page.go_back()
    d.note("Back", "c3")
    d.show("#c3")
    box = title.bounding_box()
    d.page.mouse.move(box["x"] + 20, box["y"] + 8)
    d.page.mouse.down()
    d.page.mouse.move(box["x"] + 300, box["y"] + 40, steps=8)
    d.page.mouse.up()
    d.note("dragged the title itself", "c3", still=True)


@act("mixed", engines=("chromium",), window="phone")
def mixed_phone(d):
    d.show("#plan", 0.05)
    d.note("both kinds of card on a phone", "c1", still=True)
    d.page.locator("#c1 .lf-board-destination:visible").first.tap()
    d.note("sent c1", "c1", still=True)


def run(base: str, author: str, engine: str, names: list[str]) -> None:
    with tempfile.TemporaryDirectory() as scratch_name:
        scratch = Path(scratch_name)
        arms = choose_arms(base, scratch)
        arms["author"] = new_arm(author, scratch)
        with launch(engine) as browser:
            for name, (function, source, wanted, engines, window) in ACTS.items():
                if engine not in engines or (names and name not in names):
                    continue
                print(f"\n== {name} · {engine} · {window}: {(function.__doc__ or '').strip()}")
                for arm in wanted:
                    with (
                        serving_source(arms[arm].directory, HERE / f"{source}.html", scratch / f"{arm}-{name}") as address,
                        tab(browser, WINDOWS[window], motion="no-preference") as page,
                    ):
                        errors = []
                        page.on("pageerror", lambda e: errors.append(str(e)[:300]))
                        if name in {"slow_frame", "another_tab"}:
                            page.add_init_script(f"({SLOW})()")
                        try:
                            load(page, address)
                            function(Drive(page, arm, engine, window, name))
                        except Exception:
                            print(f"  [{arm}] FAILED\n" + traceback.format_exc()[-1100:])
                            page.screenshot(path=OUT / f"FAILED-{engine}-{name}-{arm}.png")
                        if errors:
                            print(f"  [{arm}] page errors: {errors[:4]}")


if __name__ == "__main__":
    assert BOX and NEXT
    run(sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4:])
