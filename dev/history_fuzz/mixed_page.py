"""The page `mixed.py` plays on, as the agent has it: a random handful of `PARTS`, which
`change` rewrites. `near` names the thing the person is at, so that a version meets it.

A part is one entry of `PARTS` (its packages and the questions in it), one method that
writes its markup, and, where a version can change it, one entry of `KINDS`."""

import re
import json
from copy import deepcopy

WORDS = "amber basil cedar delta ember fjord grove hazel iris jade kelp lotus".split()
# Each part: the packages it needs, and the questions that stand in it.
PARTS = {
    "one": (("ui",), ("qa",)),
    "many": (("ui",), ("qm",)),
    "deck": (("deck", "ui"), ("da", "dm", "db")),
    "tabs": (("ui",), ("ta",)),
    "fold": (("ui",), ("fa",)),
    "pane": (("ui", "detail"), ("pa",)),
    "asked": (("ui",), ("qf",)),
    "letter": (("ui",), ()),
    "form": (("playground",), ()),
    "table": (("table",), ()),
    "board": (("ui",), ()),
    "said": (("ui",), ()),
    "diff": (("diff",), ()),
    "chart": (("ui",), ()),
    "diagram": (("diagram",), ()),
    "tree": (("file-tree",), ()),
    "file": (("file-editor",), ()),
}
MANY = {"qm", "dm"}
PLACE = {q: part for part, (_, qs) in PARTS.items() for q in qs}
# What a comment can be on inside a widget that draws its parts.
DRAWN = {"diff": "df", "chart": "ch", "diagram": "dg", "tree": "tr"}
# What a version can do to the thing the person is at.
KINDS = {
    "question": ["order", "drop", "add", "reword", "restate", "settle", "settle", "take out", "take out", "lead", "title"],
    "passage": ["reword passage", "take out", "above", "after"],
    "letter": ["letter reword", "letter add", "letter drop", "take out", "above", *(f"letter {x}" for x in ("join", "join", "split", "split", "swap", "move", "turn"))],
    "form": ["form start", "form label", "take out", "above"],
    "table": ["row order", "row reword", "row drop", "take out"],
    "board": ["card order", "card reword", "take out"],
    "drawn": ["item reword", "item order", "item drop", "take out"],
    "said": ["above", "take out"],
    "file": ["above", "above", "take out"],
}


class Page:
    def __init__(self, parts):
        self.count = 0
        self.parts = list(parts)
        self.above: list[str] = []
        self.paras = {f"p{n}": self.words(12) for n in range(len(self.parts) + 3)}
        self.questions = {q: [f"{q}{x}" for x in "xyz"] for part in parts for q in PARTS[part][1]}
        self.names = {o: self.words(2) for os in self.questions.values() for o in os}
        self.titles = {q: f"Which {q}" for q in self.questions}
        self.lead: dict[str, str] = {}
        self.settled: set[str] = set()
        self.restated: set[str] = set()
        # Whether the next change to the letter replaces what the person saved in it.
        self.rewrites = False
        self.gone: set[str] = set()
        # Paragraphs of a few sentences, and the one the person last typed in.
        self.letter = {n: [self.sentence() for _ in range(3)] for n in ("a1", "b2", "c3")}
        self.typed_in = "c3"
        self.start = {"title": "A title", "note": "As it is."}
        self.label = 0
        self.rows = {f"r{n}": self.words(2) for n in range(1, 4)}
        self.cards = {f"k{n}": self.words(2) for n in range(1, 4)}
        self.items = [self.words(2) for _ in range(5)]
        self.sides = self.words(4), self.words(4)
        # Ids whose standing answer a version may have changed the reading of, for good.
        self.touched: set[str] = set()

    def words(self, n):
        self.count += 1
        return " ".join(f"{WORDS[(self.count * 5 + i) % 12]}{self.count}q{i}" for i in range(n))

    def sentence(self):
        """One that begins with a capital, without which none ends before it."""
        return self.words(3 + self.count % 3).capitalize() + "."

    def copy(self):
        return deepcopy(self)

    def kind_of(self, at):
        if at in self.questions:
            return "question"
        if at in self.paras:
            return "passage"
        if at in DRAWN.values():
            return "drawn"
        return {"dr": "letter", "pg": "form", "rows": "table", "bd": "board", "s1": "said", "ed": "file"}.get(at)

    def there(self):
        """The ids a version can meet."""
        ids = {"letter": "dr", "form": "pg", "table": "rows", "board": "bd", "said": "s1", "file": "ed", **DRAWN}
        return [*self.questions, *self.paras, *(ids[p] for p in self.parts if p in ids)]

    def change(self, p, near=None):
        """One change, said in a few words."""
        self.restated = set()
        try:
            return self.changed(p, near)
        finally:
            self.rewrites = False

    def changed(self, p, near):
        if self.gone and p.chance(60):
            back = p.of(sorted(self.gone))
            self.gone.discard(back)
            return f"bring back {back}"
        at = near if near in self.there() else p.of(self.there())
        kind = p.of(KINDS[self.kind_of(at)])
        if kind == "above":
            if len(self.above) < 2:
                self.above.append(self.words(20))
            else:
                self.above.pop()
        elif kind == "take out":
            self.gone.add(at)
            self.touched.add(at)
        elif kind == "after":
            other = p.of(list(self.paras))
            self.paras[other] = self.words(12) if other != at else self.paras[at] + " " + self.words(3)
        elif kind == "reword passage":
            self.paras[at] = self.words(12)
        elif at in self.questions:
            self.question_changes(p, at, kind)
        elif kind.startswith("letter"):
            self.touched.add(at)
            self.letter_changes(p, kind)
            if self.rewrites:
                self.restated = {"dr"}
        elif kind == "form start":
            self.touched.add(at)
            self.start[p.of(["title", "note"])] = self.words(2)
        elif kind == "form label":
            self.label += 1
        elif kind.startswith(("row", "card")):
            held = self.rows if kind[0] == "r" else self.cards
            it = p.of(list(held))
            if kind.endswith("reword"):
                held[it] = self.words(2)
            elif kind.endswith("drop") and len(held) > 2:
                del held[it]
                self.touched.add(at)
            else:
                held[it] = held.pop(it)
        else:
            n = p.below(len(self.items))
            if kind == "item reword":
                self.items[n] = self.words(2)
            elif kind == "item drop" and len(self.items) > 3:
                self.items.pop(n)
            else:
                self.items.append(self.items.pop(n))
        return f"{kind} {at}"

    def question_changes(self, p, q, kind):
        options = self.questions[q]
        option = p.of(options)
        if kind == "drop" and len(options) > 2:
            options.remove(option)
            self.touched.add(q)
        elif kind == "add":
            self.count += 1
            new = f"{q}n{self.count}"
            options.insert(p.below(len(options) + 1), new)
            self.names[new] = self.words(2)
        elif kind == "reword":
            self.names[option] = self.words(2)
        elif kind == "restate":
            self.restated = {p.of([q, option])}
            self.touched.add(q)
        elif kind == "settle":
            self.settled ^= {q}
            self.touched.add(q)
        elif kind == "lead":
            self.lead[q] = "" if self.lead.get(q) else self.words(20)
        elif kind == "title":
            self.titles[q] = f"Which {q} {self.words(1)}"
        else:
            options.append(options.pop(0))

    def letter_changes(self, p, kind):
        """What an agent does to a text it tightens. No word goes but by `reword` and `drop`."""
        blocks = list(self.letter)
        block = self.typed_in if self.typed_in in blocks and p.chance(60) else p.of(blocks)
        said = self.letter[block]
        # Mostly the end of the paragraph, where people go on writing.
        n = max(0, len(said) - 2) if p.chance(60) else p.below(max(1, len(said) - 1))
        if any(re.search(r"\br\d", x) for x in (said if kind == "letter drop" else said[n:])):
            # Never the person's own words, once the agent has taken them up.
            kind = p.of(["letter turn", "letter add"])
        if kind == "letter drop" and len(blocks) > 2:
            del self.letter[block]
        elif kind == "letter reword":
            said[min(n, len(said) - 1)] = self.sentence()
        elif kind == "letter join" and len(said) > 1:
            said[n : n + 2] = [said[n][:-1] + ", and " + said[n + 1][0].lower() + said[n + 1][1:]]
        elif kind == "letter split":
            it = p.of([len(said) - 1, n])
            words = said[it].split()
            half = len(words) // 2
            said[it : it + 1] = [" ".join(words[:half]).rstrip(".,") + ".", " ".join(words[half:]).removeprefix("and ").capitalize()]
        elif kind == "letter swap" and len(said) > 1:
            said[n], said[n + 1] = said[n + 1], said[n]
        elif kind == "letter move" and len(said) > 1:
            self.letter[p.of([b for b in blocks if b != block])].append(said.pop(min(n + 1, len(said) - 1)))
        elif kind == "letter turn":
            self.letter = {b: self.letter[b] for b in [*blocks[1:], blocks[0]]}
        else:
            self.letter[f"n{self.count}"] = [self.sentence()]

    def take_up(self, text):
        """The letter as the person saved it, for the agent to write on from."""
        self.letter = {f"t{n}": re.split(r"(?<=\.) ", block) for n, block in enumerate(text.strip().split("\n\n")) if block.strip()}

    def letter_text(self):
        return "\n\n".join(" ".join(said) for said in self.letter.values())

    # The markup

    def question(self, q, level="h2"):
        if q in self.gone:
            return ""
        mark = lambda i: " restated" if i in self.restated else ""
        options = "".join(f'<lf-option id="{o}"{mark(o)}>{self.names[o]}</lf-option>' for o in self.questions[q])
        attrs = (" multiple" if q in MANY else "") + (" settled" if q in self.settled else "") + mark(q)
        lead = f"<p>{self.lead[q]}</p>" if self.lead.get(q) else ""
        title = self.titles[q]
        if q == "qf":
            # A field of the page's own, which Leaf keeps nothing of.
            lead += '<p><label>For how long? <input id="own" size="40"></label></p>'
        return f'<lf-group id="g-{q}" label="{title}"><{level}>{title}</{level}>{lead}<lf-options id="{q}"{attrs}>{options}</lf-options></lf-group>\n'

    def part_one(self):
        return self.question("qa")

    def part_asked(self):
        return self.question("qf")

    def part_many(self):
        return self.question("qm")

    def part_deck(self):
        return f'<lf-deck id="deck">{"".join(self.question(q, "h3") for q in ("da", "dm", "db"))}</lf-deck>\n'

    def part_tabs(self):
        return f'<lf-tabs id="tabs"><lf-tab id="t-0" label="First"><p>Nothing to answer.</p></lf-tab><lf-tab id="t-ta" label="Second"><div>{self.question("ta", "h3")}<p>End.</p></div></lf-tab></lf-tabs>\n'

    def part_fold(self):
        return f'<details id="fold"><summary id="fold-top">More to weigh</summary><div>{self.question("fa", "h3")}<p>End.</p></div></details>\n'

    def part_pane(self):
        return f'<lf-pane id="pane" label="Record"><div><p>A record.</p>{self.question("pa", "h3")}</div></lf-pane>\n'

    def part_letter(self):
        return "" if "dr" in self.gone else f'<lf-draft id="dr"{" restated" if "dr" in self.restated else ""}><pre>\n{self.letter_text()}</pre></lf-draft>\n'

    def part_form(self):
        if "pg" in self.gone:
            return ""
        more = f" {self.label}" if self.label else ""
        return (
            '<lf-group id="g-pg" label="Which look?"><h2>Which look?</h2><lf-playground id="pg" label="Which look?"><form>'
            f'<label>Title{more} <input name="title" value="{self.start["title"]}"></label>'
            f'<label>Note{more} <textarea name="note">{self.start["note"]}</textarea></label>'
            '<label><input type="checkbox" name="bold"> Bold</label><label><input type="checkbox" name="wide"> Wide</label>'
            '<button id="pg-use">Use this</button></form></lf-playground></lf-group>\n'
        )

    def part_table(self):
        if "rows" in self.gone:
            return ""
        rows = "".join(f'<tr id="{r}"><td>{words}</td><td>Old</td></tr>' for r, words in self.rows.items())
        return f'<lf-group id="g-rows" label="Which branches?"><h2>Which branches?</h2><lf-table id="rows" answers="Delete, Keep"><table><thead><tr><th>Branch</th><th>Age</th></tr></thead><tbody>{rows}</tbody></table></lf-table></lf-group>\n'

    def part_board(self):
        if "bd" in self.gone:
            return ""
        cards = "".join(f'<lf-card id="{k}" label="Card {k}">{words}</lf-card>' for k, words in self.cards.items())
        return f'<lf-board id="bd"><lf-column id="ca" label="Later">{cards}</lf-column><lf-column id="cb" label="Now"></lf-column></lf-board>\n'

    def part_said(self):
        old, new = self.sides
        return "" if "s1" in self.gone else f'<lf-suggestion id="s1"><lf-old><p id="s1-old">{old}</p></lf-old><lf-new><p id="s1-new">{new}</p></lf-new></lf-suggestion>\n'

    def part_diff(self):
        if "df" in self.gone:
            return ""
        body = "".join(f"+{x}\n" for x in self.items)
        return f'<lf-diff id="df"><pre>\ndiff --git a/a.py b/a.py\n--- a/a.py\n+++ b/a.py\n@@ -1,1 +1,{len(self.items) + 1} @@\n top\n{body}</pre></lf-diff>\n'

    def part_chart(self):
        if "ch" in self.gone:
            return ""
        rows = json.dumps([{"name": x, "n": 5 + n} for n, x in enumerate(self.items)])
        return f'<lf-chart id="ch" data-height="220"><pre>\n{{ariaLabel: "Bars", marks: [Plot.barX({rows}, {{x: "n", y: "name", ariaLabel: "name"}})]}}</pre></lf-chart>\n'

    def part_diagram(self):
        if "dg" in self.gone:
            return ""
        # A node goes by its words, so that one moved is the same one.
        nodes = "".join(f"  {x.split()[0]}[{x}]\n" for x in self.items)
        links = "".join(f"  {a.split()[0]} --&gt; {b.split()[0]}\n" for a, b in zip(self.items, self.items[1:]))
        return f'<lf-diagram id="dg"><pre>\nflowchart LR\n  accTitle: Steps\n  accDescr: One after another.\n{nodes}{links}</pre></lf-diagram>\n'

    def part_tree(self):
        return "" if "tr" in self.gone else '<lf-file-tree id="tr" source="names" label="Files"></lf-file-tree>\n'

    def part_file(self):
        return "" if "ed" in self.gone else '<lf-file-editor id="ed" source="notes"></lf-file-editor>\n'

    def files(self):
        """What the tree draws, as `leaf data set` takes it."""
        return {"files": [{"path": f"src/{x.replace(' ', '-')}.py", "status": "modified", "additions": 1, "deletions": 1} for x in self.items]}

    def html(self):
        para = lambda i: "" if i in self.gone else f'<p id="{i}">{self.paras[i]}</p>\n'
        ids = list(self.paras)
        body = para(ids[0])
        for n, part in enumerate(self.parts):
            body += getattr(self, f"part_{part}")() + para(ids[n + 1])
        return (
            '<!doctype html>\n<html lang="en"><head><title>Mixed</title></head><body><main>\n<h1 id="h">Mixed</h1>\n'
            + "".join(f"<p>{x}</p>\n" for x in self.above)
            + body
            + "".join(para(i) for i in ids[len(self.parts) + 1 :])
            + "</main></body></html>\n"
        )
