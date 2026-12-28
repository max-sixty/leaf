"""Moves on one letter, made in plain Playwright on a Leaf of their own.

    PLAYER=<dev/history_fuzz at e9d8e6961> python hand.py TREE [case ...] [--engine webkit]

Only `mixed_leaf.py` of the player is used, to start and stop the page's server. Each case
prints, after every move, what each window shows: the letter, the editor if it is open, what
the page said, and the draft the server keeps with what stands beside it."""

import json
import multiprocessing
import os
import shutil
import sys
import tempfile
from contextlib import suppress
from pathlib import Path

from playwright.sync_api import Error

sys.path.insert(0, os.environ["PLAYER"])
HTML = """<!doctype html><html lang="en"><head><meta charset="utf-8"><title>A letter</title></head><body><main><h1 id="h">A letter</h1>
<lf-draft id="dr"><pre>Dear Sam.</pre></lf-draft><p id="p">Words after it.</p></main></body></html>"""
SAID = """() => { window.said = []; const hear = () => { for (const live of document.querySelectorAll(".lf-live, [role=alert], [role=status]")) { const s = live.textContent.trim(); if (s && !said.includes(s)) said.push(s); } }; new MutationObserver(hear).observe(document, { subtree: true, childList: true, characterData: true }); }"""


class Window:
    def __init__(self, hand, name, context):
        self.hand, self.name, self.context = hand, name, context
        self.page = context.new_page()
        self.page.add_init_script(f"({SAID})()")
        self.load()

    def load(self):
        self.page.goto(self.hand.url)
        self.page.wait_for_function("document.body?.hasAttribute('data-lf-presented')")

    def ready(self):
        self.page.bring_to_front()

    def do(self, words, act, wait=500):
        self.ready()
        act()
        self.page.wait_for_timeout(wait)
        self.hand.tell(f"{self.name} {words}")

    def key(self, *keys):
        for k in keys:
            self.page.keyboard.press(k)

    # The moves
    def edit(self):
        def act():
            self.page.locator("#dr").hover()
            self.page.locator('#dr [data-lf-draft-action="edit"]').click(timeout=5000)

        self.do("presses Edit", act)

    def write(self, words):
        def act():
            self.key("ControlOrMeta+a")
            self.page.keyboard.type(words)

        self.do(f"types over everything: {words!r}", act)

    def type(self, words):
        def act():
            self.key("ControlOrMeta+End")
            self.page.keyboard.type(words)

        self.do(f"types on: {words!r}", act)

    def rub(self, n):
        self.do(
            f"presses Backspace {n} times",
            lambda: self.key("ControlOrMeta+End", *["Backspace"] * n),
        )

    def save(self):
        self.do("presses Save (Ctrl+S)", lambda: self.key("ControlOrMeta+s"))

    def escape(self):
        self.do("presses Escape", lambda: self.key("Escape"))

    def undo(self):
        self.do("presses undo (Ctrl+Z)", lambda: self.key("ControlOrMeta+z"))

    def away(self):
        self.do("clicks the heading", lambda: self.page.locator("#h").click())

    def resume(self):
        def act():
            if self.page.evaluate("document.querySelector('#dr leaf-text') !== null"):
                self.page.evaluate("document.activeElement?.blur()")
            self.key("g", "i")

        self.do("presses Resume writing (g i)", act)

    def slow_drafts(self):
        def late(route):
            with suppress(Error):
                self.page.wait_for_timeout(1000)
                route.continue_()

        self.page.route("**/api/drafts*", late)

    def wait(self):
        self.do("waits two seconds", lambda: None, 2000)

    def click(self):
        self.do(
            "clicks in the open editor",
            lambda: self.page.locator("#dr leaf-text").click(),
        )

    def reload(self):
        self.do("loads the page again", self.load)

    def offline(self):
        self.do("goes offline", lambda: self.context.set_offline(True))

    def online(self):
        self.do("comes back online", lambda: self.context.set_offline(False), 2500)

    def look(self):
        return self.page.evaluate("""() => { const e = document.querySelector('#dr leaf-text'); const s = said; window.said = [];
          return { letter: document.querySelector('#dr .lf-draft-body')?.dataset.lfSourceWords, editor: e ? e.value : null, status: document.querySelector('#dr .lf-draft-status:not([hidden])')?.textContent, said: s }; }""")


class Hand:
    def __init__(self, tree, engine):
        import mixed_leaf
        from playwright.sync_api import sync_playwright

        self.root = Path(tempfile.mkdtemp(prefix="hand", dir="/tmp"))
        mixed_leaf.COPIES[:] = [Path(tree).resolve()]
        self.leaf = mixed_leaf.Leaf(self.root / "w")
        ran = self.leaf.run("page", "init", self.leaf.page, "--package", "ui")
        assert ran.code == 0, repr(ran)
        (self.leaf.page / "index.html").write_text(HTML)
        self.leaf.start()
        self.url = self.leaf.url
        self.play = sync_playwright().start()
        self.browser = getattr(self.play, engine).launch()
        self.windows, self.lines = [], []

    def device(self, name):
        w = Window(self, name, self.browser.new_context(reduced_motion="reduce"))
        self.windows.append(w)
        return w

    def tab(self, name, of):
        w = Window(self, name, of.context)
        self.windows.append(w)
        return w

    def drafts(self):
        base = self.url.partition("?")[0]
        got = self.browser.new_context()
        got.request.get(self.url)
        answer = got.request.get(f"{base}api/drafts").json()["drafts"]
        got.close()
        return {
            k: {"text": v.get("text"), **(v.get("payload") or {})}
            for k, v in answer.items()
            if not v.get("settled")
        }

    def saves(self):
        events = self.leaf.events()
        gone = {e["undoes"] for e in events if e["kind"] == "undo"}
        return [
            (e["detail"]["value"], "undone" if e["id"] in gone else "stands")
            for e in events
            if e.get("widget") == "dr"
        ]

    def tell(self, words):
        self.lines.append(f"  - {words}")
        for w in self.windows:
            x = w.look()
            line = f"      {w.name}: letter {x['letter']!r}"
            if x["editor"] is not None:
                line += f", editor open on {x['editor']!r}"
            if x["status"]:
                line += f", status {x['status']!r}"
            if x["said"]:
                line += f", said {x['said']}"
            self.lines.append(line)
        self.lines.append(
            f"      server: draft {json.dumps(self.drafts(), ensure_ascii=False)}; saves {self.saves()}"
        )

    def close(self):
        self.browser.close()
        self.play.stop()
        self.leaf.close()
        shutil.rmtree(self.root, ignore_errors=True)


CASES = {}


def case(f):
    CASES[f.__name__] = f
    return f


@case
def original(h):
    """The fault of history 800812: A types on, offline, as B saves what A had typed and undoes it."""
    a, b = h.device("A"), h.device("B")
    a.edit()
    a.write("Typed on A.")
    b.edit()
    a.offline()
    a.type(" And on.")
    b.save()
    b.undo()
    a.online()
    a.save()


@case
def same_again_one_device(h):
    """One device: save, undo, then Edit and type the undone words again exactly, and Save."""
    a = h.device("A")
    a.edit()
    a.write("Same words.")
    a.save()
    a.undo()
    a.edit()
    a.write("Same words.")
    a.save()


@case
def same_again_reload(h):
    """The same, with a reload before Save."""
    a = h.device("A")
    a.edit()
    a.write("Same words.")
    a.save()
    a.undo()
    a.edit()
    a.write("Same words.")
    a.reload()
    a.click()
    a.save()


@case
def same_in_open_editor(h):
    """A holds the words in its open editor and types nothing more, as B saves and undoes them."""
    a, b = h.device("A"), h.device("B")
    a.edit()
    a.write("Same words.")
    b.edit()
    b.save()
    b.undo()
    a.save()
    a.resume()


@case
def same_in_open_editor_offline(h):
    """The same, with A offline as B saves and undoes."""
    a, b = h.device("A"), h.device("B")
    a.edit()
    a.write("Same words.")
    b.edit()
    a.offline()
    b.save()
    b.undo()
    a.online()
    a.save()
    a.edit()
    a.write("Other words.")
    a.save()


@case
def same_retyped_offline(h):
    """A, offline, types the very words that B saves and undoes meanwhile."""
    a, b = h.device("A"), h.device("B")
    a.offline()
    a.edit()
    a.write("Same words.")
    b.edit()
    b.write("Same words.")
    b.save()
    b.undo()
    a.online()
    a.save()
    a.edit()
    a.write("Other words.")
    a.save()


@case
def typed_after_undo_offline(h):
    """A takes in B's undone words, goes offline, types the same words in Edit, and comes back."""
    a, b = h.device("A"), h.device("B")
    b.edit()
    b.write("Same words.")
    b.save()
    b.undo()
    a.offline()
    a.edit()
    a.write("Same words.")
    a.online()
    a.save()


@case
def shorter_than_undone(h):
    """A, offline, rubs out the end of words that B meanwhile saves and undoes."""
    a, b = h.device("A"), h.device("B")
    a.edit()
    a.write("Keep this. Cut this.")
    b.edit()
    a.offline()
    a.rub(10)
    b.save()
    b.undo()
    a.online()
    a.save()


@case
def two_saves_ago(h):
    """Two saves, each its own words, then two undos, then Resume writing."""
    a = h.device("A")
    a.edit()
    a.write("First words.")
    a.save()
    a.edit()
    a.write("Second words.")
    a.save()
    a.undo()
    a.undo()
    a.resume()
    a.save()


@case
def two_saves_ago_growing(h):
    """Two saves, the second going on from the first, then two undos and Resume writing."""
    a = h.device("A")
    a.edit()
    a.write("First words.")
    a.save()
    a.edit()
    a.type(" Second words.")
    a.save()
    a.undo()
    a.undo()
    a.resume()
    a.save()


@case
def two_saves_ago_other_typing(h):
    """A saves twice; B types on in the letter offline; A undoes both; B comes back and saves."""
    a, b = h.device("A"), h.device("B")
    a.edit()
    a.write("First words.")
    a.save()
    a.edit()
    a.type(" Second words.")
    a.save()
    b.edit()
    b.offline()
    b.type(" From B.")
    a.undo()
    a.undo()
    b.online()
    b.save()


@case
def undo_while_other_offline(h):
    """A has an unsent edit of its own offline as B saves other words and undoes them."""
    a, b = h.device("A"), h.device("B")
    a.offline()
    a.edit()
    a.write("Typed on A.")
    b.edit()
    b.write("Typed on B.")
    b.save()
    b.undo()
    a.online()
    a.save()


@case
def undo_made_offline(h):
    """B saves, goes offline, undoes; A edits on from the save; B comes back; A saves."""
    a, b = h.device("A"), h.device("B")
    b.edit()
    b.write("Typed on B.")
    b.save()
    b.offline()
    b.undo()
    a.edit()
    a.type(" And on A.")
    b.online()
    a.save()


@case
def undo_made_offline_idle_editor(h):
    """B saves, goes offline, undoes; A has the letter open, untouched; B comes back; A types and saves."""
    a, b = h.device("A"), h.device("B")
    b.edit()
    b.write("Typed on B.")
    b.save()
    b.offline()
    b.undo()
    a.edit()
    b.online()
    a.type(" And on A.")
    a.save()
    b.resume()


@case
def redo(h):
    """Save, undo, Resume writing, Save, undo, Resume writing, Save."""
    a = h.device("A")
    a.edit()
    a.write("Some words.")
    a.save()
    a.undo()
    a.resume()
    a.save()
    a.undo()
    a.resume()
    a.save()


@case
def redo_two_devices(h):
    """A saves and undoes; B resumes, saves and undoes; A resumes and saves."""
    a, b = h.device("A"), h.device("B")
    a.edit()
    a.write("Some words.")
    a.save()
    a.undo()
    b.resume()
    b.save()
    b.undo()
    a.resume()
    a.save()


@case
def redo_reload(h):
    """Save, undo, Resume writing, reload, Save, undo, reload, Resume writing, Save."""
    a = h.device("A")
    a.edit()
    a.write("Some words.")
    a.save()
    a.undo()
    a.resume()
    a.reload()
    a.click()
    a.save()
    a.undo()
    a.reload()
    a.resume()
    a.save()


@case
def resumed_then_undone_elsewhere(h):
    """A resumes the undone words and leaves them open; B edits, saves and undoes them; A saves."""
    a, b = h.device("A"), h.device("B")
    a.edit()
    a.write("Some words.")
    a.save()
    a.undo()
    a.resume()
    b.edit()
    b.save()
    b.undo()
    a.save()


@case
def two_tabs(h):
    """Two tabs of one browser: A types; the second tab saves and undoes; A types on and saves."""
    a = h.device("A")
    b = h.tab("A2", a)
    a.edit()
    a.write("Typed in A.")
    b.edit()
    b.save()
    b.undo()
    a.type(" And on.")
    a.save()


@case
def two_tabs_same(h):
    """Two tabs: A types; the second tab saves and undoes; A, still open on the words, saves."""
    a = h.device("A")
    b = h.tab("A2", a)
    a.edit()
    a.write("Typed in A.")
    b.edit()
    b.save()
    b.undo()
    a.save()
    a.resume()
    a.save()


@case
def two_tabs_undo_other(h):
    """Two tabs: A saves; the second tab undoes A's save; A resumes and saves."""
    a = h.device("A")
    b = h.tab("A2", a)
    a.edit()
    a.write("Typed in A.")
    a.save()
    b.undo()
    a.resume()
    a.save()


LONG = "First paragraph.\n\nSecond paragraph."


@case
def two_paragraphs(h):
    """A types in the first paragraph; B saves that and undoes it; A types on in the last and saves."""
    a, b = h.device("A"), h.device("B")
    a.edit()
    a.write(LONG)
    a.save()
    a.edit()
    a.write("First paragraph, by A.\n\nSecond paragraph.")
    b.edit()
    b.save()
    b.undo()
    a.type(" More by A.")
    a.save()
    a.resume()


@case
def two_paragraphs_offline(h):
    """The same, with A offline from B's save to its undo, and typing on meanwhile."""
    a, b = h.device("A"), h.device("B")
    a.edit()
    a.write(LONG)
    a.save()
    a.edit()
    a.write("First paragraph, by A.\n\nSecond paragraph.")
    b.edit()
    a.offline()
    a.type(" More by A.")
    b.save()
    b.undo()
    a.online()
    a.save()
    a.resume()


@case
def two_paragraphs_slow_drafts(h):
    """`two_paragraphs`, where A hears each change to the drafts a second after the log's."""
    a, b = h.device("A"), h.device("B")
    a.edit()
    a.write(LONG)
    a.save()
    a.edit()
    a.write("First paragraph, by A.\n\nSecond paragraph.")
    a.slow_drafts()
    b.edit()
    b.save()
    a.wait()
    b.undo()
    a.wait()
    a.type(" More by A.")
    a.save()
    a.resume()


@case
def two_paragraphs_idle(h):
    """B saves a first paragraph; A opens the letter; B undoes; A types on in the last paragraph and saves."""
    a, b = h.device("A"), h.device("B")
    a.edit()
    a.write(LONG)
    a.save()
    b.edit()
    b.write("First paragraph, by B.\n\nSecond paragraph.")
    b.save()
    a.edit()
    b.undo()
    a.type(" More by A.")
    a.save()
    b.resume()
    a.resume()


@case
def same_click_away(h):
    """`same_in_open_editor`, but A clicks away in place of pressing Save."""
    a, b = h.device("A"), h.device("B")
    a.edit()
    a.write("Same words.")
    b.edit()
    b.save()
    b.undo()
    a.away()
    a.edit()


@case
def same_then_reload(h):
    """`same_in_open_editor`, but A loads the page again in place of pressing Save."""
    a, b = h.device("A"), h.device("B")
    a.edit()
    a.write("Same words.")
    b.edit()
    b.save()
    b.undo()
    a.reload()
    a.edit()
    a.escape()
    a.resume()


@case
def part_of_undone_offline(h):
    """A, offline, only cuts the last sentence, as B adds one, saves and undoes."""
    a, b = h.device("A"), h.device("B")
    a.edit()
    a.write("One. Two.")
    a.save()
    a.offline()
    a.edit()
    a.rub(5)
    b.edit()
    b.type(" Three.")
    b.save()
    b.undo()
    a.online()
    a.save()


@case
def undone_over_other_device(h):
    """A's words, saved and undone by B, stand nowhere on A; A opens Edit and types other words."""
    a, b = h.device("A"), h.device("B")
    a.edit()
    a.write("Typed on A.")
    b.edit()
    b.save()
    b.undo()
    a.save()
    a.edit()
    a.write("Other words.")
    a.save()
    a.resume()
    b.resume()


@case
def two_paragraphs_paced(h):
    """`two_paragraphs` at a person's pace: two seconds between B's save, its undo and A's typing."""
    a, b = h.device("A"), h.device("B")
    a.edit()
    a.write(LONG)
    a.save()
    a.edit()
    a.write("First paragraph, by A.\n\nSecond paragraph.")
    b.edit()
    b.save()
    a.wait()
    b.undo()
    a.wait()
    a.type(" More by A.")
    a.save()


@case
def two_saves_two_devices(h):
    """A saves, B saves over it, then A presses undo twice, and each resumes."""
    a, b = h.device("A"), h.device("B")
    a.edit()
    a.write("Saved on A.")
    a.save()
    b.edit()
    b.write("Saved on B.")
    b.save()
    a.wait()
    a.undo()
    a.undo()
    a.resume()
    a.escape()
    b.resume()


@case
def undone_elsewhere_then_typed(h):
    """B saves; A undoes B's save; B presses Edit, types other words and saves."""
    a, b = h.device("A"), h.device("B")
    b.edit()
    b.write("Saved on B.")
    b.save()
    a.wait()
    a.undo()
    b.wait()
    b.edit()
    b.write("Other words.")
    b.save()
    b.resume()
    a.resume()


@case
def two_undos_in_a_row(h):
    """B saves twice; A undoes the second save and B the first, before B has heard of the words
    A's undo gave back; B resumes and saves."""
    a, b = h.device("A"), h.device("B")
    b.edit()
    b.write(LONG + " One.")
    b.save()
    b.edit()
    b.type(" Two.")
    b.save()
    a.wait()
    b.slow_drafts()
    a.undo()
    b.undo()
    b.wait()
    b.resume()
    b.save()


@case
def two_undos_then_reload(h):
    """The same two undos, and then nobody asks for the words: A loads the page again and
    clicks the heading."""
    a, b = h.device("A"), h.device("B")
    b.edit()
    b.write(LONG + " One.")
    b.save()
    b.edit()
    b.type(" Two.")
    b.save()
    a.wait()
    b.slow_drafts()
    a.undo()
    b.undo()
    b.wait()
    a.reload()
    a.away()


def play(task):
    tree, engine, name = task
    h = Hand(tree, engine)
    try:
        try:
            CASES[name](h)
        except Exception as error:
            h.lines.append("  ! " + str(error).split("\n")[0])
    finally:
        h.close()
    return f"## {name} ({engine})\n{CASES[name].__doc__}\n" + "\n".join(h.lines)


if __name__ == "__main__":
    args = sys.argv[1:]
    engine = "chromium"
    if "--engine" in args:
        n = args.index("--engine")
        engine = args[n + 1]
        del args[n : n + 2]
    tree, names = args[0], args[1:] or list(CASES)
    with multiprocessing.get_context("spawn").Pool(
        int(os.environ.get("JOBS", "2"))
    ) as pool:
        for said in pool.imap(play, [(tree, engine, n) for n in names]):
            print(said, "\n", flush=True)
