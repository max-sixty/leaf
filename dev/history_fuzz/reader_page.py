"""The page a reader comments on and answers: the author's blocks of words, the edits an
agent makes to them, and where a passage should stand after each. It shares no code with
Leaf's own readings: a passage is letters of blocks, a letter being any character but a
space."""

from copy import deepcopy
from html import escape

NOUNS = "amber basil cedar delta ember fjord grove hazel iris jade kelp lotus".split()
ODD = ["naïve", "don’t", "—", "café", "50%", "(so)", "“quoted”", "a&b", "x<y", "🐝", "日本語", "e\u0301tude"]
SAME = ["the", "plan", "is", "ready"]
THEMES = {
    "none": [],
    "ui": ["ui"],
    "reading": ["reading"],
}
CODE = [
    "def total(rows):",
    "    count = 0",
    "    for row in rows:",
    "        count += row.size",
    "    return count",
    "",
    "print(total([]))",
]


def letters(words):
    return "".join(words.split())


class Block:
    """Words of the author's in one element. `runs` are pieces of text, each with the
    inline tag round it or none, and `pre` keeps its spaces."""

    def __init__(self, name, runs, *, tag="p", ident=True, pre=False):
        self.name, self.runs, self.tag, self.ident, self.pre = name, runs, tag, ident, pre

    @property
    def text(self):
        return "".join(text for _, text in self.runs)

    @property
    def letters(self):
        return letters(self.text)

    def html(self, tag=None):
        inside = "".join(
            f"<{t}{' href=#h0' if t == 'a' else ''}>{escape(s)}</{t}>" if t else escape(s)
            for t, s in self.runs
        )
        ident = f' id="{self.name}"' if self.ident else ""
        return f'<{tag or self.tag}{ident} data-b="{self.name}">{inside}</{tag or self.tag}>'


class Doc:
    """One version of the page: `parts`, each a kind and what it holds."""

    def __init__(self, p, theme, foot, card):
        self.theme, self.count = theme, 0
        self.p = p
        self.parts = [("h1", [Block("h0", [(None, "A page of plans")], tag="h1")])]
        kinds = ["para", "para", "list", "para", "table", "para", "code", "quote", "para"]
        kinds += ["para"] * p.below(4) + ["olist"] * p.below(2)
        if card:
            kinds.insert(2 + p.below(5), "card")
        for kind in kinds:
            self.parts.append(self.make(kind))
        self.parts.insert(len(self.parts) // 2, ("ask", []))
        self.foot = [self.block()] + ([self.block()] if p.chance(50) else []) if foot else []
        self.widgets = {"opt": {}, "optm": {}, "play": {}}
        self.labels = {o: o.upper() for o in ("oa", "ob", "oc", "ma", "mb", "mc")}
        self.settled = set()
        self.p = None

    def copy(self, p):
        twin = deepcopy(self)
        twin.p = p
        return twin

    # Words

    def word(self):
        p = self.p
        self.count += 1
        if p.chance(12):
            return p.of(ODD)
        if p.chance(10):
            return p.of(SAME)
        return f"{p.of(NOUNS)}{self.count}"

    def words(self, n):
        return " ".join(self.word() for _ in range(n))

    def runs(self, long=False):
        p = self.p
        runs = []
        for _ in range(1 + p.below(4)):
            tag = p.of([None, None, None, "em", "strong", "code", "a"])
            n = 1 + p.below(4) if tag else 2 + p.below(30 if long else 9)
            runs.append((tag, self.words(n)))
        if p.chance(20):
            runs.append((None, " ".join(SAME)))
        # A space between runs stands in the plain one, or in neither where they touch.
        spaced = []
        for i, (tag, text) in enumerate(runs):
            if i and not p.chance(8):
                spaced.append((None, p.of([" ", " ", "\n  ", "\u00a0"])))
            spaced.append((tag, text))
        return spaced

    def block(self, tag="p", long=None, prefix="p"):
        self.count += 1
        long = self.p.chance(35) if long is None else long
        return Block(
            f"{prefix}{self.count}", self.runs(long), tag=tag, ident=self.p.chance(60)
        )

    def cell(self):
        self.count += 1
        return Block(
            f"c{self.count}",
            [(None, self.words(1 + self.p.below(3)))],
            tag="td",
            ident=self.p.chance(15),
        )

    def make(self, kind):
        p = self.p
        if kind == "para":
            return kind, [self.block()]
        if kind in ("list", "olist"):
            return kind, [self.block("li", False, "li") for _ in range(3 + p.below(3))]
        if kind == "table":
            wide = 2 + p.below(3)
            return kind, [[self.cell() for _ in range(wide)] for _ in range(3 + p.below(3))]
        if kind == "code":
            self.count += 1
            return kind, [Block(f"k{self.count}", [(None, "\n".join(CODE))], tag="code", pre=True)]
        if kind == "quote":
            return kind, [self.block()]
        if kind == "card":
            shade = self.block(prefix="s")
            shade.ident = True
            return kind, [shade, self.block(tag="span", long=False, prefix="s")]
        raise AssertionError(kind)

    # What it holds

    def blocks(self):
        for _, held in [*self.parts, ("foot", self.foot)]:
            for one in held:
                yield from one if isinstance(one, list) else [one]

    def by_name(self):
        return {b.name: b for b in self.blocks()}

    def html(self):
        out = []
        for kind, held in self.parts:
            if kind in ("h1", "para"):
                out.append(held[0].html())
            elif kind in ("list", "olist"):
                tag = "ul" if kind == "list" else "ol"
                out.append(f"<{tag}>" + "\n".join(b.html() for b in held) + f"</{tag}>")
            elif kind == "table":
                rows = "".join(
                    "<tr>" + "".join(c.html() for c in row) + "</tr>\n" for row in held
                )
                out.append(f"<table><tbody>{rows}</tbody></table>")
            elif kind == "code":
                [b] = held
                lang = " class=language-python" if int(b.name[1:]) % 2 else ""
                out.append(f'<pre><code{lang} data-b="{b.name}">{escape(b.text)}</code></pre>')
            elif kind == "ask":
                out.append(self.asks())
            elif kind == "quote":
                out.append(f"<blockquote>{held[0].html()}</blockquote>")
            elif kind == "card":
                shade, light = held
                out.append(
                    f'<x-card id="card"><template shadowrootmode="open"><style>:host{{display:block;'
                    f'border:1px solid}}</style>{shade.html()}<slot></slot></template>{light.html()}</x-card>'
                )
        foot = "".join(b.html() for b in self.foot)
        return (
            '<!doctype html>\n<html lang="en"><head><title>Plans</title></head><body><main>\n'
            + "\n".join(out)
            + f"\n</main></body>{foot}</html>\n"
        )

    def asks(self):
        settled = lambda w: " settled" if w in self.settled else ""
        choices = lambda names: "".join(
            f'<lf-option id="{o}">{escape(self.labels[o])}</lf-option>' for o in names
        )
        return (
            f'<lf-group id="g-opt"><h2>Which one?</h2><lf-options id="opt"{settled("opt")}>'
            f'{choices(["oa", "ob", "oc"])}</lf-options></lf-group>\n'
            f'<lf-group id="g-optm"><h2>Which of these?</h2><lf-options id="optm" multiple{settled("optm")}>'
            f'{choices(["ma", "mb", "mc"])}</lf-options></lf-group>\n'
            f'<lf-group id="g-play"><h2>How should it look?</h2><lf-playground id="play"{settled("play")}><form>'
            '<label>Name <input name="name"></label> <label>Why <textarea name="why"></textarea></label>'
            '<label><input type="radio" name="tone" value="warm"> Warm</label>'
            '<label><input type="radio" name="tone" value="cool"> Cool</label>'
            '<label><input type="checkbox" name="wide"> Wide</label>'
            "<footer><button>Use this</button></footer></form></lf-playground></lf-group>\n"
        )

    # What the agent changes

    def named(self, kinds):
        return [i for i, (kind, _) in enumerate(self.parts) if kind in kinds]

    def add_part(self, at=None):
        at = 1 + self.p.below(len(self.parts)) if at is None else at
        self.parts.insert(at, self.make("para"))
        return f"a paragraph before part {at}"

    def drop_part(self, but=()):
        at = [
            i
            for i in self.named(["para", "quote"])
            if not {b.name for b in self.parts[i][1]} & set(but)
        ]
        if len(at) < 3:
            return self.add_part()
        i = self.p.of(at)
        del self.parts[i]
        return f"part {i} gone"

    def move_part(self):
        at = self.p.of(self.named(["para", "list", "table", "quote", "code"]))
        part = self.parts.pop(at)
        to = 1 + self.p.below(len(self.parts))
        self.parts.insert(to, part)
        return f"{part[0]} moved from {at} to {to}"

    def around(self, passage):
        """Rewrite the words of a passage's block round it, keeping the passage."""
        p = self.p
        name = p.of(passage)[0]
        block = self.by_name().get(name)
        if block is None:
            return self.add_part()
        pieces = [q for q in passage if q[0] == name]
        start, end = pieces[0][1], pieces[-1][2]
        if block.pre:
            lines = block.text.split("\n")
            self.count += 1
            n = p.below(len(lines) + 1)
            lines.insert(n, f"    # note {self.count}")
            block.runs = [(None, "\n".join(lines))]
            return f"a line added to {name}"
        before, middle, after = cut(block.runs, start, end)
        how = p.below(6)
        if how == 0:
            before = [(None, self.words(1 + p.below(6)) + " ")]
        elif how == 1:
            after = [(None, " " + self.words(1 + p.below(6)))]
        elif how == 2:
            before, after = (
                [(None, self.words(1 + p.below(5)) + " ")],
                [(None, " " + self.words(1 + p.below(5)))],
            )
        elif how == 3:
            before = [(None, self.words(2) + " "), *before]
        elif how == 4:
            # The same words, dressed anew.
            middle = [(p.of(["em", "strong"]), "".join(t for _, t in middle))]
        else:
            before = []
        block.runs = [*before, *middle, *after]
        return f"{name} rewritten round the passage, {how}"

    def within(self, passage):
        """Change a word of the passage itself."""
        p = self.p
        name, start, end = p.of(passage)
        block = self.by_name().get(name)
        if block is None or block.pre or end - start < 2:
            return self.around(passage)
        before, middle, after = cut(block.runs, start, end)
        at = 1 + p.below(end - start - 1)
        self.count += 1
        text = "".join(t for _, t in middle)
        spot = place(text, at)
        middle = [(None, f"{text[:spot]}zz{self.count} {text[spot:]}")]
        block.runs = [*before, *middle, *after]
        return f"{name} changed inside the passage"

    def again(self, passage):
        """A second paragraph that says the passage's words too."""
        name, start, end = passage[0]
        block = self.by_name().get(name)
        if block is None:
            return self.add_part()
        _, middle, _ = cut(block.runs, start, end)
        self.count += 1
        said = "".join(t for _, t in middle)
        twin = Block(
            f"p{self.count}", [(None, f"{self.words(2)} {said} {self.words(2)}")], ident=self.p.chance(50)
        )
        at = 1 + self.p.below(len(self.parts))
        self.parts.insert(at, ("para", [twin]))
        return f"{name}'s words said again before part {at}"

    def rows(self):
        p = self.p
        at = self.named(["table"])
        held = self.parts[p.of(at)][1]
        kind = p.below(4)
        if kind == 0:
            held.insert(p.below(len(held) + 1), [self.cell() for _ in held[0]])
        elif kind == 1:
            held.insert(p.below(len(held)), held.pop(p.below(len(held))))
        elif kind == 2:
            for row in held:
                row.insert(0, self.cell())
        elif len(held) > 2:
            del held[p.below(len(held))]
        return f"table change {kind}"

    def items(self):
        p = self.p
        held = self.parts[p.of(self.named(["list"]))][1]
        kind = p.below(3)
        if kind == 0:
            held.insert(p.below(len(held) + 1), self.block("li", False, "li"))
        elif kind == 1:
            held.insert(p.below(len(held)), held.pop(p.below(len(held))))
        elif len(held) > 2:
            del held[p.below(len(held))]
        return f"list change {kind}"


def place(text, n):
    """Where letter `n` of a text stands in it."""
    left = n
    for i, c in enumerate(text):
        if not c.isspace():
            if left == 0:
                return i
            left -= 1
    return len(text)


def cut(runs, start, end):
    """The runs before letter `start`, from there to letter `end`, and after."""
    out, n = ([], [], []), 0
    for tag, text in runs:
        size = len(letters(text))
        a, b = place(text, max(0, start - n)), place(text, max(0, end - n))
        if start <= n:
            a = 0
        if end - n >= size and end > n:
            b = len(text) if end - n > size else place_after(text, size)
        if end <= n:
            b = a = 0
        for to, piece in zip(out, (text[:a], text[a:max(a, b)], text[max(a, b):]), strict=True):
            if piece:
                to.append((tag, piece))
        n += size
    return out


def place_after(text, n):
    """The place just after letter `n`, counted from one."""
    left = n
    for i, c in enumerate(text):
        if not c.isspace():
            left -= 1
            if left == 0:
                return i + 1
    return 0


def stands(doc, passage, said):
    """Where a passage made of `said`'s letters should stand in `doc`: its pieces, or
    None where nothing there says it whole, or "either" where more than one place does."""
    held = [(b.name, b.letters) for b in doc.blocks()]
    whole = "".join(text for _, text in held)
    names = {b.name: b for b in doc.blocks()}
    # The passage where it was, if its blocks still say it there side by side.
    first = passage[0][0]
    found, at = [], whole.find(said)
    while at >= 0:
        found.append(at)
        at = whole.find(said, at + 1)
    pieces = []
    for at in found:
        n, here = 0, []
        for name, text in held:
            a, b = max(at, n), min(at + len(said), n + len(text))
            if a < b:
                here.append([name, a - n, b - n])
            n += len(text)
        pieces.append(here)
    return pieces, [q for q in pieces if q[0][0] == first and [x[0] for x in q] == [x[0] for x in passage]], first in names
