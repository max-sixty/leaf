"""What a person can do to the things on a mixed page.

`WRITES` opens a box: each entry says which things take it and opens one with the caret in
it, and `mixed_play.py` does the typing, so a trouble can land between any two moments.
`PRESSES` is a control: each entry presses it and says what the page then owes: the slice
of the page's state it moves, and the value one press gives it. A thing is an id of
`mixed_page.py`'s, or `thread:<id>`."""

import sys

from mixed_page import DRAWN, MANY, PLACE

END = "Meta+ArrowDown" if sys.platform == "darwin" else "Control+End"
SEND = {
    "comment": ".lf-anchored-comment-box .lf-compose-submit, .lf-fp-field .lf-compose-submit",
    "reply": ".lf-page-thread .lf-thread-send, #lf-margin-preview .lf-thread-send, .lf-fp-view .lf-thread-send, .lf-fp-field .lf-compose-submit",
    "edit": '.lf-msg:has(.lf-msg-editor) button[aria-label="Save"]',
    "letter": '#dr [data-lf-draft-action="save"]',
}


class No(Exception):
    """The act can't be done here now, as the page stands before the person."""


def waits(h, d, look, turns=25):
    for _ in range(turns):
        if look():
            return True
        h.pump(40)
    return False


def reach(h, d, q):
    """Bring the part a question stands in before the person."""
    part = PLACE.get(q)
    for _ in range(9):
        state = d.state()
        if q not in state["ids"]:
            raise No("the question is gone")
        if part == "deck":
            card, cards = f"g-{q}", state["deck"]
            if state["card"] == card:
                return
            if card not in cards:
                raise No("the card is gone")
            here = cards.index(state["card"]) if state["card"] in cards else len(cards)
            h.count_as("moved through the deck")
            if not d.press(".lf-deck-forward" if cards.index(card) > here else ".lf-deck-back"):
                raise No("the deck doesn't move")
        elif part == "tabs" and not state["tab"]:
            d.press("[role=tab][aria-controls='t-ta']")
        elif part == "fold" and state["fold"] is False:
            d.press("#fold-top", 30, 8)
        else:
            return
        h.pump(140)
    raise No("the part doesn't open")


# Boxes


def comment_places(h, thing):
    """The words of a thing a comment can be on: the id they stand in, and the words."""
    page = h.source
    if thing in page.gone:
        return []
    if thing in page.paras:
        words = page.paras[thing].split()
        return [(thing, words[0]), (thing, words[3]), (thing, " ".join(words[1:4]))]
    if thing in page.questions:
        return [(o, page.names[o].split()[0]) for o in page.questions[thing]]
    if thing in DRAWN.values():
        return [(thing, x.split()[0]) for x in page.items]
    if thing == "s1":
        return [("s1-new", page.sides[1].split()[1])]
    if thing == "rows":
        return [(r, x.split()[0]) for r, x in page.rows.items()]
    if thing == "bd":
        return [(k, x.split()[0]) for k, x in page.cards.items()]
    return []


def open_comment(h, d, thing, p):
    places = comment_places(h, thing)
    if not places or thing == "tr" and d.hand != "mouse":
        # The tree's rows aren't text to select: only Alt and a click comment on it.
        raise No("nothing to comment on")
    # Where another device has a box open, it is mostly that one that opens here too.
    root, words = h.same if h.same in places else p.of(places)
    if thing in PLACE:
        reach(h, d, thing)
    d.quiet()
    quote = words
    if thing in DRAWN.values() and thing != "df" and d.hand == "mouse":
        # A part of a drawing is commented on whole, with Alt held.
        at = d.js("([a, b]) => { const w = mx.words(a, b); return w && { ...w, range: null }; }", [root, words])
        if not at or not at["clear"]:
            raise No("the part is covered")
        d.page.keyboard.down("Alt")
        d.page.mouse.click(at["x"] + at["w"] / 2, at["y"] + at["h"] / 2)
        d.page.keyboard.up("Alt")
        words = ""
    elif not d.select(root, words):
        raise No("the words can't be selected")
    else:
        comment_box(h, d)
    return {"at": thing, "quote": words, "place": (root, quote)}


def comment_box(h, d):
    if d.hand == "touch":
        if not waits(h, d, lambda: d.sees(".lf-fp-field leaf-text")):
            raise No("no box is offered")
        d.press(".lf-fp-field leaf-text")
    else:
        d.key("c")


def open_drag(h, d, thing, p):
    """A comment on words dragged from one paragraph over a widget to the next."""
    page = h.source
    if d.hand != "mouse" or thing in page.paras or thing.startswith("thread:"):
        raise No("no drag here")
    part = next((q for q in page.parts if thing in (DRAWN.get(q), *[x for x, y in PLACE.items() if y == q]) or (thing, q) in WIDGETS), None)
    if part is None:
        raise No("no drag here")
    if part == "diff" and p.chance(70):
        return drag_lines(h, d, p)
    ids = list(page.paras)
    n = page.parts.index(part)
    first, last = ids[n], ids[n + 1]
    if {first, last} & page.gone:
        raise No("a paragraph is gone")
    d.quiet()
    a, b = page.paras[first].split()[2], page.paras[last].split()[2]
    d.js("(at) => document.getElementById(at)?.scrollIntoView({ block: 'center', behavior: 'instant' })", thing)
    h.pump(60)
    # Measured where they stand, without scrolling to them as `mx.words` does.
    box = "([id, w]) => { const t = document.getElementById(id)?.firstChild, r = document.createRange(), i = t?.data?.indexOf(w) ?? -1; if (i < 0) return null; r.setStart(t, i); r.setEnd(t, i + w.length); const b = r.getBoundingClientRect(); return [b.left, b.top, b.width, b.height]; }"
    from_, to = d.js(box, [first, a]), d.js(box, [last, b])
    if not from_ or not to:
        raise No("a paragraph isn't on the page yet")
    if from_[1] < 20 or to[1] > 880:
        raise No("the drag is longer than the window")
    d.page.mouse.move(from_[0] + 1, from_[1] + from_[3] / 2)
    d.page.mouse.down()
    d.page.mouse.move((from_[0] + to[0]) / 2 + 60, (from_[1] + to[1]) / 2, steps=8)
    d.page.mouse.move(to[0] + to[2] - 1, to[1] + to[3] / 2, steps=8)
    d.page.mouse.up()
    h.pump(60)
    if [d.js(box, [first, a]), d.js(box, [last, b])] != [from_, to]:
        raise No("the page moved under the drag")
    selected = d.js("String(getSelection())")
    h.say("the drag selected", repr(selected[:300]))
    d.key("c")
    h.count_as(f"words dragged over {part}, in {d.engine}")
    # Where the browser itself ended the selection short of the last word, so does the comment.
    return {"at": thing, "quote": a, "also": b if b in selected or a not in selected else None}


def drag_lines(h, d, p):
    """A comment on three lines of the diff, dragged upwards over a thread on the middle one."""
    lines = [x.split()[0] for x in h.source.items]
    held = [t["anchor"].get("quote") for t in h.threads() if t["on"] == "df"]
    middle = next((n for n, x in enumerate(lines) if x in held and 0 < n < len(lines) - 1), 1 + p.below(len(lines) - 2))
    top, bottom = lines[middle - 1], lines[middle + 1]
    d.quiet()
    d.js("() => document.getElementById('df').scrollIntoView({ block: 'center', behavior: 'instant' })")
    h.pump(300)
    where = lambda word: d.js("(b) => { const w = mx.words('df', b); return w && w.clear && [w.x, w.y, w.w, w.h]; }", word)
    from_, to = where(bottom), where(top)
    if not from_ or not to:
        raise No("the lines are covered")
    x, y, tx, ty = from_[0] + from_[2] - 1, from_[1] + from_[3] / 2, to[0] + 1, to[1] + to[3] / 2
    d.page.mouse.move(x, y)
    d.page.mouse.down()
    for n in range(1, 25):
        d.page.mouse.move(x + (tx - x) * n / 24, y + (ty - y) * n / 24)
        h.pump(12)
    d.page.mouse.up()
    h.pump(200)
    if [where(bottom), where(top)] != [from_, to]:
        raise No("the page moved under the drag")
    d.key("c")
    h.count_as(f"lines dragged over {'a thread' if lines[middle] in held else 'a line'} in a diff, in {d.engine}")
    return {"at": "df", "quote": top, "also": bottom}


WIDGETS = {("dr", "letter"), ("pg", "form"), ("rows", "table"), ("bd", "board"), ("s1", "said"), ("ed", "file")}


def into_thread(h, d, thing):
    """Bring a thread up, by its row in the list."""
    thread = next((t for t in h.threads() if t["id"] == thing[7:]), None)
    if thread is None:
        raise No("the thread is gone")
    keys = {thread["id"], thread.get("attempt")}
    # A press on an option's words picks it as well.
    by_words = h.count % 2 == 1 and thread["on"] not in h.source.questions
    if keys & {*d.view()["threads"]} and not by_words:
        return thread
    d.quiet()
    anchor = thread["anchor"]
    if by_words and d.hand != "keys" and not thread["closed"] and anchor.get("element") and anchor.get("quote"):
        # A press on the words it is about, as most people open one.
        at = d.js("([a, b]) => { const w = mx.words(a, b); return w && { ...w, range: null }; }", [anchor["element"], anchor["quote"].split()[0]])
        if at and at["clear"]:
            d.tap(at["x"] + min(8, at["w"] / 2), at["y"] + at["h"] / 2)
            if waits(h, d, lambda: keys & {*d.view()["threads"]}):
                h.count_as("a thread opened by a press on its words")
                h.pump(120)
                return thread
            d.quiet()
    if d.hand == "touch":
        if not d.press(".lf-fp-icon"):
            raise No("no icon to press")
        h.pump(200)
        threads = d.page.locator(".lf-fp-tab:visible", has_text="Threads")
        if not threads.count():
            raise No("no threads to list")
        threads.first.tap(timeout=5000)
    else:
        d.key("o")
    rows = ".lf-fp-list button.lf-fp-thread, .lf-fp-view button.lf-fp-thread"
    settled = "button.lf-fp-settled[aria-expanded=false]"
    if not waits(h, d, lambda: d.sees(rows) or d.sees(settled)):
        d.quiet()
        raise No("no list of threads")
    if thread["closed"] and d.sees(settled):
        d.press(settled)
        h.pump(200)
    row = next((f'button.lf-fp-thread[data-lf-key="{k}"]' for k in keys if k and d.js("(at) => mx.count(at)", f'button.lf-fp-thread[data-lf-key="{k}"]')), None)
    if row is None or not d.press(row):
        d.quiet()
        raise No("the list hasn't the thread")
    if not waits(h, d, lambda: keys & {*d.view()["threads"]}):
        d.quiet()
        raise No("the thread doesn't open")
    h.pump(120)
    return thread


REPLY = '#lf-margin-preview [data-lf-thread] leaf-text:not(.lf-msg-editor *), .lf-fp-view [data-lf-thread] leaf-text:not(.lf-msg-editor *), .lf-fp-field leaf-text'


def open_reply(h, d, thing, p):
    thread = into_thread(h, d, thing)
    if waits(h, d, lambda: (d.view()["place"] or "").startswith("reply"), 5):
        h.count_as("a reply box that opened with its thread")
    elif d.sees(REPLY):
        d.press(REPLY)
    elif d.hand != "touch":
        d.key("r")
    else:
        raise No("no box to reply in")
    return {"at": thing, "thread": thread["id"]}


def open_edit(h, d, thing, p):
    into_thread(h, d, thing)
    if not waits(h, d, lambda: not h.waiting(d), 15):
        raise No("the message is on its way")
    button = '#lf-margin-preview .lf-msg button[aria-label="Edit message"], .lf-page-thread .lf-msg button[aria-label="Edit message"], .lf-fp-view .lf-msg button[aria-label="Edit message"]'
    if d.sees(button):
        d.press(button)
    elif d.hand == "mouse":
        d.page.locator("#lf-margin-preview .lf-msg:visible .lf-msg-text, .lf-fp-view .lf-msg:visible .lf-msg-text").first.dblclick(timeout=3000)
    else:
        raise No("no way to edit")
    return {"at": thing}


def open_own(h, d, thing, p):
    reach(h, d, thing)
    at = f"#{thing} .lf-options-write leaf-text"
    if not d.press(at, 110, 10):
        raise No("no field of one's own")
    return {"at": thing}


def open_letter(h, d, thing, p):
    d.quiet()
    if not d.sees("#dr leaf-text"):
        if d.hand != "keys" and p.chance(40):
            d.press("#dr", 30, 12)
            h.pump(120)
        if d.hand == "mouse":
            # Edit shows itself under the mouse.
            at = d.js("mx.spot('#dr', 30, 12)")
            d.page.mouse.move(at["x"], at["y"]) if at else None
            h.pump(120)
        if not d.sees("#dr leaf-text") and d.hand == "keys":
            # Edit shows itself once the focus is on it.
            d.js("() => document.querySelector('#dr [data-lf-draft-action=\"edit\"]')?.focus()")
            d.key("Enter")
        elif not d.sees("#dr leaf-text") and not d.press('#dr [data-lf-draft-action="edit"]'):
            raise No("no Edit on the letter")
        waits(h, d, lambda: d.sees("#dr leaf-text"), 10)
    if not (d.view()["place"] or "").startswith("letter"):
        d.press("#dr leaf-text", 30, 12)
    return {"at": thing}


def open_field(h, d, thing, p):
    name = p.of(["title", "note"])
    if not d.press(f"#pg [name={name}]", 30, 10):
        raise No("no field in the form")
    return {"at": thing, "name": name}


def open_page(h, d, thing, p):
    if not d.press("#own", 30, 10):
        raise No("no field of the page's own")
    return {"at": thing}


def open_file(h, d, thing, p):
    # Enter in the editor is a line of the file, so the keyboard only comes to it.
    if d.hand == "keys" and d.js("(at) => mx.focus(at)", "#ed .cm-content"):
        return {"at": thing}
    if not d.press("#ed .cm-content", 30, 10):
        raise No("no file to type in")
    return {"at": thing}


# name: (weight, the things it can be on, what opens it, where the caret then is)
WRITES = {
    "comment": (4, lambda h, t: bool(comment_places(h, t)), open_comment, "comment"),
    "drag": (3, lambda h, t: t in h.source.questions and PLACE[t] in ("one", "many") or t in ("df", "tr", "s1", "rows"), open_drag, "comment"),
    "reply": (4, lambda h, t: t.startswith("thread:"), open_reply, "reply"),
    "edit": (2, lambda h, t: t.startswith("thread:"), open_edit, "edit"),
    "own": (6, lambda h, t: t in h.source.questions, open_own, "own"),
    "letter": (5, lambda h, t: t == "dr", open_letter, "letter"),
    "field": (4, lambda h, t: t == "pg", open_field, "field"),
    "file": (3, lambda h, t: t == "ed", open_file, "file"),
    "page": (8, lambda h, t: t == "qf", open_page, "other"),
}


# Controls


def press_pick(h, d, thing, p, times):
    reach(h, d, thing)
    option = p.of(h.source.questions[thing])
    was = d.state()["chosen"].get(thing)
    if d.hand == "keys" and was is not None and d.js("(at) => mx.focus(at)", f"#{option} .lf-pick"):
        for _ in range(times):
            d.key("Space")
    elif was is None or d.hand == "keys" or not d.press(f"#{option}", 14, 12, times):
        raise No("no option to press")
    elif option not in str(d.js("mx.clicks.slice(-3)")):
        # Something moved under the pointer, which this player doesn't judge.
        h.count_as("a press that landed beside what it was aimed at")
        raise No("it landed elsewhere")
    if thing in MANY:
        want = sorted({*was} ^ {option})
    else:
        want = [] if was == [option] else [option]
    return ("chosen", thing), want


def press_done(h, d, thing, p, times):
    if thing not in MANY:
        raise No("the question has no Done")
    reach(h, d, thing)
    was = d.state()["done"].get(thing)
    if not d.sees(f"#{thing} .lf-done"):
        raise No("no Done to press")
    if not d.press(f"#{thing} .lf-done", None, None, times):
        raise No("Done is covered")
    return ("done", thing), not was


def press_set(h, d, thing, p, times):
    name = p.of(["bold", "wide"])
    was = d.state()["fields"].get(name)
    at = f"#pg [name={name}]"
    if d.hand == "keys" and was is not None and d.js("(at) => mx.focus(at)", at):
        # Enter in a form's box sends the form; Space ticks it.
        d.key("Space")
    elif was is None or d.hand == "keys" or not d.press(at):
        raise No("no box to tick")
    return ("fields", name), not was


def press_use(h, d, thing, p, times):
    was = d.state()["used"]
    if not d.press("#pg-use", None, None, times):
        raise No("no Use to press")
    return ("used", None), not was


def press_row(h, d, thing, p, times):
    row, answer = p.of(list(h.source.rows)), p.of(["Delete", "Keep"])
    was = d.state()["rows"].get(row, 0)
    if d.hand == "keys" and was != 0 and d.js("(at) => mx.focus(at)", f"#{row}"):
        d.key("1" if answer == "Delete" else "2")
    elif was == 0 or d.hand == "keys" or not d.press(f'#{row} [data-lf-answer="{answer}"] [role=radio]', None, None, times):
        raise No("no row to answer")
    return ("rows", row), None if was == answer else answer


def press_rowdone(h, d, thing, p, times):
    was = d.state()["rowdone"]
    if d.js("() => document.querySelector('#rows .lf-table-done')?.matches('[disabled], [aria-disabled=true]') ?? true") or not d.press("#rows .lf-table-done", None, None, times):
        raise No("the table's Done waits for its rows")
    return ("rowdone", None), not was


def press_move(h, d, thing, p, times):
    card = p.of(list(h.source.cards))
    was = d.state()["cards"].get(card)
    if not was:
        raise No("the card is gone")
    to = "cb" if was == "ca" else "ca"
    if d.hand == "touch":
        if not d.press(f'#{card} [data-lf-board-target="{to}"]'):
            raise No("no way to move the card")
    else:
        # Space pressed as they left a box can have taken up a card.
        d.quiet()
        d.key("Escape")
        if not d.js("(at) => mx.focus(at)", f"#{card} .lf-grip"):
            raise No("no grip")
        d.key("Enter", "ArrowRight" if to == "cb" else "ArrowLeft")
        h.pump(p.of([0, 200]))
        if d.state()["cards"].get(card) != to:
            # A version that brought the board back took the keyboard off it, and the card
            # shows as never taken up.
            h.acted.add(thing)
            raise No("the card wasn't taken up")
        d.key("Enter")
    return ("cards", card), to


def press_said(h, d, thing, p, times):
    key = p.of(["accept", "reject"])
    if not d.press(f'[data-lf-margin-entry-owner="suggestion:s1"][data-lf-margin-entry-key="{key}"]'):
        raise No("nothing to accept")
    return None, None


def press_resolve(h, d, thing, p, times):
    into_thread(h, d, thing)
    if not d.press("#lf-margin-preview .lf-resolve, .lf-fp-head .lf-resolve, .lf-floating-panel .lf-resolve"):
        raise No("no Resolve")
    return None, None


# name: (weight, the things it can be on, what presses it)
PRESSES = {
    "pick": (5, lambda h, t: t in h.source.questions, press_pick),
    "done": (7, lambda h, t: t in MANY, press_done),
    "set": (4, lambda h, t: t == "pg", press_set),
    "use": (3, lambda h, t: t == "pg", press_use),
    "row": (4, lambda h, t: t == "rows", press_row),
    "rowdone": (2, lambda h, t: t == "rows", press_rowdone),
    "move": (4, lambda h, t: t == "bd", press_move),
    "said": (3, lambda h, t: t == "s1", press_said),
    "resolve": (2, lambda h, t: t.startswith("thread:"), press_resolve),
}
