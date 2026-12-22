import pathlib
p = pathlib.Path(".cloud/board/drive.py")
s = p.read_text()
s = s.replace('''    def grab(self, card: str) -> tuple[float, float]:
        """A point on the card's own words, where a person presses to drag it."""
        box''', '''    def grab(self, card: str, words: bool = False) -> tuple[float, float]:
        """The card's grip, or a point on its words, where a person may press to drag it."""
        if not words:
            return self.centre(f"#{card} button")
        box''')
s = s.replace('drop: bool = True) -> None:\n        mouse = self.page.mouse\n        x, y = self.grab(card)',
              'drop: bool = True, words: bool = False) -> None:\n        mouse = self.page.mouse\n        x, y = self.grab(card, words)')
s = s.replace('return box["x"] + min(70, box["width"] / 2), box["y"] + min(24, box["height"] / 2)',
              'return box["x"] + min(150, box["width"] / 2), box["y"] + min(60, box["height"] / 2)')
start = s.index("        buttons = d.page.locator(f\"#{card} button\")")
end = s.index('    print("   scrolled between cards:", travelled)')
s = s[:start] + '''        buttons = [b for b in d.page.locator(f"#{card} .lf-board-destination").all() if b.is_visible()]
        if n == 0:
            print("   buttons:", [b.inner_text() for b in buttons])
        chosen = buttons[n % len(buttons)]
        said = chosen.inner_text()
        under = d.page.evaluate(NEXT, card)
        chosen.tap()
        d.note(f"{card} sent to {said}, from y={y1}, card below it was {under}", card, still=n in (0, 1, 19))
        print("      now under the finger's old place:", d.page.evaluate(NEXT, order[min(n + 1, 19)]))
''' + s[end:]
s = s.replace("def log(page)", '''NEXT = """(id) => { const c = document.getElementById(id); const n = c.nextElementSibling;
  const at = (x) => x && `${x.id} top=${Math.round(x.getBoundingClientRect().top)}`;
  return `${at(n)} (${at(c)})`; }"""


def log(page)''', 1)
s = s.replace('''@act("answers", windows=("macbook",))
def answer_mouse''', '''@act("sort", windows=("macbook",))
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
def answer_mouse''')
p.write_text(s)
