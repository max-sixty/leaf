"""The page `engines.py` plays: `hurried.py`'s, with passages to select in every kind of
place a page holds words, and controls of the author's own to pass with Tab."""

from hurried_page import Source

CODE = [
    "def sweep(room):",
    '    dust = ["shelf", "sill"]',
    "    for place in dust:",
    "        room.clean(place)",
    "    return room",
]
# The paragraphs only `engines.py` selects in and writes on.
SPARE = [f"q{n}" for n in range(12)]


class Page(Source):
    def __init__(self):
        super().__init__()
        self.free = {q: self.words(22) for q in SPARE}
        self.cells = [[self.words(2) for _ in range(3)] for _ in range(3)]
        self.code = list(CODE)
        # Paragraphs a version put before a spare one.
        self.above: dict[str, list[str]] = {}

    def place(self, p, name, where):
        """A version that changes the page above, at or below the paragraph `name`."""
        n = SPARE.index(name)
        if where == "at":
            self.free[name] = f"{self.free[name]} {self.words(p.of([3, 40]))}"
            return f"adds words to {name}"
        if where == "above":
            how = p.of(["top", "near", "near", "gone"])
            if how == "top":
                self.first.append(self.words(p.of([10, 60])))
                return "adds a paragraph at the top"
            to = SPARE[p.below(n + 1)]
        else:
            how, to = "near", SPARE[min(len(SPARE) - 1, n + 1 + p.below(3))]
            if to == name:
                self.paras["p8"] = self.words(30)
                return "rewords p8, below"
        if how == "gone" and self.above:
            gone = p.of(sorted(self.above))
            del self.above[gone]
            return f"takes out what stood before {gone}"
        self.above.setdefault(to, []).append(self.words(p.of([8, 30, 80])))
        return f"adds a paragraph before {to}"

    def spares(self, names):
        out = ""
        for q in names:
            out += "".join(f"<p>{x}</p>\n" for x in self.above.get(q, []))
            out += f'<p id="{q}">{self.free[q]}</p>\n'
        return out

    def html(self):
        rows = "".join("<tr>" + "".join(f"<td>{c}</td>" for c in row) + "</tr>" for row in self.cells)
        table = f'<table id="tb"><thead><tr><th>Room</th><th>Dust</th><th>Day</th></tr></thead><tbody>{rows}</tbody></table>\n'
        code = '<lf-code id="cd"><pre><code class="language-python">' + "\n".join(self.code) + "\n</code></pre></lf-code>\n"
        own = (
            '<p><a id="ln" href="#q6">A link down</a> <button type="button" id="bt">A button</button> '
            '<label>Note <input id="nt"></label></p>\n<details id="mo"><summary id="su">More</summary><p>Folded words here.</p></details>\n'
        )
        page = super().html()
        page = page.replace('<p id="p3">', self.spares(SPARE[:4]) + table + '<p id="p3">', 1)
        page = page.replace('<p id="p5">', self.spares(SPARE[4:8]) + code + own + '<p id="p5">', 1)
        return page.replace('<p id="p8">', self.spares(SPARE[8:]) + '<p id="p8">', 1)
