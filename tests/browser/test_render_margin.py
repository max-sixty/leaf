"The document's shared, semantic margin map."

import re

import pytest
from interact_support import (
    append_carried_log_record,
)
from journeys.test_render_margin import (
    QUESTION_IN_LONG_PAGE,
    SUGGESTION_PINS,
    THREAD_CARD_PAGE,
    _open_thread,
    _seed_card_threads,
)
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_cases_navigation import (
    go_to_address,
)
from render_harness import (
    LONG_PAGE,
    RELEASE_FOCUS,
    margins_laid_out,
    open_page,
    panel_settled,
    resized,
    sending,
    stamp_page,
    wait_for_revision,
    write,
)

from browser.margin import (
    MARGIN_ACTIONS_PAGE,
    WORDS_RIGHT,
    _unfold,
    _unfold_suggestion_undo,
)
from leaf.source import render_probes as render_probes_model
from leaf.source.render_probes import rendered
from leaf_dev.browser import text_field

pytestmark = pytest.mark.shifts_unsurveyed


def test_an_unchanged_compact_margin_keeps_the_user_at_the_document_end(browser, serve):
    """Re-laying the pins of a compact page cannot pull a user back from the bottom:
    they stand over the page, so the document's height is the page's own. The last
    paragraphs carry them, so a pin laid out in flow would lengthen the document."""
    url = serve(LONG_PAGE)
    for i in range(48, 60):
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "comment",
                "author": "agent",
                "revision": 1,
                "text": f"A note on paragraph {i}.",
                "anchor": {"element": f"p{i}"},
            },
        )
    page = open_page(browser, url)
    resized(page, 700, 500)
    margins_laid_out(page)
    assert page.locator('.lf-margin-cluster[data-lf-place="pin"]').count() >= 10

    position = page.evaluate(
        """async () => {
          const frame = () => new Promise(resolve => requestAnimationFrame(resolve));
          window.scrollTo(0, document.documentElement.scrollHeight);
          await frame();
          const reading = () => ({
            y: window.scrollY,
            end: document.documentElement.scrollHeight - window.innerHeight,
          });
          const before = reading();
          const laidOut = new Promise(resolve =>
            document.addEventListener('lf-margin-layout', resolve, {once: true})
          );
          window.dispatchEvent(new Event('resize'));
          await laidOut;
          await frame();
          return {before, after: reading()};
        }"""
    )

    # scrollHeight is a whole number while Firefox's scrollY keeps its fraction, so the
    # document's end reads up to a pixel past where Firefox stops.
    assert position["before"]["end"] - position["before"]["y"] < 1
    assert position["after"] == position["before"]


def test_a_decision_undone_leaves_every_suggestion_pin_where_it_stood(browser, serve):
    """At 390px the three suggestions share one paragraph, so a
    decision reflows the words the others stand by, and their pins follow those words,
    folding where a pair loses its room. Undoing the decision puts the words back, and
    with them every pin: each stands where it stood, folded as it was, with the same
    controls. The words put back can shape up to two pixels narrower than they first
    did, with the same markup and style, so a pin may move by as much as its words'
    end did and no more."""
    page = open_page(browser, serve(MARGIN_ACTIONS_PAGE))
    resized(page, 390, 900)
    margins_laid_out(page)
    ids = ["s-replace", "s-insert", "s-delete"]
    before = page.evaluate(SUGGESTION_PINS, ids)
    for target, outcome in (
        ("s-replace", "accept"),
        ("s-insert", "reject"),
        ("s-delete", "accept"),
    ):
        item = page.locator(f'[data-lf-margin-for="{target}"]')
        _unfold(item)
        applied = int(page.locator("body").get_attribute("data-lf-applied"))
        with sending(page, f"{outcome} {target}"):
            item.get_by_role(
                "button", name=re.compile(f"^{outcome.title()} the ")
            ).click()
        expect(page.locator("body")).to_have_attribute(
            "data-lf-applied", str(applied + 1)
        )
        render_probes_model.wait_until_ready(page)
        if target == "s-insert":
            inserted = page.locator("#s-insert lf-new")
            expect(inserted).to_have_attribute("data-lf-retired", "")
            expect(inserted).to_be_hidden()
        margins_laid_out(page)
        undo_control = _unfold_suggestion_undo(page, target)
        applied += 1
        with sending(page, f"undo {target}"):
            undo_control.click()
        expect(page.locator("body")).to_have_attribute(
            "data-lf-applied", str(applied + 1)
        )
        render_probes_model.wait_until_ready(page)
        margins_laid_out(page)
        # The pin just pressed is held under the pointer; let it go so it folds back.
        page.mouse.move(0, 0)
        page.evaluate(RELEASE_FOCUS)
        rendered(page)
        margins_laid_out(page)
        for suggestion in ids:
            expect(page.locator(f"#{suggestion}")).to_be_visible()
        after = page.evaluate(SUGGESTION_PINS, ids)
        faces = [
            [(i, f, [k for k, *_ in e]) for i, f, e, _ in pins]
            for pins in (before, after)
        ]
        assert faces[0] == faces[1], (target, before, after)
        drift = max(
            abs(w0 - w1) for (*_, w0), (*_, w1) in zip(before, after, strict=True)
        )
        for (_, _, was, _), (_, _, now, _) in zip(before, after, strict=True):
            for (_, x0, y0), (_, x1, y1) in zip(was, now, strict=True):
                assert abs(x0 - x1) <= drift + 0.5 and abs(y0 - y1) < 0.5, (
                    target,
                    before,
                    after,
                )


def test_margin_target_pointer_ownership_ends_with_its_host(browser, serve):
    """Replacing a hovered margin host cannot transfer its pointer ownership."""
    page = open_page(browser, live_url(serve(MARGIN_ACTIONS_PAGE)))
    resized(page, 1280, 720)
    margins_laid_out(page)
    target = page.locator("#s-replace")
    target.scroll_into_view_if_needed()
    host = page.locator('[data-lf-margin-for="s-replace"]')
    box = host.bounding_box()
    pointer = {
        "x": int(box["x"] + box["width"] / 2),
        "y": int(box["y"] + box["height"] / 2),
    }
    page.mouse.move(pointer["x"], pointer["y"])
    expect(target).to_have_attribute("data-lf-traced", "")

    # Leaf's tree owns the authored DOM, so the suggestion leaves and comes back
    # through revisions: one without it, which takes its host away, then one that
    # puts it back elsewhere, under a host of its own.
    old_host = host.element_handle()
    assert old_host is not None
    source = (serve.page_dir / "index.html").read_text()
    suggestion = re.search(r'<lf-suggestion id="s-replace">.*?</lf-suggestion>', source)
    assert suggestion is not None
    without = source.replace(suggestion.group(0), "")
    wait_for_revision(page, stamp_page(serve.page_dir, without, "without")["revision"])
    page.wait_for_function("old => !old.isConnected", arg=old_host)
    moved = without.replace(
        '<lf-suggestion id="s-crowded">',
        suggestion.group(0) + ' <lf-suggestion id="s-crowded">',
    )
    wait_for_revision(page, stamp_page(serve.page_dir, moved, "moved")["revision"])
    # A new margin row is hidden until layout places it (annotation-theme.css), and
    # plain checkVisibility() counts a hidden row as shown.
    page.wait_for_function(
        """({x, y}) => {
          const host = document.querySelector('[data-lf-margin-for="s-replace"]');
          const box = host?.getBoundingClientRect();
          return host?.isConnected &&
            host.checkVisibility({visibilityProperty: true}) && box &&
            box.bottom > 0 && box.top < innerHeight &&
            !(box.left < x && x < box.right && box.top < y && y < box.bottom);
        }""",
        arg=pointer,
    )
    expect(
        target,
        "the replacement host inherited pointer ownership from its disconnected peer",
    ).not_to_have_attribute("data-lf-traced", "")

    replacement = page.locator('[data-lf-margin-for="s-replace"]')
    replacement_box = replacement.bounding_box()
    page.mouse.move(
        int(replacement_box["x"] + replacement_box["width"] / 2),
        int(replacement_box["y"] + replacement_box["height"] / 2),
    )
    expect(target).to_have_attribute("data-lf-traced", "")


def test_margin_target_hover_requires_pointer_movement(browser, serve):
    """Page motion under a parked pointer cannot take ownership from the keyboard."""
    page = open_page(browser, serve(QUESTION_IN_LONG_PAGE))
    resized(page, 1280, 720)
    page.locator("#route-ask").scroll_into_view_if_needed()
    go_to_address(page, "Margin entry", "route-ask")
    page.keyboard.press("Escape")
    margins_laid_out(page)
    host = page.locator('[data-lf-margin-for="route-ask"]')
    initial = host.bounding_box()
    pointer = {
        "x": int(initial["x"] + initial["width"] / 2),
        "y": int(initial["y"] + initial["height"] / 2),
    }
    scroll = page.evaluate("() => document.scrollingElement.scrollTop")
    page.evaluate("() => scrollBy({top: -150, behavior: 'instant'})")
    margins_laid_out(page)
    parked = host.bounding_box()
    assert not parked["y"] < pointer["y"] < parked["y"] + parked["height"], (
        "the pointer starts inside the question margin host"
    )
    page.mouse.move(pointer["x"], pointer["y"])

    page.evaluate("top => scrollTo({top, behavior: 'instant'})", scroll)

    page.wait_for_function(
        """({x, y}) => {
          const host = document.querySelector(
            '[data-lf-margin-for="route-ask"]'
          );
          const box = host?.getBoundingClientRect();
          return document.activeElement === document.body && box &&
            box.left < x && x < box.right && box.top < y && y < box.bottom;
        }""",
        arg=pointer,
    )
    target = page.locator("#route-ask")
    expect(
        target,
        "moving the margin under a stationary pointer claimed pointer ownership",
    ).not_to_have_attribute("data-lf-traced", "")

    page.mouse.move(pointer["x"] + 1, pointer["y"])
    expect(target).to_have_attribute("data-lf-traced", "")


# A thread card's box and its transcript's scroll, and the floating panel's box.
CARD_BESIDE_PANEL = """() => {
  const box = (node) => {
    const {left, top, right, bottom} = node.getBoundingClientRect();
    return {left, top, right, bottom};
  };
  const card = document.querySelector('.lf-margin-preview');
  return {
    card: box(card),
    scroll: card.querySelector('.lf-thread-transcript').scrollTop,
    panel: box(document.querySelector('.lf-fp-card')),
  };
}"""

# The long page with its third paragraph set in from the column's start, so that in a
# window with no room beside it, a card under or over it stands across both the panel's
# row and the corner the row folds to.
INSET_PAGE = LONG_PAGE.replace(
    "<p id='p2'>", "<p id='p2' style='margin-inline-start: 26%'>"
)


def _long_thread_on_p2(serve, source):
    """The page `source` served with an agent's thread on `p2`, whose reply is too long
    for a card to show whole."""
    url = serve(source)
    question = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "revision": 1,
            "author": "agent",
            "text": "Should the second paragraph come first?",
            "anchor": {"element": "p2"},
        },
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "revision": 1,
            "author": "agent",
            "parent": question["id"],
            "text": "The queue holds each edit until the server confirms it. " * 40,
        },
    )
    return url


def _overlap(one, other):
    return one["left"] < other["right"] and other["left"] < one["right"]


@pytest.mark.parametrize(
    ("source", "window", "under"),
    [
        # A card in the margin, over the leaf but beside the row.
        pytest.param(LONG_PAGE, (1728, 999), {"mark"}, id="leaf"),
        # A card under its paragraph, over both.
        pytest.param(INSET_PAGE, (900, 800), {"mark", "row"}, id="row-and-leaf"),
    ],
)
def test_a_thread_card_makes_room_for_the_panel_as_it_folds_not_at_the_next_key(
    browser, serve, source, window, under
):
    """The panel folds its row, under the page's column, into the leaf in the window's
    corner, as tall as the row, so the fold moves the panel's left edge and never its
    top. A card the leaf stands under, and the row doesn't, makes room for the leaf as
    the fold starts and takes it back as the unfold starts; a card both stand under
    doesn't move. Neither the panel's motion landing nor `c` to the card's reply
    afterwards moves the card or its transcript."""
    page = open_page(browser, _long_thread_on_p2(serve, source))
    page.emulate_media(reduced_motion="no-preference")
    resized(page, *window)
    page.evaluate(RELEASE_FOCUS)
    page.keyboard.press("t")
    thread = page.locator(".lf-margin-preview .lf-page-thread")
    expect(thread).to_be_focused()
    rendered(page)
    unfolded = page.evaluate(CARD_BESIDE_PANEL)
    panel = page.locator(".lf-floating-panel")
    # The panel's motion is slowed and then held where it stands, so the card is read
    # while the panel is still on its way, and again once `panel_settled` has finished
    # the motion.
    panel.evaluate(
        """panel => {
          panel.style.setProperty('--lf-motion-panel-fold', '60s');
          panel.style.setProperty('--lf-motion-box-resize', '60s');
        }"""
    )
    for rest in ("mark", "row"):
        page.keyboard.press(".")
        expect(panel).to_have_attribute("data-lf-rest", rest)
        panel.evaluate(
            """panel => {
              for (const motion of panel.getAnimations({subtree: true})) motion.pause();
            }"""
        )
        rendered(page)
        moving = page.evaluate(CARD_BESIDE_PANEL)
        panel_settled(page, open=False)
        rendered(page)
        landed = page.evaluate(CARD_BESIDE_PANEL)
        card, cover = landed["card"], landed["panel"]
        assert moving["panel"] != cover, (moving, landed)
        assert cover["top"] == unfolded["panel"]["top"], (unfolded, landed)
        assert moving["card"] == card, (moving, landed)
        assert _overlap(card, cover) == (rest in under), landed
        if rest in under:
            assert card["bottom"] <= cover["top"], landed
        if rest == "row" or under == {"mark", "row"}:
            assert (card, landed["scroll"]) == (
                unfolded["card"],
                unfolded["scroll"],
            ), (unfolded, landed)
        page.keyboard.press("c")
        expect(
            text_field(page.locator(".lf-margin-preview"), name="Reply", exact=True)
        ).to_be_focused()
        rendered(page)
        assert page.evaluate(CARD_BESIDE_PANEL) == landed, rest
        page.keyboard.press("Escape")
        expect(thread).to_be_focused()


def test_a_card_carried_aside_stays_where_it_was_put_as_a_panel_view_opens_beside_it(
    browser, serve
):
    """A card the user carried aside by its grip stays where they put it while a panel
    view opens and closes in the columns beside it, since the room under the card is
    the same throughout."""
    page = open_page(browser, _long_thread_on_p2(serve, LONG_PAGE))
    resized(page, 1728, 999)
    page.evaluate(RELEASE_FOCUS)
    page.keyboard.press("t")
    expect(page.locator(".lf-margin-preview .lf-page-thread")).to_be_focused()
    rendered(page)
    opened = page.evaluate(CARD_BESIDE_PANEL)
    # The grip is the rim around the card; this takes it by its left edge.
    grip = page.locator(".lf-margin-preview .lf-surface-grip").bounding_box()
    x, y = grip["x"] + 2, grip["y"] + grip["height"] / 2
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(x - 80, y, steps=8)
    page.mouse.up()
    rendered(page)
    carried = page.evaluate(CARD_BESIDE_PANEL)
    assert carried["card"]["left"] < opened["card"]["left"] - 40, (opened, carried)
    assert not _overlap(carried["card"], carried["panel"]), carried
    page.evaluate(RELEASE_FOCUS)
    page.keyboard.press("g")
    page.keyboard.press("Shift+T")
    panel_settled(page, view="threads")
    rendered(page)
    viewing = page.evaluate(CARD_BESIDE_PANEL)
    assert viewing["panel"]["top"] < carried["panel"]["top"], (carried, viewing)
    assert not _overlap(viewing["card"], viewing["panel"]), viewing
    assert viewing["card"] == carried["card"], (carried, viewing)
    page.keyboard.press("Escape")
    panel_settled(page, open=False)
    rendered(page)
    assert page.evaluate(CARD_BESIDE_PANEL)["card"] == carried["card"]


def test_a_forced_inline_thread_keeps_its_control_reachable_on_a_crowded_cluster(
    browser, serve
):
    """A walked thread on a crowded cluster keeps room for its measure by standing
    over the cluster, clear of its words, rather than dropping under it."""
    url = serve(THREAD_CARD_PAGE)
    text_thread, crowded_thread = _seed_card_threads(serve.page_dir)
    page = open_page(browser, url)
    page.emulate_media(reduced_motion="reduce")
    resized(page, 1440, 900)
    page.evaluate(RELEASE_FOCUS)

    _open_thread(page, "thread-text", text_thread)
    _open_thread(page, "crowded", crowded_thread)

    crowded = page.locator('[data-lf-margin-for="crowded"]')
    expect(page.locator("#crowded")).to_be_in_viewport()
    thread = crowded.locator('.lf-margin-reading-option[data-lf-kinds="comment"]')
    expect(thread).to_be_visible()
    expect(thread).to_have_attribute("aria-expanded", "true")
    geometry = crowded.evaluate(
        """cluster => {
          const controls = cluster.getBoundingClientRect();
          const cardNode = document.querySelector('.lf-margin-preview');
          const card = cardNode.getBoundingClientRect();
          const overlaps = (one, other) => one.left < other.right
            && other.left < one.right && one.top < other.bottom
            && other.top < one.bottom;
          const coveredControls = [...document.querySelectorAll('[data-lf-margin-for]')]
            .filter(node => node.checkVisibility())
            .map(node => node.getBoundingClientRect())
            .filter(other => other.width && other.height && overlaps(card, other)).length;
          const bottomChrome = [...document.querySelectorAll('.lf-fp-card')]
            .filter(node => node.checkVisibility())
            .map(node => node.getBoundingClientRect());
          const words = document.querySelector('#crowded').getBoundingClientRect();
          return {placement: cardNode.dataset.lfThreadPlacement,
                  controlsLeft: controls.left, controlsRight: controls.right,
                  wordsRight: words.right, cardLeft: card.left, cardRight: card.right,
                  cardWidth: card.width, viewport: innerWidth,
                  minimum: parseFloat(getComputedStyle(cardNode)
                    .getPropertyValue('--lf-thread-card-min')),
                  bottomChrome: bottomChrome.length,
                  coveredBottomChrome: bottomChrome.filter(box => overlaps(card, box)).length};
        }"""
    )
    # The rail beside this cluster is short of the card's minimum; the room right of the
    # words is not, so the card stands there, beside the words and across the cluster,
    # where the comment box would stand (comment-placement.js), at the least width its
    # short messages keep.
    assert geometry["viewport"] - 8 - (geometry["controlsRight"] + 16) < 320, geometry
    assert geometry["placement"] == "right", geometry
    assert geometry["cardWidth"] == pytest.approx(geometry["minimum"], abs=0.5), (
        geometry
    )
    assert geometry["cardLeft"] == pytest.approx(
        geometry["wordsRight"] + 16, abs=0.5
    ), geometry
    assert geometry["cardLeft"] < geometry["controlsLeft"], geometry
    assert geometry["cardRight"] <= geometry["viewport"] - 7.5, geometry
    assert geometry["bottomChrome"] > 0, geometry
    assert geometry["coveredBottomChrome"] == 0, geometry
    reply = page.locator(".lf-margin-preview leaf-text")
    text_field(page.locator(".lf-margin-preview"), name="Reply", exact=True).click()
    write(reply, "The covered terrace is easier to find.")
    expect(page.locator(".lf-margin-preview")).to_be_visible()
    expect(reply).to_have_js_property("value", "The covered terrace is easier to find.")


def test_a_thread_card_takes_the_room_its_window_gives_it(browser, serve, subtests):
    """A readable free margin outranks an overlay and follows the selected cluster. A
    middle-width margin short of the measure stands the card beside the words, across
    the marker, keeping room to widen there. A rail short of
    the card's minimum puts the card on the side of its words that holds it, here the
    left, as it would the comment box (comment-placement.js), at its full height and
    level with the words. The widest window's scrolling comes first, while nothing has
    moved the words from the middle of the window."""
    url = serve(THREAD_CARD_PAGE)
    text_thread, _ = _seed_card_threads(serve.page_dir)
    page = open_page(browser, url)
    page.emulate_media(reduced_motion="reduce")

    def opened_at(width):
        resized(page, width, 900)
        page.evaluate(RELEASE_FOCUS)
        _open_thread(page, "thread-text", text_thread)

    def close():
        page.keyboard.press("Escape")
        expect(page.locator(".lf-margin-preview")).to_be_hidden()

    with subtests.test(width=2672):
        opened_at(2672)
        expect(page.locator("#thread-text")).to_be_in_viewport()
        expect(page.locator(".lf-margin-preview")).to_be_visible()

        geometry = page.evaluate(
            """() => {
              const cardNode = document.querySelector('.lf-margin-preview');
              const controlsNode = document.querySelector(
                '[data-lf-margin-for="thread-text"]');
              const rect = node => node.getBoundingClientRect();
              const card = rect(cardNode);
              const controls = rect(controlsNode);
              const target = rect(document.querySelector('#thread-text'));
              const overlaps = (one, other) => one.left < other.right
                && other.left < one.right && one.top < other.bottom
                && other.top < one.bottom;
              const coveredControls = [...document.querySelectorAll('[data-lf-margin-for]')]
                .filter(node => node !== controlsNode && node.checkVisibility())
                .map(rect)
                .filter(other => other.width && other.height && overlaps(card, other)).length;
              return {placement: cardNode.dataset.lfThreadPlacement,
                      controlsRight: controls.right, targetRight: target.right,
                      controlsTop: controls.top, cardLeft: card.left,
                      cardTop: card.top, cardWidth: card.width, coveredControls,
                      targetTop: target.top, targetBottom: target.bottom,
                      minimum: parseFloat(getComputedStyle(cardNode)
                        .getPropertyValue('--lf-thread-card-min'))};
            }"""
        )
        # With room for its whole measure, the card clears both its words and its cluster,
        # which here is a pin standing on the block the thread is about and reaching past it.
        # Its short messages keep it at the least width.
        assert geometry["placement"] == "right", geometry
        assert (
            geometry["cardLeft"]
            >= max(geometry["controlsRight"], geometry["targetRight"]) + 16 - 0.5
        ), geometry
        assert geometry["cardWidth"] == pytest.approx(geometry["minimum"], abs=0.5), (
            geometry
        )
        assert geometry["coveredControls"] == 0, geometry
        assert geometry["targetTop"] >= 0, geometry
        assert geometry["targetBottom"] <= 900, geometry

        # The card's first message stands level with its words' first line while the
        # whole card fits under it, as the comment box's slot for it does
        # (comment-placement.js, `place-beside`), and the card holds at
        # the window's foot once the words scroll lower than that. The panel stands beside
        # this margin, so it takes none of the card's height. Read each scroll after rendering
        # settles, including the layout observers that can queue another placement.
        positions = """() => {
            const card = document.querySelector('.lf-margin-preview').getBoundingClientRect();
            const panel = document.querySelector('.lf-fp-card').getBoundingClientRect();
            // The first message's head line, not its box, which reaches up by its band's
            // half-gap padding.
            const first = document.querySelector('.lf-margin-preview .lf-msg-head')
              .getBoundingClientRect().top;
            return {
              card: card.top, first, cardBottom: card.bottom, foot: innerHeight,
              besidePanel: card.left >= panel.right || card.right <= panel.left,
              // The words the thread quotes start the paragraph's first line.
              controls: (() => {
                const range = document.createRange();
                range.selectNodeContents(document.querySelector('#thread-text'));
                return range.getClientRects()[0].top - 8;
              })(),
              scrollY,
            };
        }"""
        moved = {}
        # Keep the first two positions below the window's 8px boundary, so these
        # readings exercise following the words rather than clamping.
        for name, distance in (("high", 180), ("higher", 40), ("low", -450)):
            page.evaluate("distance => scrollBy(0, distance)", distance)
            rendered(page)
            moved[name] = page.evaluate(positions)
        # The card's top stands its head line over `controls`, the words' line less a
        # gap, so its first message's head line stands the card's border and padding (7px)
        # under `controls`.
        assert moved["high"]["first"] - moved["high"]["controls"] == pytest.approx(
            7, abs=1
        ), moved
        assert moved["higher"]["scrollY"] - moved["high"]["scrollY"] >= 39
        assert moved["higher"]["first"] - moved["higher"]["controls"] == pytest.approx(
            moved["high"]["first"] - moved["high"]["controls"], abs=0.5
        ), moved
        assert moved["low"]["controls"] > moved["low"]["card"], moved
        assert moved["low"]["besidePanel"], moved
        assert moved["low"]["cardBottom"] == pytest.approx(
            moved["low"]["foot"] - 8, abs=0.5
        ), moved
        expect(page.locator(".lf-margin-preview")).to_be_visible()
        # Scrolled a window further, the words have left over the top, and the card leaves
        # with them, its top on their line.
        page.evaluate("scrollBy(0, innerHeight)")
        rendered(page)
        gone = page.evaluate(
            """() => {
              const range = document.createRange();
              range.selectNodeContents(document.querySelector('#thread-text'));
              return {
                card: document.querySelector('.lf-margin-preview').getBoundingClientRect().top,
                controls: range.getClientRects()[0].top,
              };
            }"""
        )
        assert gone["controls"] < 0, gone
        assert gone["card"] == pytest.approx(gone["controls"], abs=0.5), gone
        close()

    with subtests.test(width=1600):
        opened_at(1600)
        geometry = page.evaluate(
            """() => {
              const cardNode = document.querySelector('.lf-margin-preview');
              const list = cardNode.querySelector('.lf-thread-transcript');
              const card = cardNode.getBoundingClientRect();
              const words = document.querySelector('#thread-text').getBoundingClientRect();
              const pin = document.querySelector('[data-lf-margin-for="thread-text"]')
                .getBoundingClientRect();
              const style = getComputedStyle(cardNode);
              return {placement: cardNode.dataset.lfThreadPlacement,
                      cardLeft: card.left, cardRight: card.right, cardWidth: card.width,
                      wordsRight: words.right, pinRight: pin.right, viewport: innerWidth,
                      minimum: parseFloat(style.getPropertyValue('--lf-thread-card-min')),
                      preferred: parseFloat(style.getPropertyValue('--lf-thread-card')),
                      clipped: list.scrollHeight - list.clientHeight};
            }"""
        )
        room_past_pin = geometry["viewport"] - 8 - (geometry["pinRight"] + 16)
        assert geometry["wordsRight"] < geometry["pinRight"], geometry
        assert geometry["minimum"] <= room_past_pin < geometry["preferred"], geometry
        assert geometry["placement"] == "right", geometry
        assert geometry["cardLeft"] == pytest.approx(
            geometry["wordsRight"] + 16, abs=0.5
        ), geometry
        # The room past the pin is short of the measure the card may widen to, so it
        # stands beside the words, across the marker, at the least width its short
        # messages keep. A compact marker can end inside the gap beside the words,
        # especially with Linux's narrower fonts; the card need not cover that marker's
        # painted pixels.
        assert geometry["cardWidth"] == pytest.approx(geometry["minimum"], abs=0.5), (
            geometry
        )
        assert geometry["clipped"] <= 0, geometry
        close()

    with subtests.test(width=1024):
        opened_at(1024)
        geometry = page.evaluate(
            """() => {
              const cardNode = document.querySelector('.lf-margin-preview');
              const card = cardNode.getBoundingClientRect();
              const words = document.querySelector('#thread-text').getBoundingClientRect();
              const style = getComputedStyle(cardNode);
              const list = cardNode.querySelector('.lf-thread-transcript');
              return {placement: cardNode.dataset.lfThreadPlacement,
                      cardLeft: card.left, cardRight: card.right, cardWidth: card.width,
                      clipped: list.scrollHeight - list.clientHeight,
                      wordsLeft: words.left, viewport: innerWidth,
                      minimum: parseFloat(style.getPropertyValue('--lf-thread-card-min'))};
            }"""
        )
        words = page.evaluate(WORDS_RIGHT)
        assert geometry["viewport"] - 8 - (words + 16) < geometry["minimum"], geometry
        assert geometry["wordsLeft"] - 24 >= geometry["minimum"], geometry
        assert geometry["placement"] == "left", geometry
        assert geometry["cardRight"] == pytest.approx(
            geometry["wordsLeft"] - 16, abs=0.5
        ), geometry
        assert geometry["cardLeft"] >= 7.5, geometry
        assert geometry["cardWidth"] >= geometry["minimum"] - 0.5, geometry
        assert geometry["clipped"] <= 0, geometry
