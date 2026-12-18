"""A formula's LaTeX, typeset as MathML the browser draws, reads as its source."""

import hashlib

from in_page import comment_capture
from model_folds import leaf_page
from playwright.sync_api import expect
from render_cases_interaction import live_url, panel_comment
from render_cases_layout import solid_png
from render_harness import (
    WORD_AT,
    consume_browser_errors,
    open_page,
    panel_control,
    select,
)

from browser.threads import open_panel_thread, thread_row
from leaf.records import revisioning as revisioning_model
from leaf_dev.browser import PANEL_THREAD

IMAGE = solid_png(24, 24, (120, 140, 160))
IMAGE_PATH = f"/media/{hashlib.sha256(IMAGE).hexdigest()[:16]}.png"

LONG = " + ".join(f"a_{{{n}}} x^{{{n}}}" for n in range(1, 31))
FORMULAS = leaf_page(
    "Formulas",
    '<h1>Cost</h1><p id="cost">Each request costs <code class="language-math">'
    "c(x) = h x + c_0</code> cached reads, over the run.</p>"
    '<pre id="objective"><code class="language-math">'
    "J(X) = \\frac{\\int_K^X c(x)\\,dx}{X - K}</code></pre>"
    f'<p id="series">The series runs <code class="language-math">{LONG}</code>.</p>',
)


def test_a_formula_is_drawn_as_mathml_and_quoted_by_its_latex(browser, serve):
    """The reader sees MathML, inline in its sentence, wrapping where TeX would break a
    long one, and on a line of its own in a `<pre>`, while the page's reading keeps the
    LaTeX the file holds: a drag across an inline formula quotes its source, and the
    file resolves that quote, so a comment across a formula neither detaches nor names
    words the author can't find. A drag that ends inside a formula takes all of it,
    where Chromium's legacy Range stopped before it, and Firefox's held only the words
    after a formula it crossed; a click on one stays a caret, which a range round its
    host would have read as a selection."""
    page = open_page(browser, serve(FORMULAS))
    drawn = page.evaluate(
        """() => [...document.querySelectorAll("code.language-math")].map((code) => {
          const math = code.firstElementChild?.shadowRoot?.querySelector("math");
          return math && {display: math.getAttribute("display"), height: math.getBoundingClientRect().height};
        })"""
    )
    assert [formula and formula["display"] for formula in drawn] == [
        None,
        "block",
        None,
    ]
    assert all(formula["height"] > 0 for formula in drawn)
    assert page.evaluate(
        "() => { const p = document.getElementById('series');"
        " return p.scrollWidth <= p.clientWidth; }"
    )

    start = page.evaluate(WORD_AT, ["cost", "costs"])
    formula = page.locator("#cost code").bounding_box()
    end = page.evaluate(WORD_AT, ["cost", "cached"])
    for x, quote in [
        (formula["x"] + formula["width"] / 2, "costs c(x) = h x + c_0"),
        (end["right"] - 1, "costs c(x) = h x + c_0 cached"),
    ]:
        page.evaluate("getSelection().removeAllRanges()")
        select(page, (start["x"] + 1, start["y"]), (x, start["y"]))
        anchor = comment_capture.selected_passage(page)
        assert anchor["quote"] == quote

    page.evaluate("getSelection().removeAllRanges()")
    page.mouse.click(formula["x"] + formula["width"] / 2, start["y"])
    assert comment_capture.selected_passage(page) is None


def test_travel_reaches_a_comment_on_a_formula_alone(browser, serve):
    """A formula's words have no box of their own, so its passage stands at its host's
    edges, where the formula is drawn: travel to a comment quoting one formula brings
    the formula into view, as it does a comment on words."""
    url = serve(
        leaf_page(
            "Formula far down",
            '<h1>Cost</h1><div style="height: 300vh"></div>'
            '<p id="cost">Each request costs <code class="language-math">'
            "c(x) = h x + c_0</code> cached reads.</p>",
        )
    )
    panel_comment(
        serve.page_dir, "Per request?", {"element": "cost", "quote": "c(x) = h x + c_0"}
    )
    page = open_page(browser, live_url(url))
    formula = page.locator("#cost code")
    expect(formula).not_to_be_in_viewport()
    page.keyboard.press("t")
    expect(formula).to_be_in_viewport()


def test_a_formula_temml_refuses_keeps_its_source_and_says_why(browser, serve):
    """The author's mistake reaches the page's log, where `page check --render` and
    the agent read it, and the reader keeps the source rather than a blank."""
    page = open_page(
        browser,
        serve(
            leaf_page(
                "Refused formula",
                '<p id="broken">Half of <code class="language-math">\\frac{a}{</code>.</p>',
            )
        ),
    )
    consume_browser_errors(page, "Unexpected end of input")
    code = page.locator("#broken code")
    assert code.evaluate("code => [code.innerHTML, code.dataset.lfFormula]") == [
        "\\frac{a}{",
        None,
    ]


def test_echoed_formulas_typeset_canonically_and_follow_live_revisions(browser, serve):
    r"""Echoed `<code class="language-math">` in headings (`lf-toc`), figure captions
    (`MediaViewer`), Threads rows, and On Me options renders as the same Temml MathML
    `code[data-lf-formula="inline"]` as authored prose, handles repeated identical
    formulas and malformed echoes silently, and replaces cleanly on live revisions
    (`x^2` → `\frac{a}{b}` → plain `<code>hello</code>`)."""
    body = f"""
      <h1>Formula echoes</h1>
      <lf-toc id="toc" open></lf-toc>
      <section id="sec-math">
        <h2>Rate <code class="language-math">x^2</code></h2>
        <figure id="fig-math">
          <img id="img-math" src="{IMAGE_PATH}" alt="Curve">
          <figcaption>Compare <code class="language-math">x^2</code> with <code class="language-math">x^2</code></figcaption>
        </figure>
        <lf-group id="q-math">
          <h3>Keep <code class="language-math">\\alpha + \\beta</code>?</h3>
          <lf-options id="opt-math">
            <lf-option id="opt-yes">Use <code class="language-math">x^2</code></lf-option>
            <lf-option id="opt-no">Keep <code class="language-math">\\frac{{a}}{{</code></lf-option>
          </lf-options>
        </lf-group>
      </section>
      <section id="sec-rev">
        <h2><code class="language-math">x^2</code></h2>
      </section>
    """
    url = serve(
        leaf_page("Formula echoes", body),
        media={IMAGE_PATH: IMAGE},
        packages=["default", "reading"],
        reading=True,
    )
    thread_id = panel_comment(
        serve.page_dir,
        "```math\nE = mc^2\n```",
        {"element": "fig-math"},
    )
    page = open_page(browser, live_url(url))
    # The malformed option formula reports once from its authored element, never again
    # from echoes.
    consume_browser_errors(page, "Unexpected end of input")

    math_info = """(selector) =>
      [...document.querySelectorAll(selector)].map((code) => ({
        text: code.textContent,
        formula: code.dataset.lfFormula ?? null,
        hasMath: Boolean(code.firstElementChild?.shadowRoot?.querySelector("math")),
        bg: getComputedStyle(code).backgroundColor,
      }))"""

    # 1. TOC heading echo typesets as MathML with transparent background and LaTeX text.
    toc_sel = '#toc a[href="#sec-math"] .lf-phrasing code.language-math'
    expect(page.locator(f'{toc_sel}[data-lf-formula="inline"]')).to_have_count(1)
    toc_entry = page.evaluate(math_info, toc_sel)
    assert toc_entry == [
        {
            "text": "x^2",
            "formula": "inline",
            "hasMath": True,
            "bg": "rgba(0, 0, 0, 0)",
        }
    ]

    # 2. Repeated identical formulas in figure caption echo cleanly in MediaViewer.
    page.locator("#img-math").click()
    viewer = page.get_by_role("dialog", name="Image viewer")
    expect(viewer).to_be_visible()
    cap_sel = ".lf-media-viewer-caption .lf-phrasing code.language-math"
    expect(page.locator(f'{cap_sel}[data-lf-formula="inline"]')).to_have_count(2)
    cap_entries = page.evaluate(math_info, cap_sel)
    assert len(cap_entries) == 2
    assert all(e["hasMath"] and e["text"] == "x^2" for e in cap_entries)
    page.keyboard.press("Escape")
    expect(viewer).to_be_hidden()

    # 3. Threads list row echoes the message's inline formula as MathML.
    row = thread_row(page, thread_id)
    row_sel = (
        f'.lf-fp-thread[data-lf-key="{thread_id}"] .lf-phrasing code.language-math'
    )
    expect(row.locator('code.language-math[data-lf-formula="inline"]')).to_have_count(1)
    assert page.evaluate(math_info, row_sel)[0]["hasMath"] is True
    open_panel_thread(page, thread_id)
    expect(
        page.locator(
            f'{PANEL_THREAD} .lf-quote-label .lf-phrasing code.language-math[data-lf-formula="inline"]'
        )
    ).to_have_count(2)

    # 4. On Me prompt & choice buttons: valid formula typesets, malformed stays raw code
    # without firing another error.
    page.locator(".lf-fp-exit").click()
    panel_control(page, "on-list").click()
    card = page.locator('.lf-fp-on-item[data-lf-key="widget:opt-math"]')
    expect(
        card.locator(
            '.lf-fp-prompt .lf-phrasing code.language-math[data-lf-formula="inline"]'
        )
    ).to_have_count(1)
    expect(
        card.locator(
            '.lf-fp-answer .lf-phrasing code.language-math[data-lf-formula="inline"]'
        )
    ).to_have_count(1)
    malformed = page.evaluate(
        math_info,
        '.lf-fp-on-item[data-lf-key="widget:opt-math"] .lf-fp-answer .lf-phrasing code.language-math',
    )
    assert [m["hasMath"] for m in malformed] == [True, False]
    assert malformed[1]["text"] == "\\frac{a}{"
    page.locator(".lf-fp-exit").click()

    # 5. Live revisions on a trailing heading (`x^2` → `\frac{a}{b}` → plain
    # `<code>hello</code>`) leave no stale shadow root or `data-lf-formula` in the TOC
    # echo. Putting the revised heading last with no prose beside the formula keeps its
    # own height change from shifting earlier landmarks on an unscrolled page.
    source = serve.page_dir / "index.html"
    source.write_text(
        source.read_text().replace(
            '<h2><code class="language-math">x^2</code></h2>',
            '<h2><code class="language-math">\\frac{a}{b}</code></h2>',
        )
    )
    assert revisioning_model.activate_source(serve.page_dir).error is None
    page.wait_for_function(
        """() => {
          const code = document.querySelector('#toc a[href="#sec-rev"] .lf-phrasing code.language-math');
          return code?.textContent === '\\\\frac{a}{b}'
            && code.dataset.lfFormula === 'inline'
            && Boolean(code.firstElementChild?.shadowRoot?.querySelector('math'));
        }"""
    )

    source.write_text(
        source.read_text().replace(
            '<h2><code class="language-math">\\frac{a}{b}</code></h2>',
            "<h2><code>hello</code></h2>",
        )
    )
    assert revisioning_model.activate_source(serve.page_dir).error is None
    page.wait_for_function(
        """() => {
          const code = document.querySelector('#toc a[href="#sec-rev"] .lf-phrasing code');
          return code?.textContent === 'hello'
            && !code.classList.contains('language-math')
            && !code.hasAttribute('data-lf-formula')
            && !code.firstElementChild?.shadowRoot;
        }"""
    )
