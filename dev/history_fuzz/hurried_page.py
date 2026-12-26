"""The page a hurried person works on: paragraphs, three questions, a letter, and a form
whose script changes its fields as its buttons are pressed. The agent rewrites it."""

from copy import deepcopy

WORDS = "amber basil cedar delta ember fjord grove hazel iris jade kelp lotus".split()

SCRIPT = """<script>
  const form = document.querySelector("#play form");
  // Leaf fires this again as it fills the form in, and whatever a script sets then stands
  // over the person's own words, so only a person's press sets the words here.
  form.addEventListener("change", ({ target, isTrusted }) => {
    if (isTrusted && target.name === "dust" && target.value === "take") form.words.value = "Hang a sheet.";
    if (isTrusted && target.name === "dust" && target.value === "refuse") form.words.value = "Leave it be.";
    if (target.name === "thanks") form.close.value = target.checked ? "With thanks" : "";
  });
  document.getElementById("preset").addEventListener("click", () => {
    form.size.value = "9"; form.words.value = "Nine sheets.";
    form.size.dispatchEvent(new Event("change", { bubbles: true }));
  });
</script>"""


class Source:
    def __init__(self):
        self.count = 0
        self.paras = {f"p{n}": self.words(18) for n in range(9)}
        self.first = []
        self.options = {"opt": ["oa", "ob", "oc"], "how": ["ha", "hb"], "optm": ["ma", "mb", "mc"]}
        self.letter = {n: f"{n}: First words." for n in ("a1", "b2", "c3")}
        self.lead = {"opt": 0, "how": 0, "optm": 0}
        self.rows = {"r1": "Delete", "r2": "Keep", "r3": None}
        self.cards = ["k1", "k2", "k3"]

    def words(self, n):
        self.count += 1
        return " ".join(f"{WORDS[(self.count + i) % 12]}{self.count}x{i}" for i in range(n))

    def copy(self):
        return deepcopy(self)

    def change(self, p, kinds=("add", "drop", "reword", "options", "letter", "lead", "rows", "cards")):
        kind = p.of(kinds)
        if kind == "add":
            self.first.append(self.words(30))
        elif kind == "drop" and self.first:
            self.first.pop()
        elif kind == "options":
            group = p.of(["opt", "how", "optm"])
            self.options[group].append(self.options[group].pop(0))
            kind += f" {group}"
        elif kind == "letter":
            name = p.of(list(self.letter))
            self.count += 1
            self.letter[name] = f"{name}: Agent v{self.count}."
        elif kind == "lead":
            group = p.of(["opt", "how", "optm"])
            self.lead[group] = (self.lead[group] + 1) % 3
            kind += f" {group}"
        elif kind == "rows":
            row = p.of(list(self.rows))
            proposed = {"Delete": "Keep", "Keep": None, None: "Delete"}[self.rows.pop(row)]
            self.rows[row] = proposed
            kind += f" {row}"
        elif kind == "cards":
            self.cards.append(self.cards.pop(0))
        else:
            at = p.of(["p6", "p7", "p8"])
            self.paras[at] = self.words(18)
            kind = f"reword {at}"
        return kind

    def group(self, name, title):
        lead = "".join(f"<p>{self.lead_words(name, n)}</p>" for n in range(self.lead[name]))
        options = "".join(f'<lf-option id="{o}">{o.upper()} choice</lf-option>' for o in self.options[name])
        many = " multiple" if name == "optm" else ""
        return f'<lf-group id="g-{name}" label="{title}"><h2>{title}</h2>{lead}<lf-options id="{name}"{many}>{options}</lf-options></lf-group>\n'

    def lead_words(self, name, n):
        return f"About {name} {n}, " + " ".join(WORDS)

    def table(self):
        row = lambda r, a: f'<tr id="{r}"{f' data-answer="{a}"' if a else ""}><td>Branch {r}</td><td>Old</td></tr>'
        return (
            '<lf-group id="g-rows"><h2>Which branches?</h2><lf-table id="rows" answers="Delete, Keep"><table><thead><tr><th>Branch</th><th>Age</th></tr></thead><tbody>'
            + "".join(row(r, a) for r, a in self.rows.items())
            + "</tbody></table></lf-table></lf-group>\n"
        )

    def board(self):
        cards = "".join(f'<lf-card id="{k}">Card {k}</lf-card>' for k in self.cards)
        return f'<lf-board id="bd"><lf-column id="ca" label="Later">{cards}</lf-column><lf-column id="cb" label="Now"></lf-column></lf-board>\n'

    def html(self):
        para = lambda i: f'<p id="{i}">{self.paras[i]}</p>\n'
        letter = "\n\n".join(self.letter.values())
        return (
            '<!doctype html>\n<html lang="en"><head><title>Hurried</title></head><body><main>\n<h1 id="h">Hurried</h1>\n'
            + "".join(f"<p>{x}</p>\n" for x in self.first)
            + para("p0") + para("p1") + para("p2")
            + self.group("opt", "Which one?") + para("p3")
            + self.group("how", "How then?") + para("p4")
            + self.group("optm", "Which of these?") + para("p5")
            + f'<lf-draft id="dr"><pre>\n{letter}</pre></lf-draft>\n' + para("p6")
            + '<lf-group id="g-play" label="Your letter?"><lf-playground id="play" label="Your letter"><form>'
            '<label>Words <textarea name="words">Keep it down.</textarea></label>'
            '<label>Size <input name="size" value="1"></label>'
            '<fieldset><legend>Dust</legend><label><input type="radio" name="dust" value="take"> Take it</label>'
            '<label><input type="radio" name="dust" value="refuse"> Refuse it</label></fieldset>'
            '<label>Close <input name="close"></label><label><input type="checkbox" name="thanks"> Add thanks</label>'
            '<button type="button" id="preset">Nine</button><button>Use it</button></form></lf-playground></lf-group>\n'
            + para("p7") + self.table() + self.board() + para("p8") + SCRIPT + "</main></body></html>\n"
        )
