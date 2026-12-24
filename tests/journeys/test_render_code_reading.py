"Reader code views retain source evidence while changing line presentation."

import re
from html import escape

import pytest
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    allow_clipboard,
    copied_text,
    leaf_page,
    open_page,
    panel_menu,
    scroll_settled,
    told,
)

from leaf.source.render_probes import rendered


def open_keyboard_shortcuts(page):
    """Tap the Leaf icon, then the Menu tab, then the menu's Keyboard shortcuts row: a
    finger's door to the command reference."""
    panel_menu(page, touch=True).locator('.lf-fp-item[data-lf-row="keyboard"]').tap()


def test_code_reference_keeps_command_context_and_cancel_destination(browser, serve):
    source = leaf_page(
        "Code context",
        '<h1>Code context</h1><label>Notes <input id="notes"></label>'
        '<lf-code id="code"><pre>result = upload(client, job, payload, max_attempts=2)</pre></lf-code>',
    )
    context = browser.new_context(
        viewport={"width": 390, "height": 844}, has_touch=True
    )
    page = open_page(browser, live_url(serve(source)), context=context)
    pre = page.locator("#code .lf-code-source")
    # The Leaf menu goes away as its row opens the reference, so the Leaf icon is the
    # door the reference returns to.
    leaf = page.locator(".lf-fp-leaf")
    reference = page.locator(".lf-command-reference")
    pre.tap()
    expect(pre).to_be_focused()
    open_keyboard_shortcuts(page)
    page.keyboard.press("Escape")
    expect(leaf).to_be_focused()
    pre.tap()
    open_keyboard_shortcuts(page)
    reference.locator(".lf-command-reference-close").tap()
    expect(leaf).to_be_focused()
    pre.tap()
    page.keyboard.press("?")
    # Until the reader turns it, the page's styles decide whether the lines wrap, so
    # the row names both ways; here they wrap, and its press unwraps them.
    reference.get_by_role("option", name=re.compile(r"^Wrap or unwrap lines\b")).tap()
    expect(pre).to_be_focused()
    assert pre.evaluate("e => e.scrollWidth > e.clientWidth")
    page.locator("#code").get_by_role("button", name="Copy code", exact=True).tap()
    open_keyboard_shortcuts(page)
    reference.get_by_role("option", name=re.compile(r"^Wrap lines\b")).tap()
    rendered(page)
    assert pre.evaluate("e => e.scrollWidth <= e.clientWidth")
    notes = page.get_by_role("textbox", name="Notes")
    notes.tap()
    page.keyboard.type("w")
    expect(notes).to_have_value("w")
    assert pre.evaluate("e => e.scrollWidth <= e.clientWidth")
    open_keyboard_shortcuts(page)
    page.keyboard.press("Escape")
    expect(leaf).to_be_focused()


def test_code_wrapping_keeps_source_copy_and_reader_choice(browser, serve):
    code = 'def upload(client, job, payload, max_attempts=2):\n    key = f"upload:{job.tenant_id}:{job.id}"\n'
    source = leaf_page(
        "Code reading",
        '<h1 id="title">Code reading</h1><p id="note">Original review.</p>'
        f'<lf-code id="code" hi="2"><pre><code class="language-python">{escape(code)}</code></pre></lf-code>',
    )
    url = live_url(serve(source))
    context = allow_clipboard(
        browser.new_context(
            viewport={"width": 390, "height": 844},
            has_touch=True,
            is_mobile=True,
        )
    )
    page = open_page(browser, url, context=context)
    host = page.locator("#code")
    pre = host.locator(".lf-code-source")
    # What lf-code draws for Leaf's readers: a Copy control in its toolbar, the word
    # its highlighted line says to a listener (`quietWord`), and its `w` (`withKeys`),
    # which the command reference lists once the user is in the block.
    copy = host.locator('.lf-code-bar > [aria-label="Copy code"]')
    expect(copy).to_have_count(1)
    expect(host.locator(".lf-code-line[data-lf-hi] > .lf-quiet")).to_have_text(
        "highlighted"
    )
    before = pre.evaluate("e => ({text:e.textContent, height:e.clientHeight})")
    lines = host.locator(".lf-code-line")
    lines.evaluate_all("rows => { window.sourceRows = rows; }")
    # A finger starts at the source, then uses the existing command reference. Until
    # the reader turns it, the page's styles decide whether the lines wrap, so the row
    # names both ways; here they wrap, and its press unwraps them.
    pre.tap(position={"x": 30, "y": 20})
    open_keyboard_shortcuts(page)
    page.get_by_role("option", name=re.compile(r"^Wrap or unwrap lines\b.*\bw$")).tap()
    expect(pre).to_be_focused()
    assert pre.evaluate("e => e.scrollWidth > e.clientWidth")
    assert pre.evaluate("e => e.clientHeight") < before["height"]
    assert pre.text_content() == before["text"]
    assert lines.evaluate_all("rows => sourceRows.every((n, i) => n === rows[i])")
    rendered(page)
    pre.hover()
    page.mouse.wheel(200, 0)
    page.wait_for_function(
        "document.querySelector('#code .lf-code-source').scrollLeft > 0"
    )
    scroll_settled(page, "#code .lf-code-source", axis="x")
    horizontal = pre.evaluate("e => e.scrollLeft")
    page.keyboard.press("w")
    rendered(page)
    expect(pre).to_be_focused()
    assert pre.evaluate("e => e.scrollWidth <= e.clientWidth")
    page.keyboard.press("w")
    rendered(page)
    expect(pre).to_be_focused()
    assert pre.evaluate("e => e.scrollLeft") >= horizontal
    open_keyboard_shortcuts(page)
    command = page.locator(".lf-command-reference").get_by_role(
        "option", name=re.compile(r"^Copy code\b")
    )
    assert copied_text(copy, command.tap) == code.rstrip("\n")
    expect(pre).to_be_focused()
    (serve.page_dir / "index.html").write_text(
        source.replace("Original review.", "Revised review.")
    )
    told(page)
    rendered(page)
    expect(pre).to_be_focused()
    assert pre.evaluate("e => e.scrollWidth > e.clientWidth")
    assert lines.evaluate_all("rows => sourceRows.every((n, i) => n === rows[i])")
    page.emulate_media(media="print")
    assert pre.evaluate("e => e.scrollWidth <= e.clientWidth")
    page.emulate_media(media="screen")
    assert pre.evaluate("e => e.scrollWidth > e.clientWidth")
    changed = source.replace("max_attempts=2", "max_attempts=3")
    (serve.page_dir / "index.html").write_text(changed)
    page.wait_for_function(
        "document.querySelector('#code .lf-code-source').textContent.includes('max_attempts=3')",
    )
    rendered(page)
    expect(pre).to_be_focused()
    assert pre.evaluate("e => e.scrollWidth > e.clientWidth")
    assert "max_attempts=3" in copied_text(copy, lambda: page.keyboard.press("Enter"))


def test_code_scroll_mode_pins_line_numbers_elisions_and_notes(browser, serve):
    """Unwrapping an lf-code block stretches every row across the scrollable width so
    sticky line numbers, row highlights, elisions and docked notes stay in view across
    the entire horizontal scroll while keeping the start edge unfaded."""
    code = (
        "def short():\n"
        "    pass\n"
        "\n"
        'def long_call(client, job, payload, max_attempts=3, retry_backoff_seconds=2.5, trace_id="abc-123"):\n'
        "    return upload_with_retries(client, job, payload, max_attempts=max_attempts, retry_backoff_seconds=retry_backoff_seconds)\n"
    )
    source = leaf_page(
        "Sticky code gutter",
        '<h1 id="title">Sticky code gutter</h1>'
        f'<lf-code id="code" lines="10-12,50-51" hi="51"><pre><code class="language-python">{escape(code)}</code></pre>'
        '<lf-note at="25">Skipped helpers.</lf-note>'
        '<lf-note at="51">Highlighted retry call.</lf-note>'
        "</lf-code>",
    )
    context = browser.new_context(viewport={"width": 640, "height": 800})
    page = open_page(browser, live_url(serve(source)), context=context)
    pre = page.locator("#code .lf-code-source")
    expect(pre).to_have_attribute("data-lf-scroll", "")
    pre.click(position={"x": 80, "y": 20})
    page.keyboard.press("w")
    rendered(page)
    pre.evaluate("node => { node.scrollLeft = node.scrollWidth; }")
    scroll_settled(page, "#code .lf-code-source", axis="x")

    reading = pre.evaluate("""node => {
      const box = node.getBoundingClientRect();
      const lines = [...node.querySelectorAll('.lf-code-line')].map(el => ({
        line: el.dataset.lfLine,
        width: Math.round(el.getBoundingClientRect().width),
        height: Math.round(el.getBoundingClientRect().height),
        position: getComputedStyle(el, '::before').position,
        left: getComputedStyle(el, '::before').left,
      }));
      const elided = node.querySelector('.lf-code-elided').getBoundingClientRect();
      const note = node.querySelector('.lf-code-note').getBoundingClientRect();
      return {
        scrollLeft: node.scrollLeft,
        scrollWidth: node.scrollWidth,
        clientWidth: node.clientWidth,
        moreBefore: node.hasAttribute('data-lf-more-before'),
        fadeStart: getComputedStyle(node).getPropertyValue('--lf-more-fade-start').trim(),
        preLeft: box.left,
        preRight: box.right,
        elidedLeft: elided.left,
        elidedRight: elided.right,
        noteLeft: note.left,
        noteRight: note.right,
        lines,
      };
    }""")
    assert reading["scrollLeft"] > 0, reading
    assert reading["moreBefore"] is True, reading
    assert reading["fadeStart"] == "0px", reading
    for line in reading["lines"]:
        assert line["position"] == "sticky", line
        assert line["left"] == "0px", line
        assert line["width"] == pytest.approx(reading["scrollWidth"], abs=1), (
            line,
            reading,
        )
        assert line["height"] == reading["lines"][0]["height"], reading["lines"]
    assert reading["elidedLeft"] >= reading["preLeft"] - 1, reading
    assert reading["elidedRight"] <= reading["preRight"] + 1, reading
    assert reading["noteLeft"] >= reading["preLeft"] - 1, reading
    assert reading["noteRight"] <= reading["preRight"] + 1, reading
