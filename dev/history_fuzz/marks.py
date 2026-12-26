"""Comments on a diff's lines, in a table and on passages that move, as the agent edits
the file, the table and the page under them. What is held: a thread stands on the line it
was made on while the diff holds that line, and never on another."""

import json
from typing import Any

from page_model import BASE, PATH, patch, patch_lines
from person import KEPT, SENT, Person
from rules import hold

STAYS = "a-comment-stays-on-its-line"


def names(key, anchor):
    """Whether `anchor` is on the line with this key. The digest after a number isn't
    modelled."""
    got = json.loads(anchor.get("datum", "[]"))
    return got[: len(key)] == key and len(got) == len(key) + isinstance(key[2], int)


class Marks(Person):
    settle: Any
    source: Any
    saved: Any
    write: Any
    run: Any

    def code(self):
        """The file as the page shows it."""
        return self.shown_code if self.setup["marks"] == "bound" else self.live[-1].code

    # What the agent changes

    def step_recode(self, p):
        """The agent changes the file the diff shows."""
        self.settle()
        source = (self.saved or self.source).copy()
        bound = self.setup["marks"] == "bound"
        code = list(self.shown_code if bound else source.code)
        for _ in range(1 + p.below(2)):
            self.count += 1
            at, kind = p.below(len(code) + 1), p.below(8)
            if kind < 3:
                code.insert(at, f"    added({self.count})")
            elif kind == 3:
                code.insert(at, p.of(code))
            elif kind == 4 and len(code) > 4:
                del code[at - 1]
            elif kind == 5:
                code.insert(at, code.pop(p.below(len(code))))
            elif kind == 6:
                gone = [line for line in BASE if line not in code]
                code.insert(at, p.of(gone or BASE))
            else:
                code[at - 1] = f"    rewritten({self.count})"
        if code == BASE:
            code.append(f"    added({self.count})")
        if bound:
            self.show(code)
        else:
            source.bad, source.restated, source.code = None, set(), code
            self.write(source.files(), source)

    def show(self, code):
        ran, _ = self.run(
            "data", "set", self.w.page, "patch", stdin=json.dumps(patch(code))
        )
        hold(ran.code == 0, "data-is-set", repr(ran))
        self.shown_code = code

    def step_retable(self, p):
        """The agent reorders a table's rows, or rewords, adds or drops one."""
        self.settle()
        source = (self.saved or self.source).copy()
        source.bad, source.restated = None, set()
        rows, kind = dict(source.rows), p.below(6)
        self.count += 1
        name = p.of(rows)
        if kind < 3:
            rows = {name: rows.pop(name), **rows}
        elif kind == 3:
            rows[name] = [*rows[name][:1], f"new{self.count}"]
        elif kind == 4 or len(rows) < 2:
            rows = {f"r{self.count}x": [f"row{self.count}", "extra"], **rows}
        else:
            del rows[name]
        source.rows = rows
        self.write(source.files(), source)

    def step_passage(self, p):
        """The agent moves a passage: a paragraph to another place, or its words to
        another paragraph."""
        self.settle()
        source = (self.saved or self.source).copy()
        source.bad, source.restated = None, set()
        paras = {i: list(words) for i, words in source.paras.items()}
        name = p.of(paras)
        if p.chance(60) or len(paras) < 2:
            paras = {name: paras.pop(name), **paras}
        else:
            other = p.of([i for i in paras if i != name])
            paras[other] += paras[name]
            self.count += 1
            # Closed with a letter, so no later one holds these words.
            paras[name] = [f"moved{self.count}m"]
        source.paras = paras
        self.write(source.files(), source)

    # What the person does

    def step_tab_mark(self, p):
        """The person comments on a line, a file or words, some as the agent edits."""
        if not self.setup.get("tab"):
            return self.step_comment(p)
        page = self.look(p)
        source = self.live[-1]
        key, *_, gutter = p.of(patch_lines(self.code()))
        self.count += 1
        put, kind = f"Mark w{self.count}", p.below(10)
        saves = self.saves_letter(page)
        want: Any
        if kind < 6:
            ops = [["click", f'#df [aria-label="Comment on {gutter}"]']]
            want = lambda a: a["element"] == "df" and names(key, a)
        elif kind == 6:
            ops = [["click", "#df .lf-diff-file-comment"]]
            want = lambda a: json.loads(a["datum"]) == [PATH, "file"]
        else:
            place = source.rows if kind > 7 else source.paras
            element = p.of(place)
            word = p.of(place[element])
            ops = [["click", "h1"], ["select", f"#{element}", word], ["key", "c"]]
            want = lambda a: (a["element"], a.get("quote")) == (element, word)
        said = self.do([*ops, ["type", put]], saves)
        hold(put in said["marking"], KEPT, [ops, said, put])
        if p.chance(45):
            # The agent's edit lands while they write.
            p.of([self.step_recode, self.step_recode, self.step_retable])(p)
            said = self.ask_tab(do="read")
            self.explain((), activates=True)
            hold(put in said["marking"], KEPT, [ops, said, put])
            hold(said["writing"], "a-box-keeps-the-user", [ops, said])

        def sent(e):
            hold(e.get("text", "").endswith(put), SENT, [e, put])
            hold(want(e["anchor"]), "a-comment-names-its-place", [ops, e])

        self.do([["key", "Control+Enter"]], [sent])

    # What the tab shows

    def check_marks(self, said, page):
        """Each open thread stands where the page still holds what it is about."""
        drawn = patch_lines(self.code())
        for thread in page.threads.values():
            anchor = thread["anchor"] or {}
            if thread["closed"] or thread["id"] in page.withdrawn:
                continue
            if "datum" not in anchor:
                if thread["placed"] and anchor.get("quote"):
                    hold(
                        [anchor["element"], anchor["quote"]] in said["marked"],
                        "a-comment-marks-its-words",
                        [anchor, said],
                    )
                continue
            seat = said["seats"].get(thread["id"])
            if json.loads(anchor["datum"]) == [PATH, "file"]:
                hold(seat == "file", STAYS, [anchor, seat])
                continue
            held = [[at, text] for key, text, at, _ in drawn if names(key, anchor)]
            # A line only its number names stays while nothing in its text changes.
            if isinstance(json.loads(anchor["datum"])[2], int):
                hold(not isinstance(seat, list) or seat in held, STAYS, [anchor, seat])
                continue
            hold(
                seat == held[0] if held else not isinstance(seat, list),
                STAYS,
                [anchor, seat, held, drawn],
            )
