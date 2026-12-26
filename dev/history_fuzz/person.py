"""What a person does in a tab they keep open: write a letter, answer in their own
words, press Done, take things back, and close the tab with something unsent.

Each step says beforehand what the act should send, from the page's reading and what the
person typed, and holds the log to it. Every word typed carries a number of its own, so
each is found again: in the log, in a box, or named as not sent."""

import json
import os
import re
import select
import signal
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

from page_model import merges, paragraphs
from races import KNOWN
from rules import Fault, hold, note

HERE = Path(__file__).parent
LETTER = "widget:edit:dr"
KEPT = "a-tab-keeps-what-is-typed"
SENT = "a-tab-sends-what-the-person-did"
MERGED = "a-save-holds-their-changes-and-the-pages"
UNDONE = "undo-takes-back-the-newest-act"


def field(group):
    return f"widget:choose:{group}"


def ahead(*texts):
    return "\n\n".join(t for t in texts if t)


class Person:
    # The driver's own, which these steps use.
    page: Any
    layer: Any
    ensure: Any
    check_marks: Any
    explain: Any
    run: Any
    serve: Any
    step_answer: Any
    step_comment: Any
    step_done: Any
    step_draft: Any
    step_kill_server: Any
    step_pick: Any
    step_save: Any
    step_undo: Any
    step_words: Any
    w: Any
    # And what it keeps.
    count: int
    events: list[dict]
    kills: int
    live: list
    sent: list[dict]
    setup: dict
    up: bool

    def __init__(self):
        self.browser: Any = None
        self.browser_url = None
        # What each box holds unsent, by the draft it is kept as.
        self.typed: dict[str, dict] = {}
        # The letter being written: the words it began from (`over`), whether its editor
        # stands open, whether the person typed in it since an undo gave it back, and
        # whether they did on this visit (`wrote`).
        self.letter: Any = None
        self.discards: list[dict] = []
        self.undone_letters: set[str] = set()
        self.already: Any = None
        self.noted: list[Fault] = []
        # The window's size.
        self.size = (1900, 2400)

    # The tab

    def ask_tab(self, **asked):
        self.ensure()
        if self.browser is None:
            self.browser = subprocess.Popen(
                [sys.executable, str(HERE / "tab.py")],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                text=True,
                start_new_session=True,
                env=self.tab_environment(),
            )
        if self.browser_url != self.w.url:
            self.browser_url = self.w.url
            self.tell_tab(do="open", url=self.w.url)
            self.opened_anew()
        return self.tell_tab(**asked)

    def tab_environment(self):
        wide, high = self.size
        return {
            **os.environ,
            "HISTORY_FUZZ_BROWSER": self.setup.get("browser", "chromium"),
            "HISTORY_FUZZ_WINDOW": f"{wide}x{high}",
        }

    def tell_tab(self, **asked):
        self.browser.stdin.write(json.dumps(asked) + "\n")
        self.browser.stdin.flush()
        ready, _, _ = select.select([self.browser.stdout], [], [], 200)
        said = json.loads(self.browser.stdout.readline()) if ready else {"ok": False}
        if trace := os.environ.get("HISTORY_FUZZ_TRACE"):
            at = said.get("hand") or {}
            keep = "surface active field menu card window scrolled threads clear".split()
            with open(trace, "a") as f:
                print(
                    {k: str(v)[:200] for k, v in asked.items()},
                    said.get("revision"),
                    json.dumps({**{k: at.get(k) for k in keep}, "chip": said.get("chip")}),
                    (at.get("text") or "")[-30:].encode(),
                    file=f,
                )
        hold(said["ok"], "a-tab-answers", [asked, said])
        hold(not said["faults"], "a-tab-reports-no-fault", [asked, said["faults"]])
        return said

    def opened_anew(self):
        """A page opened again opens the letter only where the person typed in it."""
        self.discards = []
        if self.letter:
            self.letter |= {"open": bool(self.letter["typed"]), "wrote": False}
            if LETTER not in self.typed:
                self.letter = None

    def close_tab(self):
        if self.browser:
            self.browser.stdin.close()
            try:
                self.browser.wait(20)
            except subprocess.TimeoutExpired:
                os.killpg(self.browser.pid, signal.SIGKILL)
                self.browser.wait()
            self.browser = None

    def read_tab(self):
        """What the tab shows, once it has the live version or a box holds that off. The
        version comes in a moment after the person leaves the box."""
        until = time.monotonic() + 20
        while True:
            said = self.ask_tab(do="read")
            if (
                said["revision"] == len(self.live)
                or said["writing"]
                or time.monotonic() > until
            ):
                return said
            time.sleep(0.2)

    def look(self, p):
        """The page as the tab shows it once it has caught up."""
        self.layer()
        if not self.live:
            self.step_save(p)
            self.layer()
        said = self.read_tab()
        self.explain((), activates=True)
        if said["revision"] != len(self.live) and said["writing"]:
            # A version waited for the box they were writing in, until they leave it.
            self.ask_tab(do="act", ops=[["key", "Tab"]], posts=0)
            said = self.read_tab()
        hold(said["revision"] == len(self.live), "a-tab-shows-the-live-version", said)
        return self.page()

    def do(self, ops, wants):
        """The person's acts in the tab, and the events they send: one for each of
        `wants`, which holds it to what it should say."""
        said = self.ask_tab(do="act", ops=ops, posts=len(wants))
        found = self.take_from_tab()
        back = [e for e in found if e.get("verb") == "edit"]
        if self.already and back and len(found) == len(wants) + 1:
            note(self.noted, False, MERGED, [back, self.already])
            found.remove(back[0])
        self.already = None
        hold(len(found) == len(wants), SENT, [ops, found, len(wants)])
        for event, want in zip(found, wants, strict=True):
            want(event)
        return said

    def take_from_tab(self, before=None):
        """The acts the tab sent, which it names itself, as the log holds them: those
        not read yet, or those past the first `before`."""
        before = len(self.events) if before is None else before
        self.explain(("action", "undo", "comment", "reply"))
        found = [
            e
            for e in self.events[before:]
            if e["author"] == "user" and e["kind"] not in ("read", "seen")
        ]
        for e in found:
            said = "kind attempt revision widget verb detail answered undoes text"
            command = {k: e[k] for k in said.split() if k in e}
            self.sent.append({"command": command, "id": e["id"]})
        return found

    # The letter

    def unchanged(self, letter, kept, stands):
        """Whether the page already says what the person wrote."""
        text = kept["text"]
        return text == letter["over"] or (
            paragraphs(text) is not None
            and merges(letter["over"], text, stands, stands)
        )

    def saves_letter(self, page, how="press"):
        """What leaving the letter's open editor sends: nothing, or the save. Words the
        person didn't type on this visit go only as they save them."""
        if not self.letter or not self.letter["open"]:
            return []
        if LETTER in self.typed and not self.letter["wrote"] and how != "Control+s":
            stands = page.standing.draft()
            kept = self.typed[LETTER]["text"] != stands
            if how == "Escape" or not (kept and self.letter["typed"]):
                self.letter["open"] = False
            return []
        letter, self.letter = self.letter, None
        kept = self.typed.pop(LETTER, None)
        stands = page.standing.draft()
        if kept is None or kept["text"] == stands:
            return []
        if self.unchanged(letter, kept, stands):
            # What the page's own rewrite already did, unless the save undoes it.
            self.already = letter, kept, stands
            return []

        def saved(e):
            hold(
                e["kind"] == "action"
                and (e["widget"], e["verb"], e["answered"]) == ("dr", "edit", True),
                SENT,
                e,
            )
            got = e["detail"]["value"]
            mine = set(kept["text"].split()) - set(letter["over"].split())
            lost = [w for w in mine if w[0] == "w" and w not in got]
            hold(not lost, "a-save-keeps-every-word", [lost, e, letter, kept, stands])
            merged = merges(letter["over"], kept["text"], stands, got)
            if KNOWN and not merged and set(stands.split()) - set(letter["over"].split()) <= set(got.split()):
                self.really["known: the agent's words saved in another paragraph"] += 1
                merged = True
            note(
                self.noted,
                merged,
                MERGED,
                [e, letter, kept, stands],
            )

        return [saved]

    def step_tab_letter(self, p):
        """The person changes the letter, and saves it, leaves it open or discards it."""
        if not self.setup.get("tab"):
            return self.step_draft(p)
        page = self.look(p)
        stands = page.standing.draft()
        if not (self.letter and self.letter["open"]):
            kept = self.typed.get(LETTER)
            if kept and kept["text"] == stands:
                kept, self.letter = None, None
                del self.typed[LETTER]
            said = self.do([["tool", "edit"]], [])
            want = kept["text"] if kept else stands
            hold(said["editor"] == want, KEPT, [said, want])
            was = self.letter if kept else None
            self.letter = {
                "over": was["over"] if was else stands,
                "typed": bool(was and was["typed"]),
                "wrote": bool(was and was["wrote"]),
                "open": True,
            }
        for _ in range(p.below(3)):
            self.write_letter(p)
        ending = p.below(100)
        if ending < 45:
            return
        if ending < 88:
            how = p.of([["key", "Escape"], ["key", "Control+s"], ["click", "h1"]])
            self.do(
                [["caret", "#dr leaf-text", None, None], how],
                self.saves_letter(page, how[1]),
            )
            return
        letter, kept = self.letter, self.typed.pop(LETTER, None)
        self.letter = None
        self.do([["tool", "cancel"]], [])
        if kept is None:
            return
        if kept["text"] != stands and not self.unchanged(letter, kept, stands):
            self.discards.append(
                {"text": kept["text"], "seq": len(self.events), **letter}
            )

    def write_letter(self, p):
        """One change to the open letter."""
        kept = self.typed.get(LETTER)
        text = kept["text"] if kept else self.letter["over"]
        self.count += 1
        parts, kind = [x for x in text.split("\n\n") if x], p.below(8)
        at = p.below(len(parts))
        start = text.index(parts[at])
        end = start + len(parts[at])
        if kind == 0:
            put = f"\n\nu{self.count}: Added w{self.count}."
            ops = [["caret", "#dr leaf-text", end, end], ["type", put]]
            text = text[:end] + put + text[end:]
        elif kind == 1 and len(parts) > 1:
            if at:
                start -= 2
            else:
                end += 2
            ops = [["caret", "#dr leaf-text", start, end], ["key", "Delete"]]
            text = text[:start] + text[end:]
        else:
            put = f" Then w{self.count}."
            ops = [["caret", "#dr leaf-text", end, end], ["type", put]]
            text = text[:end] + put + text[end:]
        said = self.do(ops, [])
        hold(said["editor"] == text, KEPT, [said, text])
        self.typed[LETTER] = {"attempt": None, "text": text}
        self.letter |= {"typed": True, "wrote": True}

    # A question

    def chooses(self, group, value, words, answered):
        """The pick or answer in words the tab should send."""

        def chose(e):
            want = {"value": value, **({"words": words} if words else {})}
            got = {**e.get("detail", {}), "value": sorted(e["detail"]["value"])}
            hold(
                (e["kind"], e["widget"], e["verb"]) == ("action", group, "choose")
                and got == {**want, "value": sorted(value)}
                and e["answered"] == answered,
                SENT,
                [e, want, answered],
            )

        return chose

    def answers(self, e):
        hold((e["widget"], e["verb"]) == ("optm", "answer"), SENT, e)

    def step_press(self, p):
        """A press on an option in an open tab."""
        if not self.setup.get("tab"):
            return self.step_pick(p)
        page = self.look(p)
        group = p.of(self.live[-1].options)
        option = p.of(self.live[-1].options[group])
        press = ["click", f"#{option}", 20, 12]
        self.do([press], [*self.saves_letter(page), self.pressed(page, group, option)])

    def pressed(self, page, group, option):
        """What a press on `option` sends."""
        held = page.standing.value(group, group, "choose") or []
        words, asking = page.standing.words(group), not page.standing.said.get(group)
        if group == "optm":
            want = [v for v in held if v != option]
            want += [] if option in held else [option]
            answered = page.standing.answered_after("optm", pick=(want, words))
            return self.chooses(group, want, words, answered)
        if words:
            self.give_back(group, *words)
        # A press on the pick answers a question asked again rather than dropping it.
        want = [] if option in held and not asking else [option]
        return self.chooses(group, want, [], bool(want))

    def give_back(self, group, *words):
        held = self.typed.get(field(group), {}).get("text")
        # A pick that never landed had put the same words there already.
        back = ahead(*words)
        text = held if held and f"{held}\n\n".startswith(f"{back}\n\n") else ahead(*words, held)
        self.typed[field(group)] = {"attempt": None, "text": text}

    def step_tab_words(self, p):
        """The person types an answer of their own, and sends it or leaves it."""
        if not self.setup.get("tab"):
            return self.step_words(p)
        page, group = self.look(p), p.of(["opt", "optm"])
        box = f"#{group} .lf-options-write leaf-text"
        self.count += 1
        held = self.typed.get(field(group), {}).get("text", "")
        put = f"{' ' if held else ''}Own w{self.count}"
        text = held + put
        saves = self.saves_letter(page)
        said = self.do(
            [["click", box], ["caret", box, None, None], ["type", put]], saves
        )
        hold(said["fields"][group] == text, KEPT, [said, text])
        self.typed[field(group)] = {"attempt": None, "text": text}
        ending = p.below(100)
        if ending < 35:
            return
        page = self.look(p)
        if ending < 50 and group == "optm":
            return self.press_done(page)
        self.do(
            [["caret", box, None, None], ["key", "Enter"]], [self.worded(page, group)]
        )
        if ending > 85:
            # Undo from the emptied box takes the answer back.
            newest = [e["id"] for e in self.events if e["author"] == "user"][-1]
            self.do([["key", "Control+z"]], [self.undoes(newest)])
            self.typed[field(group)] = {"attempt": None, "text": text}

    def worded(self, page, group):
        """What sending the words in the question's box sends."""
        text = self.typed.pop(field(group))["text"].strip()
        if group == "opt":
            return self.chooses(group, [], [text], True)
        held = page.standing.value(group, group, "choose") or []
        said = [w for w in page.standing.words(group) if w != text]
        answered = page.standing.answered_after(group, pick=(held, [*said, text]))
        return self.chooses(group, held, [*said, text], answered)

    def step_tab_own(self, p):
        """A press on the mark of an answer in words, which takes it back to its box."""
        if not self.setup.get("tab"):
            return self.step_words(p)
        page = self.look(p)
        groups = [g for g in ("opt", "optm") if page.standing.words(g)]
        if not groups:
            return self.step_tab_words(p)
        group = p.of(groups)
        said = page.standing.words(group)
        at = p.below(len(said))
        held = page.standing.value(group, group, "choose") or []
        ops = [["click", f"#{group} > lf-option[data-lf-gen] >> nth={at} >> .lf-pick"]]
        saves = self.saves_letter(page)
        if group == "opt" and not page.standing.said.get(group):
            return self.do(ops, [*saves, self.chooses(group, held, said, True)])
        rest = [w for w in said if w != said[at]]
        answered = (
            page.standing.answered_after(group, pick=(held, rest))
            if group == "optm"
            else bool(held or rest)
        )
        self.do(ops, [*saves, self.chooses(group, held, rest, answered)])
        self.give_back(group, said[at])

    def step_tab_done(self, p):
        """A press on Done, which sends what the box holds too, or takes Done back."""
        if not self.setup.get("tab"):
            return self.step_done(p)
        self.press_done(self.look(p))

    def press_done(self, page):
        done = page.standing.at.get(("optm", "optm", "answer"))
        wants = self.saves_letter(page)
        if page.standing.done_stands():
            wants.append(self.undoes(done[-1]["id"]))
        else:
            if self.typed.get(field("optm"), {}).get("text", "").strip():
                wants.append(self.worded(page, "optm"))
            wants.append(self.answers)
        self.do([["click", "#optm .lf-done"]], wants)

    # Taking things back

    def undoes(self, target):
        return lambda e: hold(e.get("undoes") == target, UNDONE, [e, target])

    def step_press_undo(self, p):
        """The undo key in an open tab takes back the user's newest act."""
        if not self.setup.get("tab"):
            return self.step_undo(p)
        if not self.live:
            return
        page = self.look(p)
        self.do([["click", "h1"]], self.saves_letter(page))
        page = self.page()
        mine = [
            e
            for e in self.events
            if e["author"] == "user"
            and e["kind"] not in ("undo", "read", "seen")
            and e["id"] not in page.withdrawn
        ]
        if self.discards and not (mine and mine[-1]["seq"] > self.discards[-1]["seq"]):
            return self.take_discard()
        if not mine or mine[-1]["kind"] != "action":
            return
        newest = mine[-1]
        if newest["widget"] not in ("opt", "optm", "dr"):
            return
        if newest["id"] not in {a["id"] for a in page.standing.winners().values()}:
            return
        self.do([["key", "Control+z"]], [self.undoes(newest["id"])])
        after = self.page()
        if newest["verb"] == "edit":
            self.letter_back(newest["detail"]["value"], after.standing.draft())
        elif newest["verb"] == "choose":
            self.words_back(newest, after)

    def take_discard(self):
        held = self.discards.pop()
        said = self.do([["key", "Control+z"]], [])
        kept = self.typed.get(LETTER)
        text = ahead(held["text"], kept and kept["text"])
        self.typed[LETTER] = {"attempt": None, "text": text}
        self.letter = {
            "over": self.letter["over"] if kept else held["over"],
            "typed": self.letter["typed"] if kept else held["typed"],
            "wrote": self.letter["wrote"] if kept else held["wrote"],
            "open": True,
        }
        hold(said["editor"] == text, KEPT, [said, text])

    def letter_back(self, was, now):
        """An undone save's words stay out of the letter's draft: only Resume writing
        brings them back."""
        self.undone_letters.add(was)
        if LETTER in self.typed and self.letter["over"] == was:
            self.letter["over"] = now

    def words_back(self, undone, after):
        """An undone answer's words go back to its box, and ones that stand again leave
        it."""
        group = undone["widget"]
        wrote, held = undone["detail"].get("words", []), after.standing.words(group)
        lost = [w for w in wrote if w not in held]
        if lost:
            # Words the box already starts with aren't given twice (`giveBackWords`).
            holds = self.typed.get(field(group), {}).get("text") or ""
            if f"{holds}\n\n".startswith(f"{ahead(*lost)}\n\n"):
                return None
            return self.give_back(group, *lost)
        back = ahead(*(w for w in held if w not in wrote))
        kept = self.typed.get(field(group))
        if back and kept and f"{kept['text']}\n\n".startswith(f"{back}\n\n"):
            rest = kept["text"][len(back) + 2 :]
            if rest:
                self.typed[field(group)] = {"attempt": None, "text": rest}
            else:
                del self.typed[field(group)]

    def step_tab_quick(self, p):
        """The person picks, takes it back and may pick again, before the server answers
        any of it."""
        if not self.setup.get("tab"):
            return self.step_undo(p)
        page = self.look(p)
        self.do([["click", "h1"]], self.saves_letter(page))
        page = self.page()
        group = p.of(["opt", "optm"])
        option, other = (p.of(self.live[-1].options[group]) for _ in range(2))
        standing = page.standing.value(group, group, "choose") or []
        words = page.standing.words(group)
        if words or option in standing:
            return
        ops = [["click", f"#{option}", 20, 12], ["key", "Control+z"]]
        want = standing
        if again := p.chance(40):
            ops.append(["click", f"#{other}", 20, 12])
            if group == "optm":
                want = [v for v in standing if v != other]
                want += [] if other in standing else [other]
            else:
                asking = not page.standing.said.get(group)
                want = [] if other in standing and not asking else [other]
        self.ask_tab(do="hold", ops=ops, pause=p.of([0, 60]), reversed=p.chance(50))
        sent = self.take_from_tab()
        # An act taken back before it left may never be sent.
        undone = sum(e["kind"] == "undo" for e in sent)
        hold(undone < 2 and len(sent) == 2 * undone + again, SENT, [ops, sent])
        held = self.page().standing.value(group, group, "choose") or []
        hold(
            sorted(held) == sorted(want),
            "a-quick-undo-holds",
            [ops, again, held, want, sent],
        )

    # The page's comment box

    def step_tab_comment(self, p):
        """The person types a comment on the page, and sends it or leaves it."""
        if not self.setup.get("tab"):
            return self.step_comment(p)
        page = self.look(p)
        saves = self.saves_letter(page)
        self.count += 1
        held = self.typed.get("general", {}).get("text", "")
        put = f"{' ' if held else ''}Thought w{self.count}"
        said = self.do([["comment"], ["key", "Control+End"], ["type", put]], saves)
        hold(said["comment"] == held + put, KEPT, [said, held + put])
        self.typed["general"] = {"attempt": None, "text": held + put}
        if p.chance(50):
            sent = self.typed.pop("general")["text"]
            self.do(
                [["comment"], ["key", "Control+Enter"]],
                [lambda e: hold(e.get("text") == sent, SENT, [e, sent])],
            )

    # Leaving

    def step_leave(self, p):
        """The person reloads the page, or closes its tab, with what they did unsent
        where the server is gone, and opens it again."""
        if not self.setup.get("tab"):
            return self.step_kill_server(p)
        page = self.look(p)
        how = p.of(["reload", "close", "cut", "cut", "killed", "stopped"])
        if how in ("reload", "close"):
            letter = self.letter
            self.opened_anew()
            said = self.ask_tab(do=how)
            shut = not (self.letter and self.letter["open"])
            if how == "reload" and shut and said["editor"] is not None:
                # The tab goes back to the box they were in, though they typed nothing.
                self.letter = {**letter, "open": True}
            return
        acts = self.unanswered(p, page)
        ops = acts[0]
        pid = self.w.server_pid()
        if how == "cut":
            self.tell_tab(
                do="cut", paths=["/api/event", *(["/api/draft"] * p.below(2))]
            )
        else:
            os.kill(pid, signal.SIGKILL if how == "killed" else signal.SIGSTOP)
        self.tell_tab(do="blind", ops=ops)
        if how == "cut":
            self.tell_tab(do="cut", paths=[])
        elif how == "stopped":
            os.kill(pid, signal.SIGCONT)
        else:
            self.kills += 1
            self.up = False
            was = self.w.url
            self.serve()
            hold(
                self.w.url == was, "a-page-comes-back-at-its-address", [was, self.w.url]
            )
        self.tell_tab(do="open", url=self.w.url)
        self.opened_anew()
        said = self.ask_tab(do="read")
        landed = self.take_from_tab()
        lost = self.landed(acts, landed)
        named = "".join(s for s in said["said"] if "Not sent: " in s)
        # Each answer is named, or, before #11369, the first and how many more.
        more = int((re.findall(r" and (\d+) more", named) or [0])[0])
        count = max(named.count("Not sent: "), 1 + more)
        hold(
            not lost or (named and count >= len(lost)),
            "what-was-not-sent-is-named",
            [how, ops, lost, said["said"], landed],
        )

    def unanswered(self, p, page):
        """Things the person does in the tab as its server goes: what they do, the
        questions they pick in, what each act should send, by what it is about, and the
        box whose words they send."""
        ops, picks, wants = [], [], {}
        letter, kept = self.letter, self.typed.get(LETTER)
        if saves := self.saves_letter(page):
            # Unless the save lands, the words stay the letter's draft.
            wants["dr"], self.letter, self.typed[LETTER] = saves[0], letter, kept or {}
        for group in ("opt", "optm")[: 1 + p.below(2)]:
            option = p.of(self.live[-1].options[group])
            wants[group] = self.pressed(page, group, option)
            ops.append(["click", f"#{option}", 20, 12])
            picks.append(group)
        answered = None
        if p.chance(50):
            group = p.of([g for g in ("opt", "optm") if g not in picks] or ["optm"])
            self.count += 1
            box = f"#{group} .lf-options-write leaf-text"
            held = self.typed.get(field(group), {}).get("text", "")
            put = f"{' ' if held else ''}Own w{self.count}"
            ops += [["click", box], ["caret", box, None, None], ["type", put]]
            self.typed[field(group)] = {"attempt": None, "text": held + put}
            if group not in picks and p.chance(50):
                ops.append(["key", "Enter"])
                answered = group
        elif p.chance(50):
            self.count += 1
            held = self.typed.get("general", {}).get("text", "")
            put = f"{' ' if held else ''}Thought w{self.count}"
            ops += [["comment"], ["key", "Control+End"], ["type", put]]
            self.typed["general"] = {"attempt": None, "text": held + put}
            if p.chance(50):
                ops.append(["key", "Control+Enter"])
                answered = "general"
        return ops, picks, wants, answered

    def landed(self, acts, landed):
        """Hold the acts that reached the log to what they should say, and return the
        questions whose picks didn't."""
        ops, picks, wants, answered = acts
        got = [e.get("widget", "general") for e in landed]
        hold(len(got) == len({*got}), SENT, [ops, landed])
        for e in landed:
            if want := wants.get(e.get("widget")):
                want(e)
        if "dr" in got:
            self.typed.pop(LETTER)
            self.letter = None
        # Words sent as the server went are in the log, or back in their box.
        if answered == "general" and any(e["kind"] == "comment" for e in landed):
            sent = self.typed.pop("general")["text"]
            hold([e["text"] for e in landed if e["kind"] == "comment"] == [sent], SENT)
        elif answered in got:
            sent = self.typed.pop(field(answered))["text"]
            [e] = [e for e in landed if e.get("widget") == answered]
            hold(sent in e["detail"].get("words", []), SENT, [e, sent])
        return [g for g in picks if g not in got]

    def step_tab_restart(self, p):
        """The page's server stops and starts again, or is replaced, under an open tab,
        as the person writes and picks and the agent answers. The tab stays open."""
        if not self.setup.get("tab"):
            return self.step_kill_server(p)
        if p.chance(40):
            self.step_tab_letter(p)
        page = self.look(p)
        was, before = self.w.url, len(self.events)
        self.expecting = ("action", "comment")
        self.tab_acts = True
        acts = self.unanswered(p, page)
        how = p.of(["stop", "stop", "replace", "replace", "kill"])
        pause, first = p.below(8) / 20, p.chance(50)
        if first:
            self.tell_tab(do="press", ops=acts[0])
        begun = None
        if how == "kill":
            os.kill(self.w.server_pid(), signal.SIGKILL)
        else:
            flags = ["start", self.w.page, "--lifetime", "persistent"]
            command = ["stop", self.w.page] if how == "stop" else flags
            begun = self.w.begin("server", *command)
        if not first:
            time.sleep(pause)
            self.tell_tab(do="press", ops=acts[0])
        if begun:
            ran = self.w.finish(begun)
            hold(ran.code == 0, "server-starts", repr(ran))
        self.up = how == "replace"
        if p.chance(50):
            self.step_answer(p)
        time.sleep(pause)
        if not self.up:
            self.serve()
        self.kills += how == "kill"
        ran, _ = self.run("server", "start", self.w.page)
        rule = "a-page-comes-back-at-its-address"
        hold(ran.code == 0 and ran.json["url"] == was, rule, [was, repr(ran)])
        said = self.ask_tab(do="read")
        sends = {*acts[2], acts[3]} - {None}
        until = time.monotonic() + 40
        while time.monotonic() < until:
            self.explain(())
            sent = [e for e in self.events[before:] if e["author"] == "user"]
            if len(sent) >= len(sends):
                break
            time.sleep(0.2)
        self.expecting, self.tab_acts = (), False
        landed = self.take_from_tab(before)
        self.landed(acts, landed)
        got = {e.get("widget", "general") for e in landed}
        hold(got == sends, SENT, [how, acts[0], landed, said])

    # What the tab shows

    def boxes(self, said):
        return [(field(group), text) for group, text in said["fields"].items()]

    def check_tab(self, page):
        said = self.read_tab()
        source = self.live[-1]
        if said["revision"] != len(self.live) and said["writing"]:
            for box, text in ((LETTER, said["editor"]), *self.boxes(said)):
                typed = self.typed.get(box)
                shut = box == LETTER and not (self.letter and self.letter["open"])
                hold(not typed or shut or typed["text"] == text, KEPT, [box, said])
            return
        hold(said["revision"] == len(self.live), "a-tab-shows-the-live-version", said)
        paras = {i: " ".join(w) for i, w in source.paras.items()}
        hold(
            {i: t for i, t in said["paras"].items() if t is not None} == paras,
            "a-tab-shows-the-live-words",
            [said, paras],
        )
        if self.setup.get("marks"):
            self.check_marks(said, page)
        for group, options in source.options.items():
            picked = page.standing.value(group, group, "choose") or []
            held = [v for v in picked if v in options]
            rule = "a-tab-shows-the-picks"
            shown = said["chosen"][group]
            hold(sorted(shown) == sorted(held), rule, [group, shown, held])
            words = [" ".join(w.split()) for w in page.standing.words(group)]
            hold(said["own"][group] == words, rule, [group, said["own"], words])
            typed = self.typed.get(field(group), {}).get("text", "")
            hold((said["fields"][group] or "") == typed, KEPT, [group, said, typed])
        typed = self.typed.get("general", {})
        until = time.monotonic() + 20
        while (
            said["comment"] and not self.typed.get("general")
        ) and time.monotonic() < until:
            # A draft put away elsewhere leaves this tab a moment later.
            time.sleep(0.2)
            said = self.read_tab()
        if said["comment"] is not None and not typed.get("attempt"):
            hold(said["comment"] == typed.get("text", ""), KEPT, [said, typed])
        done = page.standing.done_stands()
        hold(said["done"] == done, "a-tab-shows-done", [said, done])
        stands = page.standing.draft()
        hold(said["letter"] == stands, "a-tab-shows-the-letter", [said, stands])
        if self.letter and self.letter["open"]:
            text = self.typed[LETTER]["text"] if LETTER in self.typed else None
            hold(text is None or said["editor"] == text, KEPT, [said, text])
            if text is None and said["editor"] is None:
                self.letter = None
        else:
            hold(said["editor"] is None, "a-letter-put-down-stays-closed", said)
        cards = {c: column for column, cards in source.columns.items() for c in cards}
        for (_, unit, verb), a in page.standing.winners().items():
            if verb == "move":
                cards[unit] = a["value"]
        hold(said["cards"] == cards, "a-tab-shows-the-moves", [said["cards"], cards])
