"""The person at the `main` builder's rota page (`person.py`). Another builder's page has
other names for its parts, so change `READ` and the selectors below and keep the acts.

    uv run --frozen python dev/trial/widget-guide/person_rota.py URL PAGE_DIR OUT PART

PART is `work` (every act short of settling) or `settle`.
"""

import sys
from pathlib import Path

from person import DESK, PHONE, Finger, person

READ = """() => {
  const out = {};
  for (const el of document.querySelectorAll('lf-rota .rota-bar')) out[el.dataset.id] = el.getAttribute('aria-label');
  document.querySelectorAll('lf-rota .rota-swap').forEach((el, n) => {
    out[`swap-${n + 1}`] = el.querySelector('button[aria-pressed=true]')?.innerText ?? null;
  });
  out.drawn_in_hand = document.querySelectorAll('lf-rota [data-held]').length;
  out.sideways = Math.round(document.querySelector('lf-rota .rota-scroll').scrollLeft);
  out.settle = document.querySelector('lf-rota .rota-settle button').innerText;
  out.version_note = document.querySelectorAll('main > p[id^=note-]').length;
  return out;
}"""
WORDS = "The café is open from 8:00 every day."


def read(page):
    return page.evaluate(READ)


def stands(page):
    """What should be the same in every window: all but how far the week is turned."""
    return {k: v for k, v in read(page).items() if k != "sideways"}


def bar(number):
    return f"lf-rota .rota-bar[data-id=shift-{number}]"


def show(page, number, across=0.5):
    """Bring a shift to the middle of the window, turning the week as the user would."""
    page.evaluate(
        """([name, across]) => { const el = document.querySelector(name), box = el.closest('.rota-scroll');
          scrollBy({ top: el.getBoundingClientRect().top - innerHeight / 2, behavior: 'instant' });
          const r = el.getBoundingClientRect(), b = box.getBoundingClientRect();
          box.scrollBy({ left: r.left + r.width / 2 - b.left - b.width * across, behavior: 'instant' }); }""",
        [bar(number), across],
    )
    page.wait_for_timeout(500)


def middle(page, number, dx=0.5):
    """A point in the shift that the finger would meet, `dx` of the way along it."""
    box = page.locator(bar(number)).bounding_box()
    return box["x"] + box["width"] * dx, box["y"] + box["height"] / 2


def end_of(page, number):
    box = page.locator(f"{bar(number)} [data-part=to]").bounding_box()
    return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2


def work(me):
    phone = me.open(PHONE, touch=True)
    finger = Finger(phone)
    me.picture(phone, "phone-first")
    with me.step(phone, "phone: drag shift 4 along", read):
        show(phone, 4)
        x, y = middle(phone, 4)
        finger.go(
            (x, y), (x + 45, y), before_lift=lambda _: me.picture(phone, "phone-midway")
        )
    with me.step(phone, "phone: pull the end of shift 6", read):
        show(phone, 6)
        x, y = end_of(phone, 6)
        finger.go((x, y), (x - 40, y))
    with me.step(phone, "phone: drag shift 11 back", read):
        show(phone, 11)
        x, y = middle(phone, 11)
        finger.go((x, y), (x - 45, y))
    me.picture(phone, "phone-dragged")
    phone.evaluate("scrollTo(0, 0)")
    phone.wait_for_timeout(200)
    with me.step(phone, "phone: swipe up from off the shifts", read):
        finger.go((195, 700), (195, 400))
    show(phone, 9)
    with me.step(phone, "phone: swipe up that starts on a shift", read):
        x, y = middle(phone, 9)
        finger.go((x, y), (x + 3, y - 250))
    show(phone, 9)
    with me.step(phone, "phone: slanting swipe that starts on a shift", read):
        x, y = middle(phone, 9)
        finger.go((x, y), (x + 60, y - 200))
    show(phone, 9)
    with me.step(phone, "phone: drag broken off by touchcancel", read) as facts:
        x, y = middle(phone, 9)
        finger.go((x, y), (x + 60, y), lift="touchCancel",
                  before_lift=lambda _: facts.update(in_hand=[read(phone)["drawn_in_hand"], read(phone)["shift-9"]]))  # fmt: skip
    show(phone, 9)
    with me.step(phone, "phone: drag broken off by a second finger", read) as facts:
        x, y = middle(phone, 9)

        def second(at):
            finger.send("touchStart", at, (200, 760))
            phone.wait_for_timeout(60)
            for step in range(1, 6):
                finger.send("touchMove", at, (200, 760 - 20 * step))
                phone.wait_for_timeout(16)
            phone.wait_for_timeout(250)
            now = read(phone)
            facts["with_both_down"] = [now["drawn_in_hand"], now["shift-9"]]

        finger.go((x, y), (x + 60, y), before_lift=second)
    for number, word in ((1, "Yes"), (2, "No"), (3, "Yes")):
        with me.step(phone, f"phone: answer swap {number}", read):
            button = (
                phone.locator("lf-rota .rota-swap")
                .nth(number - 1)
                .get_by_text(word, exact=True)
            )
            button.scroll_into_view_if_needed()
            phone.wait_for_timeout(200)
            box = button.bounding_box()
            finger.send(
                "touchStart",
                (box["x"] + box["width"] / 2, box["y"] + box["height"] / 2),
            )
            phone.wait_for_timeout(50)
            finger.send("touchEnd")
    me.found("phone: errors", errors=phone.errors)

    desk = me.open(DESK)
    with me.step(desk, "desk: opens as the phone left it", read) as facts:
        facts["same"] = stands(desk) == stands(phone)
        facts["state"] = read(desk)

    def mouse(start, by, *, midway=None):
        desk.mouse.move(*start)
        desk.mouse.down()
        desk.mouse.move(start[0] + by[0], start[1] + by[1], steps=15)
        if midway:
            midway()
        desk.mouse.up()

    show(desk, 5)
    with me.step(desk, "desk: drag with the mouse", read):
        mouse(middle(desk, 5), (40, 0))
    me.picture(desk, "desk-dragged")
    with me.step(desk, "desk: Escape in the middle of a drag", read) as facts:

        def escape():
            facts["in_hand_before"] = read(desk)["drawn_in_hand"]
            desk.keyboard.press("Escape")
            desk.wait_for_timeout(150)
            facts["in_hand_after"] = read(desk)["drawn_in_hand"]
            desk.mouse.move(700, 300, steps=4)

        mouse(middle(desk, 5), (-40, 0), midway=escape)
    with me.step(desk, "desk: a new version in the middle of a drag", read) as facts:
        show(desk, 5)

        def version():
            me.new_version(WORDS)
            desk.wait_for_timeout(4000)
            now = read(desk)
            facts["while_held"] = [now["drawn_in_hand"], now["version_note"]]
            facts["held_at"] = now["shift-5"]
            x, y = middle(desk, 5)
            desk.mouse.move(x - 60, y, steps=8)
            facts["still_follows"] = read(desk)["shift-5"]

        mouse(middle(desk, 5), (-20, 0), midway=version)
        desk.wait_for_timeout(4000)
    before = stands(desk)
    desk.reload()
    desk.wait_for_timeout(2500)
    other = me.open(DESK)
    phone.wait_for_timeout(300)
    me.found("reload and a second browser", reload_same=stands(desk) == before,
             second_same=stands(other) == before, phone_same=stands(phone) == before, state=before,
             errors=desk.errors + other.errors)  # fmt: skip


def settle(me):
    desk = me.open(DESK)
    for number in (4, 5):
        button = (
            desk.locator("lf-rota .rota-swap")
            .nth(number - 1)
            .get_by_text("No", exact=True)
        )
        button.click()
        desk.wait_for_timeout(300)
    with me.step(desk, "settle", read) as facts:
        button = desk.locator("lf-rota .rota-settle button")
        button.scroll_into_view_if_needed()
        facts["disabled"] = button.get_attribute("aria-disabled")
        button.click()
    me.picture(desk, "desk-settled")
    me.found("errors", errors=desk.errors)


if __name__ == "__main__":
    url, page_dir, out, part = sys.argv[1:5]
    with person(url, Path(page_dir), Path(out)) as me:
        {"work": work, "settle": settle}[part](me)
