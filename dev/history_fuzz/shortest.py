"""The faults that hurried.py met, each as the fewest steps, played by name.

    python dev/history_fuzz/shortest.py NAME [--browser firefox] [--times 3]

Each says `fault` with what stood wrong, or `held`. HISTORY_FUZZ_COPIES=PATH plays it on
another checkout of Leaf."""

import argparse
import shutil
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from hurried import Hurried, Pick, Tab
from playwright.sync_api import sync_playwright


class Kind:
    """The numbers of a step, all of them answering `of` with one thing."""

    def __init__(self, what):
        self.what = what

    def of(self, _):
        return self.what

    def chance(self, _):
        return False


def undone_setting(h, tab):
    """Pick a setting in a playground, undo it before the server has answered, and reload."""
    tab.context.set_offline(True)
    h.act_form(tab, Kind("take"))
    h.pump(60)
    h.undo(tab)
    h.pump(60)
    tab.context.set_offline(False)
    h.settle()
    h.pump(2500)
    before = [e["kind"] for e in h.mine()]
    tab.page.reload()
    h.pump(1500)
    h.settle()
    after = [(e["kind"], e.get("detail", {}).get("values")) for e in h.mine()]
    return len(after) > len(before) and ["the log before the reload", before, "after it", after, "the form shows", tab.js("fz.page().form")]


def undone_words(h, tab):
    """Type in a playground's field, undo it before the server has answered, and reload."""
    tab.context.set_offline(True)
    h.act_form(tab, Kind("words"))
    h.pump(60)
    h.undo(tab)
    h.pump(60)
    tab.context.set_offline(False)
    h.settle()
    h.pump(2500)
    tab.page.reload()
    h.pump(1500)
    h.settle()
    kept = {k: v["text"] for k, v in h.drafts().items()}
    return kept and ["the comment box holds", kept, "the form shows", tab.js("fz.page().form")]


def refused_words_twice(h, tab):
    """On a phone with no signal, answer in one's own words and then pick an option. On a
    second device pick another option, and leave words in the same field. The phone comes
    back, and its two late answers are refused."""
    other = Tab(h, "B", h.context())
    h.tabs.append(other)
    h.pump(500)
    tab.context.set_offline(True)
    tab.offline = True
    p = Pick([0] * 60)
    h.act_own(tab, p, group="opt")
    h.act_pick(tab, p, group="opt", option="ob")
    h.act_own(other, p, send=False, group="opt")
    h.pump(600)
    h.act_pick(other, p, group="opt", option="oa")
    h.pump(600)
    h.settle()
    holds = tab.js("fz.page().fields.opt")
    return holds.count("w1") > 1 and ["the field holds", holds, "said", tab.js("fz.said")]


def done_yet_asked(h, tab):
    """Two tabs of one page. In the first, on a slow network, tick an option and clear it
    again. In the second press Done meanwhile."""
    other = Tab(h, "B", tab.context)
    h.tabs.append(other)
    h.pump(500)
    tab.mode = "hold"
    p = Pick([0] * 60)
    h.act_pick(tab, p, group="optm", option="mc")
    h.act_pick(tab, p, group="optm", option="mc")
    h.act_done(other, p)
    h.pump(600)
    h.settle()
    shows = [t.js("fz.page().done") for t in h.tabs]
    says = [(e["verb"], e["detail"], e["answered"]) for e in h.mine()]
    return any(shows) and not says[-1][-1] and ["Done is pressed", shows, "the log says", says]


PNG = "iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC"
PASTE = """(b) => {
  let at = document.activeElement;
  while (at.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
  const data = new DataTransfer(), bytes = Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
  data.items.add(new File([bytes], "dot.png", { type: "image/png" }));
  at.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true, composed: true }));
}"""


def undo_as_an_image_uploads(h, tab):
    """Write a comment, paste a picture, press Send, and press Ctrl+Z while the picture
    is still uploading."""

    def slowly(route):
        if route.request.method == "POST":
            h.pump(1500)
        route.continue_()

    tab.page.route("**/media**", slowly)
    tab.js("fz.select('p2')")
    h.pump(200)
    tab.key("c")
    h.pump(300)
    tab.type("Picture words")
    tab.js(PASTE, PNG)
    tab.key("Control+Enter")
    h.pump(100)
    tab.key("Control+z")
    h.pump(3000)
    tab.key("Control+Shift+z")
    tab.key("Control+y")
    h.pump(300)
    h.settle()
    kept = [d["text"] for d in h.drafts().values()] + [e.get("text", "") for e in h.mine()]
    return not any("Picture words" in x for x in kept) and ["drafts and messages, after Redo too", kept, "said", tab.js("fz.said")]


def reply_undone_as_its_comment_lands(h, tab):
    """Comment, and reply under it before the server has the comment. Take the reply back
    just as the server's answer to the comment comes. Reads where the reply's words are
    3 s later, for seven gaps between the answer and the press, on seven passages. No
    reload, and no second undo."""
    lost, held = [], []

    def wait(route):
        said = route.request.post_data_json
        if said.get("kind") == "comment":
            held.append(route)
        else:
            route.continue_()

    tab.page.route("**/api/event", wait)
    for gap in (0, 4, 8, 12, 18, 26, 40):
        p = Pick([0] * 60)
        h.act_comment(tab, p)
        h.pump(60)
        reply = h.act_reply(tab, p)
        h.pump(150)
        route = held.pop()
        answer = route.fetch()
        route.fulfill(response=answer)
        tab.page.wait_for_timeout(gap)
        tab.key("Control+z")
        h.pump(3000)
        h.read_log()
        words = reply["text"]
        kept = [d["text"] for d in h.drafts().values() if words in d["text"]]
        log = [e["kind"] for e in h.standing() if e.get("text") == words]
        if not kept and not log:
            lost.append([f"{gap} ms", words, tab.js("fz.said.slice(-2)"), tab.js("window.fzWhy?.at(-1)")])
        tab.quiet()
        h.stack.clear()
    return lost


def undo_unheard(act, shows):
    """Act, and undo it before the server's answer has come. The server took the act, and
    its answer is lost. Reload. The act stands again: is the person told?"""

    def play(h, tab):
        tab.mode = "hold"
        act(h, tab)
        h.pump(700)
        h.undo(tab)
        h.pump(300)
        before = shows(tab)
        held, tab.held = tab.held, []
        for route in held:
            route.fetch()
        tab.page.evaluate("() => { setTimeout(() => location.reload(), 0); }")
        h.pump(50)
        tab.mode = "pass"
        h.pump(1500)
        h.settle()
        h.pump(2500)
        after, said = shows(tab), tab.js("fz.said")
        log = [e["kind"] for e in h.mine()]
        return after != before and not any("Not undone" in x for x in said) and ["after the undo it showed", before, "after the reload", after, "said", said, "the log", log, "sent", len(held)]

    return play


unheard_setting = undo_unheard(lambda h, tab: h.act_form(tab, Kind("size")), lambda tab: tab.js("fz.page().form"))
unheard_pick = undo_unheard(lambda h, tab: h.act_pick(tab, Pick([0] * 60), group="opt", option="ob"), lambda tab: tab.js("[...document.querySelectorAll('#opt lf-option')].map((e) => [e.id, e.matches('[aria-checked=true],[aria-selected=true]') || !!e.querySelector('[aria-checked=true],:checked')])"))


def undos_on_the_way(h, tab):
    """In a playground tick a box, change a number and clear the box. Undo all three, with
    a second on each request, and reload as the undos are on their way."""
    tab.mode = 1.0
    for kind in ("thanks", "size", "thanks"):
        h.act_form(tab, Kind(kind))
        h.pump(40)
    for _ in range(3):
        tab.js("document.activeElement?.blur()")
        h.undo(tab)
        h.pump(150)
    tab.release()
    h.pump(ON_THE_WAY.pop(0))
    tab.js("() => { setTimeout(() => location.reload(), 0); }")
    h.pump(5000)
    h.settle()
    saw = []
    for _ in range(2):
        h.read_log()
        form = [e for e in h.standing() if e["kind"] == "action" and e["widget"] == "play"]
        values = {"words": "Keep it down.", "size": "1", "close": "", "thanks": False} | (form[-1]["detail"]["values"] if form else {})
        saw.append([values == tab.js("fz.page().form"), "the log stands on", values, "the form shows", tab.js("fz.page().form")])
        h.pump(6000)
    page = tab.js("({ ...document.body.dataset })")
    server = tab.page.request.get(h.w.url.partition("?")[0] + "api/state").json()
    reads = {k: v for k, v in page.items() if "Read" in k or "Appl" in k}
    served = {k: v for k, v in server.items() if isinstance(v, (str, int))}
    said, log = tab.js("fz.said"), [[e["kind"], e.get("detail", {}).get("values")] for e in h.mine()]
    tab.page.reload()
    h.pump(3000)
    return not saw[-1][0] and [saw, "said", said, "the page has read", reads, "the server is at", served, "the log", log, "after another reload the form shows", tab.js("fz.page().form")]


ON_THE_WAY = [200, 50, 100, 300, 200, 50, 100, 400]


PLAYS = {"undos-on-the-way": undos_on_the_way, "undo-unheard-setting": unheard_setting, "undo-unheard-pick": unheard_pick, "reply-undone-as-its-comment-lands": reply_undone_as_its_comment_lands, "undo-as-an-image-uploads": undo_as_an_image_uploads, "done-yet-asked": done_yet_asked, "refused-words-twice": refused_words_twice, "undone-setting": undone_setting, "undone-words": undone_words}


def main():
    ask = argparse.ArgumentParser()
    ask.add_argument("name", choices=list(PLAYS))
    ask.add_argument("--browser", choices=["chromium", "firefox", "webkit"], default="chromium")
    ask.add_argument("--window", choices=["wide", "phone"], default="wide")
    ask.add_argument("--times", type=int, default=3)
    options = ask.parse_args()
    found = 0
    with sync_playwright() as playwright:
        browser = getattr(playwright, options.browser).launch()
        for _ in range(options.times):
            root = Path(tempfile.mkdtemp(prefix="lq", dir="/dev/shm"))
            h = Hurried(root / "w", {"browser": options.browser, "window": options.window}, playwright, browser)
            try:
                h.start()
                h.start_round(options.name)
                wrong = PLAYS[options.name](h, h.tabs[0])
            finally:
                h.close()
                shutil.rmtree(root, ignore_errors=True)
            found += bool(wrong)
            print("fault" if wrong else "held", *(wrong or []), flush=True)
        browser.close()
    print(f"{found} of {options.times}")
    sys.exit(bool(found))


if __name__ == "__main__":
    main()
