"""Rendered Markdown prose diff (`lf-prose-diff`): reflow invariance, table column
alignment, formatting/link marks, atomic inline and display math typesetting, folding
unchanged stretches, live data updates, and commenting on rendered diff words."""

import pytest
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    leaf_page,
    open_page,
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
    expect(math_diff.locator("pre.lf-prose-diff-pre")).to_have_count(0)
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
    write(page.locator(".lf-composer leaf-text"), "Tighten this phrasing")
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
