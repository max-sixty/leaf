"""The screens `page check` and `package check --render` save for the author to read.

The gate's findings say what is broken; they cannot say whether the page reads well,
which is the author's judgment of a picture. Plain `page check` takes the top of the
page its code ran in, the reader's window as the page opens and the next ones down
(`save_opening`), so its author sees the page before serving it. With `--render`, the check captures a fresh desktop
arrival, then resizes that desktop through selected expansion views: the widest
window the sweep reaches, followed by the widths where the page's arrangement is
at its tightest before it changes or its margin content changes. These are resized
desktop views, not fresh arrivals at each width or a replay of every sweep width;
page code that depends on its initial window keeps the desktop's startup state.
A separate fresh phone supplies mobile input capabilities from startup.

Desktop and phone captures each cover the first eight screens at most, with the label
saying how many of the page's screens they are. The widest-window capture takes one
top-of-page screen, at least `WIDEST_MIN_HEIGHT` tall, when the desktop is narrower,
and arrangement captures keep at most `MOST_ARRANGEMENT_SCREENS` breakpoints spread
widest to narrowest, showing the first box that changed. When the page has items
waiting on the user (`on_lists.on_user`), the same desktop returns to its initial size
and top afterward and walks the first eight open questions with `m`, opening the view
that holds each one; running the walk after the expansion views keeps its opened
disclosures out of them, and a page with nothing waiting on the user skips the walk.
`m` walks everything waiting on the user, so a thread or a handed-back widget action
it stops at on the way gets no screen.

Every screen is drawn in a browser preferring the reader's color scheme
(`command.user_scheme`). When the root declares both `light` and `dark`
(`getComputedStyle(document.documentElement).colorScheme`, matching
`runtime/base/color-scheme.ts`), the check also captures one desktop screen
preferring the other so an author sees both without a second reading (Chromium
switches the desktop's emulated preference at arrival before scrolling or resizing,
so page code that reads the preference only at startup keeps the initial scheme;
other engines open a fresh desktop context). A page that declares one scheme or
none omits that screen, since it draws the same either way.

The package check draws a screen of each widget its worked examples show, in each
Layout of `widget_quality.WRAPPERS` (`save_example_screens`). It has no reader to follow, so it
draws them at the fixed window preferring light, and only in light: the examples'
page composes Leaf's own layer and the package, which declare no dark scheme unless
the package's theme does. A widget whose screen would repeat the one before it, as on
a page no taller than the window, is named on that one instead.

The screens go to one directory per page or package under the state home's screens/,
which the check names; a check writes a fresh directory beside it and then puts it in
its place, so a reader never meets half of one check's screens and half of another's
(`_fresh_screens`). The page directory is the page's record, and a file there would
count as activity on the page.

A screen is the window as the reader sees it, fixed chrome included, scrolled by most
of a window at a time, because the document is the page's scroller and a full-page
capture would draw the floating panel in the wrong place. A workspace filling the
window scrolls inside its regions instead, and a screenshot draws no scrollbar, so a
screen's label names each of its regions that runs past what the screen shows
(`overflowingRegions`, render-probes/layout.js), which would otherwise read as cut off."""

import shutil
import tempfile
from collections.abc import Sequence
from contextlib import contextmanager
from dataclasses import replace
from pathlib import Path

from leaf.base.findings import Finding
from leaf.base.state import page_key, state_home
from leaf.pages.render_check.page_code import says_again
from leaf.pages.render_check.readings import SWEEP_WIDTHS, finish_at_top, settle_at
from leaf.pages.render_check.scheme import (
    collect_page_errors,
    stand_in_other_pages,
    unready_finding,
)
from leaf.source.layer import LayerComposition
from leaf.source.package import Package
from leaf.source.render_probes import (
    RENDER_VIEWPORT,
    PageNotReady,
    asked_again,
    evaluate_probe,
    open_render_context,
    open_render_page,
    rendered,
    start_near_work,
    wait_until_ready,
)

PHONE = {"width": 390, "height": 844}
# Floor height for the widest-window capture (1920×1080 at RENDER_VIEWPORT's aspect
# ratio), so widening a laptop or split-pane desktop produces a desktop-proportioned
# screen rather than a letterbox strip.
WIDEST_MIN_HEIGHT = round(
    max(SWEEP_WIDTHS) * RENDER_VIEWPORT["height"] / RENDER_VIEWPORT["width"]
)
# How far down a long page the desktop, phone and question screens go.
MOST_SCREENS = 8
# How far down plain `page check` goes, which the user waits for.
OPENING_SCREENS = 3
# Maximum arrangement breakpoint screens captured per check.
MOST_ARRANGEMENT_SCREENS = 3
OTHER_SCHEME = {"light": "dark", "dark": "light"}


class ScreenFailed(Exception):
    """A page that failed when opened for a screen; `findings` say how, each in words
    that name which screens it was opened for."""

    def __init__(self, findings: list[Finding]):
        super().__init__(findings)
        self.findings = findings


def _open(
    browser,
    url: str,
    viewport: dict,
    scheme: str,
    which: str,
    phone: bool = False,
    known: Sequence[Finding] = (),
):
    """A context and its page, ready at `viewport` in `scheme`, opened as a phone
    where `phone`, for the screens `which` names. A page that is not ready there, or
    that reports an error on its way to ready, as a widget whose module fails only on
    a phone does, raises `ScreenFailed`. The render reading found the page ready at the
    desktop window, with only the errors `known`, so its author needs to know where it
    was not, or what it reports here and not there."""
    context = open_render_context(
        browser,
        viewport=viewport,
        color_scheme=scheme,
        is_mobile=phone,
        has_touch=phone,
        reduced_motion="reduce",
    )
    page = open_render_page(context)
    stand_in_other_pages(page)
    errors: list[Finding] = []
    collect_page_errors(page, errors)
    page.goto(asked_again(url))
    try:
        wait_until_ready(page, fixed_server=True)
        start_near_work(page, fixed_server=True)
    except PageNotReady as error:
        context.close()
        raise ScreenFailed(
            [
                unready_finding(
                    PageNotReady(error.stage, f"opened for the {which}, {error}")
                )
            ]
        ) from error
    errors = [
        error for error in errors if error not in known and not says_again(error, known)
    ]
    if errors:
        context.close()
        raise ScreenFailed(
            [
                replace(
                    found,
                    values={
                        **found.values,
                        "text": f"opened for the {which}, " + found.values["text"],
                    },
                )
                for found in errors
            ]
        )
    rendered(page)
    return context, page


def _down_the_page(
    page, into: Path, name: str, most: int = MOST_SCREENS
) -> list[tuple[Path, str]]:
    """The page's first screens, `most` of them at most, each with what they show: the
    view's `name`, how many of the page's screens they are, and the regions that scroll
    past them."""
    height = page.viewport_size["height"]
    tall = page.evaluate("document.documentElement.scrollHeight")
    step = int(height * 0.85)
    total = 1 + max(0, tall - height + step - 1) // step
    shots = []
    for k in range(min(most, total)):
        page.evaluate("top => window.scrollTo(0, top)", k * step)
        rendered(page)
        shot = into / f"{name}-{page.viewport_size['width']}px-{k + 1}.png"
        page.screenshot(path=shot)
        shots.append(shot)
    label = name
    if total > len(shots):
        first = "first" if len(shots) == 1 else f"first {len(shots)}"
        label = f"{label}, the {first} of the page's {total} screens"
    label = _with_overflowing(page, label)
    return [(shot, label) for shot in shots]


# Where a press of `m` left the user: the question they stand in, as the runtime marks it
# (the outermost element wearing its ring, outside the panel's On view, which mirrors the
# same reading); else the thread holding focus; else the page widget holding it, where
# the walk puts the user on an update handed back to them. Those are the walk's other
# kinds of stop (panel/on-list-walk.js), which the screens pass, so each is read only to step
# past it.
CURRENT_QUESTION = """() => {
  const item = [...document.querySelectorAll('[data-lf-question]')]
    .find((el) => !el.parentElement?.closest('[data-lf-question]'))?.id;
  if (item) return {question: true, id: item};
  let held = document.activeElement;
  while (held?.shadowRoot?.activeElement) held = held.shadowRoot.activeElement;
  const thread = held?.closest?.('.lf-thread, .lf-page-thread');
  const id = thread?.dataset.id ?? thread?.dataset.lfThread;
  if (id) return {question: false, id};
  const page = document.activeElement;
  const widget = page?.closest?.('.lf-chrome') ? null : page?.closest?.('[id]');
  return widget ? {question: false, id: widget.id} : null;
}"""


def _questions_in_turn(page, into: Path) -> tuple[list[Path], bool]:
    """The window at each open question `m` reaches from the top, as far as MOST_SCREENS,
    and whether the walk goes on past them. Which question a press reached is the runtime's
    own mark, so the walk covers whatever `m` does, a suggestion as much as a
    question. The walk stops at its last item rather than wrapping, so a press that
    reaches an item it has already stood on has reached the end."""
    shots, seen = [], set()
    while True:
        page.keyboard.press("m")
        rendered(page)
        here = page.evaluate(CURRENT_QUESTION)
        if here is None or (here["question"], here["id"]) in seen:
            return shots, False
        seen.add((here["question"], here["id"]))
        if not here["question"]:
            continue
        if len(shots) == MOST_SCREENS:
            return shots, True
        shot = into / f"{page.viewport_size['width']}px-question-{len(shots) + 1}.png"
        page.screenshot(path=shot)
        shots.append(shot)


def page_files(kind: str, page_dir: Path) -> Path:
    """The state home's directory of `kind` files for one page or package, the same
    for every command that writes them: named for the directory, and keyed so that
    two of one name keep apart."""
    return state_home() / kind / f"{page_dir.name}-{page_key(page_dir)[:12]}"


def screens_dir(page_dir: Path) -> Path:
    """The page's screens directory, the same for every check of that page."""
    return page_files("screens", page_dir)


@contextmanager
def _fresh_screens(final: Path):
    """A fresh directory beside `final` to take screens into, which replaces `final`
    once the block ends. A raise in the block removes it and leaves `final` as it
    was."""
    final.parent.mkdir(exist_ok=True)
    # After the rename below, the block finds no directory here and removes nothing.
    with tempfile.TemporaryDirectory(
        dir=final.parent, prefix=f".{final.name}-"
    ) as fresh:
        yield Path(fresh)
        if final.exists():
            shutil.rmtree(final)
        Path(fresh).rename(final)


# Scroll the first element `s` selects to the window's top, and say whether there is one.
SCROLL_TO = """(s) => {
  const found = document.querySelector(s);
  found?.scrollIntoView({block: 'start'});
  return Boolean(found);
}"""


def _with_overflowing(page, label: str) -> str:
    """`label` with any internal regions that scroll past what the screenshot shows."""
    return label + "".join(
        f"; {region['at']} scrolls {region['over']}px past what it shows"
        for region in evaluate_probe(page, "overflowingRegions")
    )


def _selected_arrangements(
    changes: list[tuple[int, str, str]],
) -> list[tuple[int, str, str]]:
    """At most `MOST_ARRANGEMENT_SCREENS` breakpoints spread widest to narrowest."""
    if len(changes) <= MOST_ARRANGEMENT_SCREENS:
        return changes
    return [
        changes[round(i * (len(changes) - 1) / (MOST_ARRANGEMENT_SCREENS - 1))]
        for i in range(MOST_ARRANGEMENT_SCREENS)
    ]


def save_opening(page, page_dir: Path) -> tuple[Path, list[tuple[Path, str]]]:
    """Save the ready `page` from its top, replacing the last check's screens; return
    their directory and each file with what it shows."""
    final = screens_dir(page_dir)
    with _fresh_screens(final) as into:
        finish_at_top(page)
        saved = _down_the_page(page, into, "desktop", most=OPENING_SCREENS)
    return final, [(final / shot.name, label) for shot, label in saved]


def out_of_reach_on_a_phone(page) -> list[Finding]:
    """What the loaded page, narrowed to a phone's width, cuts off or sets past the
    window."""
    width = PHONE["width"]
    settle_at(page, width, page.viewport_size["height"])
    return [
        Finding.read(found, widths=(width, width))
        for found in evaluate_probe(page, "outOfReach")
    ]


def save_screens(
    browser,
    url: str,
    reading,
    page_dir: Path,
    desktop: dict,
    scheme: str,
    known: Sequence[Finding] = (),
) -> tuple[Path, list[tuple[Path, str]]]:
    """Save the screens for `reading`'s page, replacing the last check's, in `scheme`,
    plus one desktop screen in the other scheme when the root declares both `light`
    and `dark`, with desktop and arrangement screens at the `desktop` window's height
    and the widest-window screen at least `WIDEST_MIN_HEIGHT` tall; return their
    directory and each file with what it shows. Raises `ScreenFailed` where the page
    fails when opened for a screen (`_open`), other than in the ways `known` from the
    desktop window."""
    final = screens_dir(page_dir)
    other = OTHER_SCHEME[scheme]
    saved = []
    with _fresh_screens(final) as into:
        context, page = _open(
            browser, url, desktop, scheme, "desktop screens", known=known
        )
        other_shot = None
        other_label = (
            f"desktop, preferring the {other} scheme;"
            f" every other screen prefers {scheme}"
        )
        try:
            schemes = page.evaluate(
                "() => getComputedStyle(document.documentElement)"
                ".colorScheme.split(/\\s+/)"
            )
            both_schemes = {"light", "dark"} <= set(schemes)
            # Capture the alternate scheme on Chromium at arrival before scrolling or
            # resizing. Firefox WebDriver BiDi rejects
            # `emulation.setMediaFeaturesOverride` on pages holding an iframe
            # ("is not top-level"), so non-Chromium engines open a fresh desktop
            # context below instead.
            if both_schemes and browser.browser_type.name == "chromium":
                page.emulate_media(color_scheme=other)
                rendered(page)
                finish_at_top(page)
                shot = into / f"{other}-{desktop['width']}px.png"
                page.screenshot(path=shot)
                other_shot = (shot, other_label)
                page.emulate_media(color_scheme=scheme)
                rendered(page)
                finish_at_top(page)
            saved.extend(_down_the_page(page, into, "desktop"))
            after_desktop = len(saved)
            # A desktop already at or past the widest swept width needs no widest pass.
            if desktop["width"] < max(SWEEP_WIDTHS):
                width = max(SWEEP_WIDTHS)
                settle_at(page, width, max(desktop["height"], WIDEST_MIN_HEIGHT))
                shot = into / f"widest-{width}px.png"
                page.screenshot(path=shot)
                saved.append(
                    (
                        shot,
                        _with_overflowing(page, "resized desktop, the widest window"),
                    )
                )
            for width, selector, said in _selected_arrangements(reading.arrangement):
                settle_at(page, width, desktop["height"])
                page.evaluate(SCROLL_TO, selector)
                rendered(page)
                shot = into / f"{width}px-arrangement.png"
                page.screenshot(path=shot)
                saved.append((shot, f"resized desktop, the tightest before {said}"))
            if reading.has_on_user:
                if page.viewport_size != desktop:
                    settle_at(page, desktop["width"], desktop["height"])
                else:
                    finish_at_top(page)
                question_shots, more = _questions_in_turn(page, into)
                question_label = (
                    "desktop, each press of `m` from the top, at the next open question"
                )
                if more:
                    question_label = (
                        f"{question_label}, the first {len(question_shots)}"
                        " of the page's open questions"
                    )
                saved[after_desktop:after_desktop] = [
                    (shot, question_label) for shot in question_shots
                ]
        finally:
            context.close()
        if other_shot is not None:
            saved.append(other_shot)
        elif both_schemes:
            which = f"{other} desktop screen"
            context, page = _open(browser, url, desktop, other, which, known=known)
            try:
                shot = into / f"{other}-{desktop['width']}px.png"
                page.screenshot(path=shot)
                saved.append((shot, other_label))
            finally:
                context.close()
        context, page = _open(
            browser, url, PHONE, scheme, "phone screens", phone=True, known=known
        )
        try:
            saved.extend(_down_the_page(page, into, "phone"))
        finally:
            context.close()
    return final, [(final / shot.name, label) for shot, label in saved]


def save_example_screens(
    browser, package: Package, composition: LayerComposition
) -> tuple[Path, list[tuple[Path, str]]] | None:
    """Save a screen of each of `package`'s own widgets at the first one its worked
    examples draw, in each Layout a page of examples takes
    (`widget_quality.example_pages`), replacing the last check's; return their
    directory and each file with what it shows, or None for a package with no worked
    examples. Raises `ScreenFailed` where a page of examples fails when opened for a
    screen (`_open`)."""
    from leaf.pages.render_check.widget_quality import served_examples, worked_examples

    tags, pages = worked_examples(package, composition)
    if not pages:
        return None
    final = page_files("screens", package.root)
    saved = []
    taken = set()
    with _fresh_screens(final) as into:
        for layout, url, _ in served_examples(package, pages):
            which = f"screens of the worked examples in the {layout} layout"
            context, page = _open(browser, url, RENDER_VIEWPORT, "light", which)
            try:
                last = None
                for tag in tags:
                    if (tag, layout) in taken or not page.evaluate(SCROLL_TO, tag):
                        continue
                    taken.add((tag, layout))
                    rendered(page)
                    drawn = page.screenshot()
                    # A window that didn't move, as on a page no taller than it,
                    # already shows this widget in the screen before.
                    if drawn == last:
                        saved[-1][1].append(tag)
                        continue
                    last = drawn
                    shot = into / f"{tag}-{layout}.png"
                    shot.write_bytes(drawn)
                    saved.append((shot, [tag], layout))
            finally:
                context.close()
    return final, [
        (
            final / shot.name,
            f"the first {', '.join(f'<{tag}>' for tag in shown)} the worked examples"
            f" draw, in the {layout} layout",
        )
        for shot, shown, layout in saved
    ]
