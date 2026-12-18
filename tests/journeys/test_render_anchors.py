"""Selection, passage, syntax, and version-travel tests."""

import json
import re
from html import escape

import pytest
from browser.test_render_anchors import (
    _SYNTAX_HIGHLIGHTS,
    DIFF_EMPTY_CONTEXT_MARKUP,
    DIFF_INERT_SOURCE,
    DIFF_MIXED_RENAME_SOURCE,
    DIFF_PATCH_CASES,
    DRAWN_PARTS_PAGE,
)
from click.testing import CliRunner
from interact_support import append_carried_log_record, record_claim, wait_for
from playwright.sync_api import expect
from render_cases_interaction import (
    live_url,
    panel_comment,
)
from render_cases_navigation import (
    _publish,
    patch_value,
)
from render_harness import (
    INLINE_PAGE,
    PASSAGE_SOURCES,
    RELEASE_FOCUS,
    WORDS_RANGE,
    command_reference_rows,
    compare_with,
    consume_browser_errors,
    expect_panel_offers,
    expect_panel_says,
    expect_preview_words,
    leaf_page,
    open_page,
    panel_field,
    panel_menu,
    panel_settled,
    resized,
    scroll_settled,
    sending,
    told,
    wait_for_revision,
    write,
)

from journeys import detached_threads, listed_threads
from leaf.agents import delivery as delivery_model
from leaf.commands import cli as cli_model
from leaf.log import event_log as events_model
from leaf.records import page_data as page_data_model
from leaf.records import transaction as transaction_model
from leaf.source import anchor_capture as anchor_capture_model
from leaf.source import passages as passages_model
from leaf.source import structure as structure_model
from leaf.source.render_probes import rendered, wait_until_ready
from leaf.source.vocabulary import read_page_registry
from leaf_dev.browser import PANEL_THREAD, choose_threads_in_panel
from leaf_dev.example_data import named_source, patch_manifest

pytestmark = pytest.mark.shifts_unsurveyed

from browser.test_render_anchors import open_selected_comment
from browser.threads import open_panel_thread

from journeys import (
    first_thread_head,
)


@pytest.mark.parametrize("source", PASSAGE_SOURCES, ids=lambda source: source.stem)
def test_real_page_passages_can_be_quoted(browser, serve, source):
    """Passages in four unlike authored pages are quotable.

    A passage's shape is what has made selection and search come apart: its block,
    the widgets around it, whether the runtime says it, and the text transform and
    white space it is set in. The sweep drags once across each pair of shapes that
    stand next to each other, which crosses both shapes' own words as well as their
    join, and across a shape alone only where no pair holding it resolved as one
    passage; a repeat of a drag it has already made adds time and no evidence.

    Focused tests own settlements, tabs, shadow roots, and gestures.
    """
    page = open_page(browser, serve(source))
    # A user reaches everything eventually — opens the details, clicks through to the
    # other tab — so everything is in scope, not just what the page opens on. The page's
    # own content, not the chrome, whose runtime owns what it shows.
    page.evaluate("""() => {
        const own = el => !el.closest('.lf-ui');
        document.querySelectorAll('details').forEach(d => {
            if (own(d)) d.toggleAttribute('open', true);
        });
        document.querySelectorAll('[hidden]').forEach(e => {
            if (own(e)) e.removeAttribute('hidden');
        });
    }""")
    # What the reveal brings into view finishes arriving before the sweep reads it, as it
    # does before a user can select it: a chart in a shut tab draws only once it has a
    # box, and its drawing replaces the source a sweep that started first had counted.
    rendered(page)
    wait_until_ready(page)
    result = page.evaluate(
        """async () => {
        const {pageRange} = await window.__lfCheckApi();
        const {TEXT_BLOCK} = await window.__lfCheckApi();
        const {anchorForRange, resolveAnchor} =
            await window.__lfCheckApi();
        const {nextRender} = await window.__lfLibImport('frame-pass.js');
        const {renderingState} = await window.__lfCheckApi();
        const tick = () => new Promise(r => setTimeout(r, 0));
        const rendered = async () => {
            let timer;
            const deadline = new Promise((_, reject) => {
                timer = setTimeout(() => reject(
                    new Error('Selection rendering did not settle')), 10000);
            });
            try {
                await Promise.race([deadline, (async () => {
                    await tick();
                    await new Promise(resolve => nextRender(resolve));
                    while (!Object.values(renderingState()).every(Boolean)) await tick();
                })()]);
            } finally {
                clearTimeout(timer);
            }
        };
        // The anchored comment box's field joins the page at its first open.
        const commentField = () => document.querySelector('.lf-response-control');
        const commentOffered = () => commentField()?.checkVisibility({visibilityProperty: true});
        const speaks = el => {
            const near = el.closest('.lf-ui, [data-lf-said]');
            return !near || near.matches('[data-lf-said]');
        };
        // Native passage blocks come from the runtime. The composite roots are
        // representative widgets whose direct prose otherwise has no native block;
        // data-lf-said is the runtime's marker for generated words the page still says.
        const compositeSelector = 'lf-option,lf-sample';
        const blocks = [...document.querySelectorAll(
            `${TEXT_BLOCK},${compositeSelector},[data-lf-said]`)]
          .filter(b => speaks(b) && b.checkVisibility()
                    && b.textContent.trim().length > 12);
        const shape = block => {
            const style = getComputedStyle(block);
            const widgets = [];
            for (let el = block.parentElement; el; el = el.parentElement)
                if (el.localName.includes('-')) widgets.push(el.localName);
            return [block.localName, block.hasAttribute('data-lf-said'),
                    style.textTransform, style.whiteSpace, ...widgets].join(' ');
        };
        // Each block reaching into the next — a drag rarely stops tidily on a
        // boundary, and spanning two blocks is where the joins show. A pair crosses
        // both blocks' own words too, so a shape some pair resolved exactly needs no
        // drag of its own. A shape whose every pair crosses a fence (a tab, an option,
        // generated words) resolves no pair exactly, so it gets one drag across
        // itself alone: otherwise nothing would check its mark.
        const pairs = new Map();
        blocks.forEach((block, i) => {
            const next = blocks[i + 1];
            if (!next) return;
            const join = `${shape(block)} | ${shape(next)}`;
            if (!pairs.has(join)) pairs.set(join, [block, next]);
        });
        const missed = [], skipped = [], astray = [], nonexact = [];
        let attempted = 0, detached = 0, fallback = 0;
        // Whether the drag's mark was checked: true once it resolved as one passage.
        const drag = async (start, end) => {
            attempted++;
            // A mouse selection starts in page words and ends with the native
            // pointer/mouse release pair; selectionchange alone does not snap.
            const pointer = {bubbles: true, composed: true, isPrimary: true,
                             pointerType: 'mouse', button: 0};
            start.dispatchEvent(new PointerEvent('pointerdown', pointer));
            let range = document.createRange();
            range.setStart(start, 0);
            range.setEnd(end, end.childNodes.length);
            const sel = getSelection();
            sel.removeAllRanges();
            sel.addRange(range);
            end.dispatchEvent(new PointerEvent('pointerup', pointer));
            end.dispatchEvent(new MouseEvent('mouseup', {bubbles: true}));
            await rendered();
            // Mouse release snaps the native selection to word and sentence edges.
            // The mark must match the selection the reader now sees.
            range = pageRange(sel);
            // Counted, not shrugged off: a selection the field declines to offer is
            // a passage silently outside this sweep, and the sweep is the coverage.
            if (!commentOffered()) {
                skipped.push(range.toString().replace(/\\s+/g, ' ').trim().slice(0, 70));
                return false;
            }
            const anchor = anchorForRange(range);
            const resolved = resolveAnchor(anchor);
            // A cross-cell selection remains a real native selection and a writable
            // comment. It must not acquire an exact semantic highlight by ignoring
            // the reading's fences. Generated wordless faces and
            // identified data can also retain an element fallback.
            if (!resolved?.exact || resolved.kind !== 'passage') {
                nonexact.push(anchor);
                if (anchor.detached) detached++;
                else fallback++;
                if (range.collapsed || !range.toString().trim())
                    missed.push('unusable native selection: ' + range.toString().slice(0, 70));
                sel.removeAllRanges();
                await rendered();
                return false;
            }
            const painted = CSS.highlights.get('lf-pending');
            // The captured quote, read off the node whether or not the user can
            // see it: the anchored comment box shows it only where the page has no mark to give,
            // which is the very case this loop is counting.
            const quoted = document.getElementById('lf-anchored-comment-box-quote').textContent;
            if (!painted || ![...painted].map(r => r.toString()).join('').trim())
                missed.push(quoted.slice(0, 70));
            // Inside what was selected, not merely somewhere: a matcher that finds
            // the right words in the wrong place paints, and paints a lie.
            //
            // A mark can now land inside a widget's shadow tree (`shadow`), and two
            // ranges in different trees cannot be compared at all — comparing them
            // throws rather than answering. So the question crosses the way the
            // runtime's own does: the tree renders where its host stands, so a mark
            // inside one is inside the selection exactly when the host is.
            else if ([...painted].some(p => {
                    const root = range.commonAncestorContainer.getRootNode();
                    if (p.startContainer.getRootNode() === root)
                        return p.compareBoundaryPoints(Range.START_TO_START, range) < 0
                            || p.compareBoundaryPoints(Range.END_TO_END, range) > 0;
                    let n = p.startContainer;
                    while (n && n.getRootNode() !== root) n = n.getRootNode().host;
                    return !n || !range.intersectsNode(n);
                }))
                astray.push(quoted.slice(0, 70));
            // The next drag reads the Comment field's state afresh only once this
            // selection's anchored comment box has closed; the rest of the page's rendering
            // settles before that drag is read.
            sel.removeAllRanges();
            for (let i = 0; commentOffered() && i < 1000; i++) await tick();
            if (commentOffered())
                missed.push('Comment stayed open once the selection cleared');
            return true;
        };
        const checked = new Set();
        for (const [start, end] of pairs.values())
            if (await drag(start, end)) checked.add(shape(start)).add(shape(end));
        const alone = new Map();
        for (const block of blocks)
            if (!checked.has(shape(block)) && !alone.has(shape(block)))
                alone.set(shape(block), block);
        for (const block of alone.values()) await drag(block, block);
        return {attempted, detached, fallback, missed, skipped, astray, nonexact};
    }"""
    )
    # Refusing a highlight needs evidence independent of browser resolution. A
    # regression that detaches prose the file's reading says once must fail this sweep.
    passages = passages_model.page_passages(
        structure_model.SourceDocument((serve.page_dir / "index.html").read_text()),
        read_page_registry(serve.page_dir).registry,
    )
    for anchor in result["nonexact"]:
        found = anchor_capture_model.copies(
            passages, anchor["quote"], anchor.get("element")
        )
        assert len(found) != 1, (
            f"{source.stem}: browser detached a passage the file says once: {anchor}"
        )
    assert result["attempted"] > 0, f"{source.stem}: the passage sweep found nothing"
    assert result["missed"] == [], (
        f"{len(result['missed'])} passages in {source.stem} quote text the page "
        f"can't find: {result['missed']}"
    )
    assert result["skipped"] == [], (
        f"{len(result['skipped'])} passages in {source.stem} raised no Comment field, "
        f"so this sweep never tested them: {result['skipped']}"
    )
    assert result["astray"] == [], (
        f"{len(result['astray'])} passages in {source.stem} painted outside what was "
        f"selected: {result['astray']}"
    )


def test_code_copy_keeps_source_and_stays_beside_scrolling_and_revised_blocks(
    browser, serve
):
    """Copy uses source, including whitespace, rather than rendered line numbers.

    A numbered widget and both ordinary block shapes share the same gesture.
    The retained widget's Copy returns after a hidden widget is detached and
    reconnected. A document block's Copy is drawn only while it shows. The control
    stays reachable beside code that keeps its lines and scrolls them sideways, and a
    revision updates its source, removes it, or leaves its block without code.
    """
    colored = '\n  print("' + "long source " * 30 + '")\t\n'
    suffix = "VISIBLE_END"
    plain = "dense_source_" * 30 + suffix
    widget = 'def greet():\n    return "hello"'

    def document(
        colored_source=colored, plain_source=plain, *, keep_colored=True, coded=True
    ):
        return leaf_page(
            "copy source",
            '<h1 id="title">Copy source</h1>'
            + (
                '<pre id="colored" style="white-space: pre; '
                'anchor-name: --authored-colored, --authored-secondary">'
                '<code class="language-python">'
                + escape(colored_source)
                + "</code></pre>"
                if keep_colored
                else ""
            )
            + '<pre id="plain" tabindex="0">'
            + (
                f"<code>{escape(plain_source)}</code>"
                if coded
                else escape(plain_source)
            )
            + '</pre><a id="after-copy" href="#title">After code</a>'
            + '<lf-code id="numbered" hi="2"><pre><code class="language-python">'
            + escape(widget)
            + "</code></pre></lf-code>"
            + '<lf-draft id="draft"><pre>A draft copies its own Markdown.</pre></lf-draft>',
            head="<style>#plain { anchor-name: --authored-plain; white-space: pre; }"
            "#numbered .lf-code-source { anchor-name: --authored-numbered; }</style>",
        )

    url = live_url(serve(document()))
    page = open_page(browser, url)
    page.context.grant_permissions(["clipboard-read", "clipboard-write"])
    # The draft's Copy stands in its toolbar; these are the code blocks'.
    expect(
        page.locator("#draft .lf-draft-tools > :last-child")
    ).to_have_accessible_name("Copy Markdown")
    widget_copy = page.locator("#numbered .lf-code-bar > :last-child")
    expect(widget_copy).to_have_count(1)
    # A document block's Copy is drawn only while it shows.
    document_controls = page.locator(".lf-chrome .lf-code-copy")
    expect(document_controls).to_have_count(0)
    expect(page.locator("#colored")).to_have_attribute("tabindex", "0")
    # The block names its Copy key while the user is on it, where Enter copies.
    page.locator("#colored").focus()
    expect(page.locator("#colored")).to_have_attribute("aria-keyshortcuts", "Enter")
    expect(page.locator("#numbered .lf-quiet")).to_have_count(1)

    # A document block's Copy anchors to its block beside the names the author gave it;
    # the widget's stands in its own toolbar and leaves the author's names alone.
    anchors = {}
    for block in ("colored", "plain"):
        page.locator(f"#{block}").hover()
        hovered = page.locator(
            f'.lf-chrome .lf-code-copy[data-lf-control-for="{page.locator(f"#{block}").get_attribute("data-lf-block")}"]'
        )
        expect(hovered).to_have_count(1)
        anchors[block] = hovered.evaluate(
            """(copy, selector) => {
              const pre = document.querySelector(selector);
              return {
                names: getComputedStyle(pre).anchorName.split(',').map(name => name.trim()),
                copyAnchor: getComputedStyle(copy).positionAnchor,
              };
            }""",
            f"#{block}",
        )
    authored = {
        "colored": {"--authored-colored", "--authored-secondary"},
        "plain": {"--authored-plain"},
    }
    for block, reading in anchors.items():
        assert authored[block].issubset(reading["names"]), anchors
        assert reading["copyAnchor"] in reading["names"], anchors
    assert (
        page.locator("#numbered .lf-code-source").evaluate(
            "pre => getComputedStyle(pre).anchorName"
        )
        == "--authored-numbered"
    )

    def copy(pre_selector, control, expected, *, keyboard=False):
        button = control
        pre = page.locator(pre_selector)
        drawn_by_widget = pre_selector.startswith("#numbered")
        pre.scroll_into_view_if_needed()
        page.mouse.move(0, 0)
        page.evaluate(RELEASE_FOCUS)
        face = control.locator("..") if drawn_by_widget else control
        if drawn_by_widget:
            expect(face).to_have_css("opacity", "0")
        else:
            expect(control).to_have_count(0)

        def geometry(copy=None):
            return pre.evaluate(
                """(pre, copy) => {
                  const source = pre.querySelector('code') ?? pre.querySelector('.lf-code-line');
                  const range = new Range();
                  range.selectNodeContents(source);
                  const rect = box => [box.x, box.y, box.width, box.height];
                  return {
                    padding: getComputedStyle(pre).paddingTop,
                    frame: rect(pre.getBoundingClientRect()),
                    source: rect(range.getClientRects()[0]),
                    copy: copy && rect(copy.getBoundingClientRect()),
                  };
                }""",
                copy,
            )

        before = geometry()
        # Copy reserves no room: a page block keeps its code line above the code, and
        # the numbered widget its own inset.
        padding = "12px" if drawn_by_widget else "20px"
        assert before["padding"] == padding, before
        if keyboard:
            # Enter on the source copies it, though the control stands outside
            # authored markup and the Tab sequence. Leaf names that press wherever it
            # names keys: the command reference and the block's aria-keyshortcuts.
            pre.focus()
            expect(pre).to_have_attribute("aria-keyshortcuts", "Enter")
            page.keyboard.press("?")
            expect(
                command_reference_rows(page, "On a code block").get_by_text(
                    "Copy code", exact=True
                )
            ).to_be_visible()
            page.keyboard.press("Escape")
            expect(pre).to_be_focused()
        else:
            pre.hover()
            expect(face).to_have_css("opacity", "1")
            button.hover()
        expect(face).to_have_css("opacity", "1")
        expect(button).to_have_attribute("aria-label", "Copy code")
        after = geometry(control.element_handle())
        for box in ("frame", "source"):
            assert after[box] == pytest.approx(before[box], abs=0.5), (before, after)
        # Copy's toolbar stands just inside the block's top-right corner.
        frame, overlay = after["frame"], after["copy"]
        assert 0 <= overlay[1] - frame[1] <= 8, after
        assert 0 <= frame[0] + frame[2] - overlay[0] - overlay[2] <= 8, after
        if keyboard:
            page.keyboard.press("Enter")
            expect(pre).to_be_focused()
        else:
            button.click()
        expect(button).to_have_attribute("aria-label", "Code copied")
        expect_panel_says(page, "Code copied")
        assert page.evaluate("navigator.clipboard.readText()") == expected

    copy("#colored", document_controls, colored)
    # Make this block itself scrollable, so Tab has a known native starting stop.
    resized(page, 360, 900)
    copy("#plain", document_controls, plain, keyboard=True)
    page.keyboard.press("Tab")
    expect(page.locator("#after-copy")).to_be_focused()
    page.evaluate("document.querySelector('#numbered').style.display = 'none'")
    expect(widget_copy).to_be_hidden()
    page.evaluate(
        "window.detachedCodeWidget = document.querySelector('#numbered'); detachedCodeWidget.remove()"
    )
    rendered(page)
    page.evaluate("""() => {
      document.querySelector('#draft').before(detachedCodeWidget);
      detachedCodeWidget.style.removeProperty('display');
    }""")
    copy("#numbered .lf-code-source", widget_copy, widget)
    # Enter on the widget's source copies it too, named with the block's other keys.
    copy("#numbered .lf-code-source", widget_copy, widget, keyboard=True)

    pre = page.locator("#colored")
    pre.scroll_into_view_if_needed()
    assert pre.evaluate("el => el.scrollWidth > el.clientWidth")
    pre.focus()
    control = document_controls
    expect(control).to_have_count(1)
    before = control.bounding_box()
    assert before
    page.keyboard.press("ArrowRight")
    page.wait_for_function("document.querySelector('#colored').scrollLeft > 0")
    scroll_settled(page, "#colored", axis="x")
    after = control.bounding_box()
    block = pre.bounding_box()
    assert after and block
    assert after["x"] == pytest.approx(before["x"], abs=1)
    assert block["x"] <= after["x"]
    assert after["x"] + after["width"] <= block["x"] + block["width"]

    revised = colored.replace("print", "display")
    _publish(serve.page_dir, 2, document(revised), "Revise copied source")
    wait_for_revision(page, 2)
    copy("#colored", document_controls, revised)
    _publish(serve.page_dir, 3, document(keep_colored=False), "Remove copied block")
    wait_for_revision(page, 3)
    expect(page.locator("#colored")).to_have_count(0)
    copy("#plain", document_controls, plain)

    # A revision can keep the pre while changing what it holds. Leaving the code
    # shape takes its Copy away, and with it the Copy key the block names while the
    # user is on it.
    page.locator("#plain").focus()
    expect(page.locator("#plain")).to_have_attribute("aria-keyshortcuts", "Enter")
    _publish(
        serve.page_dir,
        4,
        document(keep_colored=False, coded=False),
        "Take the code out of the block",
    )
    wait_for_revision(page, 4)
    expect(page.locator("#plain > code")).to_have_count(0)
    page.locator("#plain").hover()
    expect(document_controls).to_have_count(0)
    expect(page.locator("#plain")).not_to_have_attribute("aria-keyshortcuts")

    _publish(serve.page_dir, 5, document(keep_colored=False), "Restore the code")
    wait_for_revision(page, 5)
    copy("#plain", document_controls, plain)

    touch_context = browser.new_context(
        viewport={"width": 390, "height": 844},
        has_touch=True,
        is_mobile=True,
        permissions=["clipboard-read", "clipboard-write"],
    )
    touch = open_page(browser, url, context=touch_context)
    # A finger shows no intent before it lands, so the corner control stays hidden, and
    # out of a press's way, until a tap stands the user on the block: the touch form of
    # hover.
    touch_control = touch.locator(".lf-chrome .lf-code-copy")
    touch_button = touch_control
    rendered(touch)
    expect(touch_control).to_have_count(0)
    expect(touch.locator("#plain")).to_have_css("padding-top", "20px")

    def copied(expected):
        wait_for(
            lambda: touch.evaluate("navigator.clipboard.readText()"),
            lambda text: text == expected,
            failure="the clipboard never held the copied text",
        )

    touch_pre = touch.locator("#plain")
    frame = touch_pre.bounding_box()
    # The tap that reveals the control does not also press it, though its click is
    # aimed once the control shows.
    touch.evaluate("navigator.clipboard.writeText('cleared')")
    inset, size = touch.evaluate(
        """() => ['--lf-block-control-inset', '--lf-code-copy-box'].map((name) =>
          parseFloat(getComputedStyle(document.documentElement).getPropertyValue(name)))"""
    )
    assert frame
    touch.touchscreen.tap(
        frame["x"] + frame["width"] - inset - size / 2, frame["y"] + inset + size / 2
    )
    expect(touch_control).to_have_css("opacity", "1")
    rendered(touch)
    expect(touch_button).to_have_accessible_name("Copy code")
    assert touch.evaluate("navigator.clipboard.readText()") == "cleared"
    touch.locator("#title").tap()
    expect(touch_control).to_have_count(0)

    touch_pre.tap(position={"x": 20, "y": 20})
    expect(touch_pre).to_be_focused()
    expect(touch_pre).to_have_attribute("tabindex", "0")
    expect(touch_control).to_have_css("opacity", "1")
    # The face follows the block's line, and its reach meets a finger's floor: a tap
    # inside that floor but beside the face still presses Copy.
    face = touch_button.bounding_box()
    floor = touch.evaluate(
        "parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--lf-aim-floor'))"
    )
    assert face
    touch.touchscreen.tap(
        face["x"] + face["width"] / 2, face["y"] + face["height"] / 2 + floor / 2 - 2
    )
    expect_panel_says(touch, "Code copied")
    copied(plain)
    assert touch_pre.bounding_box() == frame
    touch.locator("#title").tap()
    expect(touch_control).to_have_count(0)

    # The source owns a finger's horizontal swipe. Focus must not cancel the native
    # scroll.
    cdp = touch_context.new_cdp_session(touch)
    assert frame
    x, y = frame["x"] + frame["width"] - 60, frame["y"] + 20
    cdp.send(
        "Input.dispatchTouchEvent",
        {"type": "touchStart", "touchPoints": [{"x": x, "y": y}]},
    )
    for step in range(1, 15):
        cdp.send(
            "Input.dispatchTouchEvent",
            {
                "type": "touchMove",
                "touchPoints": [{"x": x - 240 * step / 14, "y": y}],
            },
        )
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    touch.wait_for_function("document.querySelector('#plain').scrollLeft > 0")
    scroll_settled(touch, "#plain", axis="x")
    touch_pre.evaluate("pre => pre.scrollLeft = pre.scrollWidth")

    def suffix_uncovered():
        reading = touch_pre.evaluate(
            """(pre, suffix) => {
          const range = ("""
            + WORDS_RANGE
            + """)(pre.querySelector('code'), suffix, true);
          const rect = range.getBoundingClientRect();
          const copy = document.querySelector('.lf-chrome .lf-code-copy');
          const hit = document.elementFromPoint(rect.right - 2, rect.top + rect.height / 2);
          return {covered: !!copy && (hit === copy || copy.contains(hit)),
                  suffix: range.toString(),
                  start: [rect.left, rect.top + rect.height / 2],
                  end: [rect.right, rect.top + rect.height / 2],
                  frame: [pre.getBoundingClientRect().left, pre.getBoundingClientRect().right]};
        }""",
            suffix,
        )
        assert not reading["covered"], reading
        assert reading["suffix"] == suffix
        assert reading["frame"][0] < reading["start"][0]
        assert reading["end"][0] < reading["frame"][1]

    # Leaving the block hides the control, and the words beneath it take presses again.
    touch.locator("#title").tap()
    suffix_uncovered()
    touch.locator("#title").tap()
    expect(touch_pre).to_have_attribute("tabindex", "0")

    # A fitting dense line ends where the corner control would stand: its final
    # characters are readable and take presses on arrival, before any tap.
    fitting = touch_pre.evaluate(
        """(pre, suffix) => {
          const first = document.createTreeWalker(pre.querySelector('code'),
            NodeFilter.SHOW_TEXT).nextNode();
          const range = new Range();
          range.setStart(first, 0);
          range.setEnd(first, 1);
          const width = range.getBoundingClientRect().width;
          const style = getComputedStyle(pre);
          const available = pre.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
          return 'x'.repeat(Math.floor(available / width) - suffix.length) + suffix;
        }""",
        suffix,
    )
    touch.locator("#plain > code").evaluate(
        "(code, source) => code.textContent = source", fitting
    )
    assert touch_pre.evaluate("pre => pre.scrollWidth === pre.clientWidth")
    frame = touch_pre.bounding_box()
    suffix_uncovered()
    touch_pre.tap(position={"x": 20, "y": 20})
    expect(touch_pre).to_be_focused()
    touch.keyboard.press("Enter")
    copied(fitting)
    expect(touch_pre).to_be_focused()
    expect(touch_pre).to_have_attribute("tabindex", "0")
    assert touch_pre.bounding_box() == frame

    # The widget's source keeps a tab stop for its reading commands even when wrapping
    # removes overflow. Touch focus reveals the same corner copy control.
    numbered_pre = touch.locator("#numbered .lf-code-source")
    numbered_bar = touch.locator("#numbered .lf-code-bar")
    numbered_control = numbered_bar.locator(":scope > :last-child")
    expect(numbered_pre).to_have_attribute("tabindex", "0")
    expect(numbered_bar).to_have_css("opacity", "0")
    numbered_pre.tap(position={"x": 20, "y": 20})
    expect(numbered_pre).to_be_focused()
    expect(numbered_bar).to_have_css("opacity", "1")
    touch.evaluate("navigator.clipboard.writeText('cleared')")
    numbered_control.tap()
    copied(widget)
    touch.locator("#title").tap()
    expect(numbered_pre).to_have_attribute("tabindex", "0")
    expect(numbered_bar).to_have_css("opacity", "0")


def test_the_menu_runs_in_descending_number_order_past_v9(browser, serve):
    """A version stays an integer from the server through runtime state; only the
    menu and URL boundary render its file name. Order the versions by those names
    instead and v10 lands between v1 and v2: the menu reads out of sequence,
    the diff offers the wrong base, and a user on the newest version is told a
    newer one is waiting."""
    url = serve(INLINE_PAGE)
    for n in range(2, 11):
        _publish(serve.page_dir, n, INLINE_PAGE, f"cut {n}")
    page = open_page(browser, url.replace("v1.html", "v10.html"))

    # Versions lists them newest first.
    versions = panel_menu(page, "versions")
    rows = versions.locator(".lf-fp-version > .lf-fp-item")
    expect(rows).to_have_count(10)
    assert [next(re.finditer(r"^v\d+", t)).group() for t in rows.all_inner_texts()] == [
        f"v{n}" for n in range(10, 0, -1)
    ]
    # The bases a diff can run against are every version older than this one, so the
    # first Compare in the list is v9 — which is what "the version before this" comes
    # to once the ordering has decided it.
    presses = versions.locator(".lf-fp-compare")
    expect(presses).to_have_count(9)
    expect(presses.first).to_have_attribute(
        "aria-label", re.compile(r"\bCompare with v9\b")
    )
    page.locator(".lf-fp-leaf").click()
    compare_with(page)
    expect(page.locator(".lf-fp-row")).to_contain_text("since v9")
    # Nothing is newer than v10, so nothing offers one.
    expect_panel_offers(page, "latest", offered=False)
    page.close()

    # Pinned to the oldest, the row naming the newest is the runtime's one place that
    # spells a version out in a sentence.
    page = open_page(browser, url, pin=True)
    expect(panel_menu(page).locator('.lf-fp-item[data-lf-row="latest"]')).to_have_text(
        "New page available → open v10"
    )


def test_a_data_bound_diff_aims_and_selects_one_source_line(browser, serve):
    """The data feed supplies the patch while its line key supplies both comment routes.

    Both sides use the same source line number, so Alt-click proves the whole-line route
    preserves its side. The precise selection ends at offset zero in the next syntax token:
    exactly the boundary where sentence snapping once absorbed the interpolation's closing
    brace and quote. Both comments must store the new side's datum, while only the selection
    adds the exact expression as a quote.
    """
    authored = leaf_page(
        "data-bound diff",
        '<h1 id="title">Review</h1><div style="height: 900px"></div>'
        '<lf-diff id="patch" source="review-patch">'
        "</lf-diff>",
    )
    url = serve(authored)
    patch = """diff --git a/app.py b/app.py
--- a/app.py
+++ b/app.py
@@ -1,2 +1,2 @@
 def route(request):
-    return f"legacy:{request.token.id}"
+    return f"tok:{request.token.id}"
diff --git a/README.md b/README.md
--- a/README.md
+++ b/README.md
@@ -1 +1 @@
-Routes by legacy key.
+Routes by token.
"""
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", patch)
    page = open_page(browser, url)
    page.wait_for_function(
        "() => document.querySelector('lf-diff[data-lf-rendered]') !== null"
    )

    old_key = '["app.py","old",2]'
    new_key = '["app.py","new",2]'
    deleted = page.locator(
        f"lf-diff [data-line-type=\"change-deletion\"][data-lf-datum='{old_key}']"
    )
    added = page.locator(
        f"lf-diff [data-line-type=\"change-addition\"][data-lf-datum='{new_key}']"
    )
    expect(deleted).to_have_count(1)
    expect(added).to_have_count(1)
    expect(deleted).to_have_attribute("data-lf-datum-label", "app.py · old line 2")
    assert added.get_attribute("data-lf-projection") == ""
    expect(added).to_have_attribute("data-lf-datum-label", "app.py · new line 2")
    expect(added).to_have_attribute("aria-description", "app.py · new line 2")
    expect(added).to_have_attribute("data-lf-source", "review-patch")
    value = patch_value(serve.page_dir, "review-patch", new_key)
    expect(added).to_have_attribute("data-lf-value", value)

    details = page.locator("lf-diff details").first
    summary = details.locator("summary")
    expect(summary).to_have_attribute("data-lf-datum", '["app.py","file"]')
    expect(summary).to_have_attribute("data-lf-datum-label", "app.py · file")
    details.evaluate(
        "element => { element.open = false; window.__lfDiffDetails = element; }"
    )
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", patch)
    told(page)
    assert details.evaluate("element => element === window.__lfDiffDetails")
    expect(details).not_to_have_attribute("open", "")
    details.evaluate("element => { element.open = true; }")

    summary.hover(position={"x": 100, "y": 10})
    page.keyboard.down("Alt")
    expect(page.locator("[data-lf-aimed]").first).to_be_visible()
    page.keyboard.up("Alt")
    summary.click(modifiers=["Alt"])
    expect(page.locator(".lf-anchored-comment-box")).to_be_visible()
    expect(page.locator("#lf-anchored-comment-box-quote")).to_contain_text(
        "§ app.py · file"
    )
    expect(details).to_have_attribute("open", "")
    page.keyboard.press("Escape")

    page.evaluate("() => document.activeElement?.blur()")
    page.keyboard.press("s")
    expect(page.locator(".lf-select-mode-hint")).not_to_have_count(0)
    datum_hint = added.evaluate(
        """line => {
          const box = line.getBoundingClientRect();
          return [...document.querySelectorAll('.lf-select-mode-hint')]
            .sort((left, right) => {
              const a = left.getBoundingClientRect(), b = right.getBoundingClientRect();
              return Math.hypot(a.left - box.left, a.top - box.top)
                   - Math.hypot(b.left - box.left, b.top - box.top);
            })[0].dataset.lfHintCode;
        }"""
    )
    page.keyboard.type(datum_hint)
    expect(page.locator(".lf-live")).to_contain_text("Chosen app.py · new line 2")
    page.keyboard.press("Escape")

    line_comment = page.get_by_role(
        "button", name="Comment on app.py · new line 2", exact=True
    )
    added.hover()
    expect(line_comment).to_be_visible()
    line_comment.click()
    anchored_comment_box_outlet = page.locator(
        f"lf-diff .lf-diff-thread-outlet[data-lf-thread-datum='{new_key}']"
    )
    expect(
        anchored_comment_box_outlet.locator(".lf-anchored-comment-box")
    ).to_be_visible()
    input_ = anchored_comment_box_outlet.locator(".lf-response-control")
    expect(input_).to_be_focused()
    page.emulate_media(media="print")
    expect(
        anchored_comment_box_outlet.locator(".lf-anchored-comment-box")
    ).to_be_hidden()
    page.emulate_media(media="screen")
    expect(
        anchored_comment_box_outlet.locator(".lf-anchored-comment-box")
    ).to_be_visible()
    input_.focus()
    write(input_, "Review the whole added line.")
    input_.evaluate("input => input.setSelectionRange(7, 16)")
    page.evaluate(
        """() => {
          document.querySelector('#patch').dispatchEvent(
            new CustomEvent('lf-layout', {bubbles: true, composed: true}));
        }"""
    )
    expect(input_).to_be_focused()
    assert input_.evaluate("input => [input.selectionStart, input.selectionEnd]") == [
        7,
        16,
    ]
    # Folding the file away removes the inline outlet and withholds its seated
    # editor. The native draft and its words return when the file opens again.
    details.evaluate("element => { element.open = false; }")
    expect(anchored_comment_box_outlet).to_have_count(0)
    expect(page.locator(".lf-anchored-comment-box")).to_be_hidden()
    expect(page.locator(".lf-response-control")).to_have_js_property(
        "value", "Review the whole added line."
    )
    details.evaluate("element => { element.open = true; }")
    expect(
        anchored_comment_box_outlet.locator(".lf-anchored-comment-box")
    ).to_be_visible()
    expect(
        anchored_comment_box_outlet.locator(".lf-response-control")
    ).to_have_js_property("value", "Review the whole added line.")
    expect(anchored_comment_box_outlet.locator(".lf-response-control")).to_be_focused()
    with sending(page, "the comment returned to from the draft"):
        page.keyboard.press("ControlOrMeta+Enter")
    inline = page.locator("lf-diff .lf-diff-thread-outlet")
    expect(inline).to_have_count(1)
    expect(inline.locator(".lf-page-thread")).to_contain_text(
        "Review the whole added line."
    )
    alignment = inline.evaluate(
        """outlet => {
          const reader = outlet.closest('code[data-code]').getBoundingClientRect();
          const box = outlet.getBoundingClientRect();
          return {left: Math.abs(box.left - reader.left),
                  width: Math.abs(box.width - reader.width)};
        }"""
    )
    assert alignment["left"] < 0.5 and alignment["width"] < 0.5, alignment
    expect(page.locator('.lf-margin-marker[data-lf-kinds~="comment"]')).to_have_count(0)
    details.evaluate("element => { element.open = false; }")
    expect(inline).to_have_count(0)
    expect(page.locator('.lf-margin-marker[data-lf-kinds~="comment"]')).to_have_count(1)
    details.evaluate("element => { element.open = true; }")
    expect(inline).to_have_count(1)
    expect(page.locator('.lf-margin-marker[data-lf-kinds~="comment"]')).to_have_count(0)
    whole_line = first_thread_head(page, serve.page_dir)
    expect(whole_line).to_have_text("§ app.py · new line 2")
    page.locator(".lf-fp-close").click()
    panel_settled(page, open=False)
    search = page.locator("#patch .lf-diff-search input")
    search.fill("nothing-matches")
    expect(added).to_be_hidden()
    expect(inline).to_have_count(0)
    expect(page.locator('.lf-margin-marker[data-lf-kinds~="comment"]')).to_have_count(1)
    page.evaluate("() => document.scrollingElement.scrollTo(0, 0)")
    expect(added).not_to_be_in_viewport()
    # The thread's view goes to the line it quotes with Show on page. Its row in
    # Threads brings the line into view as it opens the view, so the search hides it
    # again first.
    first_thread_head(page, serve.page_dir)
    expect(search).to_have_value("")
    search.fill("nothing-matches")
    expect(added).to_be_hidden()
    page.evaluate("() => document.scrollingElement.scrollTo(0, 0)")
    expect(added).not_to_be_in_viewport()
    page.locator(".lf-fp-head").get_by_role("button", name="Show on page").click()
    expect(search).to_have_value("")
    expect(added).to_be_in_viewport()
    expect(added).to_have_attribute("data-lf-mark", re.compile(r"\bhere\b"))
    expect(deleted).not_to_have_attribute("data-lf-mark", re.compile(r"\bhere\b"))
    expect(inline).to_have_count(1)
    expect(page.locator('.lf-margin-marker[data-lf-kinds~="comment"]')).to_have_count(0)
    panel_settled(page, open=False)
    # Show on page chose cards for threads, so it lands on the thread there, where the
    # panel's field shows that choice's notice (records/thread/focus.js, `openingPart`).
    expect(inline.locator(".lf-page-thread")).to_be_focused()

    selected = added.evaluate(
        """line => {
          const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
          const nodes = [], starts = [];
          let flat = '';
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            starts.push(flat.length); nodes.push(node); flat += node.data;
          }
          const phrase = 'request.token.id';
          const start = flat.indexOf(phrase);
          if (start < 0) return null;
          const at = offset => {
            const index = starts.findLastIndex(value => value <= offset);
            return [nodes[index], offset - starts[index]];
          };
          const pointer = {bubbles: true, composed: true, isPrimary: true,
                           pointerType: 'mouse', button: 0};
          line.dispatchEvent(new PointerEvent('pointerdown', pointer));
          const range = document.createRange();
          range.setStart(...at(start));
          range.setEnd(...at(start + phrase.length));
          const selection = getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          line.dispatchEvent(new PointerEvent('pointerup', pointer));
          line.dispatchEvent(new MouseEvent('mouseup', {bubbles: true, composed: true}));
          return {
            text: selection.toString(),
            crossesTokens: range.startContainer !== range.endContainer,
            endsAtTokenStart: range.endOffset === 0,
          };
        }"""
    )
    assert selected == {
        "text": "request.token.id",
        "crossesTokens": True,
        "endsAtTokenStart": True,
    }, selected
    open_selected_comment(page)
    expect(page.locator(".lf-anchored-comment-box")).to_be_visible()
    expect(page.locator("#lf-anchored-comment-box-quote")).to_contain_text(
        "“request.token.id”"
    )
    expect(page.locator(".lf-response-control")).to_be_focused()
    write(page.locator(".lf-response-control"), "Review this expression.")
    with sending(page, "the comment on the selected expression"):
        page.keyboard.press("ControlOrMeta+Enter")
    comments = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    assert [comment["anchor"] for comment in comments] == [
        {
            "element": "patch",
            "datum": new_key,
            "source": "review-patch",
            "value": value,
        },
        {
            "element": "patch",
            "datum": new_key,
            "source": "review-patch",
            "value": value,
            "quote": "request.token.id",
            "prefix": 'return f"tok:{',
            "suffix": '}"',
        },
    ]
    second = open_panel_thread(page, comments[1]["id"])
    expect(second.locator(".lf-quote-label")).to_have_text("app.py · new line 2")
    expect(second.locator(".lf-thread-quote")).to_have_text("request.token.id")
    page.locator(".lf-fp-close").click()
    panel_settled(page, open=False)

    page_data_model.cmd_data_set(
        serve.page_dir,
        "review-patch",
        """diff --git a/app.py b/app.py
--- a/app.py
+++ b/app.py
@@ -1,2 +1,2 @@
 def route(request):
-    return f"legacy:{request.token.id}"
+    return f"replacement:{request.token.id}"
""",
    )
    told(page)
    expect(inline).to_have_count(0)
    expect(added).not_to_have_attribute("data-lf-mark", re.compile(r"\bhere\b"))
    for comment in comments:
        view = open_panel_thread(page, comment["id"])
        expect(view.locator(".lf-anchor-status")).to_have_text("Earlier data")
        assert (
            view.locator(".lf-thread-quote-head").get_attribute("data-lf-detached")
            is None
        )


def test_a_diff_surface_keeps_the_complete_thread_lifecycle_inline(browser, serve):
    """The diff owns only the row. Core's shared Thread view keeps replies,
    reactions, settlement, and resolved-thread rendering working inside it.

    The inline seat and the panel's view of the thread are two views of one thread:
    the same workflow lines, updated in place, and one draft."""
    authored = leaf_page(
        "inline diff thread",
        '<h1 id="title">Review</h1><lf-diff id="patch" source="review-patch">'
        "</lf-diff>",
    )
    url = serve(authored)
    page_data_model.cmd_data_set(
        serve.page_dir,
        "review-patch",
        """diff --git a/app.py b/app.py
--- a/app.py
+++ b/app.py
@@ -1 +1 @@
-return "old"
+return "new"
""",
    )
    root = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Keep this check beside the changed line.",
            "anchor": {
                "element": "patch",
                "datum": '["app.py","new",1]',
                "source": "review-patch",
                "value": patch_value(
                    serve.page_dir, "review-patch", '["app.py","new",1]'
                ),
            },
        },
    )
    record_claim(serve.page_dir)
    page = open_page(browser, url)
    resized(page, 1920, 900)
    thread = page.locator(f'lf-diff .lf-page-thread[data-lf-thread="{root["id"]}"]')
    panel_thread = page.locator(f'{PANEL_THREAD}[data-lf-thread="{root["id"]}"]')
    expect(thread).to_have_count(1)
    expect(thread.locator("leaf-text")).to_be_visible()
    open_panel_thread(page, root["id"])

    # News updates the root's workflow line in both views, in place.
    inline_status = thread.locator(
        ":scope > .lf-thread-view > .lf-thread-content > .lf-thread-transcript > .lf-msg:first-child > .lf-msg-head .lf-msg-sending"
    )
    panel_status = panel_thread.locator(".lf-msg").first.locator(
        ":scope > .lf-msg-head .lf-msg-sending"
    )
    expect(inline_status).to_have_text(re.compile(r"^Queued for "))
    expect(panel_status).to_have_text(re.compile(r"^Queued for "))
    inline_status.evaluate("node => { node.dataset.identityProbe = 'inline'; }")
    panel_status.evaluate("node => { node.dataset.identityProbe = 'panel'; }")
    with transaction_model.PageTransaction(serve.page_dir) as transaction:
        delivery_model.record_pickup(transaction, [root])
    told(page)
    expect(inline_status).to_have_text("Delivered")
    expect(panel_status).to_have_text("Delivered")
    expect(inline_status).to_have_attribute("data-identity-probe", "inline")
    expect(panel_status).to_have_attribute("data-identity-probe", "panel")
    reply = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Codex",
            "parent": root["id"],
            "responds": root["id"],
            "text": "The guard now covers the replacement path.",
        },
    )
    told(page)
    expect(inline_status).to_have_count(0)
    expect(panel_status).to_have_count(0)

    # The keyboard reaches the seat directly and through the comment note, without
    # opening the thread in the panel, once the tab opens threads beside their
    # passages again: opening the panel's view chose the panel for them.
    page.locator(".lf-fp-close").click()
    panel_settled(page, open=False)
    choose_threads_in_panel(page, on=False)
    page.keyboard.press("t")
    expect(thread).to_be_focused()
    expect(page.locator(PANEL_THREAD)).to_have_count(0)
    page.keyboard.press("Escape")
    note = page.locator(".lf-mark-note")
    note.focus()
    note.press("Enter")
    expect(thread).to_be_focused()
    expect(page.locator(PANEL_THREAD)).to_have_count(0)

    # One draft, across the shadow boundary: the seat's reply and the panel's field.
    open_panel_thread(page, root["id"])
    inline_send = thread.locator(".lf-compose-submit")
    panel_send = page.locator(".lf-fp-field .lf-compose-submit")
    expect(inline_send).to_be_disabled()
    expect(panel_send).to_have_attribute("aria-disabled", "true")
    write(thread.locator("leaf-text"), "One draft in both views.")
    expect(panel_field(page)).to_have_js_property("value", "One draft in both views.")
    expect(inline_send).to_be_enabled()
    expect(panel_send).to_have_attribute("aria-disabled", "false")
    write(panel_field(page), "")
    expect(inline_send).to_be_disabled()
    page.locator(".lf-fp-close").click()
    panel_settled(page, open=False)

    expect(thread.locator(f'.lf-msg[data-lf-event="{reply["id"]}"]')).to_be_visible()

    # Each message's workflow line reads the same in both views.
    question = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "user",
            "parent": root["id"],
            "revision": 1,
            "text": "Please check the inline placement in both thread views.",
        },
    )
    told(page)
    claimed = CliRunner().invoke(
        cli_model.cli,
        [
            "task",
            "status",
            str(serve.page_dir),
            question["id"],
            "running",
            "--text",
            "checking the inline placement",
        ],
    )
    assert claimed.exit_code == 0, claimed.output
    told(page)
    followup = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "user",
            "parent": root["id"],
            "revision": 1,
            "text": "And keep a later comment visibly separate.",
        },
    )
    told(page)
    # The seat holds arrivals that would move the diff on screen behind its notice:
    # the user's own two messages. The agent's reply, already read, is not among them.
    notice = thread.get_by_role("button", name="2 new", exact=True)
    expect_preview_words(notice, "2 new messages")
    notice.click()
    line = ":scope > .lf-msg-head .lf-msg-sending"
    for view in (thread, panel_thread):
        if view == panel_thread:
            open_panel_thread(page, root["id"])
        expect(
            view.locator(f'.lf-msg[data-lf-event="{question["id"]}"]').locator(line)
        ).to_have_text("On it")
        expect(
            view.locator(f'.lf-msg[data-lf-event="{followup["id"]}"]').locator(line)
        ).to_have_text(re.compile(r"^Queued for "))
    page.locator(".lf-fp-close").click()
    panel_settled(page, open=False)

    strip = thread.locator(f'.lf-msg[data-lf-event="{reply["id"]}"] .lf-react-strip')
    thread.locator(f'.lf-msg[data-lf-event="{reply["id"]}"] .lf-react-trigger').click()
    with sending(page, "the inline reaction"):
        strip.locator('.lf-react[data-lf-emoji="❌"]').click()
    reacted = events_model.read_events(serve.page_dir)[-1]
    assert (reacted["kind"], reacted["parent"], reacted["emoji"]) == (
        "reply",
        reply["id"],
        "❌",
    )

    # Resolve is the thread's own control, reached by the keyboard like any other.
    resolve = thread.get_by_role("button", name="Resolve thread", exact=True)
    resolve.focus()
    with sending(page, "the inline keyboard resolution"):
        page.keyboard.press("Enter")
    resolved = page.locator("lf-diff .lf-resolved-threads")
    summary = resolved.locator(":scope > summary")
    expect(summary).to_have_text("Resolved · Keep this check beside the changed line")
    expect(summary).to_be_focused()
    expect(thread.locator(".lf-msg").first).to_be_hidden()
    summary.click()
    expect(thread.locator(".lf-msg").first).to_be_visible()
    with sending(page, "the inline reopening"):
        thread.get_by_role("button", name="Reopen", exact=True).click()
    expect(resolved).to_have_count(0)
    expect(thread.locator("leaf-text")).to_be_visible()


def test_the_widget_reads_the_diff_patch_table(browser, serve):
    """`diff_patch_cases.json` states what lf-diff can present, which it alone
    judges. The widget draws each accepted patch, under the row's paths, as inline
    text and as the manifest `patch_manifest.py` builds from it (whose paths
    `test_interact_document.py` checks), and refuses each row with a `widget` message
    without hiding evidence: inline, quoting the patch it could not draw, and in a
    stored manifest, in the file it cannot draw. Every refusal reaches the author.
    The same page draws the samples above, which the table's rows do not reach."""
    accepted = [case for case in DIFF_PATCH_CASES if "files" in case]
    refused = [case for case in DIFF_PATCH_CASES if "widget" in case]
    # The manifest stores what it is given, so the widget alone refuses a stored
    # file's patch, in that file. The producer groups repeated paths for the widget
    # to judge; the contract itself refuses an empty manifest at `data set`.
    stored = [case for case in refused if case["id"] != "empty"]
    markup = "".join(
        [
            *(
                f'<lf-diff id="text-{case["id"]}"><pre>{escape(case["patch"])}</pre></lf-diff>'
                for case in [*accepted, *refused]
            ),
            *(
                f'<lf-diff id="files-{case["id"]}" source="files-{case["id"]}"></lf-diff>'
                for case in [*accepted, *stored]
            ),
            f'<lf-diff id="inert-diff"><pre>{escape(DIFF_INERT_SOURCE)}</pre></lf-diff>',
            (
                '<lf-diff id="mixed-rename-diff">'
                f"<pre>{escape(DIFF_MIXED_RENAME_SOURCE)}</pre></lf-diff>"
            ),
            (
                '<lf-diff id="final-empty-context-diff">'
                f"<pre>{DIFF_EMPTY_CONTEXT_MARKUP}</pre></lf-diff>"
            ),
        ]
    )
    url = serve(leaf_page("diff patch table", f'<h1 id="cases">Cases</h1>{markup}'))
    for case in [*accepted, *stored]:
        page_data_model.cmd_data_set(
            serve.page_dir, f"files-{case['id']}", patch_manifest(case["patch"])
        )
    page = open_page(browser, url)
    rendered(page)
    readings = page.locator("lf-diff").evaluate_all(
        """hosts => Object.fromEntries(hosts.map(host => [host.id, {
          rendered: host.hasAttribute('data-lf-rendered'),
          errors: [...host.querySelectorAll('.lf-error')].map(box => {
            const head = box.querySelector('.lf-error-head')?.textContent;
            const reason = box.querySelector('.lf-error-reason')?.textContent;
            return head ? `${head}: ${reason ?? ''}` : (box.firstChild?.textContent ?? null);
          }),
          source: host.querySelector('.lf-error pre')?.textContent ?? null,
          files: [...host.querySelectorAll('.lf-diff-path')].map(
            path => (path.querySelector('.lf-diff-destination-path') ?? path)
              .textContent.replaceAll('\\u200b', '')),
        }]))"""
    )
    for case in accepted:
        for form in ("text", "files"):
            reading = readings[f"{form}-{case['id']}"]
            assert reading["rendered"] and not reading["errors"], (case["id"], reading)
            assert reading["files"] == case["files"], (case["id"], reading)
    for case in refused:
        assert readings[f"text-{case['id']}"] == {
            "files": [],
            "rendered": False,
            "errors": [f"<lf-diff> failed: {case['widget']}"],
            "source": case["patch"] or None,
        }, case["id"]
    for case in stored:
        reading = readings[f"files-{case['id']}"]
        assert reading["rendered"], (case["id"], reading)
        assert reading["errors"] == [
            f"That file's diff cannot be shown: {case['widget']}"
        ], (case["id"], reading)
    # Each refusal reaches the author too, naming the diff that could not draw.
    reported = consume_browser_errors(
        page,
        *(f'<lf-diff id="text-{case["id"]}"> failed: ' for case in refused),
        *(f'<lf-diff id="files-{case["id"]}"> failed: ' for case in stored),
    )
    assert len(reported) == len(refused) + len(stored), reported

    result = page.evaluate("""() => {
      const host = document.querySelector('#inert-diff');
      const added = [...host.querySelectorAll('[data-line]')]
        .find(line => line.dataset.lineType === 'change-addition');
      return {
        text: added.textContent,
        images: host.querySelectorAll('img').length,
        handlers: host.querySelectorAll('[onerror]').length,
        executed: globalThis.__lfDiffPwned === 1,
      };
    }""")
    assert result == {
        "text": "<img src=x onerror=globalThis.__lfDiffPwned=1>",
        "images": 0,
        "handlers": 0,
        "executed": False,
    }

    result = page.evaluate("""async () => {
      const host = document.querySelector('#mixed-rename-diff');
      // The diff's drawing, apart from the patch its author wrote after it.
      const drawing = host.querySelector(':scope > [data-lf-gen]');
      const renames = [...(drawing?.querySelectorAll('.lf-diff-metadata') ?? [])];
      const rename = renames[0];
      const quotedRename = renames[1];
      const bomRename = renames[2];
      const { readAtom, says, named } = await window.__lfWidgetApi();
      return {
        rendered: host.hasAttribute('data-lf-rendered'),
        error: host.querySelector('.lf-error')?.firstChild?.textContent ?? null,
        details: drawing?.querySelectorAll('details').length ?? 0,
        diffs: drawing?.querySelectorAll('pre').length ?? 0,
        renameCount: renames.length,
        from: rename?.querySelector('.lf-diff-source-path')?.textContent ?? null,
        to: rename?.querySelector('.lf-diff-destination-path')?.textContent ?? null,
        stat: rename?.querySelector('.lf-diff-stat')?.textContent ?? null,
        generated: rename?.dataset.lfGen === '1',
        saidOverride: rename?.hasAttribute('data-lf-said') ?? null,
        quotedFrom:
          quotedRename?.querySelector('.lf-diff-source-path')?.textContent ?? null,
        quotedTo: quotedRename?.querySelector('.lf-diff-destination-path')?.textContent ?? null,
        bomFrom: bomRename?.querySelector('.lf-diff-source-path')?.textContent ?? null,
        bomTo: bomRename?.querySelector('.lf-diff-destination-path')?.textContent ?? null,
        lines: [...(drawing?.querySelectorAll('[data-line]') ?? [])]
          .map(line => line.textContent),
        saysRename: says(readAtom, document).includes('old-name.js → new-name.js'),
        namedRename: named(readAtom, document).includes('old-name.js → new-name.js'),
      };
    }""")
    assert result == {
        "rendered": True,
        "error": None,
        "details": 1,
        "diffs": 1,
        "renameCount": 3,
        "from": "old-name.js",
        "to": "new-name.js",
        "stat": "renamed",
        "generated": True,
        "saidOverride": False,
        "quotedFrom": "old\tname.js",
        "quotedTo": "new\tname.js",
        "bomFrom": "\ufeffold.js",
        "bomTo": "\ufeffnew.js",
        "lines": ["const value = 1;", "const value = 2;"],
        "saysRename": True,
        "namedRename": False,
    }

    result = page.evaluate("""() => {
      const host = document.querySelector('#final-empty-context-diff');
      return {
        rendered: host.hasAttribute('data-lf-rendered'),
        error: host.querySelector('.lf-error')?.firstChild?.textContent ?? null,
        lines: [...host.querySelectorAll('[data-line]')]
          .map(line => line.textContent),
      };
    }""")
    assert result == {
        "rendered": True,
        "error": None,
        "lines": ["visible", ""],
    }


from browser.test_render_anchors import (
    selected_comment_marks_chosen_start,
    stranded_quotes,
)
from render_cases_navigation import (
    anchored_comment_box_quote,
    pending_text,
)
from render_harness import (
    expect_open_threads,
    post_event,
    select,
)


@pytest.mark.shifts_unsurveyed
def test_a_drag_released_mid_word_hugs_words_and_sentences(browser, serve):
    """A drag stops where the hand stopped: four glyphs into "paragraph", four short
    of the end of "carrying". The user meant the words, and the quote the capture
    would otherwise store — "graph carr" — reads as a typo in the panel and in every
    reply that quotes it back. So the pointer path grows a selection out to word
    boundaries, outward only: an end resting in space or against punctuation is
    already where the user put it, so "it," gains its 't' and not its comma, and a
    word split across inline markup — here by splitText, which also leaves the empty
    text node that puts two EDGEs flush in the indexed reading — still grows whole.

    What the pointer path must not do is here too. A keyboard selection is never
    grown — shift-arrow is the user being precise — so the comment field captures
    a mid-word selection exactly as made. Machine-placed words never glue to the
    author's: a generated span is a fenced cell in the reading.

    A sentence follows the same rule at its two meaningful edges. A drag that already
    reaches its opening and closing words grows over the punctuation around them, but
    two words from its middle remain those two words. Sentence edges take only adjacent
    punctuation, so status glyphs outside an opening quote remain outside. The whole
    drag must stay in one rendered block; matching endpoints around a nested paragraph
    do not make the intervening blocks one sentence.

    The reads use Leaf's pending highlight, the durable form of the native selection."""
    page = open_page(
        browser,
        serve(
            INLINE_PAGE.replace(
                '<p id="p">',
                '<p id="sentence">🔴 🟢 “<strong>Opening</strong> words stay '
                "<em>together</em>.” 🔴 🟢 Next sentence.</p>\n"
                '<ul><li id="nested">“Opening words<p>Nested block.</p>'
                'closing together.”</li></ul>\n<p id="p">',
            )
        ),
    )
    page.locator("#p").scroll_into_view_if_needed()
    # The point one pixel inside a character's own box, so a press there puts the
    # boundary at the character's left edge — mid-word when the character is.
    mid = """(args) => {
        const walk = document.createTreeWalker(
            document.querySelector(args.root), NodeFilter.SHOW_TEXT);
        for (let n = walk.nextNode(); n; n = walk.nextNode()) {
            const at = n.data.indexOf(args.word);
            if (at < 0) continue;
            const r = document.createRange();
            r.setStart(n, at + args.into);
            r.setEnd(n, at + args.into + 1);
            const box = r.getBoundingClientRect();
            return [box.left + 1, box.top + box.height / 2];
        }
    }"""

    def spot(root, word, into):
        return page.evaluate(mid, {"root": root, "word": word, "into": into})

    def captured():
        expect(page.locator(".lf-response-control")).to_be_visible()
        quoted = anchored_comment_box_quote(page)["text"]
        return quoted[1:-1]

    select(
        page,
        spot("#sentence", "Opening", 3),
        spot("#sentence", "together", 4),
    )
    assert captured() == "“Opening words stay together.”"

    sentence_box = page.locator("#sentence").bounding_box()
    page.mouse.click(sentence_box["x"] - 40, sentence_box["y"] + 4)
    expect(page.locator(".lf-anchored-comment-box")).to_be_hidden()
    page.locator("#sentence").scroll_into_view_if_needed()
    select(page, spot("#sentence", "words", 2), spot("#sentence", "stay", 2))
    assert captured() == "words stay"

    page.mouse.click(sentence_box["x"] - 40, sentence_box["y"] + 4)
    expect(page.locator(".lf-anchored-comment-box")).to_be_hidden()
    page.locator("#nested").scroll_into_view_if_needed()
    select(page, spot("#nested", "Opening", 3), spot("#nested", "together", 4))
    assert captured() == ("Opening words Nested block. closing together")

    nested_box = page.locator("#nested").bounding_box()
    page.mouse.click(nested_box["x"] - 40, nested_box["y"] + 4)
    expect(page.locator(".lf-anchored-comment-box")).to_be_hidden()
    page.locator("#p").scroll_into_view_if_needed()
    select(page, spot("#p", "paragraph", 4), spot("#p", "carrying", 4))
    assert captured() == "paragraph carrying"
    expect(page.locator(".lf-response-control")).to_be_visible()

    # The bar the selection raised stands above it, over the line the next drag starts
    # on; a press in the margin beside the paragraph is the user's own move that
    # takes it down, and moves nothing else. Read back before the drag, because the
    # bar comes down in the press's own handler and the drag must not race it.
    beside = page.locator("#p").bounding_box()
    page.mouse.click(beside["x"] - 40, beside["y"] + 4)
    expect(page.locator(".lf-anchored-comment-box")).to_be_hidden()
    assert pending_text(page) == ""
    select(page, spot("#p", "inside", 2), spot("#p", "it,", 1))
    assert captured() == "inside it"

    # The same words dragged right to left are captured the same. The click first is
    # the user's own move — a press inside the current selection would drag its
    # text, not start a new one.
    page.locator("#t").click()
    select(page, spot("#p", "it,", 1), spot("#p", "inside", 2))
    assert captured() == "inside it"

    page.locator("#t").click()
    page.evaluate("() => new Promise(resolve => setTimeout(resolve, 0))")
    page.evaluate("""() => {
        const n = document.querySelector('#p').firstChild;
        const at = n.data.indexOf('paragraph') + 2;
        getSelection().setBaseAndExtent(n, at, n, at + 5);
    }""")
    page.keyboard.press("Shift")
    page.keyboard.press("c")
    assert captured() == "ragra"
    page.locator("#t").click()

    page.evaluate("""() => {
        const n = document.querySelector('#p').firstChild;
        const at = n.data.indexOf('paragraph') + 4;
        n.splitText(at);
        n.splitText(at); // at the new node's own end, so the second piece is empty
    }""")
    select(page, spot("#p", "graph", 1), spot("#p", "carrying", 4))
    assert captured() == "paragraph carrying"

    page.evaluate("""() => {
        const p2 = document.querySelector('#p2');
        const rest = p2.firstChild.splitText(p2.firstChild.data.indexOf(' between'));
        const span = document.createElement('span');
        span.setAttribute('data-lf-gen', '');
        span.textContent = 'flagged';
        p2.insertBefore(span, rest); // flush: the page now reads "boundaryflagged"
    }""")
    # The bar the last drag raised stands over the line this one starts on.
    page.locator("#t").click()
    page.locator("#p2").scroll_into_view_if_needed()
    select(page, spot("#p2", "flagged", 3), spot("#p2", "them", 1))
    assert captured() == "flagged between them"


@pytest.mark.shifts_unsurveyed
def test_a_quote_finds_its_passage_whatever_its_whitespace(browser, serve):
    """The same passage gets written down several ways. The page holds it with the
    author's line wraps; a selection renders it with a break where two blocks abut and
    none where one wrapped; older versions of this runtime stored a third form again.
    All of them name the same words, so all of them have to find them — otherwise a
    comment made last month hangs off a passage the page insists isn't there."""
    url = serve(INLINE_PAGE)
    page = open_page(browser, live_url(url))
    passage = "bold text and emphasis inside it"
    forms = {
        "as the page holds it": passage,
        "wrapped where a source line ended": passage.replace(" and ", "\nand "),
        "broken where a block ended": passage.replace(" and ", "\n\nand\n"),
        "spaced out by an editor": passage.replace(" ", "   "),
        # Reaching across the boundary between two blocks, which the user sees as a
        # line break, the source writes as a newline, and a rendering may write as neither.
        "spanning two blocks": "more than one text node. A neighbouring block",
    }
    for name, quote in forms.items():
        post_event(
            page,
            url.rsplit("/versions/", 1)[0] + "/api/event",
            data={
                "kind": "comment",
                "revision": 1,
                "text": name,
                "anchor": {"element": None, "quote": quote},
            },
        )
    told(page)
    expect_open_threads(page, len(forms))
    stranded = stranded_quotes(page)
    assert stranded == [], f"quotes naming a passage that is right there: {stranded}"

    # The elasticity runs one way only. A quote is free to have gaps the page lacks; a
    # page's gaps are word boundaries, and a quote that runs across one is naming
    # something the page doesn't say — "never" must not find the tail of "on every".
    post_event(
        page,
        url.rsplit("/versions/", 1)[0] + "/api/event",
        data={
            "kind": "comment",
            "revision": 1,
            "text": "words the page never runs together",
            "anchor": {"element": None, "quote": "boldtext"},
        },
    )
    told(page)
    expect_open_threads(page, len(forms) + 1)
    assert len(stranded_quotes(page)) == 1, (
        "a quote gluing two of the page's words together still found a passage"
    )

    # Nor may a gap close up onto a compound the page writes as one word. "set up" and
    # "setup" are different words, and the page has both — the anchor has to land on the
    # one that was dragged, and it is stored, so landing wrong is permanent.
    chosen = page.evaluate_handle("""() => {
        const p = document.querySelector('#compound');
        const at = p.firstChild.data.indexOf('set up');
        const r = document.createRange();
        r.setStart(p.firstChild, at); r.setEnd(p.firstChild, at + 6);
        const s = getSelection(); s.removeAllRanges(); s.addRange(r);
        document.dispatchEvent(new MouseEvent('mouseup', {bubbles: true}));
        return r.cloneRange();
    }""")
    assert selected_comment_marks_chosen_start(page, chosen), (
        "'set up' anchored onto 'setup', an earlier and different word"
    )


def test_a_change_opens_what_it_replaced_in_a_card_over_it(browser, serve):
    """The other half of a comparison is what each change replaced, on request.

    The Change margin entry is a disclosure per change, a hunk of the block diff, which
    opens one card over the change: the words a block that kept its id lost, struck, and
    the words it gained, tinted, then the paragraph the change added, inserted whole.
    Rewritten sentences stay whole; a local edit is refined to its words. The card stands
    in the chrome, so the page under it does not move, the existing comments stay
    attached and selection still reads the current version alone.

    The authored pair supplies the contrasts: one rewritten paragraph with a surviving
    and a replaced sentence, and the new paragraph after it, which make one change; a
    rewritten heading and lede, another; and one new list item, the third."""
    example = named_source("log-retention")
    page = open_page(browser, serve(example))
    compare_with(page, 1)
    expect(page.locator("main [data-lf-ins-block]")).to_have_count(5)

    # Nothing stands open until a user asks: the marks are the whole first reading.
    card = page.locator("#lf-change-card")
    expect(card).to_have_count(0)
    marks = "() => CSS.highlights.get('lf-mark')?.size ?? 0"
    assert page.evaluate(marks) == 2
    rewritten = page.locator(
        '[data-lf-margin-for="ret-cost-body"] [data-lf-kinds~="change"]'
    )
    expect(rewritten).to_have_attribute("aria-expanded", "false")
    expect(rewritten).to_have_attribute("aria-controls", "lf-change-card")

    # Page Map carries the same account on each change's row, with the versions its
    # card compares, and both remain searchable away from the passage.
    page.keyboard.press("g")
    page.keyboard.press("Shift+p")
    sheet = page.get_by_role("dialog", name="Page Map", exact=True)
    mapped = sheet.locator('[data-lf-map-item^="change:"]').filter(has_text="v1 → v2")
    expect(mapped).to_have_count(3)
    paragraph = mapped.filter(has_text="1 paragraph edited, 1 added · Two years")
    expect(paragraph).to_have_count(1)
    expect(paragraph.locator(".lf-page-map-action-context")).to_have_text("v1 → v2")
    expect(paragraph).to_have_attribute(
        "aria-label", re.compile(r"^Show change: .+, v1 → v2$")
    )
    page.keyboard.press("Escape")
    before = page.locator("#ret-cost-body").bounding_box()
    rewritten.click()

    # One card over the change; the page under it holds still.
    expect(card).to_be_visible()
    expect(rewritten).to_have_attribute("aria-expanded", "true")
    assert page.locator("#ret-cost-body").bounding_box() == before
    expect(card.locator(".lf-change-card-head")).to_have_text(
        "1 paragraph edited, 1 added · v1 → v2"
    )
    struck = card.locator("del")
    expect(struck).to_have_count(1)
    expect(struck).to_contain_text("Both questions were answered")
    expect(struck).not_to_contain_text("Two years of incident write-ups")
    inserted = card.locator("ins")
    expect(inserted).to_have_count(2)
    expect(inserted.first).to_contain_text("Aggregates supplied the rate")
    expect(inserted.first).not_to_contain_text("Two years of incident write-ups")
    # The paragraph the revision added in the same change reads after it, inserted whole.
    expect(inserted.last).to_contain_text("Keep 5xx request logs for 120 days")
    expect(
        page.locator('[data-lf-margin-for="ret-cost-keep"] [data-lf-kinds~="change"]')
    ).to_have_count(0)
    expect_panel_says(page, "1 paragraph edited, 1 added since v1 · showing the change")

    # One card at a time: a list item's change takes its place.
    step = page.locator(
        '[data-lf-margin-for="ret-steps-carve"] [data-lf-kinds~="change"]'
    )
    step.click()
    expect(card.locator(".lf-change-card-head")).to_have_text("1 item added · v1 → v2")
    expect(rewritten).to_have_attribute("aria-expanded", "false")
    expect(step).to_have_attribute("aria-expanded", "true")

    # The card is the runtime's own (.lf-ui), so the page's reading does not move under
    # it: both threads keep the passages they quote. Escape closes the card while keeping
    # the comparison, and stopping the comparison takes the marks.
    assert page.evaluate(marks) == 2
    page.keyboard.press("Escape")
    expect(card).to_have_count(0)
    expect(step).to_have_attribute("aria-expanded", "false")
    expect(page.locator("main [data-lf-ins-block]")).to_have_count(5)
    assert page.evaluate(marks) == 2
    compare_with(page, 1)
    expect(page.locator("main [data-lf-ins-block]")).to_have_count(0)
    assert stranded_quotes(page) == []


def test_a_revised_example_travels_between_its_own_versions(browser, serve):
    """The corpus's own reading of version travel, on the one example that was revised.

    Every other version fixture publishes a second version out of one markup string,
    which is a page nobody wrote: the two documents differ by whatever the fixture
    edited, and what a user would see marked is whatever that edit happened to be.
    The shipped example is an authored pair — a proposal and the version that answered
    a comment on it — so what the comparison marks here is what a revision is: the
    paragraph rewritten around the sentence the user quoted, the paragraph and
    step it grew, and the title and lede updated to state the exception. Everything
    the revision left alone stays unmarked, including the
    section the other thread stands on, and both threads stay attached because both
    quotes survived.

    That is also this file's floor for the corpus. The example sweeps serve the newest
    version and never press anything, so with no reading here the picker could offer
    a list nobody walks and a Compare control nobody presses on every page in examples/."""
    example = named_source("log-retention")
    page = open_page(browser, serve(example))

    # Served at the newest version, with the earlier one under Versions.
    versions = panel_menu(page, "versions")
    expect(
        versions.locator(".lf-fp-version[data-lf-current] .lf-fp-item")
    ).to_contain_text("v2")
    expect(versions.locator(".lf-fp-version")).to_have_count(2)
    page.locator(".lf-fp-leaf").click()

    compare_with(page, 1)
    expect(page.locator("main [data-lf-ins-block]")).to_have_count(5)
    marked = page.eval_on_selector_all(
        "main [data-lf-ins-block]", "els => els.map(e => e.id).sort()"
    )
    assert marked == [
        "ret-cost-body",
        "ret-cost-keep",
        "ret-lede",
        "ret-steps-carve",
        "ret-title",
    ], marked
    # A Change margin entry's press says what it reached, in the notice slot: its target is
    # usually on screen already, so the scroll moves nothing and a press that only spoke
    # to the live region was, to a sighted user, a press that did nothing. What the
    # press also discloses is the next test's; this one holds it to naming its target.
    page.locator(
        '.lf-margin-entry:has(svg[data-lf-icon="change"]):visible'
    ).first.click()
    expect_panel_says(page, "2 blocks edited since v1")

    # The threads the log opened, both still on their passages: one on a block the
    # revision rewrote, one on a block it never touched.
    listed = listed_threads(page)
    assert len(listed) == 2, listed
    assert detached_threads(page, listed) == set()
    painted = re.sub(
        r"\s",
        "",
        page.evaluate(
            "() => [...CSS.highlights.get('lf-mark')].map(r => r.toString()).join('')"
        ),
    )
    for quote in (
        "Two years of incident write-ups name a log older than six weeks exactly twice.",
        (
            "Across eighteen months of query history, 90% of reads touch logs less than "
            "a week old and 95% stay within 42 days."
        ),
    ):
        assert re.sub(r"\s", "", quote) in painted, painted[:160]

    # And the older document is a real destination, not just a row: choosing it pins
    # the user to the virtual version address the picker named.
    panel_menu(page, "versions").locator(
        ".lf-fp-version:not([data-lf-current]) > .lf-fp-item"
    ).click()
    page.wait_for_url(re.compile(r"/versions/v1\.html"))
    expect(
        panel_menu(page, "versions").locator(
            ".lf-fp-version[data-lf-current] .lf-fp-item"
        )
    ).to_contain_text("v1")
    page.locator(".lf-fp-leaf").click()
    expect(page.locator("#ret-cost-keep")).to_have_count(0)


@pytest.mark.parametrize(
    ("source", "words"),
    [("extending", "window The workspace"), ("how-it-works", "there The quote")],
)
def test_page_search_reads_a_docs_captions_title_apart_from_its_text(
    browser, source, words, serve
):
    """A figure caption in the product docs draws its title on a line of its own above
    its text, and page search finds the title's last word and the text's first apart."""
    page = open_page(browser, serve(named_source(source)))
    page.keyboard.press("/")
    page.get_by_role("searchbox", name="Search page text").fill(words)
    expect(page.locator(".lf-page-search-status")).to_have_text("1 of 1")


def test_the_render_check_names_an_open_thread_on_a_part_its_visual_did_not_draw(
    serve,
):
    """`thread reply --part` refuses an undrawn part symmetrically with `thread create`.
    When a later revision stops drawing a part that an open thread already stands on,
    the render check names each such open thread with the parts the visual drew. A
    thread on an event the timeline didn't draw stands on the whole timeline, so it
    names none."""
    serve(DRAWN_PARTS_PAGE)
    page = str(serve.page_dir)

    def leaf(*args: str) -> dict:
        result = CliRunner().invoke(cli_model.cli, [*args])
        assert result.exit_code == 0, result.output
        return json.loads(result.output)

    flow_thread = None
    for section, part in (("flow", "node:build"), ("deploy-order", "event:nope")):
        thread = leaf(
            "thread",
            "create",
            page,
            "--title",
            "Slow step",
            "--element",
            section,
            "--part",
            part,
            "--text",
            "Is this the slow step?",
        )
        if section == "flow":
            flow_thread = thread
            refused = CliRunner().invoke(
                cli_model.cli,
                [
                    "thread",
                    "reply",
                    page,
                    thread["id"],
                    "--element",
                    "flow",
                    "--part",
                    "node:nope",
                    "--text",
                    "Moved it here.",
                ],
            )
            assert refused.exit_code != 0
            assert "#flow drew no part 'node:nope'" in refused.output

    # Removing `build` from the diagram leaves `flow_thread` standing on an undrawn part.
    assert flow_thread is not None
    (serve.page_dir / "index.html").write_text(
        DRAWN_PARTS_PAGE.replace("build[Build] --&gt; ", ""),
        encoding="utf-8",
    )
    checked = CliRunner().invoke(cli_model.cli, ["page", "check", page, "--render"])
    undrawn = [
        found["text"]
        for found in json.loads(checked.stdout)["findings"]
        if found["code"] == "undrawn-part"
    ]
    assert undrawn == [
        f"open thread {flow_thread['id']} stands on part 'node:build' of #flow, which"
        " the visual didn't draw, so the page shows no marker for it; it drew"
        " node:test, node:ship. Move the thread with `leaf thread reply"
        " --element flow` and --part naming one of those, or without --part for the"
        " whole visual (fails the check so that each comment anchors to the one"
        " passage its quote or id names)"
    ]


def test_ui_and_unthemed_pages_scope_tables_and_code_highlighting(browser, serve):
    """Unthemed pages keep native tables, author-coloured code and comments without
    Leaf's code or prose faces. The `ui` theme applies the shared flow face (compact
    headings, proportional `.lf-lede`, ruled tables that scroll sideways in column flow
    and stay native `display: table` in workspaces and non-flow containers, and
    `<pre><code class="language-…">` highlighting) while keeping `<details>` unpadded,
    plain `<pre>` unwrapped, `.reading-prose` islands on `ui`'s heading scale, and
    Leaf-drawn text on reading spacing without overwriting `--lf-sp-*`."""
    unthemed_url = serve(
        leaf_page(
            "Unthemed",
            '<section id="embedded">'
            '<table id="own-table" style="width:100%">'
            "<tr><td>Short</td><td>Columns</td></tr></table>"
            '<pre id="own-pre"><code class="language-yaml">'
            '<span id="own-token" style="color:rgb(160, 20, 80)">key</span>: value'
            "</code></pre>"
            '<pre id="plain-pre"><code class="language-yaml">key: value</code></pre>'
            "</section>",
        ),
        reading=False,
        anchored=[("own-token", "key")],
    )
    msg_thread = panel_comment(
        serve.page_dir,
        "Check this snippet:\n\n```js\nconst value = 1;\n```\n\n| A | B |\n| - | - |\n| 1 | 2 |",
        author="agent",
    )
    unthemed = open_page(browser, unthemed_url)
    assert unthemed.locator("#own-table").evaluate(
        "el => [getComputedStyle(el).display, getComputedStyle(el).borderCollapse]"
    ) == ["table", "separate"]
    assert (
        unthemed.locator("#own-token").evaluate("el => getComputedStyle(el).color")
        == "rgb(160, 20, 80)"
    )
    assert (
        unthemed.locator("#own-pre").evaluate(
            "el => getComputedStyle(el, '::after').content"
        )
        == "none"
    )
    assert unthemed.locator("#own-pre code").get_attribute("data-lf-syntax") is None
    assert unthemed.locator("#plain-pre code").get_attribute("data-lf-syntax") is None
    assert unthemed.evaluate(
        """() => [...(CSS.highlights.get('lf-mark') ?? [])].some((range) =>
          range.intersectsNode(document.querySelector('#own-token').firstChild))"""
    )
    open_panel_thread(unthemed, msg_thread)
    msg_code = unthemed.locator(
        '.lf-fp-view[data-lf-route="thread"] .lf-msg-body pre code'
    )
    expect(msg_code).to_have_attribute("data-lf-syntax", "javascript")
    msg_reading = unthemed.evaluate(
        f"""() => {{
          const readHighlights = {_SYNTAX_HIGHLIGHTS};
          const body = document.querySelector('.lf-fp-view[data-lf-route="thread"] .lf-msg-body');
          const pre = body.querySelector('pre');
          const s = getComputedStyle(pre);
          const table = body.querySelector('table');
          return {{
            codeBlock: s.getPropertyValue('--lf-code-block').trim(),
            whiteSpace: s.whiteSpace,
            backgroundColor: s.backgroundColor,
            tokens: readHighlights(pre.querySelector('code')).length,
            tableDisplay: getComputedStyle(table).display,
          }};
        }}"""
    )
    assert msg_reading["codeBlock"] == "1", msg_reading
    assert msg_reading["whiteSpace"] == "pre-wrap", msg_reading
    assert msg_reading["backgroundColor"] != "rgba(0, 0, 0, 0)", msg_reading
    assert msg_reading["tokens"] > 0, msg_reading
    assert msg_reading["tableDisplay"] == "block", msg_reading

    ui_url = serve(
        leaf_page(
            "UI theme",
            '<h1 id="ui-h1">UI theme</h1>'
            '<p id="ui-lede" class="lf-lede">Summary</p>'
            '<h2 id="ui-h2">Section</h2>'
            '<table id="ui-table">'
            "<thead><tr><th>Name</th><th>Value</th></tr></thead>"
            "<tbody><tr><td>Short</td><td>Columns</td></tr></tbody></table>"
            '<div><table id="ui-contained-table" style="width:100%">'
            "<thead><tr><th>Name</th><th>Value</th></tr></thead>"
            "<tbody><tr><td>Short</td><td>Columns</td></tr></tbody></table></div>"
            '<details id="ui-tree"><summary>src/</summary><p>a.ts</p></details>'
            '<pre id="ascii-pre">A --- B\n|     |\nC --- D</pre>'
            '<pre id="ui-code"><code class="language-yaml">key: value</code></pre>'
            '<article class="reading-prose">'
            '<h2 id="prose-h2">Background</h2>'
            '<table id="prose-table"><tr><td>One</td><td>Two</td></tr></table>'
            '<details id="prose-details"><summary>More</summary><p>Detail</p></details>'
            "</article>",
        ),
        packages=("ui",),
        reading=False,
    )
    ui_thread = panel_comment(
        serve.page_dir,
        "| Col | Val |\n| - | - |\n| x | 1 |",
        author="agent",
    )
    ui_page = open_page(browser, ui_url)
    expect(ui_page.locator("#ui-code code")).to_have_attribute("data-lf-syntax", "yaml")
    ui_styles = ui_page.evaluate(
        """() => {
          const cs = (sel) => getComputedStyle(document.querySelector(sel));
          const tbl = cs('#ui-table');
          const tree = cs('#ui-tree');
          return {
            h1Size: parseFloat(cs('#ui-h1').fontSize),
            h2Size: parseFloat(cs('#ui-h2').fontSize),
            proseH2Size: parseFloat(cs('#prose-h2').fontSize),
            ledeSize: parseFloat(cs('#ui-lede').fontSize),
            tableDisplay: tbl.display,
            containedTableDisplay: cs('#ui-contained-table').display,
            tableCollapse: tbl.borderCollapse,
            thAlign: cs('#ui-table th').textAlign,
            tdBorderStyle: cs('#ui-table td').borderBottomStyle,
            tdPadTop: cs('#ui-table td').paddingTop,
            tdFirstPadLeft: cs('#ui-table td:first-child').paddingLeft,
            tdLastPadRight: cs('#ui-table td:last-child').paddingRight,
            proseFirstPadLeft: parseFloat(cs('#prose-table td:first-child').paddingLeft),
            treeMarginPad: [tree.marginTop, tree.paddingTop],
            asciiWhiteSpace: cs('#ascii-pre').whiteSpace,
            proseTableDisplay: cs('#prose-table').display,
            proseDetailsPadTop: cs('#prose-details').paddingTop,
          };
        }"""
    )
    assert ui_styles["proseH2Size"] == ui_styles["h2Size"], ui_styles
    assert ui_styles["ledeSize"] < ui_styles["h1Size"], ui_styles
    assert ui_styles["tableDisplay"] == "block", ui_styles
    assert ui_styles["containedTableDisplay"] == "table", ui_styles
    assert ui_styles["tableCollapse"] == "collapse", ui_styles
    assert ui_styles["thAlign"] == "start", ui_styles
    assert ui_styles["tdBorderStyle"] == "solid", ui_styles
    assert ui_styles["tdPadTop"] == "6px", ui_styles
    assert ui_styles["tdFirstPadLeft"] == "10px", ui_styles
    assert ui_styles["tdLastPadRight"] == "10px", ui_styles
    assert ui_styles["proseFirstPadLeft"] < 10, ui_styles
    assert ui_styles["treeMarginPad"] == ["0px", "0px"], ui_styles
    assert ui_styles["asciiWhiteSpace"] == "pre", ui_styles
    assert ui_styles["proseTableDisplay"] == "block", ui_styles
    assert ui_styles["proseDetailsPadTop"] == "8px", ui_styles
    open_panel_thread(ui_page, ui_thread)
    thread_table = ui_page.evaluate(
        """() => {
          const body = document.querySelector('.lf-fp-view[data-lf-route="thread"] .lf-msg-body');
          return {
            display: getComputedStyle(body.querySelector('table')).display,
            tdPadTop: getComputedStyle(body.querySelector('td')).paddingTop,
            bodySp3: getComputedStyle(body).getPropertyValue('--lf-sp-3').trim(),
          };
        }"""
    )
    assert thread_table == {
        "display": "block",
        "tdPadTop": "8px",
        "bodySp3": "10px",
    }, thread_table
