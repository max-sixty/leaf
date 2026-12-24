"""The person at the `main` builder's garden page (`person.py`). Another builder's page has
other names for its parts, so change `READ` and the selectors below and keep the acts.

    uv run --frozen python dev/trial/widget-guide/person_garden.py URL PAGE_DIR OUT PART

PART is `work` (every act short of settling) or `settle`.
"""

import sys
from pathlib import Path

from person import DESK, PHONE, Finger, person

READ = """() => {
  const out = {};
  for (const el of document.querySelectorAll('lf-garden button.patch')) out[el.id] = el.getAttribute('aria-label');
  for (const el of document.querySelectorAll('lf-garden .chip')) out[el.id] = 'waiting';
  for (const el of document.querySelectorAll('lf-garden .packet')) {
    const on = el.querySelector('[role=radio][aria-checked=true]');
    out[el.id] = on ? on.innerText : null;
  }
  out.drawn_in_hand = document.querySelectorAll('lf-garden .ghost, lf-garden .lifted').length;
  out.trouble = document.querySelector('lf-garden .trouble')?.innerText ?? null;
  out.settle = document.querySelector('#garden-settle')?.innerText;
  out.version_note = document.querySelectorAll('main > p[id^=note-]').length;
  return out;
}"""
WORDS = "The beds are measured inside the boards."


def read(page):
    return page.evaluate(READ)


def middle(page, selector, dx=0.5, dy=0.5):
    box = page.locator(selector).first.bounding_box()
    return box["x"] + box["width"] * dx, box["y"] + box["height"] * dy


def say(me, page, packet, word, tap):
    button = page.locator(f"#packet-{packet} [role=radio]", has_text=word).first
    button.scroll_into_view_if_needed()
    page.wait_for_timeout(200)
    box = button.bounding_box()
    tap((box["x"] + box["width"] / 2, box["y"] + box["height"] / 2))
    page.wait_for_timeout(400)


def show(page, *selectors):
    """Scroll until the window holds all of `selectors`, as near its middle as it can."""
    page.evaluate(
        """(names) => { const boxes = names.map((n) => document.querySelector(n).getBoundingClientRect());
          const top = Math.min(...boxes.map((b) => b.top)), bottom = Math.max(...boxes.map((b) => b.bottom));
          scrollBy({ top: (top + bottom) / 2 - innerHeight / 2, behavior: 'instant' }); }""",
        list(selectors),
    )
    page.wait_for_timeout(300)


def work(me):
    phone = me.open(PHONE, touch=True)
    finger = Finger(phone)

    def tap(at):
        finger.send("touchStart", at)
        phone.wait_for_timeout(50)
        finger.send("touchEnd")

    me.picture(phone, "phone-first")
    for packet, word in (("lettuce", "Sow"), ("carrot", "Sow"), ("chard", "Sow")):
        with me.step(phone, f"phone: answer {packet}", read):
            say(me, phone, packet, word, tap)
    for packet, bed in (("lettuce", "shed"), ("carrot", "long"), ("chard", "square")):
        with me.step(phone, f"phone: drag {packet} to the {bed} bed", read) as facts:
            show(phone, f"#tray-{packet}", f"#bed-{bed}")
            start = middle(phone, f"#tray-{packet}")
            end = middle(phone, f"#bed-{bed}", 0.5, 0.3)
            facts["from_to"] = [start, end]

            def midway(at, packet=packet):
                if packet == "carrot":
                    me.picture(phone, "phone-midway")

            finger.go(start, end, before_lift=midway)
    me.picture(phone, "phone-dragged")
    phone.evaluate("scrollTo(0, 200)")
    phone.wait_for_timeout(200)
    with me.step(phone, "phone: swipe up from off the plants", read):
        finger.go((195, 600), (195, 300))
    placed = "lf-garden button.patch[id^=patch-lettuce]"
    for name, lift in (("swipe up that starts on a plant", "touchEnd"),):
        show(phone, placed)
        with me.step(phone, f"phone: {name}", read):
            start = middle(phone, placed)
            finger.go(start, (start[0], start[1] - 250), lift=lift)
    show(phone, placed)
    with me.step(phone, "phone: drag broken off by touchcancel", read) as facts:
        start = middle(phone, placed)
        finger.go(start, (start[0] + 30, start[1] + 60), lift="touchCancel",
                  before_lift=lambda _: facts.update(in_hand=read(phone)["drawn_in_hand"]))  # fmt: skip
    show(phone, placed)
    with me.step(phone, "phone: drag broken off by a second finger", read) as facts:
        start = middle(phone, placed)
        end = (start[0] + 20, start[1] + 60)

        def second(at):
            finger.send("touchStart", at, (320, 700))
            phone.wait_for_timeout(60)
            for step in range(1, 6):
                finger.send("touchMove", at, (320, 700 - 20 * step))
                phone.wait_for_timeout(16)
            phone.wait_for_timeout(250)
            facts["with_both_down"] = {
                k: v for k, v in read(phone).items() if "drawn" in k or "lettuce" in k
            }

        finger.go(start, end, before_lift=second)
    me.found("phone: errors", errors=phone.errors)

    desk = me.open(DESK)
    placed = "lf-garden button.patch[id^=patch-carrot]"
    with me.step(desk, "desk: opens as the phone left it", read) as facts:
        facts["same"] = read(desk) == read(phone)
        facts["state"] = read(desk)

    def mouse(start, by, *, midway=None, lift=True):
        desk.mouse.move(*start)
        desk.mouse.down()
        desk.mouse.move(start[0] + by[0], start[1] + by[1], steps=15)
        if midway:
            midway()
        if lift:
            desk.mouse.up()

    show(desk, placed)
    with me.step(desk, "desk: drag with the mouse", read):
        mouse(middle(desk, placed), (60, 20))
    me.picture(desk, "desk-dragged")
    with me.step(desk, "desk: Escape in the middle of a drag", read) as facts:
        show(desk, placed)

        def escape():
            facts["in_hand_before"] = read(desk)["drawn_in_hand"]
            desk.keyboard.press("Escape")
            desk.wait_for_timeout(150)
            facts["in_hand_after"] = read(desk)["drawn_in_hand"]
            desk.mouse.move(700, 300, steps=4)

        mouse(middle(desk, placed), (-80, 10), midway=escape)
    with me.step(desk, "desk: a new version in the middle of a drag", read) as facts:
        show(desk, placed)

        def version():
            me.new_version(WORDS)
            desk.wait_for_timeout(4000)
            now = read(desk)
            facts["while_held"] = [now["drawn_in_hand"], now["version_note"]]
            x, y = middle(desk, "#bed-long", 0.85, 0.5)
            desk.mouse.move(x, y, steps=8)
            facts["still_follows"] = read(desk)["drawn_in_hand"]

        mouse(middle(desk, placed), (30, 10), midway=version)
        desk.wait_for_timeout(4000)
    before = read(desk)
    desk.reload()
    desk.wait_for_timeout(2500)
    other = me.open(DESK)
    phone.wait_for_timeout(300)
    me.found("reload and a second browser", reload_same=read(desk) == before,
             second_same=read(other) == before, phone_same=read(phone) == before, state=before,
             errors=desk.errors + other.errors)  # fmt: skip


def settle(me):
    desk = me.open(DESK)
    for packet in [
        p.removeprefix("packet-")
        for p, v in read(desk).items()
        if p.startswith("packet-") and v is None
    ]:
        say(me, desk, packet, "Not this year", lambda at: desk.mouse.click(*at))
    with me.step(desk, "settle", read) as facts:
        button = desk.locator("#garden-settle")
        button.scroll_into_view_if_needed()
        facts["disabled"] = button.get_attribute("aria-disabled")
        button.click()
    me.picture(desk, "desk-settled")
    me.found("errors", errors=desk.errors)


if __name__ == "__main__":
    url, page_dir, out, part = sys.argv[1:5]
    with person(url, Path(page_dir), Path(out)) as me:
        {"work": work, "settle": settle}[part](me)
