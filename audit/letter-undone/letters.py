"""The mixed player of `claude/task-399v7g`, weighted towards one letter on two devices.

    PLAYER=<folder of dev/history_fuzz at e9d8e6961> python letters.py --leaf TREE,LATER \
        --histories 600 --seed 9100000 --jobs 4 --out DIR
    PLAYER=... python letters.py --leaf TREE,LATER --replay FILE --times 3

It draws shorter histories than the player does, mostly about the letter, and adds:

- steps `resume` (Resume writing, by its keys), `edit` (Edit, and leave or save with nothing
  typed), `savings` (Edit, type, Save, and mostly undo) and `away` (one device's signal goes
  or comes back between other steps);
- a rule, "a save that says nothing": Save or Escape closed the letter's editor, the letter
  doesn't show words that the editor held, and the page didn't say they weren't saved;
- a stop at "another device's undo, then written over", which the player otherwise passes by
  as a known find. It goes by what the page last said, which can miss the typing device's own
  undo, so read the history's log for who undid.
"""

import os
import random
import sys

sys.path.insert(0, os.environ["PLAYER"])
if "--leaf" in sys.argv:
    # The player reads this as its modules load, which here is before `mixed.main` sets it.
    trees = sys.argv[sys.argv.index("--leaf") + 1].split(",")
    os.environ["MIXED_LEAF"] = ",".join(os.path.abspath(x) for x in trees)

import mixed
import mixed_acts as acts
import mixed_known as known
import mixed_play
from mixed_acts import No
from mixed_play import Play, Stop, words_in

MARKS = (
    "typed?: true"
    in (
        mixed_play.mixed_leaf.COPIES[0] / "packages/default/widgets/lf-draft.ts"
    ).read_text()
)
WEIGHTS = {
    "act": 6,
    "both": 9,
    "dropped": 2,
    "refused": 2,
    "agent": 1,
    "undo": 5,
    "trouble": 1,
    "reload": 3,
    "rest": 1,
    "resume": 5,
    "edit": 4,
    "savings": 6,
    "away": 4,
}
OTHERS = ["one", "many", "said", "chart", "table"]


def generate(seed):
    rng = random.Random(seed)
    devices = []
    for _ in range(2 if rng.random() < 0.92 else 1):
        engine = rng.choices(["chromium", "firefox", "webkit"], [5, 2, 3])[0]
        # A finger has no key to undo with.
        devices.append([engine, rng.choices(["mouse", "touch", "keys"], [5, 1, 5])[0]])
    parts = ["letter", rng.choice(OTHERS)]
    rng.shuffle(parts)
    steps = [
        [
            rng.choices(list(WEIGHTS), list(WEIGHTS.values()))[0],
            [rng.randrange(10**6) for _ in range(24)],
        ]
        for _ in range(rng.randint(4, 8))
    ]
    return {
        "player": "letters",
        "seed": seed,
        "setup": {"devices": devices, "parts": parts, "hot": "dr"},
        "steps": steps,
    }


mixed.generate = generate

NOT_SAVED = (
    "not saved",
    "not sent",
    "changed elsewhere",
    "rewritten",
    "kept as a draft",
    "wait for",
    "draft kept",
)


def editing(d):
    return d.js("() => document.querySelector('#dr leaf-text')?.value ?? null")


def shown(d):
    return d.js(
        "() => document.querySelector('#dr .lf-draft-body')?.dataset.lfSourceWords ?? null"
    )


def offered(self, words):
    """Whether the letter's draft holds the words as an unsent edit, which Edit opens on."""
    base = self.leaf.url.partition("?")[0]
    kept = (
        self.devices[0]
        .page.request.get(f"{base}api/drafts")
        .json()["drafts"]
        .get("widget:edit:dr")
        or {}
    )
    beside, text = kept.get("payload") or {}, kept.get("text") or ""
    # Before the branch a draft was unsent where it was `typed`; on it, where it isn't `undone`.
    unsent = "typed" in beside if MARKS else beside.get("undone") != text
    return unsent and not words - {*words_in(text)}


def judged(self, d, how, act):
    """Do `act`, which should save the open letter, and hold the page to it."""
    text, before = editing(d), shown(d)
    said = len(d.js("mx.said"))
    act()
    if text is None:
        return
    owed = {w for w in words_in(text) if w not in words_in(before or "")}
    if not owed:
        return
    now = None
    for _ in range(12):
        if editing(d) is not None:
            box = editing(d)
        else:
            box = None
        now = shown(d)
        if now is None or not owed - {*words_in(now)}:
            return
        self.pump(120)
    news = d.js("mx.said")[said:]
    if box is not None or any(x in line.lower() for line in news for x in NOT_SAVED):
        return
    if d.sees("#dr .lf-draft-status"):
        return
    if how == "Escape" and offered(self, owed):
        # Where another device's words came in after the last letter typed, Escape closes the
        # editor and Edit opens on both (shared-drafts.spec.ts, "outlasts an edit another took
        # back offline"), so the person finds them where they left them.
        self.count_as("Escape closed the letter on words that Edit gives back")
        return
    self.count_as("a save that says nothing")
    raise Stop(
        "a save that says nothing",
        how,
        d.name,
        "the box held",
        text,
        "the letter shows",
        now,
        "drafts",
        self.drafts(),
        "said",
        news,
    )


def closed(self, d, how):
    """Save, or Escape, with nothing typed. Such an Escape only closes the editor, and what it
    opened on stays the draft (lf-draft.ts, the header)."""
    if how == "save":
        judged(self, d, "Save with nothing typed", lambda: d.key("ControlOrMeta+s"))
    else:
        d.key("Escape")


was_send, was_leave, was_undo, was_something = (
    Play.send,
    Play.leave,
    Play.undo,
    Play.something,
)


def send(self, d, place, thing, entry):
    if place != "letter":
        return was_send(self, d, place, thing, entry)
    judged(self, d, "Save", lambda: was_send(self, d, place, thing, entry))


def leave(self, d, place, thing, p, how):
    if place == "letter" and how == "leave":
        return judged(
            self, d, "Escape", lambda: was_leave(self, d, place, thing, p, how)
        )
    return was_leave(self, d, place, thing, p, how)


def undo(self, d):
    was_undo(self, d)
    if any("Undone: Edited" in x for x in d.js("mx.said.slice(-2)")):
        self.__dict__.setdefault("undoers", set()).add(d.name)


def something(self, p, can):
    if p.chance(80) and can("dr") and "dr" not in self.source.gone:
        return "dr"
    return was_something(self, p, can)


def step_resume(self, p):
    d = self.someone(p)
    if d.hand == "touch":
        raise No("no keys to resume with")
    d.quiet()
    d.key("g")
    d.key("i")
    if not acts.waits(
        self, d, lambda: (d.view()["place"] or "").startswith("letter"), 20
    ):
        raise No("nothing resumed in the letter")
    self.say(d.name, "resumes writing in the letter, on", repr(editing(d)))
    self.count_as("resumed the letter")
    how = p.of(["type", "type", "save", "save", "escape", "stay"])
    if how == "type":
        self.write(
            d,
            "letter",
            "dr",
            p,
            quick=True,
            ending=p.of(["send", "send", "leave", "stay", "reload"]),
        )
    elif how in ("save", "escape"):
        self.say(d.name, "presses", how)
        closed(self, d, how)
    if p.chance(35):
        self.pump(p.of([100, 600, 1500]))
        self.undo(d)


def step_edit(self, p):
    d = self.someone(p)
    if "dr" in self.source.gone:
        raise No("the letter is gone")
    acts.open_letter(self, d, "dr", p)
    self.pump(p.of([50, 500]))
    self.acted.add("dr")
    self.say(d.name, "opens the letter on", repr(editing(d)))
    how = p.of(["save", "escape", "stay"])
    if how != "stay" and (d.hand != "touch"):
        self.say(d.name, "presses", how)
        closed(self, d, how)
        self.touched(d, "dr")


def step_savings(self, p):
    d = self.someone(p)
    for _ in range(p.of([1, 1, 2])):
        self.write(d, "letter", "dr", p, quick=True, ending="send")
        self.pump(p.of([50, 400, 1200]))
    for _ in range(p.of([0, 1, 1, 2])):
        self.undo(d)
        self.pump(p.of([50, 400]))


def step_away(self, p):
    d = self.someone(p)
    if d.offline:
        self.net(d, "pass")
    elif not self.broken:
        self.net(d, "offline")


for name, does in list(globals().items()):
    if name in ("send", "leave", "undo", "something") or name.startswith("step_"):
        setattr(Play, name, does)

was_lost = known.lost


def lost(h, word, entry):
    why = was_lost(h, word, entry)
    if why and entry["kind"] == "letter":
        h.say(
            "known:",
            word,
            "typed on",
            entry["device"],
            "is nowhere:",
            why,
            "| undone by",
            sorted(getattr(h, "undoers", ())),
        )
        if why.startswith("an undone edit") and entry["device"] not in getattr(
            h, "undoers", ()
        ):
            entry["trouble"] = "another device's undo, then written over"
            return None
    return why


known.lost = lost

if __name__ == "__main__":
    mixed.main()
