"""Hear a person's keys on two builds of Leaf, the same keys on each, and print what NVDA
said. `leafpage.py` keeps the pages, in WSL on this machine.

    check.py MAIN MINE ROUNDS [NAME…]

MAIN and MINE are commits, and a name `+TRIAL` adds a build of MINE with that trial
(`leafpage.py`). Each check starts on a page of its own. Nothing here judges:
the log holds the words, and `=== NAME BUILD ROUND` starts each check.
"""

import base64
import json
import re
import socket
import subprocess
import sys
import time
from collections.abc import Callable
from multiprocessing.connection import Client

WSL = ["wsl", "-d", "leaf", "-u", "root", "--exec"]
HERE = "/listen/leafpage.py"


def linux(*command: str) -> str:
    done = subprocess.run(
        [*WSL, *command], capture_output=True, encoding="utf-8", check=False
    )
    if done.returncode:
        raise RuntimeError(clean(f"{done.stdout}{done.stderr}"))
    return done.stdout


def clean(text: str) -> str:
    """The text without a page's address, whose key lets anyone in who can reach it."""
    # NVDA may say the address in pieces, so any port or key with a path is enough.
    return re.sub(r"\S*(:\d{4,5}/|[0-9a-f]{16}|[?&]t=)\S*", "ADDRESS", text)


def desk(*command: str) -> str | tuple[bytes, str]:
    with Client(("127.0.0.1", 7001)) as machine:
        machine.send(command)
        answer = machine.recv()
    if isinstance(answer, Exception):
        raise answer
    return answer


class Person:
    def __init__(self, build: str, name: str) -> None:
        self.build = build
        self.focus_mode = False
        made = json.loads(linux("python3", HERE, "new", build, name))
        self.page = made["page"]
        # Windows reaches a new port in Linux a moment after the page is up.
        address = made["url"].split("/")[2].split(":")
        while True:
            try:
                socket.create_connection((address[0], int(address[1])), 2).close()
                break
            except OSError:
                time.sleep(0.2)
        desk("open", made["url"])
        self.press("Ctrl", note="stops the page being read out")
        self.press("Ctrl+Home")

    def hear(self, how: str, *what: str, note: str = "") -> str:
        began = time.monotonic()
        said = str(desk("hear", how, *what))
        took = time.monotonic() - began
        lines = [
            clean(line[9:].strip())
            for line in said.splitlines()
            if not line.startswith("keys so far")
        ]
        for line in lines:
            if line in ("Focus mode", "Browse mode"):
                self.focus_mode = line == "Focus mode"
        shown = f"{how} {' '.join(what)}" + (f"  [{note}]" if note else "")
        print(
            f"{shown}  ({took:.0f} s)\n" + "".join(f"      {line}\n" for line in lines),
            end="",
        )
        sys.stdout.flush()
        return "\n".join(lines)

    def press(self, *keys: str, note: str = "") -> str:
        return self.hear("press", *keys, note=note)

    def type(self, words: str) -> str:
        return self.hear("type", words)

    def wait(self, seconds: float = 1) -> str:
        return self.hear("wait", str(seconds))

    def leaf(self, *arguments: str) -> dict:
        packed = json.dumps([self.build, *arguments]).encode()
        made = linux("python3", HERE, "leaf", base64.b64encode(packed).decode())
        return json.loads(made)

    def events(self) -> list[dict]:
        log = linux("cat", f"{self.page}/events.jsonl")
        return [json.loads(line) for line in log.splitlines()]

    def to(self, words: str, key: str = "Down", most: int = 25) -> None:
        for _ in range(most):
            if words in self.press(key):
                return
        self.look()
        raise LookupError(f"never reached {words!r}")

    def select(self, words: str, line: str) -> None:
        """Select the line's first words natively, as Chrome itself holds them."""
        self.to(line)
        self.press("NVDA+Shift+F10")
        self.press(*["Ctrl+Shift+Right"] * len(words.split()))
        self.wait()

    def passed(self, *keys: str) -> str:
        """Give each key to the page rather than to NVDA."""
        return self.press(*(k for key in keys for k in ("NVDA+F2", key)))

    def browse(self) -> None:
        if self.focus_mode:
            self.press("NVDA+Space", note="the script's, to go on")

    def after_close(self) -> None:
        self.press("Down")
        self.press("h")
        self.press("Up")

    def look(self) -> None:
        _, tree = desk("look")
        print("  -- the window in front:")
        print("".join(f"  | {clean(line)}\n" for line in str(tree).splitlines()[:260]))


HALL, FOOD = "The hall is booked for the third.", "The caterer wants a number"
Check = Callable[[Person], None]
CHECKS: dict[str, Check] = {}


def check(work: Check) -> Check:
    CHECKS[work.__name__.replace("_", "-")] = work
    return work


def comment(p: Person) -> None:
    p.select("The hall is booked", HALL)
    p.passed("c")
    p.wait(0)
    p.type("How many chairs?")


@check
def a_sent(p: Person) -> None:
    """A, F (the comment box) and C (straight after, reloaded, resolved)."""
    comment(p)
    p.press("Enter")
    p.press("Escape")
    p.after_close()
    p.browse()
    p.press("Ctrl+Home")
    p.to("The hall is booked")
    p.press("NVDA+Up", note="C: the line alone")
    p.press("F5")
    p.press("Ctrl")
    p.press("Ctrl+Home")
    p.to("The hall is booked")
    p.press("NVDA+Up", note="C: the line alone, reloaded")
    thread = next(e["id"] for e in p.events() if e["kind"] == "comment")
    p.leaf("thread", "resolve", p.page, thread)
    p.wait()
    p.press("Up")
    p.press("Down", note="C: the line, resolved")
    p.press("NVDA+Up")
    p.press("F5")
    p.press("Ctrl")
    p.press("Ctrl+Home")
    p.to("The hall is booked")
    p.press("NVDA+Up", note="C: resolved and reloaded")


@check
def a_unsent(p: Person) -> None:
    comment(p)
    p.press("Escape")
    p.press("Escape")
    p.after_close()


@check
def a_button(p: Person) -> None:
    comment(p)
    p.press("Tab")
    p.press("Ctrl")
    p.press("Shift+Tab")
    p.press("Enter")
    p.press("Escape")
    p.after_close()


@check
def a_reply(p: Person) -> None:
    """A from the thread's card, and F (the reply box)."""
    comment(p)
    p.press("Enter")
    for _ in range(9):
        if "Reply" in p.press("Tab"):
            break
    p.type("Eighty or so.")
    p.press("Enter")
    p.press("Escape")
    p.after_close()


@check
def a_search(p: Person) -> None:
    p.passed("/")
    p.type("caterer")
    p.press("Enter")
    p.after_close()


@check
def d(p: Person) -> None:
    p.press("x")
    p.press("x")
    p.press("Space")
    p.wait()
    p.browse()
    p.press("Ctrl+Home")
    p.to("The band plays")
    for _ in range(9):
        p.press("Down")
    p.to("The letter", "h")
    p.press("Down")
    p.to("Edit", "b")
    p.press("Enter")
    p.press("Ctrl+End")
    p.type(" Bring a dish.")
    p.press("Ctrl+Enter")
    p.press("Escape")
    p.browse()
    p.press("Ctrl+Home")
    p.to("The letter", "h")
    for _ in range(5):
        p.press("Down")


@check
def f_page(p: Person) -> None:
    p.press("NVDA+F2", "g", "NVDA+F2", "Shift+c")
    p.type("Who has the key?")
    p.press("Enter")
    p.press("Escape")
    p.after_close()


def hear_message(p: Person, words: str) -> None:
    p.press("NVDA+Down", note="reads on from here")
    p.leaf("thread", "create", p.page, "--title", "Supper", "--text", words)
    p.wait()
    p.wait(3)


@check
def g(p: Person) -> None:
    hear_message(p, "I changed the route.")
    p.press("Ctrl+Home")
    hear_message(
        p,
        "The caterer rang back this morning and can do eighty plates, as long as we"
        " say by Friday which of the two menus we would like and whether anyone needs"
        " theirs without nuts. I said we would. The band is fine too.",
    )
    p.press("Ctrl+Home")
    hear_message(p, "- Book the hall\n- Ring the caterer\n- Tell the band")
    p.press("Ctrl", note="nothing is being read now")
    p.leaf("thread", "create", p.page, "--title", "Menu", "--text", "I chose the soup.")
    p.wait(2)


@check
def h(p: Person) -> None:
    p.leaf(
        "thread",
        "create",
        p.page,
        "--quote",
        "The band plays at nine.",
        "--title",
        "The band",
        "--text",
        "They asked for ten.",
    )
    p.press("t", note="the table")
    for _ in range(10):
        p.press("Down")
    p.press("Ctrl+Home")
    p.press("t")
    p.press("Ctrl+Alt+Down", "Ctrl+Alt+Right")
    for _ in range(3):
        p.press("Ctrl+Alt+Right")
    p.press("Ctrl+Home")
    p.press("NVDA+Space", note="focus mode")
    for _ in range(10):
        if "Keep" in p.press("Tab"):
            break
    p.press("Tab")
    p.press("NVDA+Space", note="browse mode")
    p.press("Ctrl+Home")
    p.passed("o")
    p.wait()
    p.browse()
    for _ in range(3):
        p.press("NVDA+Up")
        p.press("Down")


@check
def b_letter(p: Person) -> None:
    """B, going to the button by NVDA's own key for a button."""
    p.select("It holds eighty people", "It holds eighty people")
    p.to("Comment", "b")
    p.press("Enter")
    p.wait()


@check
def b_tab(p: Person) -> None:
    """B, going to the button by Tab in browse mode."""
    p.select("It holds eighty people", "It holds eighty people")
    for _ in range(6):
        if "Comment" in p.press("Tab"):
            break
    p.press("Enter")
    p.wait()


@check
def b_object(p: Person) -> None:
    """B, by NVDA's object navigation, which leaves the selection and focus alone."""
    p.to("The piano", "h")
    p.select("The piano is out", "The piano is out")
    for _ in range(3):
        if "Comment" in p.press("NVDA+numpad6"):
            break
    p.press("NVDA+numpadEnter")
    p.wait()


@check
def b_near_browse(p: Person) -> None:
    p.to("The piano", "h")
    p.select("The piano is out", "The piano is out")
    p.press("Tab")
    p.press("Enter")
    p.wait()


@check
def box_untouched(p: Person) -> None:
    p.select("The hall is booked", HALL)
    for _ in range(9):
        p.press("Down")
    for _ in range(3):
        p.press("Up")
    p.press("Ctrl+Home")
    for _ in range(5):
        p.press("Down")
    p.press("Ctrl+End")
    for _ in range(8):
        p.press("Up")


@check
def box_read(p: Person) -> None:
    """The box typed in, then left by NVDA+Space to read on."""
    comment(p)
    p.press("NVDA+Space")
    for _ in range(7):
        p.press("Down")
    for _ in range(7):
        p.press("Up")
    p.press("Ctrl+Home")
    p.press("h")
    p.press("NVDA+Ctrl+Space", note="out of what holds this")
    p.press("Down")


@check
def box_say_all(p: Person) -> None:
    """The box open and untouched while NVDA reads the page out."""
    p.select("The hall is booked", HALL)
    p.press("NVDA+Down")
    for _ in range(4):
        p.wait(8)


@check
def box_return(p: Person) -> None:
    """Out of a box with words in it to read the page, and back to write on."""
    comment(p)
    p.press("NVDA+Space")
    p.press("NVDA+Ctrl+Space")
    p.press("Down")
    p.press("Up")
    p.passed("c")
    p.type(" And tables?")
    p.press("NVDA+Up")
    p.press("Enter")


@check
def search_read(p: Person) -> None:
    """Reading on from the search, without Enter."""
    p.passed("/")
    p.type("caterer")
    p.press("NVDA+Space")
    for _ in range(4):
        p.press("Down")
    p.press("Ctrl+Home")
    p.press("h")


def rows(p: Person) -> None:
    """Two new threads, one with a question in it, and a resolved one."""
    for title, quote, words, *more in (
        ("The band", "The band plays at nine.", "They asked for ten."),
        ("The doors", "The doors open at seven.", "At six?", "--question"),
        ("The caterer", "The caterer wants a number", "They rang back."),
    ):
        made = p.leaf(
            *("thread", "create", p.page, "--quote", quote),
            *("--title", title, "--text", words, *more),
        )
    p.leaf("thread", "resolve", p.page, made["id"])
    p.wait()


def seek(p: Person, pattern: str, key: str, most: int = 70) -> None:
    for _ in range(most):
        if re.search(pattern, p.press(key)):
            return
    p.look()
    raise LookupError(f"never reached {pattern!r}")


def through(p: Person, head: str) -> None:
    """Down from the list's heading to what follows the list, in browse mode."""
    p.browse()
    seek(p, rf"heading.*  {head}\b", "Up")
    print("--- down through the list")
    for stops in range(1, 80):
        if "Show  grouping" in p.press("Down"):
            print(f"--- {stops - 1} stops")
            return
    raise LookupError("the list never ended")


@check
def rows_threads(p: Person) -> None:
    rows(p)
    p.passed("o")
    p.wait()
    p.browse()
    p.to("Resolved")
    p.press("Enter", note="unfolds Resolved")
    p.wait()
    through(p, "Threads")
    seek(p, r"heading.*  Threads\b", "Up")
    print("--- tab")
    for _ in range(6):
        if "Menu" in p.press("Tab"):
            break
    p.browse()
    seek(p, "The doors", "Up")
    p.press("NVDA+Space", note="focus mode")
    p.press("NVDA+Tab", note="the row in focus")
    for _ in range(4):
        p.press("Down")


@check
def rows_questions(p: Person) -> None:
    rows(p)
    p.press("x")
    p.press("Space", note="answers the first question")
    p.wait()
    p.browse()
    p.passed("g", "Shift+q")
    p.wait()
    p.browse()
    p.to("Done", most=60)
    p.press("Enter", note="unfolds Done")
    p.wait()
    through(p, "Questions")
    seek(p, "Answered", "Up")
    p.press("Shift+Tab")
    p.press("Tab")


@check
def rows_menu(p: Person) -> None:
    rows(p)
    p.passed("o")
    p.wait()
    p.browse()
    p.to("Menu", "b")
    p.press("Enter")
    p.wait()
    through(p, "Menu")
    print("--- tab")
    for _ in range(8):
        if "Search menu" in p.press("Tab"):
            break
    for _ in range(10):
        p.press("Down")
    print("--- the list once Versions is the item chosen")
    p.browse()
    p.press("NVDA+Up")
    through(p, "Menu")


@check
def rows_tasks(p: Person) -> None:
    rows(p)
    p.leaf("task", "create", p.page, "page", "--title", "Ring the band")
    done = p.leaf("task", "create", p.page, "page", "--title", "Book the piano")
    p.leaf("task", "status", p.page, done["id"], "done", "--text", "It is booked.")
    p.wait()
    p.passed("g", "Shift+a")
    p.wait()
    through(p, "Tasks")


@check
def rows_search(p: Person) -> None:
    """Threads' rows while its search holds words, which are then a listbox's options."""
    rows(p)
    p.passed("o")
    p.wait()
    p.browse()
    p.to("Find a thread", "b")
    p.press("Enter")
    p.wait()
    for words, matches in (("the", 3), ("band", 1)):
        p.press("Ctrl+a")
        p.type(words)
        p.wait()
        print(f"--- arrows through what {words!r} finds")
        for _ in range(matches):
            p.press("Down")
        through(p, "Threads")
        p.to("Search threads", most=30)
        p.press("Enter", note="back in the search")


@check
def twice(p: Person) -> None:
    """Two comments and then a reply, whose announcements are the same words."""
    comment(p)
    p.press("Enter")
    p.press("Escape")
    p.browse()
    p.select("The caterer wants", FOOD)
    p.passed("c")
    p.wait(0)
    p.type("Say eighty.")
    p.press("Enter")
    for _ in range(9):
        if "Reply" in p.press("Tab"):
            break
    p.type("Or ninety.")
    p.press("Enter")


def main() -> None:
    mainline, mine, rounds, *asked = sys.argv[1:]
    names = [name for name in asked if name[0] != "+"]
    trials = [name[1:] for name in asked if name[0] == "+"]
    trying = [f"{trial}={mine}+{trial}" for trial in trials]
    with subprocess.Popen([*WSL, "sleep", "infinity"]) as awake:
        print(
            linux("python3", HERE, "setup", f"main={mainline}", f"mine={mine}", *trying)
        )
        for turn in range(1, int(rounds) + 1):
            for name in names or CHECKS:
                for build in ("main", "mine", *trials):
                    print(f"\n=== {name} {build} {turn}", flush=True)
                    began = time.monotonic()
                    try:
                        person = Person(build, f"{name}-{turn}")
                        CHECKS[name](person)
                    except (LookupError, RuntimeError, OSError) as error:
                        print(f"!!! {clean(str(error))}")
                    finally:
                        # A tab left open would go on saying its own news.
                        desk("hear", "press", "Ctrl+w")
                    print(f"({time.monotonic() - began:.0f} s)", flush=True)
        awake.kill()


if __name__ == "__main__":
    main()
