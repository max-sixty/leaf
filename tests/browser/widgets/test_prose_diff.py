"""Rendered Markdown prose diff (`lf-prose-diff`): reflow invariance, table column
alignment, formatting/link marks, atomic inline and display math typesetting, folding
unchanged stretches, the reader's presses on the folds, a file's own HTML and media,
live data updates, and commenting on rendered diff words."""

import re
import shutil

import pytest
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    consume_browser_errors,
    example_media,
    leaf_page,
    open_page,
    panel_field,
    root_overflow,
    select_words,
    sending,
    write,
)

from leaf.log import event_log as events_model
from leaf.records import page_data as page_data_model

pytestmark = pytest.mark.shifts_unsurveyed


BEFORE_MD = """# Pricing overview

Paragraph one stays the same.

Paragraph two stays the same.

Paragraph three stays the same.

Paragraph four stays the same.

At the end of each turn, sparkjoy asks the model whether to compact and, if so, compacts the session.

Without sparkjoy, you need to judge the best time to compact and mark it *important*.

| model | a cached read, per 1M tokens | a cache write, in cached reads | an output token, in cached reads |
| --- | --- | --- | --- |
| Opus 5.5 | $0.20 | 40 | 100 |
| Sonnet 5.5 | $0.10 | 40 | 100 |

Closing paragraph stays the same.
"""

AFTER_MD = """# Pricing overview

Paragraph one stays the same.

Paragraph two stays the same.

Paragraph three stays the same.

Paragraph four stays the same.

At the end of each turn, sparkjoy asks the model whether to compact and, if so,
compacts the session.

Without sparkjoy, you have to judge the right moment to compact and mark it **important**.

| Model | Cached read (per 1M tokens) | Cache write (in cached reads) | Output token (in cached reads) |
| --- | --- | --- | --- |
| Opus 5.5 | $0.20 | 40 | 100 |
| Sonnet 5.5 | $0.10 | 40 | 100 |

Closing paragraph stays the same.
"""

MATH_BEFORE_MD = """Threshold `X*(0)` minimizes cost using max over $`x^2`$ and $`K`$.

```math
c(x) = h\\,x +
c_0
```

```math
J(X) = \\frac{g\\,F(X)}{X - K}
```

```python
def cost(x):
    return x
```
"""

MATH_AFTER_MD = """Threshold $`X^*(0)`$ minimizes cost using $`\\max`$ over $`x^3`$ and $`K`$.

```math
c(x) = h\\,x + c_0
```

```math
J(X) = \\frac{g\\,F(X) + \\int_K^X c(x)\\,dx}{\\int_K^X \\eta(x)\\,dx}
```

```python
def cost(x):
    return x
```
"""


def test_prose_diff_renders_coalesced_markdown_preserves_tables_and_folds_unchanged(
    browser, serve
):
    url = serve(
        leaf_page(
            "Prose diff",
            "<h1>Prose diff</h1>"
            '<lf-prose-diff id="readme-diff" before="before-doc" after="after-doc"></lf-prose-diff>'
            '<lf-prose-diff id="math-diff" before="math-before" after="math-after"></lf-prose-diff>',
        )
    )
    page_data_model.cmd_data_set(
        serve.page_dir, "before-doc", {"name": "README.md", "text": BEFORE_MD}
    )
    page_data_model.cmd_data_set(
        serve.page_dir, "after-doc", {"name": "README.md", "text": AFTER_MD}
    )
    page_data_model.cmd_data_set(
        serve.page_dir, "math-before", {"name": "cost-model.md", "text": MATH_BEFORE_MD}
    )
    page_data_model.cmd_data_set(
        serve.page_dir, "math-after", {"name": "cost-model.md", "text": MATH_AFTER_MD}
    )

    page = open_page(browser, live_url(url))
    # Inline and display math diff atomically and finish typesetting before readiness.
    math_diff = page.locator("#math-diff")
    expect(math_diff.locator(".lf-prose-diff-summary")).to_have_text("2 changed blocks")
    expect(math_diff.locator("pre del, pre ins")).to_have_count(0)
    drawn = math_diff.evaluate(
        """(el) => [...el.querySelectorAll("code.language-math")].map((code) => {
          const math = code.firstElementChild?.shadowRoot?.querySelector("math");
          return {
            parent: code.parentElement?.localName,
            mode: code.dataset.lfFormula,
            display: math?.getAttribute("display") ?? null,
            text: code.textContent.trim(),
          };
        })"""
    )
    assert drawn == [
        {"parent": "ins", "mode": "inline", "display": None, "text": "X^*(0)"},
        {"parent": "ins", "mode": "inline", "display": None, "text": "\\max"},
        {"parent": "del", "mode": "inline", "display": None, "text": "x^2"},
        {"parent": "ins", "mode": "inline", "display": None, "text": "x^3"},
        {"parent": "p", "mode": "inline", "display": None, "text": "K"},
        {
            "parent": "pre",
            "mode": "display",
            "display": "block",
            "text": "c(x) = h\\,x + c_0",
        },
        {
            "parent": "pre",
            "mode": "display",
            "display": "block",
            "text": "J(X) = \\frac{g\\,F(X)}{X - K}",
        },
        {
            "parent": "pre",
            "mode": "display",
            "display": "block",
            "text": "J(X) = \\frac{g\\,F(X) + \\int_K^X c(x)\\,dx}{\\int_K^X \\eta(x)\\,dx}",
        },
    ]
    code_block = math_diff.locator("pre > code.language-python")
    expect(code_block).to_have_attribute("data-lf-syntax", "python")
    assert code_block.evaluate(
        """code => [...(CSS.highlights.get('lf-syntax-syn-keyword') ?? [])].some(
          r => code.contains(r.startContainer)
            && r.startContainer.data.slice(r.startOffset, r.endOffset) === 'def')"""
    )

    diff = page.locator("#readme-diff")
    page.wait_for_function(
        "() => document.querySelector('#readme-diff[data-lf-rendered]') !== null"
    )

    expect(diff.locator(".lf-prose-diff-name")).to_have_text("README.md")
    expect(diff.locator(".lf-prose-diff-summary")).to_have_text("2 changed blocks")

    # Leading 5 unchanged blocks (h1 + 4 paragraphs) fold into one native <details>;
    # the reflow-only paragraph stays visible as 1-block context with zero diff marks.
    folds = diff.locator("details.lf-prose-diff-fold")
    expect(folds).to_have_count(1)
    expect(folds.first.locator("summary")).to_have_text("5 unchanged sections")
    expect(folds.first).not_to_have_attribute("open", "")

    # Expand all / Collapse all toggles the folded unchanged sections.
    toggle = diff.locator(".lf-prose-diff-toggle")
    toggle.click()
    expect(folds.first).to_have_attribute("open", "")
    toggle.click()
    expect(folds.first).not_to_have_attribute("open", "")

    # Opening a fold directly persists across a live update to another block.
    folds.first.locator("summary").click()
    expect(folds.first).to_have_attribute("open", "")
    expect(toggle).to_have_attribute("aria-label", "Collapse unchanged section")
    page_data_model.cmd_data_set(
        serve.page_dir,
        "after-doc",
        {
            "name": "README.md",
            "text": AFTER_MD.replace("right moment", "ideal moment"),
        },
    )
    expect(
        diff.locator(".lf-prose-diff-body > p", has_text="Without sparkjoy").locator(
            "ins"
        )
    ).to_have_text(["have", "ideal moment"])
    expect(folds.first).to_have_attribute("open", "")
    expect(toggle).to_have_attribute("aria-label", "Collapse unchanged section")
    # Restore original AFTER_MD and close fold for the remaining assertions.
    page_data_model.cmd_data_set(
        serve.page_dir, "after-doc", {"name": "README.md", "text": AFTER_MD}
    )
    expect(
        diff.locator(".lf-prose-diff-body > p", has_text="Without sparkjoy").locator(
            "ins"
        )
    ).to_have_text(["have", "right moment"])
    expect(folds.first).to_have_attribute("open", "")
    toggle.click()
    expect(folds.first).not_to_have_attribute("open", "")

    # Reflow-only paragraph produces zero <del>/<ins>; edited paragraph coalesces phrases
    # and flags the *important* -> **important** formatting change cleanly.
    reflow_p = diff.locator(
        ".lf-prose-diff-body > p", has_text="At the end of each turn"
    )
    expect(reflow_p.locator("del, ins")).to_have_count(0)
    edited_p = diff.locator(".lf-prose-diff-body > p", has_text="Without sparkjoy")
    expect(edited_p.locator("del")).to_have_text(["need", "best time"])
    expect(edited_p.locator("ins")).to_have_text(["have", "right moment"])
    expect(edited_p.locator(".lf-prose-diff-attr strong")).to_have_text("important")

    # Table columns remain 4 headers over 4 data cells despite repeated "cached" words.
    expect(diff.locator("table thead th")).to_have_count(4)
    expect(diff.locator("table tbody tr").first.locator("td")).to_have_count(4)
    expect(diff.locator("table tbody del, table tbody ins")).to_have_count(0)

    # Rendered prose words in light DOM accept normal word-selection comments.
    select_words(page, "#readme-diff .lf-prose-diff-body > p:nth-of-type(2)")
    write(
        page.locator(".lf-anchored-comment-box-draft leaf-text"),
        "Tighten this phrasing",
    )
    with sending(page, "prose diff comment"):
        page.keyboard.press("ControlOrMeta+Enter")
    comments = [
        e for e in events_model.read_events(serve.page_dir) if e["kind"] == "comment"
    ]
    assert len(comments) == 1
    assert comments[0]["text"] == "Tighten this phrasing"

    # Updating `after` to match `before` updates live to "No changes".
    page_data_model.cmd_data_set(
        serve.page_dir, "after-doc", {"name": "README.md", "text": BEFORE_MD}
    )
    expect(diff.locator(".lf-prose-diff-summary")).to_have_text("No changes")
    expect(
        diff.locator(".lf-prose-diff-body del, .lf-prose-diff-body ins")
    ).to_have_count(0)


FOLDS_BEFORE = "\n\n".join(f"Paragraph {i} stays." for i in range(10)) + "\n"
FOLDS_AFTER = FOLDS_BEFORE.replace("Paragraph 5 stays.", "Paragraph 5 changed.")

OLD_PICTURE = "006a318b091c6d1d.png"
NEW_PICTURE = "0150b6de0768161e.png"

HTML_BEFORE = f"""<h2 id="setup">Setup</h2>

<details>
<summary>Installing</summary>

Run the old installer.

</details>

<pre><a id="install" name="install">npm install</a></pre>

![Old](/media/{OLD_PICTURE})
"""

HTML_AFTER = HTML_BEFORE.replace("old installer", "new installer").replace(
    f"![Old](/media/{OLD_PICTURE})", f"![New](/media/{NEW_PICTURE})"
)

IDS_BEFORE = """<figure><pre><code id="first">x = 1</code></pre></figure>

A formula <code class="language-math"><a id="install">x</a></code> beside words.
"""

IDS_AFTER = IDS_BEFORE.replace('id="first"', 'id="second"')

ATTRS_BEFORE = """<p>Greet them with <span lang="ar" dir="rtl">مرحبا</span> on arrival.</p>

<table>
<tr><th scope="col" class="word">Word</th><th scope="col">Use</th></tr>
<tr valign="top"><td lang="fr" align="center">bonjour</td><td>on arrival</td></tr>
</table>

Pictures of a greeting on arrival:
"""

ATTRS_AFTER = (
    ATTRS_BEFORE.replace("on arrival", "at the door").replace(
        "</table>",
        '<tr valign="top"><td lang="fr">salut</td><td>to friends</td></tr>\n</table>',
    )
    # Beside the paragraph's changed words, so the diff takes the two apart and rebuilds
    # them rather than drawing a new paragraph whole.
    + f"![Twin](/media/{NEW_PICTURE})![Twin](/media/{NEW_PICTURE})\n"
)

# Nothing a thead or the first tbody holds changes: only the caption, a later group's
# cell, a group one text holds, and a foot one text holds.
TABLE_BEFORE = """<table>
<caption>Requests by region</caption>
<colgroup><col width="260"><col></colgroup>
<thead><tr><th>Place</th><th>Requests</th></tr></thead>
<tbody><tr><td>Dublin</td><td>120</td></tr></tbody>
<tbody><tr><td>Tokyo</td><td>200</td></tr><tr><td>Osaka</td><td>40</td></tr></tbody>
<tfoot><tr><td>Total</td><td>360</td></tr></tfoot>
</table>
"""

TABLE_AFTER = (
    TABLE_BEFORE.replace("by region", "by city")
    .replace("<td>40</td>", "<td>45</td>")
    .replace("<tfoot>", "<tbody><tr><td>Boston</td><td>310</td></tr></tbody>\n<tfoot>")
    .replace("<tfoot><tr><td>Total</td><td>360</td></tr></tfoot>\n", "")
)


def test_a_reader_opens_folds_one_at_a_time_and_all_at_once_and_sees_a_file_s_html(
    browser, serve, subtests
):
    url = serve(
        leaf_page(
            "Prose diff folds",
            '<lf-prose-diff id="folds-diff" before="folds-before" after="folds-after"></lf-prose-diff>'
            '<lf-prose-diff id="html-diff" before="html-before" after="html-after"></lf-prose-diff>'
            '<lf-prose-diff id="ids-diff" before="ids-before" after="ids-after"></lf-prose-diff>'
            '<lf-prose-diff id="attrs-diff" before="attrs-before" after="attrs-after"></lf-prose-diff>'
            '<lf-prose-diff id="table-diff" before="table-before" after="table-after"></lf-prose-diff>'
            '<p id="install">The page\'s own install notes.</p>',
        )
    )
    for name, text in [
        ("folds-before", FOLDS_BEFORE),
        ("folds-after", FOLDS_AFTER),
        ("html-before", HTML_BEFORE),
        ("html-after", HTML_AFTER),
        ("ids-before", IDS_BEFORE),
        ("ids-after", IDS_AFTER),
        ("attrs-before", ATTRS_BEFORE),
        ("attrs-after", ATTRS_AFTER),
        ("table-before", TABLE_BEFORE),
        ("table-after", TABLE_AFTER),
    ]:
        page_data_model.cmd_data_set(
            serve.page_dir, name, {"name": "notes.md", "text": text}
        )
    (serve.page_dir / "media").mkdir(exist_ok=True)
    for name in (OLD_PICTURE, NEW_PICTURE):
        shutil.copy(example_media() / name, serve.page_dir / "media" / name)
    page = open_page(browser, url)

    with subtests.test("each fold opens and closes on its own, and the toggle follows"):
        diff = page.locator("#folds-diff")
        folds = diff.locator("details.lf-prose-diff-fold")
        summaries = folds.locator(":scope > summary")
        toggle = diff.locator(".lf-prose-diff-toggle")
        expect(summaries).to_have_text(["4 unchanged sections", "3 unchanged sections"])

        def opened(*states):
            for index, state in enumerate(states):
                if state:
                    expect(folds.nth(index)).to_have_attribute("open", "")
                else:
                    expect(folds.nth(index)).not_to_have_attribute("open", "")

        opened(False, False)
        expect(toggle).to_have_attribute(
            "aria-label", "Expand all 2 unchanged sections"
        )
        summaries.nth(0).click()
        opened(True, False)
        expect(toggle).to_have_attribute(
            "aria-label", "Expand all 2 unchanged sections"
        )
        summaries.nth(1).click()
        opened(True, True)
        expect(toggle).to_have_attribute(
            "aria-label", "Collapse all 2 unchanged sections"
        )
        summaries.nth(0).click()
        opened(False, True)
        expect(toggle).to_have_attribute(
            "aria-label", "Expand all 2 unchanged sections"
        )
        # With one fold open, the toggle opens the other rather than closing it.
        toggle.click()
        opened(True, True)
        expect(toggle).to_have_attribute(
            "aria-label", "Collapse all 2 unchanged sections"
        )
        toggle.click()
        opened(False, False)
        expect(toggle).to_have_attribute(
            "aria-label", "Expand all 2 unchanged sections"
        )

    with subtests.test("a file's own HTML and media draw on both sides, without ids"):
        body = page.locator("#html-diff .lf-prose-diff-body")
        expect(page.locator("#html-diff .lf-prose-diff-summary")).to_have_text(
            "2 changed blocks"
        )
        expect(body.locator(":scope > h2")).to_have_text("Setup")
        # Ids, a code block's among them, would repeat the page's own, and each other
        # across the two sides: the page's place keeps its name.
        expect(body.locator("[id], a[name]")).to_have_count(0)
        expect(page.locator("[id='install']")).to_have_text(
            "The page's own install notes."
        )
        expect(body.locator("pre a")).to_have_text("npm install")
        # A disclosure the change reaches opens to show it.
        details = body.locator(":scope > details")
        expect(details).to_have_attribute("open", "")
        expect(details.locator("del")).to_have_text("old")
        expect(details.locator("ins")).to_have_text("new")
        # The page's own picture opens in the viewer from either side.
        for mark, name, words in [
            ("del", OLD_PICTURE, "View image: Old"),
            ("ins", NEW_PICTURE, "View image: New"),
        ]:
            opener = body.locator(f"{mark}.lf-prose-diff-media > button.lf-media-open")
            expect(opener).to_have_attribute("aria-label", words)
            expect(opener).to_have_attribute(
                "data-lf-media-url", re.compile(f"/media/{re.escape(name)}$")
            )

    with subtests.test("a file's ids count as a change and draw on neither side"):
        diff = page.locator("#ids-diff")
        # Only an id in a code block changed: the change shows.
        expect(diff.locator(".lf-prose-diff-summary")).to_have_text("1 changed block")
        expect(
            diff.locator(".lf-prose-diff-body [id], .lf-prose-diff-body a[name]")
        ).to_have_count(0)
        # A formula's anchor takes no name from the page.
        expect(page.locator("[id='install']")).to_have_text(
            "The page's own install notes."
        )

    with subtests.test("what a change rebuilds keeps the attributes its file wrote"):
        body = page.locator("#attrs-diff .lf-prose-diff-body")
        greeting = body.locator("p > span")
        expect(greeting).to_have_text("مرحبا")
        expect(greeting).to_have_attribute("lang", "ar")
        expect(greeting).to_have_attribute("dir", "rtl")
        expect(body.locator("th.word[scope=col]")).to_have_text("Word")
        expect(body.locator("tr[valign=top] > td[lang=fr][align=center]")).to_have_text(
            "bonjour"
        )
        expect(body.locator("tr[valign=top] > td[lang=fr] > ins")).to_have_text("salut")

    with subtests.test("two pictures alike, side by side, each open on their own"):
        openers = page.locator("#attrs-diff button.lf-media-open")
        expect(openers).to_have_count(2)
        expect(openers.locator("img")).to_have_count(2)

    with subtests.test("a table keeps every part it holds, and a change in any shows"):
        expect(page.locator("#table-diff .lf-prose-diff-summary")).to_have_text(
            "1 changed block"
        )
        parts = page.locator("#table-diff .lf-prose-diff-body > table").evaluate(
            """(table) => {
              const read = (node) => [...node.childNodes].map((child) =>
                child.nodeType === Node.TEXT_NODE ? child.data
                  : child.localName === "del" ? `[-${child.textContent}-]`
                  : child.localName === "ins" ? `[+${child.textContent}+]`
                  : read(child) + (child.matches("td, th") ? " " : "")).join("");
              return [...table.children].map((part) => [
                part.localName,
                part.localName === "colgroup"
                  ? part.firstElementChild.getAttribute("width")
                  : read(part).trim(),
              ]);
            }"""
        )
        assert parts == [
            ["caption", "Requests by [-region-][+city+]"],
            ["colgroup", "260"],
            ["thead", "Place Requests"],
            ["tbody", "Dublin 120"],
            ["tbody", "Tokyo 200 Osaka [-40-][+45+]"],
            ["tbody", "[+Boston+] [+310+]"],
            ["tfoot", "[-Total-] [-360-]"],
        ]


def test_a_long_file_name_wraps_beside_the_control_that_opens_the_folds(browser, serve):
    """On a phone a name with nowhere to break is read whole inside the diff's head, with
    the folds' control beside it, and never widens the page."""
    name = f"services/{'settlement_ledger_exporter_' * 4}/runbook.md"
    url = serve(
        leaf_page(
            "Prose diff with a long name",
            '<lf-prose-diff id="diff" before="before" after="after"></lf-prose-diff>',
        )
    )
    for source, text in [("before", BEFORE_MD), ("after", AFTER_MD)]:
        page_data_model.cmd_data_set(
            serve.page_dir, source, {"name": name, "text": text}
        )
    context = browser.new_context(viewport={"width": 390, "height": 844})
    page = open_page(browser, url, context=context)
    head = page.locator("#diff .lf-prose-diff-head")
    expect(head.locator(".lf-prose-diff-name")).to_have_text(name)
    assert root_overflow(page) == 0
    title, control, frame = (
        head.locator(selector).bounding_box()
        for selector in (".lf-prose-diff-title", ".lf-prose-diff-toggle", ":scope")
    )
    assert title["x"] + title["width"] <= control["x"]
    assert control["x"] + control["width"] <= frame["x"] + frame["width"]


def test_a_diff_on_a_card_draws_and_leaves_the_card_whole(browser, serve):
    """A card takes inputs of its own, and the diff drawn inside it is a data widget of
    its own: the diff draws its texts, and the card stays whole."""
    url = serve(
        leaf_page(
            "Prose diff on a card",
            '<lf-board id="review-board"><lf-column id="review-column" label="Review">'
            '<lf-card id="review-card" label="Readme review"><strong>Readme review</strong>'
            '<lf-prose-diff id="card-diff" before="card-before" after="card-after"></lf-prose-diff>'
            "</lf-card></lf-column></lf-board>",
        )
    )
    for name, text in [
        ("card-before", "Before text.\n"),
        ("card-after", "After text.\n"),
    ]:
        page_data_model.cmd_data_set(
            serve.page_dir, name, {"name": "readme.md", "text": text}
        )
    page = open_page(browser, url)
    diff = page.locator("#card-diff")
    expect(diff.locator("ins")).to_have_text(["After text."])
    expect(page.locator("#review-card")).not_to_have_attribute("data-lf-failed", "")
    expect(page.locator("#review-card .lf-error")).to_have_count(0)


def link(name: str, words: str = "") -> str:
    """A paragraph linking to `name`, with `words` after the link's sentence."""
    return f"Consult [{name}](https://example.com/{name}).{words}"


def document(*paragraphs: str) -> str:
    """A list of documents holding `paragraphs`."""
    return "\n\n".join(["List of documents.", *paragraphs, "End."]) + "\n"


ALPHA, BRAVO, CHARLIE = (link(name) for name in ("Alpha", "Bravo", "Charlie"))


def test_a_link_in_focus_stays_itself_as_the_text_changes_around_it(
    browser, serve, subtests
):
    """The link the reader is on keeps its words, its focus and its place among the
    links when a paragraph or a copy of its own arrives before it, and when the words
    around it change. Where another link or button stands in its place, the focus goes
    where the browser puts it: a focused one never stays focused while it turns into
    another."""
    url = serve(
        leaf_page(
            "Prose diff focus",
            '<lf-prose-diff id="links-diff" before="links-before" after="links-after"></lf-prose-diff>',
        )
    )

    def write_text(name, text):
        page_data_model.cmd_data_set(
            serve.page_dir, name, {"name": "readme.md", "text": text}
        )

    write_text("links-before", document())
    write_text("links-after", document(ALPHA))
    page = open_page(browser, live_url(url))
    diff = page.locator("#links-diff")
    bravos = diff.get_by_role("link", name="Bravo", exact=True)

    def focus_through(original, behind, updated, arrived):
        """Show `original`, Tab from the link `behind` onto the Bravo after it, show
        `updated` once `arrived` reads it drawn, and say where focus stands."""
        write_text("links-after", document(*original))
        expect(diff.locator("a[href]")).to_have_text(
            re.findall(r"\[(\w+)\]", "".join(original))
        )
        diff.get_by_role("link", name=behind, exact=True).focus()
        page.keyboard.press("Tab")
        expect(page.locator(":focus")).to_have_text("Bravo")
        page.evaluate("() => { globalThis.focusedLink = document.activeElement; }")
        write_text("links-after", document(*updated))
        arrived()
        return page.evaluate(
            """() => {
              const focused = document.activeElement;
              const links = [...document.querySelectorAll("#links-diff a[href]")];
              return [
                focused === globalThis.focusedLink,
                focused.textContent,
                focused.getAttribute("href"),
                links.indexOf(focused),
              ];
            }"""
        )

    bravo = ["Bravo", "https://example.com/Bravo"]

    with subtests.test("a paragraph arrives before it"):
        assert focus_through(
            [ALPHA, BRAVO],
            "Alpha",
            [ALPHA, CHARLIE, BRAVO],
            lambda: expect(diff.get_by_role("link", name="Charlie")).to_be_visible(),
        ) == [True, *bravo, 2]

    with subtests.test("its own paragraph gains words"):
        assert focus_through(
            [ALPHA, BRAVO, CHARLIE],
            "Alpha",
            [ALPHA, link("Bravo", " Revised guidance."), CHARLIE],
            lambda: expect(diff.get_by_text("Revised guidance.")).to_be_visible(),
        ) == [True, *bravo, 1]

    with subtests.test("a copy of its paragraph arrives before it"):
        assert focus_through(
            [ALPHA, BRAVO, CHARLIE, BRAVO],
            "Charlie",
            [ALPHA, BRAVO, BRAVO, CHARLIE, BRAVO],
            lambda: expect(bravos).to_have_count(3),
        ) == [True, *bravo, 4]

    with subtests.test("a paragraph arrives before it as its own gains words"):
        # Charlie's paragraph takes the place Bravo's had, and its link is a new one, so
        # the focus goes rather than following a link to Charlie.
        focus_through(
            [ALPHA, BRAVO],
            "Alpha",
            [ALPHA, CHARLIE, link("Bravo", " See revised guidance.")],
            lambda: expect(diff.get_by_text("See revised guidance.")).to_be_visible(),
        )
        expect(diff.locator(":is(a, button):focus")).to_have_count(0)

    with subtests.test("as many paragraphs arrive as leave, its own reworded"):
        # Equal counts say nothing of which is which: the link that would lead to
        # Charlie is a new node, and the focus goes.
        focus_through(
            [ALPHA, BRAVO],
            "Alpha",
            [link("Bravo", " Revised."), CHARLIE],
            lambda: expect(diff.get_by_role("link", name="Charlie")).to_be_visible(),
        )
        expect(diff.locator(":is(a, button):focus")).to_have_count(0)

    def form(name, words=""):
        return (
            f'<form action="https://example.com/{name}">'
            f"<button>Show {name}{words}</button></form>"
        )

    def catalog(*books):
        """One form whose buttons each choose a `book` under the same field name."""
        buttons = "".join(
            f'<button name="book" value="{book}">Show {book}{words}</button>'
            for book, words in books
        )
        return (
            f'<form id="catalog" action="https://example.com/choice">{buttons}</form>'
        )

    def press_through(original, updated):
        """Show forms `original`, Tab onto Bravo's button, and show `updated`."""
        write_text("links-after", document(*original))
        bravo_button = diff.get_by_role("button", name="Show bravo", exact=True)
        expect(bravo_button).to_be_visible()
        bravo_button.focus()
        page.keyboard.press("Shift+Tab")
        page.keyboard.press("Tab")
        expect(bravo_button).to_be_focused()
        write_text("links-after", document(*updated))
        expect(diff.get_by_role("button", name="Show bravo notes")).to_be_visible()

    # The same hazard for any element, not links alone: a button kept in focus would
    # submit Charlie's form, or choose Charlie in the form they share.
    with subtests.test("a form arrives before its own as its button is reworded"):
        press_through([form("bravo")], [form("charlie"), form("bravo", " notes")])
        expect(diff.locator(":is(a, button):focus")).to_have_count(0)

    with subtests.test("as many forms arrive as leave, its own reworded"):
        press_through(
            [form("bravo"), form("delta")], [form("charlie"), form("bravo", " notes")]
        )
        expect(diff.locator(":is(a, button):focus")).to_have_count(0)

    with subtests.test("buttons that share a field name, its own reworded"):
        # A name several buttons share says no more of which is which than their
        # place does.
        press_through(
            [catalog(("bravo", ""), ("delta", ""))],
            [catalog(("charlie", ""), ("bravo", " notes"))],
        )
        expect(diff.locator(":is(a, button):focus")).to_have_count(0)


def test_words_typed_in_a_diff_s_form_join_the_draft_where_a_new_text_redraws_it(
    browser, serve
):
    """Words typed in a form a Markdown file's own HTML draws in the diff stay there as
    the text changes around them, and join the page's own draft, once, when a new text
    draws their field anew."""
    url = serve(
        leaf_page(
            "Prose diff form",
            '<lf-prose-diff id="form-diff" before="form-before" after="form-after">'
            "</lf-prose-diff>",
        )
    )

    def write_text(name, text):
        page_data_model.cmd_data_set(
            serve.page_dir, name, {"name": "readme.md", "text": text}
        )

    def asking(label, words):
        return (
            f"{words}\n\n<form><label>{label} "
            f'<input name="{label}" autocomplete="off"></label></form>\n'
        )

    write_text("form-before", "Opening words.\n")
    write_text("form-after", asking("City", "Opening words."))
    page = open_page(browser, live_url(url))
    diff = page.locator("#form-diff")
    draft = panel_field(page)
    diff.get_by_label("City").click()
    page.keyboard.type("Paris")
    write_text("form-after", asking("City", "Closing words."))
    expect(diff).to_contain_text("Closing")
    expect(diff.get_by_label("City")).to_have_value("Paris")
    expect(draft).to_have_js_property("value", "")
    page.evaluate("document.activeElement.blur()")
    write_text("form-after", asking("Town", "Closing words."))
    expect(diff.get_by_label("Town")).to_have_value("")
    expect(draft).to_have_js_property("value", "City: Paris")
    write_text("form-after", asking("Town", "Last words."))
    expect(diff).to_contain_text("Last")
    expect(draft).to_have_js_property("value", "City: Paris")
    # The draft holds the words after the field's label, where the words watch doesn't
    # follow them.
    consume_browser_errors(page, {"code": "words-left-screen", "words": "Paris"})
