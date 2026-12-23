"""When a starting page presents and opens interaction: the first replay, controls that
wait for it, and the readable page a startup fault leaves."""

import itertools
import re
from contextlib import suppress
from types import SimpleNamespace
from urllib.parse import urlsplit

import pytest
from in_page import checkpoint, startup_readiness
from interact_support import append_carried_log_record, append_command, wait_for
from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import expect
from render_cases_interaction import (
    QUESTION_PAGE,
    SHORT_SUGGESTION,
    SUGGESTION_PAGE,
    live_url,
    panel_comment,
)
from render_cases_layout import CODE_DIFF
from render_cases_navigation import FIRST_PRESENTATION, _publish, compose
from render_cases_widgets import (
    CHART_PAGE,
    GENERIC_VISUAL_LAYER,
    GENERIC_VISUAL_PAGE,
    GENERIC_VISUAL_WIDGETS,
)
from render_harness import (
    LONG_PAGE,
    PANEL,
    SHOW_AS,
    TOKEN,
    consume_browser_errors,
    drafts_on_server,
    expect_panel_offers,
    expect_panel_says,
    expect_questions_answered,
    hide_and_show,
    hold_routes,
    holding,
    is_problem,
    leaf_page,
    open_page,
    open_threads,
    open_versions,
    page_comment,
    page_path,
    panel_control,
    panel_field,
    panel_menu,
    panel_settled,
    panel_view,
    refuse,
    reported_browser_errors,
    resized,
    restarting,
    said,
    selection_field,
    sending,
    stored_draft_text,
    stored_drafts,
    take_browser_errors,
    told,
    watched,
    write,
)

from leaf.log import event_log as events_model
from leaf.pages import hosting as hosting_model
from leaf.pages.render_check.page_code import run_page_code
from leaf.serving import http_assets, http_security
from leaf.source.render_probes import asked_again, wait_until_ready
from leaf_dev.browser import PANEL_THREAD, open_on_me
from leaf_dev.example_data import named_source

pytestmark = pytest.mark.shifts_unsurveyed

# The status the panel's empty field says while the first state answer is held.
LOADING = re.compile("^Loading comments and choices…")


VISUAL_ACTION_TIMING = """
  window.__lfVisualActionInsertions = [];
  new MutationObserver(records => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        if (!(node instanceof Element)) continue;
        const holders = [
          ...(node.matches('.lf-visual-actions') ? [node] : []),
          ...node.querySelectorAll('.lf-visual-actions'),
        ];
        for (const _holder of holders)
          window.__lfVisualActionInsertions.push(
            !document.querySelector('lf-chart:not([data-lf-rendered])')
          );
      }
    }
  }).observe(document, {childList: true, subtree: true});
"""


def test_refusing_the_storage_objects_does_not_block_startup(browser, serve):
    """Acquiring web storage can itself throw before any method is called, and a
    browser that refuses cookies drops each write silently.

    Each store keeps in memory at that outer browser boundary too, so a locked-down page
    loses only remembering view state and drafts past the page's life, not the page, and
    what the tab keeps and the chrome the user arranges hold for the page's life: the
    panel folds to the Leaf icon and stays folded as the reader comes back to the tab.
    """
    page = open_page(
        browser,
        serve(SHORT_SUGGESTION),
        init_script="""
          for (const name of ['localStorage', 'sessionStorage'])
            Object.defineProperty(window, name, {
              configurable: true,
              get() { throw new DOMException('blocked', 'SecurityError'); },
            });
          Object.defineProperty(Document.prototype, 'cookie', {
            configurable: true,
            get() { return ''; },
            set() {},
          });
        """,
    )
    expect(page.locator("main")).to_be_visible()
    tab_store = startup_readiness.kept_for_the_tab(page, "refused")
    # A served page keeps its browser state under its own scope (`data-lf-page-scope`),
    # and a tab whose storage is refused keeps it for the page's life.
    scope = page.locator("html").get_attribute("data-lf-page-scope")
    assert tab_store == {
        "before": None,
        "after": 1,
        "where": {"store": "session", "key": f"{scope}refused"},
    }
    expect(page.locator(PANEL)).to_have_attribute("data-lf-rest", "row")
    page.locator("body").focus()
    page.keyboard.press(".")
    expect(page.locator(PANEL)).to_have_attribute("data-lf-rest", "mark")
    hide_and_show(page)
    expect(page.locator(PANEL)).to_have_attribute("data-lf-rest", "mark")


def test_authored_page_paints_but_durable_controls_wait_for_first_replay(
    browser, serve
):
    """Paint readiness and semantic-interaction readiness are separate facts.

    The authored document is useful while the first state response is held: its text,
    link, structure, and a widget's drawing and generated interface all paint after
    upgrade. A durable choice based on that not-yet-reconciled document cannot mutate or
    post. Releasing the response applies the decision in force and opens semantic
    interaction once."""
    url = serve(
        SHORT_SUGGESTION.replace(
            "<lf-old>",
            '<lf-old><a id="startup-link" href="#after">Continue reading</a>',
        ).replace(
            "</main>",
            """<lf-group id="startup-decision" label="Startup choice"><h2 id="startup-decision-h">Startup choice</h2>
<lf-options id="startup-choice">
  <lf-option id="startup-a">First</lf-option>
  <lf-option id="startup-b">Second</lf-option>
</lf-options></lf-group>
<lf-draft id="startup-note"><pre>Ship on Tuesday from the blue room.</pre></lf-draft>
"""
            + CODE_DIFF,
        )
    )
    append_command(
        serve.page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "sug",
            "verb": "decide",
            "detail": {"outcome": "accept"},
            "answered": True,
        },
    )
    append_command(
        serve.page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "startup-note",
            "verb": "edit",
            "detail": {"value": "Ship on Friday from the green room."},
            "answered": True,
        },
    )
    held = []
    page = browser.new_page(viewport={"width": 1200, "height": 900})
    watched(page)
    posts = []
    page.on(
        "request",
        lambda request: (
            posts.append(request.url) if "/api/event" in request.url else None
        ),
    )
    page.add_init_script(FIRST_PRESENTATION)
    page.route("**/api/state*", lambda route: held.append(route))
    page.goto(url, wait_until="load")
    page.wait_for_function("() => document.body.dataset.lfUpgraded === '1'")
    assert held, "the positive control did not hold the first state response"
    choice = page.locator("#startup-choice .lf-pick").first
    expect(choice).to_have_attribute("aria-disabled", "true")
    expect(choice).to_be_visible()
    choice.dispatch_event("click")
    expect(page.locator("#startup-a")).not_to_have_attribute("selected", "")
    suggestion_accept = page.locator(
        "[data-lf-margin-for='sug'] [data-lf-margin-entry-key=accept]"
    )
    expect(suggestion_accept).to_be_disabled()
    assert suggestion_accept.evaluate(
        """button => lfUnwatched(() => {
              const glyph = button.firstElementChild;
              const widget = document.getElementById('sug');
              const parent = widget.parentNode;
              const next = widget.nextSibling;
              widget.remove();
              parent.insertBefore(widget, next);
              return button.firstElementChild === glyph;
            })"""
    ), "an unchanged availability paint rebuilt the suggestion control"
    suggestion_accept.dispatch_event("click")
    expect(suggestion_accept).to_be_disabled()
    assert posts == [], "a durable action posted before the first state projection"
    authored_note = page.locator("#startup-note .lf-draft-body")
    expect(authored_note).to_have_text("Ship on Tuesday from the blue room.")
    authored_note.select_text()
    # A script-selected passage offers the explicit route; only a completed native
    # selection gesture raises the adjacent field automatically.
    comment_selection = selection_field(page)
    expect(comment_selection).to_be_visible()
    expect(page.locator(".lf-anchored-comment-box")).to_be_hidden()
    comment_selection.click()
    expect(page.locator(".lf-response-control")).to_be_focused()
    assert posts == [], "an anchored comment posted before the first state projection"
    page.keyboard.press("Escape")
    frames = page.evaluate("() => window.__lfPresentation.frames")
    assert frames and all(frame["height"] > 0 for frame in frames), (
        f"the authored state was never laid out: {frames}"
    )
    ready_frames = [frame for frame in frames if frame["upgraded"]]
    assert ready_frames, frames
    assert all(frame["authoredPainted"] for frame in ready_frames), (
        f"authored state did not paint while replay was pending: {frames}"
    )
    assert any(frame["authoredHit"] for frame in ready_frames), (
        f"the authored document never entered the hit-test tree: {frames}"
    )
    assert page.locator("#startup-link").evaluate(
        "element => { element.focus(); return document.activeElement === element; }"
    ), "an ordinary authored link was unavailable before replay"
    assert page.evaluate(
        "() => document.querySelector('#code-diff > [data-lf-gen] pre')"
        "?.checkVisibility({opacityProperty: true, visibilityProperty: true})"
    ), "the diff's drawn content did not paint before replay"
    assert page.evaluate(
        """() => document.querySelector('#code-diff .lf-ui')
              ?.checkVisibility({visibilityProperty: true})"""
    ), "the diff's generated interface remained withheld after upgrade"
    assert all(frame["startupSheet"] == "none" for frame in frames), frames

    held.pop(0).continue_()
    wait_until_ready(page)
    expect(page.locator("#sug")).to_have_attribute("data-lf-state", "accept")
    expect(authored_note).to_have_text("Ship on Friday from the green room.")
    expect(page.locator("body")).to_have_attribute("data-lf-presented", "1")
    expect(page.locator("#sug lf-old")).to_be_hidden()
    expect(choice).to_have_attribute("aria-disabled", "false")
    expect(choice).to_be_visible()
    assert page.evaluate(
        """() => document.querySelector('#code-diff .lf-ui')
              .checkVisibility({visibilityProperty: true})"""
    ), "the diff's generated interface remained withheld after replay"
    assert page.evaluate("() => window.__lfPresentation.releases") == 1


def test_playground_joins_initial_widget_settlement(browser, serve):
    """An optional package paints locally while its durable action still waits."""
    source = named_source("notification-playground")
    url = serve(source)
    held = []
    page = browser.new_page(viewport={"width": 1440, "height": 900})
    watched(page)
    page.route("**/api/state*", lambda route: held.append(route))
    page.goto(url, wait_until="load")
    page.wait_for_function("() => document.body.dataset.lfUpgraded === '1'")
    assert held, "the positive control did not hold the first state response"
    playground = page.locator("#notification-playground")
    expect(playground.locator("form")).to_be_visible()
    expect(playground.locator("lf-playground-preset").first).to_be_visible()
    expect(playground.locator("[data-lf-playground-submit]")).to_be_visible()
    submit = playground.get_by_role("button", name="Create notification")
    expect(submit).to_be_disabled()
    expect(panel_field(page)).to_have_attribute("placeholder", LOADING)

    playground.get_by_role("radio", name="Status strip", exact=True).check()
    playground.get_by_role("button", name="Needs attention").click()
    compact = playground.get_by_role("switch", name="Compact spacing")
    expect(compact).to_be_checked()
    expect(playground).to_have_attribute(
        "data-lf-playground-field-format", "status strip"
    )

    held.pop(0).continue_()
    wait_until_ready(page)
    expect(submit).to_be_enabled()
    expect(compact).to_be_checked()
    expect(
        playground.get_by_role("radio", name="Status strip", exact=True)
    ).to_be_checked()
    expect(panel_field(page)).not_to_have_attribute("placeholder", LOADING)


# Each value the recorded option's pick shows, in order, from the document's start.
RECORDED_PICK_STATES = """
  window.__lfPickStates = [];
  new MutationObserver(() => {
    const shown = document.querySelector('#recorded-b .lf-pick')?.getAttribute('aria-checked');
    const states = window.__lfPickStates;
    if (shown != null && states.at(-1) !== shown) states.push(shown);
  }).observe(document, {subtree: true, childList: true, attributes: true});
"""


def test_a_widget_first_draws_the_answer_its_page_already_holds(browser, serve):
    """A page whose first state answer is in hand before a widget's module arrives draws
    the user's recorded answer in the widget's first draw, rather than the author's
    starting state and then the user's. Holding the module until the page has applied
    the answer puts the answer first."""
    url = serve(
        leaf_page(
            "Recorded",
            '<lf-group id="recorded-question" label="Which colour?">'
            "<h2>Which colour?</h2>"
            '<lf-options id="recorded"><lf-option id="recorded-a">Red</lf-option>'
            '<lf-option id="recorded-b">Blue</lf-option></lf-options></lf-group>',
        )
    )
    append_command(
        serve.page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "recorded",
            "verb": "choose",
            "detail": {"value": ["recorded-b"]},
            "answered": True,
        },
    )
    page = browser.new_page()
    page.add_init_script(RECORDED_PICK_STATES)
    with hold_routes(page, "**/widgets/lf-options.js") as module:
        page.goto(url, wait_until="commit")
        holding(page, module, 1, "the widget's module")
        page.wait_for_function("() => document.body.hasAttribute('data-lf-reading')")
    wait_until_ready(page)
    expect(page.locator("#recorded-b .lf-pick")).to_have_attribute(
        "aria-checked", "true"
    )
    assert page.evaluate("() => window.__lfPickStates") == ["true"]


def test_on_me_claims_nothing_before_the_first_replay(browser, serve):
    """Chrome may not publish stale questions before the log has answered.

    The log has accepted the page's one suggestion. Holding the first replay makes the
    dangerous interval deterministic: discussion stays available, but the Leaf icon
    claims no count, and the stale bulk action stays withheld. Replay then paints the
    accepted state, counts nothing on the user and offers no Accept all."""
    url = serve(SHORT_SUGGESTION)
    append_command(
        serve.page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "sug",
            "verb": "decide",
            "detail": {"outcome": "accept"},
            "answered": True,
        },
    )
    held = []
    page = browser.new_page(viewport={"width": 1200, "height": 900})
    watched(page)
    page.route("**/api/state*", lambda route: held.append(route))
    page.goto(url, wait_until="load")
    page.wait_for_function("() => document.body.dataset.lfUpgraded === '1'")
    assert held, "the positive control did not hold the first state response"
    # The Leaf icon stands on every page, and claims no count before the log has
    # answered: not the authored suggestion's 1, which the log has already decided.
    expect(page.locator(".lf-fp-leaf .lf-fp-badge")).to_have_text("")
    # The blanket answer claims no action before the first state answer.
    expect_panel_offers(page, "blanket:accept", offered=False)

    expect(page.locator(".lf-fp-leaf")).to_be_enabled()
    open_on_me(page)
    panel_settled(page, view="on-list")
    # The page's field takes words while the first state answer is still held.
    field = page_comment(page)
    page.keyboard.type("x")
    expect(field).to_have_js_property("value", "x")
    page.keyboard.press("Backspace")
    expect(field).to_have_js_property("value", "")
    page.keyboard.press("Escape")

    held.pop(0).continue_()
    wait_until_ready(page)
    expect(page.locator("#sug")).to_have_attribute("data-lf-state", "accept")
    # Nothing waits on the user, which the Leaf icon says by counting nothing.
    expect(page.locator(".lf-fp-leaf .lf-fp-badge")).to_have_text("")
    expect_questions_answered(page, "1/1")
    expect_panel_offers(page, "blanket:accept", offered=False)


def test_an_unavailable_first_poll_releases_a_useful_page(browser, serve):
    """Presentation waits for an answer, not necessarily state.

    When the first poll cannot reach the server there is no log to apply, so the honest
    page is the authored one under an offline status. It must be visible rather than
    stranded behind the replay boundary, and the one failed answer releases it once."""
    page = browser.new_page(viewport={"width": 1200, "height": 900})
    watched(page)
    page.add_init_script(FIRST_PRESENTATION)
    page.route("**/api/state*", refuse)
    page.goto(serve(SHORT_SUGGESTION), wait_until="load")
    page.wait_for_function(
        "() => document.body.dataset.lfUpgraded === '1'"
        " && document.body.dataset.lfPresented === '1'"
    )
    expect(page.locator("main")).to_be_visible()
    expect(panel_field(page)).to_have_attribute(
        "placeholder", re.compile("^Lost the connection")
    )
    assert page.locator("body").get_attribute("data-lf-applied") is None
    assert page.evaluate("() => window.__lfPresentation.releases") == 1


@pytest.mark.parametrize(
    "body",
    [
        "<h1>Plain words</h1><p>No widget stands on this page.</p>",
        '<h1>A tally</h1><section id="queue"><p>Words.</p></section>'
        '<lf-tally id="tally" for="queue"></lf-tally>',
    ],
    ids=["no-widget", "widget"],
)
def test_a_page_script_hears_the_page_interface_once_leaf_has_drawn_the_page(
    browser, serve, body
):
    """A page script binds to what Leaf drew when `lf-page-interface` fires at startup,
    on a page with no widget as on one whose widgets draw: by then each widget stands
    drawn in its own element."""
    script = """<script>
      window.heardInterface = [];
      document.addEventListener('lf-page-interface', () => {
        const tally = document.querySelector('lf-tally');
        window.heardInterface.push({
          upgraded: document.body.dataset.lfUpgraded === '1',
          tally: tally ? !tally.inert : null,
        });
      });
    </script>"""
    page = open_page(browser, live_url(serve(leaf_page("Interface", script + body))))
    page.wait_for_function("() => window.heardInterface.length > 0")
    heard = page.evaluate("() => window.heardInterface")
    widget = "lf-tally" in body
    assert heard == [{"upgraded": False, "tally": True if widget else None}]


def test_a_page_goes_live_though_its_reopened_draft_has_no_room(browser, serve):
    """A comment being written reopens on a reload. In a window too short to stand its
    box in, the page still presents and hears what the agent does, and the box stands
    once the window has room."""
    page = open_page(browser, live_url(serve(LONG_PAGE)))
    compose(page, "#p0", "Half a thought")
    stored_drafts(page)
    page.set_viewport_size({"width": 1200, "height": 8})
    page.reload()
    expect(page.locator("body")).to_have_attribute("data-lf-presented", "1")
    box = page.locator(".lf-anchored-comment-box")
    expect(box).to_have_count(1)
    expect(box).not_to_have_attribute("data-lf-placement", re.compile("."))
    panel_comment(serve.page_dir, "The agent's note", {"element": "p1"}, "agent")
    told(page)
    expect(page.locator('.lf-margin-marker[data-lf-kinds~="comment"]')).to_have_count(1)

    resized(page, 1200, 900)
    field = page.locator(".lf-anchored-comment-box .lf-response-control")
    expect(field).to_be_focused()
    expect(field).to_have_js_property("value", "Half a thought")


def test_a_startup_failure_keeps_authored_page_readable(browser, serve):
    """A startup fault leaves useful HTML plus an error, not a blocking sheet."""
    url = serve(SHORT_SUGGESTION)
    append_command(
        serve.page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "sug",
            "verb": "decide",
            "detail": {"outcome": "accept"},
            "answered": True,
        },
    )
    page = browser.new_page(viewport={"width": 1200, "height": 900})
    page.route(
        "**/registry.json",
        lambda route: route.fulfill(
            status=200, content_type="application/json", body="{}"
        ),
    )
    with page.expect_console_message(
        predicate=lambda message: "page failed to start" in message.text
    ):
        page.goto(asked_again(url), wait_until="load")
    expect(page.get_by_role("status")).to_contain_text("Leaf couldn't start")
    expect(page.get_by_role("status")).to_be_visible()
    expect(page.locator("body")).not_to_have_attribute("data-lf-presented", "1")
    expect(page.locator("#sug lf-old")).to_be_visible()
    assert (
        page.evaluate("() => getComputedStyle(document.body, '::after').content")
        == "none"
    )
    # The deliberately empty registry has no $layer, whose `identity` each engine's
    # TypeError names in its own words; unrelated startup failures must still reach
    # the browser fixture.
    reported_browser_errors(
        page,
        lambda problem: re.search(
            r"page failed to start: .*\bidentity\b", said(problem) or ""
        ),
    )


def test_visual_comments_arrive_with_the_initialized_document(browser, serve):
    """A visual can accept a new comment while its saved history is loading, and its
    responses arrive only once every picture has drawn, so none stands for parts the
    drawn picture won't hold."""
    page = browser.new_page(viewport={"width": 1200, "height": 900})
    watched(page)
    held = []
    page.add_init_script(VISUAL_ACTION_TIMING)
    page.route("**/api/state*", lambda route: held.append(route))
    page.goto(serve(CHART_PAGE), wait_until="load")
    page.wait_for_function(
        "() => document.querySelectorAll('lf-chart[data-lf-rendered]').length === 5"
    )
    page.wait_for_function("() => document.body.dataset.lfUpgraded === '1'")
    expect(page.locator("body")).not_to_have_attribute("data-lf-presented", "1")
    expect(page.locator(".lf-visual-actions")).to_have_count(5)
    assert all(page.evaluate("() => window.__lfVisualActionInsertions"))

    assert held, "the first state read completed before the startup boundary was read"
    held.pop(0).continue_()
    expect(page.locator("body")).to_have_attribute("data-lf-presented", "1")
    expect(page.locator(".lf-visual-actions")).to_have_count(5)
    assert all(page.evaluate("() => window.__lfVisualActionInsertions"))


def test_invalid_visual_part_ids_report_the_package_error(browser, serve):
    """An invalid package inventory fails through the ordinary startup reporter, and a
    state answer that arrives afterwards doesn't stand for a page that started."""
    page = browser.new_page(viewport={"width": 1200, "height": 900})
    with page.expect_console_message(
        predicate=lambda message: "page failed to start" in message.text
    ):
        page.goto(
            asked_again(
                serve(
                    GENERIC_VISUAL_PAGE.replace(
                        'id="visual"', 'id="visual" outer-part="two words"'
                    ),
                    layer_registry=GENERIC_VISUAL_LAYER,
                    layer_widgets=GENERIC_VISUAL_WIDGETS,
                )
            ),
            wait_until="load",
        )
    expect(panel_field(page)).to_have_attribute("placeholder", re.compile("reload"))
    panel_comment(serve.page_dir, "The agent's note", author="agent")
    expect(page.locator(".lf-live")).to_contain_text("The agent's note")
    expect(panel_field(page)).to_have_attribute("placeholder", re.compile("reload"))
    expect(page.locator("body")).not_to_have_attribute("data-lf-presented", "1")
    consume_browser_errors(page, "Visual part 1 has no single-token id")


def test_a_malformed_first_state_keeps_interaction_unresolved(browser, serve):
    """Malformed state leaves authored content readable but interaction unresolved."""
    url = serve(SHORT_SUGGESTION)
    append_command(
        serve.page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "sug",
            "verb": "decide",
            "detail": {"outcome": "accept"},
            "answered": True,
        },
    )
    page = browser.new_page(viewport={"width": 1200, "height": 900})
    page.route(
        "**/api/state*",
        lambda route: route.fulfill(
            status=200, content_type="application/json", body="not-json"
        ),
    )
    try:
        with page.expect_console_message(
            predicate=lambda message: "read failed" in message.text
        ):
            page.goto(url, wait_until="load")
        # The body's parse error, in this engine's words.
        malformed = "read failed: " + page.evaluate(
            "() => { try { JSON.parse('not-json'); } catch (error) { return error.message; } }"
        )
        page.wait_for_function("() => document.body.dataset.lfUpgraded === '1'")
        expect(panel_field(page)).to_have_attribute(
            "placeholder", re.compile("^Latest changes not shown — reload")
        )
        expect(page.locator("body")).not_to_have_attribute("data-lf-presented", "1")
        expect(page.locator("body")).not_to_have_attribute("data-lf-applied", "1")
        expect(page.locator("#sug lf-old")).to_be_visible()
        # Versions is out of reach until state applies.
        expect(
            panel_menu(page).locator('.lf-fp-item[data-lf-row="versions"]')
        ).to_be_disabled()
        # No producer below the feed saw the body, so the feed's report is the one
        # that reaches the agent.
        wait_for(
            lambda: [
                event["text"].splitlines()[0]
                for event in events_model.read_events(serve.page_dir)
                if event["kind"] == "error"
            ],
            lambda errors: malformed in errors,
            failure="the malformed state body never reached the log",
        )
    finally:
        page.close()
    # As above: the malformed answer is given to every read, and the page keeps
    # asking, so the list is settled by the page ending rather than by a wait.
    consume_browser_errors(page, malformed)


def answer_as_another_runtime(page):
    """The page's server restarted under another Leaf, as the tab sees it: its answers
    name another runtime until the tab's source has said so once, which is the reading
    the reload lands on."""
    restarted = {"answers": True}

    def another_runtime(route):
        if not restarted["answers"]:
            route.continue_()
            return
        response = route.fetch()
        route.fulfill(
            response=response,
            headers={**response.headers, "Leaf-Runtime": "0123456789abcdef"},
        )
        if route.request.url.endswith("/registry.json"):
            restarted["answers"] = False

    page.route("**/api/**", another_runtime)
    page.route("**/registry.json", another_runtime)


def restart_under_another_runtime(page, serve, answer=None):
    """The tab reloading onto the runtime its restarted server runs
    (`answer_as_another_runtime`). `answer` makes the tab ask the server something, by
    default news of a comment. Returns once the reload has landed."""
    answer_as_another_runtime(page)
    with page.expect_navigation():
        if answer:
            answer()
        else:
            append_carried_log_record(
                serve.page_dir,
                {"kind": "comment", "author": "user", "revision": 1, "text": "Wake."},
            )
    wait_until_ready(page)
    page.unroute("**/api/**")
    page.unroute("**/registry.json")


def test_the_options_chosen_in_a_select_ride_a_reload(browser, serve):
    """The option the user chose in the page's own select, and the several they chose
    in a select that takes many, come back after a reload Leaf asks for, as the words
    they typed beside them do. The form asks the browser to keep no value of its own,
    so only Leaf's carry can."""
    url = serve(
        leaf_page(
            "Restarted",
            '<h1>Form</h1><form autocomplete="off">'
            '<p><label>Name <input id="who"></label></p>'
            '<p><label>Plan <select id="plan"><option>Starter</option>'
            "<option>Team</option><option>Scale</option></select></label></p>"
            '<p><label>Days <select id="days" multiple><option>Mon</option>'
            "<option selected>Tue</option><option>Wed</option></select></label></p>"
            "</form>",
        )
    )
    page = open_page(browser, live_url(url))
    page.locator("#who").fill("Ada")
    page.locator("#plan").select_option("Team")
    page.locator("#days").select_option(["Mon", "Wed"])
    page.evaluate("document.activeElement.blur()")
    restart_under_another_runtime(page, serve)
    expect(page.locator("#who")).to_have_value("Ada")
    expect(page.locator("#plan")).to_have_value("Team")
    expect(page.locator("#days")).to_have_values(["Mon", "Wed"])


def test_a_value_a_page_script_writes_yields_to_the_one_the_reload_carries(
    browser, serve
):
    """A value the user typed comes back after a reload Leaf asks for though the page's
    own script writes the field's first value as the page loads: the carried value is
    the user's, newer than what the page starts the field with."""
    url = serve(
        leaf_page(
            "Restarted",
            '<h1>Form</h1><p><label>Name <input id="who" autocomplete="off">'
            "</label></p><script>0</script>"
            "<script>document.getElementById('who').value = 'initial'</script>",
        )
    )
    page = open_page(browser, live_url(url))
    expect(page.locator("#who")).to_have_value("initial")
    page.locator("#who").fill("Ada")
    page.evaluate("document.activeElement.blur()")
    restart_under_another_runtime(page, serve)
    expect(page.locator("#who")).to_have_value("Ada")


@pytest.mark.parametrize("letter_first", [True, False])
@pytest.mark.parametrize("minds", [True, False], ids=["minds", "writes_over"])
def test_a_page_script_hears_what_a_reload_puts_back(
    browser, serve, letter_first, minds
):
    """After a reload, a cost follows the hours the user had set, and the letter they
    rewrote keeps their words, though the page's script writes one for the hours,
    whether or not it minds that they rewrote it. So they do after a second reload with
    nothing touched in between."""
    fields = [
        '<p><label>Letter <textarea id="letter"></textarea></label></p>',
        '<p><label>Hours <input id="hours" type="range" min="1" max="9" value="3">'
        '</label> <output id="cost">€60</output></p>',
    ]
    page = open_page(
        browser,
        live_url(
            serve(
                leaf_page(
                    "Carers",
                    "<h1>Carers</h1>"
                    + "".join(fields if letter_first else fields[::-1])
                    + """<script>
let rewritten = false;
const letter = document.getElementById("letter");
const hours = document.getElementById("hours");
const write = () => {
  if (!rewritten || !MINDS) letter.value = `Please come for ${hours.value} hours.`;
};
document.body.addEventListener("input", ({ target }) => {
  if (target === letter) rewritten = true;
  if (target !== hours) return;
  document.getElementById("cost").textContent = `€${hours.value * 20}`;
  write();
});
write();
</script>""".replace("MINDS", str(minds).lower()),
                )
            )
        ),
    )
    letter, hours, cost = (
        page.locator(each) for each in ("#letter", "#hours", "#cost")
    )
    for value, euros, touched in (
        (4, "€80", True),
        (5, "€100", True),
        (5, "€100", False),
    ):
        if touched:
            hours.press("ArrowRight")
        if touched and (value == 4 or not minds):
            letter.fill("Mornings only, please.")
        expect(letter).to_have_value("Mornings only, please.")
        page.reload()
        wait_until_ready(page)
        expect(hours).to_have_value(str(value))
        expect(cost).to_have_text(euros)
        expect(letter).to_have_value("Mornings only, please.")


# A form of two fields that keep no value of the browser's own across a reload, and
# a paragraph to put a second entry of the page at.
NAME_AND_TOWN = (
    '<h1>Form</h1><p><label>Name <input id="who" autocomplete="off"></label></p>'
    '<p><label>Town <input id="town" autocomplete="off"></label></p>'
    '<p id="later">Later.</p>'
)


def reload_before_leaf_starts(page, serve, meanwhile, by_leaf=True):
    """A reload Leaf asks for, as a server restarted under another Leaf causes, then
    `meanwhile` in the document it brings, which waits on its layer's registry so its
    runtime hasn't started, then another reload of that document: Leaf's where
    `by_leaf`, as when the registry names another layer and the source's probe, the
    registry at the server's root, says the source moved on, else the user's. Returns
    once the document that reload brings is ready."""
    documents = {"count": 0}
    held = []

    def navigated(request):
        if request.is_navigation_request() and request.frame == page.main_frame:
            documents["count"] += 1

    def another(route):
        response = route.fetch()
        route.fulfill(
            response=response,
            headers={**response.headers, "Leaf-Runtime": "0123456789abcdef"},
        )

    def answer(route):
        path = page_path(route.request.url)
        if documents["count"] < 2 and (
            path == "/registry.json" or documents["count"] == 0
        ):
            another(route)
        elif documents["count"] == 1 and path.endswith("/registry.json"):
            held.append(route)
        else:
            route.continue_()

    born = page.evaluate("performance.timeOrigin")
    page.on("request", navigated)
    page.route("**/api/**", answer)
    page.route("**/registry.json", answer)
    with page.expect_navigation(wait_until="commit"):
        append_carried_log_record(
            serve.page_dir,
            {"kind": "comment", "author": "user", "revision": 1, "text": "Wake."},
        )
    holding(page, held, 1, "the arriving document's layer registry")
    page.wait_for_function(
        "(born) => performance.timeOrigin !== born && document.readyState !== 'loading'",
        arg=born,
    )
    meanwhile()
    route = held.pop()
    if by_leaf:
        response = route.fetch()
        registry = response.json()
        registry["$layer"]["identity"] = "another"
        with page.expect_navigation(wait_until="commit"):
            route.fulfill(response=response, json=registry)
    else:
        page.reload(wait_until="commit")
        try:
            route.continue_()
        except Exception:
            pass
    wait_until_ready(page)
    page.unroute("**/api/**")
    page.unroute("**/registry.json")
    page.remove_listener("request", navigated)


# The notice the readable page a failed entry module leaves shows.
WAITING = "Leaf couldn't start. This page reloads when it can."


def recover_from_a_failed_entry(page, replacement, meanwhile):
    """Reload `page` into a document whose entry module fails to load, run `meanwhile`
    in the readable page it reveals while startup recovery's probe of the source, the
    registry at the server's root, waits, then let recovery reload it. Returns once the
    document recovery asks for is ready, where `replacement` is "starts", or shows its
    own readable page, where its entry fails too ("fails too")."""
    documents = {"count": 0}
    held, failed = [], []

    def navigated(request):
        if request.is_navigation_request() and request.frame == page.main_frame:
            documents["count"] += 1

    def lose(route):
        if documents["count"] == 1 or replacement == "fails too":
            failed.append(route.request.url)
            route.abort("internetdisconnected")
        else:
            route.continue_()

    def probe(route):
        if documents["count"] == 1 and page_path(route.request.url) == "/registry.json":
            held.append(route)
        else:
            route.continue_()

    page.on("request", navigated)
    page.route("**/runtime/base/rendering.js", lose)
    page.route("**/registry.json", probe)
    page.reload(wait_until="commit")
    holding(page, held, 1, "startup recovery's probe")
    expect(page.get_by_text(WAITING)).to_be_visible()
    meanwhile()
    with page.expect_navigation(wait_until="commit"):
        held.pop().continue_()
    if replacement == "starts":
        wait_until_ready(page)
    else:
        page.wait_for_function(
            "() => document.documentElement.hasAttribute('data-lf-startup-error')"
        )
        expect(page.get_by_text(WAITING)).to_be_visible()
    page.unroute("**/runtime/base/rendering.js")
    page.unroute("**/registry.json")
    page.remove_listener("request", navigated)
    assert len(failed) == (1 if replacement == "starts" else 2), failed
    take_browser_errors(page)


# Every kind of editable a page can author, none of which the browser keeps a value of
# across a reload: a field the page names by `id`, one it names only by `name`, and a
# box the page made editable, which holds words of its own; and a disclosure.
EVERY_EDITABLE = (
    '<h1>Form</h1><form autocomplete="off">'
    '<p><label>Town <input id="town"></label></p>'
    '<p><label>Name <input name="who"></label></p></form>'
    '<div id="notes" contenteditable="true"><p>Notes</p><p>Two</p></div>'
    "<details><summary>More</summary><p>Inside.</p></details>"
)


def type_everywhere(page):
    """Type into each of `EVERY_EDITABLE`'s editables, then leave them."""
    page.locator("#town").fill("Paris")
    page.locator('[name="who"]').fill("Grace")
    page.locator("#notes p").first.click()
    page.keyboard.press("End")
    page.keyboard.type(" for Monday")
    page.evaluate("document.activeElement.blur()")


# What the user typed into `EVERY_EDITABLE` that nothing puts back in place: the field
# only its name names, after its label, and the box's words as they read.
TYPED_KEPT = "Name: Grace\n\nNotes for Monday\nTwo"


def test_a_page_whose_entry_failed_reads_but_takes_no_typing_until_it_starts(
    browser, serve
):
    """The readable page a failed entry module leaves takes no typing and no choices,
    since nothing done there would reach the page that starts, while its words still
    select and its disclosures open. The page startup recovery's reload starts takes
    typing again."""
    page = open_page(browser, live_url(serve(leaf_page("Restarted", EVERY_EDITABLE))))

    def readable():
        expect(page.locator("#town")).to_be_disabled()
        expect(page.locator('[name="who"]')).to_be_disabled()
        expect(page.locator("#notes")).to_have_js_property("isContentEditable", False)
        page.get_by_text("More").click()
        expect(page.locator("details")).to_have_js_property("open", True)
        page.locator("h1").select_text()
        assert page.evaluate("getSelection().toString()") == "Form"

    recover_from_a_failed_entry(page, "starts", readable)
    expect(page.locator("#town")).to_be_editable()
    expect(page.locator("#notes")).to_have_js_property("isContentEditable", True)


# An error thrown on the page before its modules run, which stops nothing Leaf needs.
EARLY_THROW = """document.addEventListener("readystatechange", () => {
  throw new Error("thrown early");
}, {once: true});"""


def test_an_early_error_before_a_failed_entry_leaves_the_page_locked(browser, serve):
    """A page whose entry module fails takes no typing, and shows the words a reload
    carried into it, where an earlier error had already revealed its content."""
    page = open_page(
        browser,
        live_url(serve(leaf_page("Restarted", EVERY_EDITABLE))),
        init_script=EARLY_THROW,
    )
    page.locator("#town").fill("Paris")

    def locked():
        expect(page.locator("#town")).to_be_disabled()
        expect(page.locator("#notes")).to_have_js_property("isContentEditable", False)
        kept = page.locator("label[data-lf-runtime] textarea")
        expect(kept).to_have_count(1)
        expect(kept).to_have_value("Town: Paris")

    recover_from_a_failed_entry(page, "starts", locked)
    expect(page.locator("#town")).to_have_value("Paris")


def test_a_failed_page_takes_no_words_and_offers_its_reload(browser, serve):
    """A page whose entry module failed takes no words where its body is editable, its
    failure notice included, and its notice offers the reload that would start it."""
    source = leaf_page("Restarted", "<h1>Notes</h1><p>One</p>").replace(
        "<body", '<body contenteditable="true"', 1
    )
    page = open_page(browser, live_url(serve(source)))
    page.route("**/runtime/base/rendering.js", lambda route: route.abort("failed"))

    # Recovery's own reload waits on its probe of the source, the registry at the
    # server's root, so the press is what reloads the page.
    def probe(route):
        if page_path(route.request.url) != "/registry.json":
            route.continue_()

    page.route("**/registry.json", probe)
    page.reload(wait_until="commit")
    notice = page.get_by_text(WAITING)
    expect(notice).to_have_js_property("isContentEditable", False)
    expect(page.locator("body")).to_have_js_property("isContentEditable", False)
    with page.expect_navigation(wait_until="commit"):
        notice.get_by_role("button", name="Reload").click()
    page.close()
    take_browser_errors(page)


@pytest.mark.parametrize("replacement", ["starts", "fails too"])
def test_words_a_reload_carries_into_a_page_that_can_t_start_stay_copyable(
    browser, serve, replacement
):
    """Words typed into a running page that the user's reload carries into a document
    whose entry module fails show in a box they can copy them from, through each failed
    attempt, and come back once a document starts: a field's with an id in place, the
    rest in the page's own draft."""
    page = open_page(browser, live_url(serve(leaf_page("Restarted", EVERY_EDITABLE))))
    type_everywhere(page)
    kept = page.locator("label[data-lf-runtime] textarea")
    shown = f"Town: Paris\n\n{TYPED_KEPT}"
    recover_from_a_failed_entry(
        page, replacement, lambda: expect(kept).to_have_value(shown)
    )
    if replacement == "fails too":
        expect(kept).to_have_value(shown)
    else:
        expect(page.locator("#town")).to_have_value("Paris")
        expect(panel_field(page)).to_have_js_property("value", TYPED_KEPT)


def test_words_typed_before_the_root_fails_come_back_after_its_reload(browser, serve):
    """Leaf's root reloads the page when it fails to draw, here a revision it can't
    draw. The words the user typed into the page before then come back after the
    reload, as after any reload Leaf asks for: a field's with an id in place, the rest
    in the page's own draft."""
    context = browser.new_context()

    # A root that throws as it draws once the page asks it to, as a defect would.
    def failing_root(route):
        body = route.fetch().text()
        failing = body.replace(
            "...drawNodes(h, h.reads.nodes),",
            "...(globalThis.lfFailRoot"
            ' ? (() => { throw new Error("the root fails"); })()'
            " : drawNodes(h, h.reads.nodes)),",
            1,
        )
        assert failing != body
        route.fulfill(
            body=failing, headers={"content-type": "text/javascript; charset=utf-8"}
        )

    context.route("**/runtime/document-root.js*", failing_root)
    page = open_page(
        browser,
        live_url(serve(leaf_page("Restarted", EVERY_EDITABLE))),
        context=context,
    )
    type_everywhere(page)
    page.evaluate("globalThis.lfFailRoot = true")
    with page.expect_navigation():
        _publish(
            serve.page_dir,
            2,
            leaf_page("Restarted", EVERY_EDITABLE.replace("Inside.", "Revised.")),
            "Revise",
        )
    wait_until_ready(page)
    # The fallback stands over the page, editors and all, until the reload leaves, and
    # the reload carries the words. Where a frame painted the fallback first, the words
    # watch reported each field's words off the screen for that moment; what the old
    # document reported has arrived by the time the new one is ready.
    covered = [
        {"code": "words-left-screen", "words": words}
        for words in ("Paris", "Grace", "Notes for MondayTwo")
    ]
    reported = take_browser_errors(page)
    assert all(
        any(is_problem(problem, field) for field in covered) for problem in reported
    ), reported
    expect(page.locator("details p")).to_have_text("Revised.")
    expect(page.locator("#town")).to_have_value("Paris")
    expect(page.locator('[name="who"]')).to_have_value("")
    expect(panel_field(page)).to_have_js_property("value", TYPED_KEPT)


def reload_held_by_leaf(page, serve, document):
    """A reload Leaf asks for, as a server restarted under another Leaf causes, whose
    next document `document(route)` answers or holds, once the page has stashed in the
    tab what its field `#who` holds as it goes, for the next document to read back.
    Returns the routes held."""
    page.evaluate(
        """() => addEventListener('pagehide', () => sessionStorage.setItem(
          'lf-test-left', document.getElementById('who').value))"""
    )
    answer_as_another_runtime(page)
    documents = []

    def hold(route):
        if (
            route.request.is_navigation_request()
            and route.request.frame == page.main_frame
        ):
            documents.append(route)
            document(route)
        else:
            route.fallback()

    page.route("**/*", hold)
    append_carried_log_record(
        serve.page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Wake."},
    )
    holding(page, documents, 1, "the reload's document")
    return documents


def type_into_who(page, box, words):
    """Type `words` at the end of `#who`, by the mouse and keyboard alone, which work on
    a page whose next document is loading, as Playwright's locators and evaluations
    wait that out. A press past the words puts the caret after them on every platform,
    where End would not: on macOS, Firefox and WebKit scroll on End and leave the
    caret where focus put it."""
    page.mouse.click(box["x"] + box["width"] - 2, box["y"] + box["height"] / 2)
    page.keyboard.type(words)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_words_typed_while_a_reload_leaf_asked_for_loads_come_back(
    request, serve, engine
):
    """The page a reload Leaf asks for leaves still takes typing while the next document
    loads, and that document puts back what its field held as the page went, in either
    engine: nothing typed while it loads is lost."""
    page = open_page(
        request.getfixturevalue(engine),
        live_url(serve(leaf_page("Restarted", NAME_AND_TOWN))),
    )
    who = page.locator("#who")
    who.fill("Ada")
    page.evaluate("document.activeElement.blur()")
    box = who.bounding_box()
    documents = reload_held_by_leaf(page, serve, lambda route: None)
    type_into_who(page, box, " Lovelace")
    with page.expect_navigation(wait_until="commit"):
        documents.pop().continue_()
    page.unroute("**/*")
    wait_until_ready(page)
    page.unroute("**/api/**")
    page.unroute("**/registry.json")
    assert page.evaluate("sessionStorage.getItem('lf-test-left')") == "Ada Lovelace"
    expect(who).to_have_value("Ada Lovelace")


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_reload_leaf_asked_for_that_never_arrives_leaves_the_page_taking_typing(
    request, serve, engine
):
    """A reload Leaf asks for whose next document never comes, as one the user stops or
    one answered with nothing, leaves the page as it was: it takes typing, and the
    user's own reload after brings back what they typed."""
    page = open_page(
        request.getfixturevalue(engine),
        live_url(serve(leaf_page("Restarted", NAME_AND_TOWN))),
    )
    who = page.locator("#who")
    who.fill("Ada")
    page.evaluate("document.activeElement.blur()")
    box = who.bounding_box()
    reload_held_by_leaf(page, serve, lambda route: route.fulfill(status=204))
    page.unroute("**/*")
    page.unroute("**/api/**")
    page.unroute("**/registry.json")
    type_into_who(page, box, " Lovelace")
    expect(who).to_have_value("Ada Lovelace")
    page.reload()
    wait_until_ready(page)
    expect(who).to_have_value("Ada Lovelace")


def test_a_reload_leaf_asked_for_that_the_page_s_prompt_holds_leaves_it_taking_typing(
    browser, serve
):
    """A reload Leaf asks for that a leave prompt of the page's own holds back, written
    the old way by setting `returnValue` alone, leaves the page taking typing once the
    user answers Stay."""
    page = open_page(
        browser,
        live_url(
            serve(
                leaf_page(
                    "Restarted",
                    NAME_AND_TOWN
                    + "<script>addEventListener('beforeunload', (event) => {"
                    " event.returnValue = 'Leave?'; });</script>",
                )
            )
        ),
    )
    who = page.locator("#who")
    who.fill("Ada")
    page.evaluate("document.activeElement.blur()")
    page.on("dialog", lambda dialog: dialog.dismiss())
    with page.expect_event("dialog"):
        answer_as_another_runtime(page)
        append_carried_log_record(
            serve.page_dir,
            {"kind": "comment", "author": "user", "revision": 1, "text": "Wake."},
        )
    page.unroute("**/api/**")
    page.unroute("**/registry.json")
    type_into_who(page, who.bounding_box(), " Lovelace")
    expect(who).to_have_value("Ada Lovelace")


def check_interrupted_script(page, url):
    """Firefox can warn when a reload cancels the script the test is holding."""
    for problem in take_browser_errors(page):
        assert is_problem(
            problem, f"Loading failed for the <script> with source “{url}”"
        ), problem


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_shorter_correction_a_reload_carries_joins_the_page_draft(
    request, serve, engine
):
    """Words typed into a field the page can't name join the page's own draft on each
    reload, a shorter correction typed after the first reload included, though the
    draft already holds the longer words it starts with."""
    page = open_page(
        request.getfixturevalue(engine),
        live_url(serve(leaf_page("Restarted", EVERY_EDITABLE))),
    )
    name = page.locator('input[name="who"]')
    for words in ["Anna", "Ann"]:
        name.fill(words)
        page.evaluate("document.activeElement.blur()")
        page.reload()
        wait_until_ready(page)
    expect(panel_field(page)).to_have_js_property("value", "Name: Anna\n\nName: Ann")


def test_a_reload_after_a_form_reset_keeps_the_reset(browser, serve):
    """A box a reload put back ticked that the user then resets with the form's own
    Reset stays clear after the next reload: once the page has put back what its
    checkpoint carried, a departure carries what the page holds alone, on a page with
    no scripts of its own too."""
    page = open_page(
        browser,
        live_url(
            serve(
                leaf_page(
                    "Restarted",
                    '<h1>Form</h1><form><label>Ticked <input id="tick" type="checkbox">'
                    '</label> <button type="reset">Reset</button></form>',
                )
            )
        ),
    )
    tick = page.locator("#tick")
    tick.check()
    page.reload()
    wait_until_ready(page)
    expect(tick).to_be_checked()
    page.get_by_role("button", name="Reset", exact=True).click()
    expect(tick).not_to_be_checked()
    page.reload()
    wait_until_ready(page)
    expect(tick).not_to_be_checked()


def test_carried_words_reach_the_draft_though_the_arrival_fails(browser, serve):
    """Words a reload carries join the page's own draft though a later step of the
    arrival fails, as putting the caret back does here."""
    page = open_page(browser, live_url(serve(leaf_page("Restarted", EVERY_EDITABLE))))
    page.locator('[name="who"]').fill("Grace")
    page.locator("#town").click()
    page.keyboard.type("Paris")
    page.add_init_script(
        """HTMLInputElement.prototype.setSelectionRange = () => {
          throw new Error("caret refused");
        };"""
    )
    page.reload()
    wait_until_ready(page)
    [error] = reported_browser_errors(page, "caret refused")
    assert "Revision continuity failed" in error.values["text"], error
    expect(panel_field(page)).to_have_js_property("value", "Name: Grace")


def revise(page, serve, source):
    """Make `source` the page's newest revision, behind a page that hears nothing of it,
    as the server's next answer for the page has it."""
    (serve.page_dir / "index.html").write_text(source)
    origin = urlsplit(page.url)
    assert page.request.get(f"{origin.scheme}://{origin.netloc}/api/state").ok


def held_back(page, serve, source):
    """Make `source` the page's newest revision while the page hears nothing of it, so
    the user's next reload is the first to bring it. What the page being left asks is
    held until it goes, since a reload waiting on its answer leaves the page time to
    hear of the revision and install it."""
    origin = urlsplit(page.url)
    state = page.request.get(f"{origin.scheme}://{origin.netloc}/api/state").json()
    left = str(state["active"]["revision"])

    def hold(route):
        if route.request.headers.get("leaf-view-revision") != left:
            route.fallback()

    page.route("**/api/**", hold)
    revise(page, serve, source)


# A box in a disclosure whose words the next revision rewrites, one paragraph a link out
# of the page, which Leaf marks as it draws it, and lines a break and a list keep apart.
LINKED_NOTE = (
    '<h1>Note</h1><details id="more" open><summary>More</summary>'
    '<div id="note" contenteditable="true">'
    '<p><a href="https://example.com/">Original link</a></p><p>red<br>oaks</p>'
    "<ul><li>one</li><li>two</li></ul><p>on Monday</p></div></details>"
)


def rewrite_the_note(source):
    """The next revision of a page holding `LINKED_NOTE`, correcting its words."""
    return source.replace("Original link", "Revision two").replace("Monday", "Friday")


def edit_the_note(page):
    """Write words at the end of the note's last paragraph, then close its disclosure,
    which leaves the words drawn nowhere."""
    page.locator("#note > p").last.click()
    page.keyboard.press("End")
    page.keyboard.type(" with Bob")
    page.get_by_text("More").click()


# The note's words as they read when the user last wrote in it, which keep its lines
# apart.
NOTE_KEPT = "Original link\nred\noaks\none\ntwo\non Monday with Bob"


@pytest.mark.parametrize("edits", [False, True])
def test_a_reload_into_a_revision_that_rewrote_a_box_shows_the_author_s_words(
    browser, serve, edits
):
    """A reload into a revision that rewrote an editable box shows the box as the
    revision wrote it. A box the user left alone carries nothing, though Leaf's drawing
    marked its link; words they wrote in it join the page's own draft, line by line as
    they read, rather than undo the author's correction."""
    source = leaf_page("Restarted", LINKED_NOTE)
    page = open_page(browser, live_url(serve(source)))
    if edits:
        edit_the_note(page)
    held_back(page, serve, rewrite_the_note(source))
    page.reload()
    wait_until_ready(page)
    expect(page.locator("#note > p")).to_have_text(
        ["Revision two", "redoaks", "on Friday"]
    )
    expect(panel_field(page)).to_have_js_property("value", NOTE_KEPT if edits else "")


@pytest.mark.parametrize("edits", [False, True])
def test_a_live_revision_that_draws_a_box_anew_shows_the_author_s_words(
    browser, serve, edits
):
    """A live revision that draws an editable box anew, as inside a section it
    replaces, shows the box as the revision wrote it, as a reload into it does."""
    source = leaf_page("Restarted", f'<section id="part">{LINKED_NOTE}</section>')
    page = open_page(browser, live_url(serve(source)))
    if edits:
        edit_the_note(page)
    revised = rewrite_the_note(source).replace(
        '<section id="part">', '<article id="part">'
    )
    (serve.page_dir / "index.html").write_text(
        revised.replace("</section>", "</article>")
    )
    told(page)
    expect(page.locator("#note > p")).to_have_text(
        ["Revision two", "redoaks", "on Friday"]
    )
    expect(panel_field(page)).to_have_js_property("value", NOTE_KEPT if edits else "")


def test_a_revision_around_where_the_user_writes_keeps_their_words_and_caret(
    browser, serve
):
    """A live revision that changes the page around the box the user writes in applies
    while they write, and leaves their words and caret where they are and nothing in
    the page's own draft."""
    source = leaf_page(
        "Restarted",
        '<h1>Notes</h1><div id="notes" contenteditable="true"><p>Notes</p>'
        '<p>Two</p></div><p id="after">After.</p>',
    )
    page = open_page(browser, live_url(serve(source)))
    page.locator("#notes p").first.click()
    page.keyboard.press("End")
    page.keyboard.type(" for Monday")
    (serve.page_dir / "index.html").write_text(
        source.replace("After.", "After, revised.")
    )
    told(page)
    expect(page.locator("#after")).to_have_text("After, revised.")
    expect(page.locator("#notes p")).to_have_text(["Notes for Monday", "Two"])
    expect(page.locator("#notes")).to_be_focused()
    assert page.evaluate("getSelection().anchorOffset") == len("Notes for Monday")
    page.keyboard.type("!")
    expect(page.locator("#notes p").first).to_have_text("Notes for Monday!")
    expect(panel_field(page)).to_have_js_property("value", "")


def test_a_revision_that_would_rewrite_what_the_user_writes_waits_for_them(
    browser, serve
):
    """A live revision that would rewrite a paragraph of the box the user is writing in,
    one they wrote in before moving to the next, waits while they write, and once they
    leave the box, it shows the author's words and puts the box's in the page's own
    draft, once: a later revision adds nothing to it."""
    source = leaf_page(
        "Restarted",
        '<h1>Notes</h1><div id="notes" contenteditable="true"><p>Original</p>'
        '<p>Second</p></div><p id="after">After.</p>',
    )
    page = open_page(browser, live_url(serve(source)))
    for paragraph in page.locator("#notes p").all():
        paragraph.click()
        page.keyboard.press("End")
        page.keyboard.type(" plans")
    revised = source.replace("<p>Original</p>", "<p>Replacement</p>")
    (serve.page_dir / "index.html").write_text(revised)
    told(page)
    page.keyboard.type(" too")
    expect(page.locator("#notes p")).to_have_text(
        ["Original plans", "Second plans too"]
    )
    expect(panel_field(page)).to_have_js_property("value", "")
    page.evaluate("document.activeElement.blur()")
    expect(page.locator("#notes p").first).to_have_text("Replacement")
    kept = "Original plans\nSecond plans too"
    expect(panel_field(page)).to_have_js_property("value", kept)
    (serve.page_dir / "index.html").write_text(revised.replace("After.", "Later."))
    told(page)
    expect(page.locator("#after")).to_have_text("Later.")
    expect(panel_field(page)).to_have_js_property("value", kept)
    # The draft holds the box's paragraphs on lines of their own, where the words watch,
    # which reads the box's text run together, doesn't follow them.
    consume_browser_errors(
        page, {"code": "words-left-screen", "words": "Original plansSecond plans too"}
    )


def test_a_live_revision_that_replaces_a_field_only_a_name_names_keeps_its_words(
    browser, serve
):
    """A live revision that draws a field only its name names anew, inside a section it
    replaces, puts the words the user typed there in the page's own draft."""
    source = leaf_page(
        "Restarted",
        '<h1>Trip</h1><section id="part"><p><label>Plan <input name="plan" '
        'autocomplete="off"></label></p></section>',
    )
    page = open_page(browser, live_url(serve(source)))
    page.get_by_label("Plan").fill("Paris trip")
    page.evaluate("document.activeElement.blur()")
    (serve.page_dir / "index.html").write_text(
        source.replace('<section id="part">', '<article id="part">').replace(
            "</section>", "</article>"
        )
    )
    told(page)
    expect(page.get_by_label("Plan")).to_have_value("")
    expect(panel_field(page)).to_have_js_property("value", "Plan: Paris trip")
    # The draft holds the words after the field's label, where the words watch doesn't
    # follow them.
    consume_browser_errors(page, {"code": "words-left-screen", "words": "Paris trip"})


# A field the page names by its id, which the next revision takes away or makes a date
# input, which can't hold the words typed into it.
PLAN = '<p><label>Plan <input id="plan" autocomplete="off"></label></p>'
REVISIONS = {
    "takes the field away": lambda source: source.replace(PLAN, ""),
    "makes it a date input": lambda source: source.replace(
        'id="plan"', 'id="plan" type="date"'
    ),
    "makes it a checkbox": lambda source: source.replace(
        'id="plan"', 'id="plan" type="checkbox"'
    ),
    "hides it": lambda source: source.replace('id="plan"', 'id="plan" type="hidden"'),
}


@pytest.mark.parametrize("revision", REVISIONS)
@pytest.mark.parametrize("arrives", ["live", "by the user's reload"])
def test_words_in_a_field_with_an_id_a_revision_can_t_keep_join_the_draft(
    browser, serve, revision, arrives
):
    """Words typed into a field the page names by its id join the page's own draft
    where a revision, live or met by the user's reload, takes the field away or makes it
    one that takes no words: an id names where words go back, not a reason to lose them
    where that place goes."""
    source = leaf_page("Restarted", f'<h1>Trip</h1>{PLAN}<p id="after">After.</p>')
    page = open_page(browser, live_url(serve(source)))
    page.get_by_label("Plan").fill("Paris trip")
    page.evaluate("document.activeElement.blur()")
    revised = REVISIONS[revision](source)
    if arrives == "live":
        (serve.page_dir / "index.html").write_text(revised)
        told(page)
    else:
        held_back(page, serve, revised)
        page.reload()
        wait_until_ready(page)
    expect(panel_field(page)).to_have_js_property("value", "Plan: Paris trip")
    # Chromium says so as a date input refuses the words, and the words watch doesn't
    # follow words the draft holds after their field's label.
    errors = take_browser_errors(page)
    assert all(
        "does not conform to the required format" in (said(error) or "")
        or error.values.get("words") == "Paris trip"
        for error in errors
    ), errors


@pytest.mark.parametrize("arrives", ["live", "on a reload"])
@pytest.mark.parametrize("moved", [False, True], ids=["in place", "moved"])
def test_words_in_a_field_a_revision_makes_secret_stay_there(
    browser, serve, moved, arrives
):
    """A revision, live or met by the user's reload, that says a field takes a card number
    leaves what the user had typed there in that field, wherever it now stands, and none
    of it in Leaf's box or a file of the page's."""
    source = leaf_page("Restarted", f'<h1>Trip</h1>{PLAN}<p id="after">After.</p>')
    page = open_page(browser, live_url(serve(source)))
    page.get_by_label("Plan").fill("4000-0000")
    page.evaluate("document.activeElement.blur()")
    secret = PLAN.replace('autocomplete="off"', 'autocomplete="cc-number"')
    revised = source.replace(PLAN, f"<div>{secret}</div>" if moved else secret)
    if arrives == "live":
        revise(page, serve, revised)
    else:
        held_back(page, serve, revised)
        page.reload()
        wait_until_ready(page)
    expect(page.locator("[autocomplete=cc-number]")).to_have_value("4000-0000")
    expect(panel_field(page)).to_have_js_property("value", "")
    stored_drafts(page)
    for path in serve.page_dir.rglob("*"):
        assert not path.is_file() or b"4000-0000" not in path.read_bytes(), path


@pytest.mark.parametrize(
    "shown", ["before they type", "while they type", "before they press in it"]
)
def test_words_typed_into_a_field_that_held_a_password_go_nowhere(
    browser, serve, shown
):
    """Words typed into a field that has held a password stay out of what a reload
    carries, though a show-password control made it a text field before the user typed,
    and it still is one, or while they typed, or before they first pressed in it."""
    first = shown == "before they press in it"
    page = open_page(
        browser,
        live_url(
            serve(
                leaf_page(
                    "Restarted",
                    '<h1>Sign in</h1><p><label>Secret <input name="secret" '
                    f'type="password" autocomplete="off"{"" if first else " autofocus"}>'
                    "</label>"
                    '<button type="button" id="show">Show</button></p>'
                    "<script>0</script><script>"
                    "document.getElementById('show').onclick = () => {"
                    " const field = document.querySelector('[name=secret]');"
                    " field.type = field.type === 'password' ? 'text' : 'password'; };"
                    "</script>",
                )
            )
        ),
    )
    secret = page.get_by_label("Secret")
    if first:
        page.get_by_role("button", name="Show").click()
        secret.click()
        page.keyboard.type("hunter2")
    else:
        expect(secret).to_be_focused()
        if shown == "while they type":
            page.keyboard.type("hunter")
        page.get_by_role("button", name="Show").click()
        secret.press("End")
        page.keyboard.type("2")
    if shown == "while they type":
        page.get_by_role("button", name="Show").click()
    page.reload()
    wait_until_ready(page)
    expect(page.get_by_label("Secret")).to_have_value("")
    expect(panel_field(page)).to_have_js_property("value", "")


@pytest.mark.usefixtures("full_trace")
@pytest.mark.parametrize("leaves", ["reload", "revision"])
def test_a_card_or_one_time_code_typed_in_a_page_goes_nowhere(browser, serve, leaves):
    """What a user types in a page's own field for a card number, its security code or a
    one-time code goes when the field empties on a reload or leaves with a revision, as a
    password does: neither Leaf's box nor a file of the page's holds it, a full trace
    included. An ordinary field's words join the box."""
    kinds = ("cc-number", "section-pay CC-CSC", "one-time-code")
    fields = "".join(
        f'<label>Secret {n} <input autocomplete="{kind}"></label>'
        for n, kind in enumerate(kinds)
    )
    fields += (
        '<label>Secret 3 <textarea autocomplete="one-time-code"></textarea></label>'
    )
    source = leaf_page(
        "Pay", f'<h1>Pay</h1><p id="pay">{fields}<label>Note <input></label></p>'
    )
    page = open_page(browser, live_url(serve(source)))
    typed = [f"hunter-{n}" for n in range(4)]
    for n, words in enumerate(typed):
        page.get_by_label(f"Secret {n}").press_sequentially(words)
    page.get_by_label("Note").press_sequentially("Leave it here")
    page.get_by_role("heading", name="Pay").click()
    if leaves == "reload":
        page.reload()
        wait_until_ready(page)
        for n in range(len(typed)):
            expect(page.get_by_label(f"Secret {n}")).to_have_value("")
    else:
        revise(page, serve, leaf_page("Pay", "<h1>Pay</h1><p>Paid.</p>"))
        expect(page.get_by_label("Note")).to_have_count(0)
        take_browser_errors(page)
    expect(panel_field(page)).to_have_js_property("value", "Note: Leave it here")
    stored_drafts(page)
    held = "".join(
        path.read_bytes().decode(errors="replace")
        for path in serve.page_dir.rglob("*")
        if path.is_file()
    )
    assert "Leave it here" in held
    assert [words for words in typed if words in held] == []


@pytest.mark.parametrize("stops", ["input", "beforeinput and input"])
def test_words_a_page_handler_keeps_to_itself_still_reach_the_draft(
    browser, serve, stops
):
    """Words typed into a field whose page handlers stop the edit's events from going
    further, as an editor isolating its input does, are still the user's: their reload
    puts them in the page's own draft whole."""
    page = open_page(
        browser,
        live_url(
            serve(
                leaf_page(
                    "Restarted",
                    '<h1>Form</h1><p><label>Name <input name="who" autocomplete="off">'
                    "</label></p><script>0</script><script>"
                    f"for (const type of {stops.split(' and ')!r})"
                    " document.querySelector('[name=who]')"
                    ".addEventListener(type, (event) => event.stopPropagation());"
                    "</script>",
                )
            )
        ),
    )
    page.get_by_label("Name").click()
    page.keyboard.type("Abc")
    page.evaluate("document.activeElement.blur()")
    page.reload()
    wait_until_ready(page)
    expect(panel_field(page)).to_have_js_property("value", "Name: Abc")


def test_a_slider_the_user_moved_puts_nothing_in_the_draft(browser, serve):
    """A slider the user moved takes no words, so a reload puts nothing of it in the
    page's own draft."""
    page = open_page(
        browser,
        live_url(
            serve(
                leaf_page(
                    "Restarted",
                    '<h1>Form</h1><p><label>Count <input type="range" name="count" '
                    'min="0" max="100" value="50"></label></p>',
                )
            )
        ),
    )
    page.get_by_label("Count").focus()
    page.keyboard.press("ArrowRight")
    expect(page.get_by_label("Count")).to_have_value("51")
    page.reload()
    wait_until_ready(page)
    expect(panel_field(page)).to_have_js_property("value", "")


def test_words_in_a_field_inside_an_editable_box_are_its_own(browser, serve):
    """Words typed into a field that stands inside a box the page made editable are the
    field's: the user's reload puts them in the page's own draft."""
    page = open_page(
        browser,
        live_url(
            serve(
                leaf_page(
                    "Restarted",
                    '<h1>Form</h1><div contenteditable="true"><p>Notes</p>'
                    '<p><label>Name <input name="who" autocomplete="off"></label></p>'
                    "</div>",
                )
            )
        ),
    )
    page.get_by_label("Name").click()
    page.keyboard.type("Abc")
    page.evaluate("document.activeElement.blur()")
    page.reload()
    wait_until_ready(page)
    expect(panel_field(page)).to_have_js_property("value", "Name: Abc")


def test_a_revision_that_rewrites_a_script_edited_box_moves_its_words_once(
    browser, serve
):
    """A live revision that rewrites a box whose page script makes each edit itself, and
    leaves the caret on the paragraph rather than in its words, moves the box's words to
    the page's own draft, once. The revision draws only what it wrote, so the nodes the
    script added stand on in the box."""
    source = leaf_page(
        "Restarted",
        '<h1>Form</h1><div id="editor" contenteditable="true"><p>Draft</p></div>'
        '<p id="after">After.</p><script>0</script><script>'
        "const editor = document.getElementById('editor');"
        "editor.addEventListener('beforeinput', (event) => {"
        " event.preventDefault(); const p = editor.querySelector('p');"
        " p.append(event.data.toUpperCase());"
        " getSelection().collapse(p, p.childNodes.length); });"
        "</script>",
    )
    page = open_page(browser, live_url(serve(source)))
    page.locator("#editor p").click()
    page.keyboard.type("abc")
    expect(page.locator("#editor p")).to_have_text("DraftABC")
    page.evaluate("document.activeElement.blur()")
    revised = source.replace("<p>Draft</p>", "<p>New</p>")
    (serve.page_dir / "index.html").write_text(revised)
    told(page)
    expect(page.locator("#editor p")).to_contain_text("New")
    expect(panel_field(page)).to_have_js_property("value", "DraftABC")
    (serve.page_dir / "index.html").write_text(revised.replace("After.", "Later."))
    told(page)
    expect(page.locator("#after")).to_have_text("Later.")
    expect(panel_field(page)).to_have_js_property("value", "DraftABC")


def test_a_revision_that_would_take_away_the_field_the_user_types_in_waits(
    browser, serve
):
    """A live revision that would take away the field the user is typing in, one only a
    name names, waits while they type, and once they leave it takes the field away and
    puts their words in the page's own draft."""
    source = leaf_page(
        "Restarted",
        '<h1>Trip</h1><p><label>Plan <input name="plan" autocomplete="off"></label></p>'
        '<p id="after">After.</p>',
    )
    page = open_page(browser, live_url(serve(source)))
    page.get_by_label("Plan").click()
    page.keyboard.type("Paris")
    (serve.page_dir / "index.html").write_text(
        source.replace(
            '<p><label>Plan <input name="plan" autocomplete="off"></label></p>', ""
        )
    )
    told(page)
    page.keyboard.type(" trip")
    expect(page.get_by_label("Plan")).to_have_value("Paris trip")
    page.evaluate("document.activeElement.blur()")
    expect(page.get_by_label("Plan")).to_have_count(0)
    expect(panel_field(page)).to_have_js_property("value", "Plan: Paris trip")
    take_browser_errors(page)


def test_a_reload_into_a_revision_takes_its_defaults_where_the_body_is_named(
    browser, serve
):
    """A field the user left alone takes the next revision's default after a reload,
    on a page whose body has an id of its own."""
    content = (
        '<h1>Form</h1><p><label>Plan <input name="plan" value="Starter"></label></p>'
    )
    source = leaf_page("Restarted", content).replace("<body", '<body id="main-body"', 1)
    page = open_page(browser, live_url(serve(source)))
    held_back(page, serve, source.replace('value="Starter"', 'value="Team"'))
    page.reload()
    wait_until_ready(page)
    expect(page.get_by_label("Plan")).to_have_value("Team")


# A form whose script adds a field of the same name as one the author wrote, as a list
# of travellers grows, beside a box the page made editable and names nothing by.
TRAVELLERS = (
    '<h1>Trip</h1><form id="trip" autocomplete="off">'
    '<p><label>Original traveller <input name="traveller"></label></p>'
    '<button type="button" id="add">Add traveller</button></form>'
    '<div contenteditable="true"><p>Notes</p></div>'
    "<script>0</script><script>"
    "document.getElementById('add').onclick = () => {"
    " const more = document.createElement('p');"
    " more.innerHTML = '<label>Extra traveller <input name=\"traveller\"></label>';"
    " document.getElementById('add').before(more); };"
    "</script>"
)


def test_words_in_a_field_a_script_drew_or_a_nameless_box_join_the_page_draft(
    browser, serve
):
    """Words typed into a field a page's script added, or into a box nothing names,
    join the page's own draft after the user's reload, the field's after its label,
    rather than go into a field the author wrote."""
    page = open_page(browser, live_url(serve(leaf_page("Trip", TRAVELLERS))))
    page.get_by_role("button", name="Add traveller").click()
    page.get_by_label("Extra traveller").fill("Ada")
    page.locator("[contenteditable] p").click()
    page.keyboard.press("End")
    page.keyboard.type(" for Monday")
    page.evaluate("document.activeElement.blur()")
    page.reload()
    wait_until_ready(page)
    expect(page.get_by_label("Original traveller")).to_have_value("")
    expect(page.locator("[contenteditable] p")).to_have_text("Notes")
    expect(panel_field(page)).to_have_js_property(
        "value", "Extra traveller: Ada\n\nNotes for Monday"
    )


def test_words_a_page_s_script_puts_back_itself_join_no_draft(browser, serve):
    """A time typed into a field nothing names, which the page's own script keeps and
    puts back after the user's reload, stays in its field and out of the comment box."""
    page = open_page(
        browser,
        live_url(
            serve(
                leaf_page(
                    "Night jobs",
                    '<h1>Night jobs</h1><p><label>Start <input autocomplete="off">'
                    "</label></p><script>0</script><script>"
                    "const start = document.querySelector('label input');"
                    "start.value = sessionStorage.getItem('start') ?? '';"
                    "start.onchange = () => sessionStorage.setItem('start', start.value);"
                    "</script>",
                )
            )
        ),
    )
    start = page.get_by_label("Start")
    start.fill("01:10")
    start.press("Enter")
    page.reload()
    wait_until_ready(page)
    expect(start).to_have_value("01:10")
    expect(panel_field(page)).to_have_js_property("value", "")


# A field whose script writes each key the user types in capitals, as an input mask
# does, and a count a button steps.
SCRIPTED = (
    '<h1>Form</h1><form autocomplete="off">'
    '<p><label>Code <input id="code"></label></p>'
    '<p><label>Count <input id="count" value="10"></label>'
    '<button type="button" id="more">Add one</button></p></form>'
    "<script>0</script><script>"
    "const code = document.getElementById('code');"
    "code.addEventListener('beforeinput', (event) => {"
    " event.preventDefault(); code.value += event.data.toUpperCase(); });"
    "document.getElementById('more').onclick = () => {"
    " const count = document.getElementById('count');"
    " count.value = Number(count.value) + 1; };"
    "</script>"
)


def test_a_value_a_page_script_writes_as_the_user_acts_rides_their_reload(
    browser, serve
):
    """A value a page's script writes as the user acts, as a mask capitalizing what they
    type or a button stepping a count, comes back after their reload, though no
    keystroke of theirs wrote it: it differs from what the author wrote."""
    page = open_page(browser, live_url(serve(leaf_page("Restarted", SCRIPTED))))
    page.get_by_label("Code").click()
    page.keyboard.type("grace")
    expect(page.get_by_label("Code")).to_have_value("GRACE")
    page.get_by_role("button", name="Add one").click()
    expect(page.get_by_label("Count")).to_have_value("11")
    page.reload()
    wait_until_ready(page)
    expect(page.get_by_label("Code")).to_have_value("GRACE")
    expect(page.get_by_label("Count")).to_have_value("11")


# A field that names nothing, whose script writes each key the user types in capitals,
# as a mask does, and a box whose script makes each edit itself, as an editor does.
SCRIPT_EDITED = (
    '<h1>Form</h1><p><label>Code <input autocomplete="off"></label></p>'
    '<div id="editor" contenteditable="true"><p>Draft</p></div>'
    "<script>0</script><script>"
    "const code = document.querySelector('label input');"
    "code.addEventListener('beforeinput', (event) => {"
    " event.preventDefault(); code.value += event.data.toUpperCase(); });"
    "const editor = document.getElementById('editor');"
    "editor.addEventListener('beforeinput', (event) => {"
    " event.preventDefault(); editor.querySelector('p').append(event.data.toUpperCase()); });"
    "</script>"
)


def test_typing_a_page_script_makes_itself_reaches_the_draft(browser, serve):
    """Words the user types into a field or box whose page script cancels the browser's
    edit and makes its own, as a mask or an editor does, are theirs: after their reload
    they wait in the page's own draft."""
    page = open_page(browser, live_url(serve(leaf_page("Restarted", SCRIPT_EDITED))))
    page.get_by_label("Code").click()
    page.keyboard.type("grace")
    expect(page.get_by_label("Code")).to_have_value("GRACE")
    page.locator("#editor p").click()
    page.keyboard.type("grace")
    expect(page.locator("#editor p")).to_have_text("DraftGRACE")
    page.evaluate("document.activeElement.blur()")
    page.reload()
    wait_until_ready(page)
    expect(page.locator("#editor p")).to_have_text("Draft")
    expect(panel_field(page)).to_have_js_property("value", "Code: GRACE\n\nDraftGRACE")


# A page script that draws the field it finds anew, holding the words it held.
REDRAW = (
    "const old = document.getElementById('who'); const fresh = old.cloneNode();"
    " fresh.value = old.value; fresh.dataset.drawn = performance.now();"
    " old.replaceWith(fresh);"
)


def test_words_typed_while_a_startup_script_loads_outlast_what_the_reload_carried(
    browser, serve
):
    """Words the user types after a reload put back what they typed before it, while a
    page script that draws their field anew still loads, stay once the script has run:
    the reload's words are older than theirs."""
    url = live_url(
        serve(
            leaf_page(
                "Restarted",
                '<h1>Form</h1><p><label>Who <input id="who" autocomplete="off">'
                '</label></p><script src="page/redraw.js"></script>',
            ),
            page_files={"redraw.js": REDRAW},
        )
    )
    page = open_page(browser, url)
    who = page.get_by_label("Who")
    who.fill("Ada")
    page.evaluate("document.activeElement.blur()")
    with hold_routes(page, "**/redraw.js") as held:
        page.reload(wait_until="commit")
        holding(page, held, 1, "the page's script")
        expect(who).to_have_value("Ada")
        type_into_who(page, who.bounding_box(), " local")
    wait_until_ready(page)
    expect(who).to_have_value("Ada local")


@pytest.mark.parametrize("group", ["radios", "disclosures"])
def test_a_choice_made_while_a_startup_script_loads_outlasts_the_one_its_group_carried(
    browser, serve, group
):
    """A choice the user makes in an exclusive group, among radios of one name or
    disclosures of one name, after a reload put back the one they made before it and
    while a page script still loads, stays once the script has run: putting back the
    member the reload carried would undo theirs."""
    members = ("slow", "steady", "fast")
    markup = {
        "radios": '<form autocomplete="off">'
        + "".join(
            f'<label><input type="radio" name="pace" id="{member}"'
            f"{' checked' if member == 'steady' else ''}> {member}</label>"
            for member in members
        )
        + "</form>",
        "disclosures": "".join(
            f'<details name="pace" id="{member}"><summary>{member}</summary>'
            f"<p>At a {member} pace.</p></details>"
            for member in members
        ),
    }[group]
    url = live_url(
        serve(
            leaf_page(
                "Restarted",
                f'<h1>Form</h1>{markup}<script src="page/held.js"></script>',
            ),
            page_files={"held.js": ""},
        )
    )
    page = open_page(browser, url)

    def choose(member):
        if group == "radios":
            page.locator(f"#{member}").check()
        else:
            page.locator(f"#{member} > summary").click()

    def chosen(member):
        if group == "radios":
            expect(page.locator(f"#{member}")).to_be_checked()
        else:
            expect(page.locator(f"#{member}")).to_have_attribute("open", "")

    choose("slow")
    with hold_routes(page, "**/held.js") as held:
        page.reload(wait_until="commit")
        holding(page, held, 1, "the page's script")
        chosen("slow")
        choose("fast")
    wait_until_ready(page)
    chosen("fast")


def test_a_reload_returns_focus_to_a_control_its_place_alone_names(browser, serve):
    """Focus on a control that takes no typing, which nothing names, comes back after a
    reload by the control's place among those like it."""
    page = open_page(
        browser,
        live_url(
            serve(
                leaf_page(
                    "Restarted",
                    '<h1>Form</h1><p><button type="button">One</button>'
                    ' <button type="button">Two</button></p>',
                )
            )
        ),
    )
    page.get_by_role("button", name="Two").click()
    expect(page.get_by_role("button", name="Two")).to_be_focused()
    page.reload()
    wait_until_ready(page)
    expect(page.get_by_role("button", name="Two")).to_be_focused()


def test_a_reload_returns_focus_to_no_field_its_place_alone_names(browser, serve):
    """After a reload whose page script puts a field before the one the user was in, the
    user's next key goes into no field, since only its place among fields named theirs."""
    page = open_page(
        browser,
        live_url(
            serve(
                leaf_page(
                    "Restarted",
                    '<h1>Form</h1><form id="form" autocomplete="off">'
                    '<p><input name="first"></p><p><input name="second"></p></form>'
                    "<script>0</script><script>"
                    "if (performance.getEntriesByType('navigation')[0].type === 'reload')"
                    " document.getElementById('form').prepend("
                    "Object.assign(document.createElement('input'), {name: 'added'}));"
                    "</script>",
                )
            )
        ),
    )
    page.locator('[name="second"]').click()
    page.reload()
    wait_until_ready(page)
    page.keyboard.type("x")
    for name in ("added", "first", "second"):
        expect(page.locator(f'[name="{name}"]')).to_have_value("")


def test_recovery_reloads_where_the_tab_keeps_nothing_and_nothing_needs_keeping(
    browser, serve
):
    """A page whose entry module failed, in a tab whose storage the browser refuses,
    reloads onto the answering server where the user typed nothing for the reload to
    keep."""
    page = open_page(
        browser,
        live_url(serve(leaf_page("Restarted", NAME_AND_TOWN))),
        init_script="""
          Object.defineProperty(window, "sessionStorage", {
            configurable: true,
            get() { throw new DOMException("blocked", "SecurityError"); },
          });
        """,
    )
    recover_from_a_failed_entry(page, "starts", lambda: None)
    expect(page.locator("#who")).to_have_value("")


@pytest.mark.parametrize("arrives", ["back at its entry", "at another entry"])
def test_a_checkpoint_a_page_hid_before_leaf_started_comes_back_only_to_its_entry(
    browser, serve, arrives
):
    """What a reload Leaf asked for carried stays in its entry's checkpoint while the
    document it brought is hidden before Leaf starts, so it comes back to a document
    arriving at the same entry, as Back to a document the browser didn't keep, or a
    discarded tab's return, brings, and to no document at another entry of the
    page."""
    url = live_url(serve(leaf_page("Restarted", NAME_AND_TOWN)))
    page = open_page(browser, url)
    page.locator("#who").fill("Ada")
    page.evaluate("document.activeElement.blur()")
    module = []
    page.route("**/leaf.js", lambda route: module.append(route))
    answer_as_another_runtime(page)
    try:
        with page.expect_navigation(wait_until="commit"):
            append_carried_log_record(
                serve.page_dir,
                {"kind": "comment", "author": "user", "revision": 1, "text": "Wake."},
            )
        holding(page, module, 1, "the arriving document's entry module")
        # Firefox lays out a document it leaves while a stylesheet is still loading,
        # and warns that layout was forced before the page loaded.
        page.wait_for_function(
            """() => document.readyState !== "loading" && [
              ...document.querySelectorAll("link[rel=stylesheet]")].every((l) => l.sheet)"""
        )
        page.evaluate(SHOW_AS, "hidden")
        # The browser discards the tab: the document goes with no `pagehide`.
        page.evaluate(
            """() => addEventListener(
              "pagehide", (event) => event.stopImmediatePropagation(), {capture: true})"""
        )
        page.goto("about:blank")
    finally:
        page.unroute("**/leaf.js")
        for route in module:
            try:
                route.continue_()
            except Exception:
                pass
    page.unroute("**/api/**")
    page.unroute("**/registry.json")
    if arrives == "back at its entry":
        page.go_back()
        assert (
            page.evaluate("performance.getEntriesByType('navigation')[0].type")
            == "back_forward"
        )
    else:
        page.goto(url)
    wait_until_ready(page)
    expect(page.locator("#who")).to_have_value(
        "Ada" if arrives == "back at its entry" else ""
    )


def test_a_key_typed_while_a_page_handed_only_values_starts_ends_its_arrival(
    browser, serve
):
    """A reload from a document that never started, where the user acted, hands back no
    place. So a key the user presses while the page starts ends its arrival, as on a
    fresh load: the thread its address names, the page's first, doesn't open on arrival,
    and pressing `t` once the page is ready walks to that first thread rather than on
    from it to the next."""
    url = live_url(
        serve(
            leaf_page(
                "Restarted",
                '<h1>Form</h1><p id="first">The first finding.</p>'
                '<p><label>Name <input id="who" autocomplete="off"></label></p>'
                '<p id="second">The second finding.</p>',
            )
        )
    )
    for thread, section in [("one", "first"), ("two", "second")]:
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "comment",
                "author": "user",
                "revision": 1,
                "id": thread,
                "text": f"Why {section}?",
                "anchor": {"element": section},
            },
        )
    page = open_page(browser, url)
    documents = {"count": 0}
    probes, states, failed = [], [], []

    def navigated(request):
        if request.is_navigation_request() and request.frame == page.main_frame:
            documents["count"] += 1

    def lose(route):
        if documents["count"] == 1 and not failed:
            failed.append(route.request.url)
            route.abort("internetdisconnected")
        else:
            route.continue_()

    # Recovery's probe of the source waits while the user acts in the document that
    # never started, and the reloaded document's first reading waits while the user
    # presses a key.
    def probe(route):
        if documents["count"] == 1 and page_path(route.request.url) == "/registry.json":
            probes.append(route)
        else:
            route.continue_()

    def state(route):
        if documents["count"] == 2:
            states.append(route)
        else:
            route.continue_()

    page.on("request", navigated)
    page.route("**/runtime/base/rendering.js", lose)
    page.route("**/registry.json", probe)
    page.route("**/api/state*", state)
    page.goto(f"{url}&thread=one", wait_until="commit")
    holding(page, probes, 1, "startup recovery's probe")
    page.locator("#first").click()
    with page.expect_navigation(wait_until="commit"):
        probes.pop().continue_()
    holding(page, states, 1, "the reloaded document's first reading")
    # A key counts once the page shows: a key on a page still blank acts on nothing.
    expect(page.locator("#first")).to_be_visible()
    page.keyboard.press("t")
    page.unroute("**/api/state*")
    for route in states:
        route.continue_()
    wait_until_ready(page)
    page.unroute("**/runtime/base/rendering.js")
    page.unroute("**/registry.json")
    page.remove_listener("request", navigated)
    assert len(failed) == 1, failed
    take_browser_errors(page)
    thread_one = page.locator(
        f'{PANEL_THREAD}[data-lf-thread="one"], '
        '.lf-margin-preview .lf-page-thread[data-lf-thread="one"]'
    )
    expect(thread_one).to_have_count(0)
    page.keyboard.press("t")
    expect(thread_one).to_be_focused()


def test_a_page_that_starts_hidden_keeps_its_checkpoint(browser, serve):
    """A document a reload brings into a hidden tab, as Leaf's reload of a background
    tab does, leaves its entry's checkpoint as it came while it stays hidden, so a
    discard before Leaf has put back what it carries loses nothing."""
    page = open_page(browser, live_url(serve(leaf_page("Restarted", NAME_AND_TOWN))))
    page.locator("#who").fill("Ada")
    page.evaluate("document.activeElement.blur()")
    page.add_init_script(
        """Object.defineProperty(document, "visibilityState",
          {value: "hidden", configurable: true});"""
    )
    module = []
    page.route("**/leaf.js", lambda route: module.append(route))
    answer_as_another_runtime(page)
    try:
        with page.expect_navigation(wait_until="commit"):
            append_carried_log_record(
                serve.page_dir,
                {"kind": "comment", "author": "user", "revision": 1, "text": "Wake."},
            )
        holding(page, module, 1, "the arriving document's entry module")
        page.wait_for_function("document.readyState !== 'loading'")
        assert page.evaluate("document.visibilityState") == "hidden"
        stored = checkpoint.carried_values(page)
    finally:
        page.unroute("**/leaf.js")
        for route in module:
            route.continue_()
    page.unroute("**/api/**")
    page.unroute("**/registry.json")
    assert stored == {"who": "Ada"}


def test_a_page_hidden_before_leaf_starts_keeps_what_its_reload_carried(browser, serve):
    """A page hidden before Leaf has started, after the user clicked in its prose, keeps
    in its entry's checkpoint the values the reload Leaf asked for carried, which
    haven't reached the page yet, for a tab the browser discards while hidden, and puts
    them back once Leaf starts."""
    page = open_page(browser, live_url(serve(leaf_page("Restarted", NAME_AND_TOWN))))
    page.locator("#who").fill("Ada")
    page.locator("#town").fill("Paris")
    page.evaluate("document.activeElement.blur()")
    module = []
    page.route("**/leaf.js", lambda route: module.append(route))
    answer_as_another_runtime(page)
    try:
        with page.expect_navigation(wait_until="commit"):
            append_carried_log_record(
                serve.page_dir,
                {"kind": "comment", "author": "user", "revision": 1, "text": "Wake."},
            )
        holding(page, module, 1, "the arriving document's entry module")
        page.wait_for_function("document.readyState !== 'loading'")
        page.mouse.click(10, 10)
        page.evaluate(SHOW_AS, "hidden")
        hidden = checkpoint.carried_values(page)
        page.evaluate(SHOW_AS, "visible")
    finally:
        page.unroute("**/leaf.js")
        for route in module:
            route.continue_()
    wait_until_ready(page)
    page.unroute("**/api/**")
    page.unroute("**/registry.json")
    assert hidden == {"who": "Ada", "town": "Paris"}
    expect(page.locator("#who")).to_have_value("Ada")
    expect(page.locator("#town")).to_have_value("Paris")


def test_startup_recovery_s_reload_carries_on_the_values_a_reload_brought(
    browser, serve
):
    """Values a reload Leaf asks for carries come back after startup recovery reloads
    the document it brought, whose module failed on its way."""
    page = open_page(browser, live_url(serve(leaf_page("Restarted", NAME_AND_TOWN))))
    page.locator("#who").fill("Ada")
    page.locator("#town").fill("Paris")
    page.evaluate("document.activeElement.blur()")
    documents = {"count": 0}
    held, failed = [], []

    def navigated(request):
        if request.is_navigation_request() and request.frame == page.main_frame:
            documents["count"] += 1

    def lose(route):
        if documents["count"] == 1 and not failed:
            failed.append(route.request.url)
            route.abort("internetdisconnected")
        else:
            route.continue_()

    def another(route):
        response = route.fetch()
        route.fulfill(
            response=response,
            headers={**response.headers, "Leaf-Runtime": "0123456789abcdef"},
        )

    # The live document hears from a server restarted under another Leaf and reloads;
    # the document that brings loses a module on its way, and recovery's probe of the
    # source, the registry at the server's root, waits.
    def answer(route):
        if documents["count"] == 0:
            another(route)
        elif (
            documents["count"] == 1 and page_path(route.request.url) == "/registry.json"
        ):
            held.append(route)
        else:
            route.continue_()

    page.on("request", navigated)
    page.route("**/runtime/base/rendering.js", lose)
    page.route("**/api/**", answer)
    page.route("**/registry.json", answer)
    with page.expect_navigation(wait_until="commit"):
        append_carried_log_record(
            serve.page_dir,
            {"kind": "comment", "author": "user", "revision": 1, "text": "Wake."},
        )
    holding(page, held, 1, "startup recovery's probe")
    with page.expect_navigation(wait_until="commit"):
        held.pop().continue_()
    wait_until_ready(page)
    page.unroute("**/runtime/base/rendering.js")
    page.unroute("**/api/**")
    page.unroute("**/registry.json")
    page.remove_listener("request", navigated)
    assert len(failed) == 1, failed
    take_browser_errors(page)
    expect(page.locator("#town")).to_have_value("Paris")
    expect(page.locator("#who")).to_have_value("Ada")


def test_a_page_hidden_after_its_own_prompt_kept_it_hands_on_the_newer_value(
    browser, serve
):
    """A page whose own leave prompt kept it from a reload Leaf asked for, and which
    is then hidden, writes into its checkpoint the value the user typed after the
    earlier reload's values came back, not the one that reload carried."""
    page = open_page(browser, live_url(serve(leaf_page("Restarted", NAME_AND_TOWN))))
    page.locator("#who").fill("Ada")
    page.evaluate("document.activeElement.blur()")
    restart_under_another_runtime(page, serve)
    expect(page.locator("#who")).to_have_value("Ada")
    page.locator("#who").click()
    page.locator("#who").fill("Grace")
    page.evaluate("document.activeElement.blur()")
    page.on("dialog", lambda dialog: dialog.dismiss())
    page.evaluate(
        """() => addEventListener("beforeunload", (event) => {
          event.preventDefault();
          event.returnValue = "";
        })"""
    )
    with hold_routes(page):
        answer_as_another_runtime(page)
        with page.expect_event("dialog"):
            append_carried_log_record(
                serve.page_dir,
                {"kind": "comment", "author": "user", "revision": 1, "text": "Again."},
            )
    page.evaluate(SHOW_AS, "hidden")
    assert checkpoint.carried_values(page)["who"] == "Grace"


def scroll_away(page):
    """Scroll the page with the wheel, and wait until the document has heard it: an
    input of the user's, as the page counts them (dom/user-inputs.js). A document that
    has not painted yet may not hear a wheel at all."""
    page.evaluate(
        "addEventListener('wheel', () => { window.__lfWheeled = true; },"
        " {capture: true, once: true, passive: true})"
    )
    page.mouse.move(400, 300)
    page.mouse.wheel(0, 200)
    page.wait_for_function("window.__lfWheeled === true")


def reload_with_its_answers_held(page, serve, *, hold_script=False):
    """Hold the first answers to the document a runtime change brings. Wait for
    anchoring unless the test asks to hold the page's script before anchoring.
    Call release(again=True) to have the answers ask for a second reload. Otherwise
    run then() before allowing the server to answer normally."""
    documents = {"count": 0, "again": False, "released": False}
    held = []
    scripts = []

    def navigated(request):
        if request.is_navigation_request() and request.frame == page.main_frame:
            documents["count"] += 1

    def another(route):
        response = route.fetch()
        # The document that asked is gone once another of its answers has reloaded it.
        with suppress(PlaywrightError):
            route.fulfill(
                response=response,
                headers={**response.headers, "Leaf-Runtime": "0123456789abcdef"},
            )

    def answer(route):
        url = route.request.url
        asked = "/api/" in url or page_path(url) == "/registry.json"
        if documents["count"] == 0 or (
            documents["count"] == 1 and documents["again"] and asked
        ):
            another(route)
        elif documents["count"] == 1 and "/api/" in url and not documents["released"]:
            held.append(route)
        else:
            route.continue_()

    page.on("request", navigated)
    page.route("**/api/**", answer)
    page.route("**/registry.json", answer)
    if hold_script:
        page.route("**/held.js", scripts.append, times=1)
    with page.expect_navigation(wait_until="commit"):
        append_carried_log_record(
            serve.page_dir,
            {"kind": "comment", "author": "user", "revision": 1, "text": "Wake."},
        )
    holding(page, held, 1, "the arriving document's first answer")
    if hold_script:
        holding(page, scripts, 1, "the arriving document's page script")
        assert not startup_readiness.anchoring_is_ready(page)
    else:
        startup_readiness.anchoring_is_ready.wait(page)

    def answer_held(again):
        for route in held:
            try:
                another(route) if again else route.continue_()
            except Exception:
                pass

    def release(again, then=lambda: None):
        documents["again"] = again
        documents["released"] = True
        then()
        if again:
            with page.expect_navigation(wait_until="commit"):
                answer_held(True)
        else:
            answer_held(False)
        wait_until_ready(page)
        if scripts:
            scripts[0].continue_()
            check_interrupted_script(page, scripts[0].request.url)
        page.unroute("**/api/**")
        page.unroute("**/registry.json")
        page.remove_listener("request", navigated)

    return release


def writing_a_reply(browser, serve, form="", filled=None):
    """A page with `form` above a paragraph a thread is about, open at the user's reply
    to the thread in its card, which holds the words "Hold" and has focus. `filled`
    maps the fields of `form` to the values the user typed there first."""
    url = serve(
        leaf_page(
            "Restarted",
            f"<h1>Rehearsal</h1>{form}"
            '<p id="result">The backfill copied 310 million rows.</p>',
        )
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "id": "rows",
            "text": "Which rows?",
            "anchor": {"element": "result"},
        },
    )
    page = open_page(browser, live_url(url))
    for field, value in (filled or {}).items():
        page.locator(field).fill(value)
    page.locator('[data-lf-margin-for="result"] .lf-margin-marker').click()
    reply = page.locator(
        '.lf-margin-preview .lf-page-thread[data-lf-thread="rows"] '
        ".lf-thread-reply leaf-text"
    )
    write(reply, "Hold")
    return page, reply


def test_a_tab_reloads_into_the_runtime_its_restarted_server_runs(browser, serve):
    """A server restarted under another Leaf runs another runtime, whose state the
    tab's code may misread. The tab refuses that server's answer, asks its source, and
    reloads onto the document the server now serves (`runtime_selection.py`)."""
    page = open_page(
        browser, serve(leaf_page("Restarted", "<h1>Readable authored content</h1>"))
    )
    page.evaluate("() => { window.lfSameDocument = true; }")
    restart_under_another_runtime(page, serve)
    assert page.evaluate("() => window.lfSameDocument") is None


def make_again(serve, initialized_page, monkeypatch):
    """Put another page where `serve`'s stands, from its first revision and under another
    Leaf's runtime, at the address an open tab knows."""
    page_dir, port = serve.page_dir, serve.servers[-1].port
    serve.servers.pop().close()
    page_dir.rename(page_dir.with_name("aside"))
    initialized_page(page_dir, ())
    made_again = LONG_PAGE.replace("</main>", "<p>Made again.</p></main>")
    _publish(page_dir, 1, made_again, "made again")
    for module in (http_assets, http_security):
        monkeypatch.setattr(
            module,
            "serving_runtime",
            lambda: SimpleNamespace(identity="0123456789abcdef"),
        )
    serve.servers.append(
        hosting_model.TemporaryPageServer(page_dir, token=TOKEN, port=port).start()
    )


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_tab_reloads_into_a_page_made_again_in_its_place(
    request, serve, initialized_page, monkeypatch, engine
):
    """A page this Leaf can't read is made again at its own address, from its first
    revision (`refusals.PageUnreadable`). A tab left open on a later revision of the page
    that stood there reloads onto the new one by itself once the user leaves the box they
    are typing in, with the words they hadn't sent still in it, and a comment kept on a
    passage sends from its own box."""
    url = serve(LONG_PAGE)
    page_dir = serve.page_dir
    _publish(page_dir, 2, LONG_PAGE, "second")
    page = open_page(request.getfixturevalue(engine), live_url(url))
    typed = "Words not sent yet."
    write(page_comment(page), typed)
    assert stored_draft_text(page, "general") == typed
    passage = "On this passage, not sent either."
    page.locator("#p3").click(click_count=3)
    page.locator(".lf-response-control").click()
    write(page.locator(".lf-anchored-comment-box-draft leaf-text"), passage)

    with restarting(page):
        make_again(serve, initialized_page, monkeypatch)
        page.evaluate("document.activeElement.blur()")
        expect(page.get_by_text("Made again.")).to_be_attached()
    expect(page_comment(page)).to_have_js_property("value", typed)
    page.locator('[data-lf-margin-for="p3"] .lf-margin-marker').click()
    box = page.locator(".lf-anchored-comment-box-draft leaf-text")
    expect(box).to_have_js_property("value", passage)
    with sending(page, "the kept comment"):
        box.press("ControlOrMeta+Enter")
    sent = [e for e in events_model.read_events(page_dir) if e["kind"] == "comment"]
    assert [(e["text"], e["revision"]) for e in sent] == [(passage, 1)]


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_reply_whose_thread_is_gone_is_kept_as_a_draft(
    request, serve, initialized_page, monkeypatch, engine
):
    """A user still typing holds the reload, so Send goes from the page that stood here
    to the one made again, which never held the reply's thread. The reply is refused, and
    its box shows the words again. The reloaded tab says they weren't sent, and its
    address names the thread no longer. The reply stands under Drafts, whose press puts
    the words in the page's comment box, ready to send."""
    url = serve(LONG_PAGE)
    page_dir = serve.page_dir
    append_carried_log_record(
        page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "id": "old",
            "text": "Why?",
        }
        | {"anchor": {"element": "p3"}},
    )
    _publish(page_dir, 2, LONG_PAGE, "second")
    page = open_page(request.getfixturevalue(engine), live_url(url))
    page.locator('[data-lf-margin-for="p3"] .lf-margin-marker').click()
    box = page.locator(
        '.lf-page-thread[data-lf-thread="old"] .lf-thread-reply leaf-text'
    )
    words = "Because of the third count."
    write(box, words)

    def said():
        return [
            (event["kind"], event["revision"], event["text"])
            for event in events_model.read_events(page_dir)
            if event.get("author") == "user" and "text" in event
        ]

    with restarting(page):
        make_again(serve, initialized_page, monkeypatch)
        box.press("ControlOrMeta+Enter")
        expect(page.locator(".lf-page-thread .lf-compose-error")).to_contain_text(
            "Reply not saved — Thread gone"
        )
        expect(box).to_have_js_property("value", words)
        page.evaluate("document.activeElement.blur()")
        expect(page.get_by_text("Made again.")).to_be_attached()
    assert said() == []
    expect_panel_says(page, "Not sent. Kept as a draft")
    page.wait_for_url(lambda url: "thread=" not in url)

    with restarting(page):
        page.reload()
    page.locator(".lf-fp-leaf").click()
    draft = page.locator(".lf-fp-draft")
    expect(draft).to_contain_text(words)
    expect(draft).to_contain_text("Thread gone")
    draft.click()
    comment = page.locator('.lf-fp-field leaf-text[name="comment"]')
    expect(comment).to_have_js_property("value", words)
    with sending(page, "the words as a comment"):
        comment.press("ControlOrMeta+Enter")
    assert said() == [("comment", 1, words)]


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_half_typed_reply_whose_thread_is_gone_offers_its_words(
    request, serve, initialized_page, monkeypatch, engine
):
    """The user starts a thread, half types a reply under it, and reloads onto a page made
    again without it. The page says the draft is kept, and Resume writing puts its
    words in the page's comment box."""
    page = open_page(request.getfixturevalue(engine), live_url(serve(LONG_PAGE)))
    write(page_comment(page), "Which count?")
    with sending(page, "the comment"):
        page.keyboard.press("ControlOrMeta+Enter")
    write(panel_field(page), "Yes, the second")
    stored_drafts(page)
    with restarting(page):
        make_again(serve, initialized_page, monkeypatch)
        page.reload()
        expect(page.get_by_text("Made again.")).to_be_attached()
    expect_panel_says(page, "Draft kept")
    page.locator(".lf-fp-field").get_by_role("button", name="Resume writing").click()
    comment = page.locator('.lf-fp-field leaf-text[name="comment"]')
    expect(comment).to_be_focused()
    expect(comment).to_have_js_property("value", "Yes, the second")
    expect_panel_says(page, "Draft kept", says=False)


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_reload_returns_a_selection_beside_focus_on_a_control_of_the_page(
    request, serve, engine
):
    """A passage the user selected on the page comes back after a reload Leaf asks
    for, though focus stands on a checkbox of the page's own, which holds no caret: the
    entry's checkpoint puts focus back on the checkbox and the selection beside it."""
    url = serve(
        leaf_page(
            "Restarted",
            '<h1>Rehearsal</h1><p id="result">The backfill copied 310 million rows.</p>'
            '<p><label>Checked <input id="tick" type="checkbox"></label></p>',
        )
    )
    page = open_page(request.getfixturevalue(engine), live_url(url))
    page.evaluate(
        """() => {
          const words = document.querySelector('#result').firstChild;
          getSelection().setBaseAndExtent(words, 4, words, 12);
          document.querySelector('#tick').focus();
        }"""
    )
    expect(page.locator("#tick")).to_be_focused()
    assert page.evaluate("getSelection().toString()") == "backfill"
    restart_under_another_runtime(page, serve)
    expect(page.locator("#tick")).to_be_focused()
    page.wait_for_function("getSelection().toString() === 'backfill'")


@pytest.mark.parametrize("engine", ["browser", "firefox_browser"])
def test_a_reload_into_a_revision_without_the_focused_control_lands_at_the_reading(
    request, serve, engine
):
    """Focus on a checkbox of the page's own that the revision a reload brings no
    longer has comes back nowhere, so the reload lands the user at the reading place
    instead, and Tab goes on from what they read rather than from the page's top."""
    notes = "".join(f"<p>Rehearsal note {n}.</p>" for n in range(40))

    def revision(tick, mark):
        return leaf_page(
            "Restarted",
            f'<h1>Rehearsal</h1><p><a id="top" href="#top">Top</a></p>{notes}'
            f'<p id="near">The backfill copied 310 million rows.</p>{tick}'
            f'<p><a id="next" href="#next">Next</a></p>{notes}',
        ).replace(
            "</head>", f'<script type="module">window.mark = "{mark}";</script></head>'
        )

    page = open_page(
        request.getfixturevalue(engine),
        live_url(
            serve(
                revision(
                    '<p><label>Checked <input id="tick" type="checkbox"></label></p>',
                    "first",
                )
            )
        ),
    )
    tick = page.locator("#tick")
    tick.scroll_into_view_if_needed()
    tick.focus()
    expect(tick).to_be_focused()
    original_document = page.evaluate("performance.timeOrigin")
    (serve.page_dir / "index.html").write_text(revision("", "second"))
    told(page)
    page.wait_for_function(
        "(before) => performance.timeOrigin !== before", arg=original_document
    )
    wait_until_ready(page)
    expect(tick).to_have_count(0)
    page.keyboard.press("Tab")
    expect(page.locator("#next")).to_be_focused()


def test_words_typed_as_the_server_restarts_go_with_the_reload_unasked(browser, serve):
    """The restarted server refuses the old tab's draft writes, so the words typed as it
    restarts wait in the tab while the reload defers until focus leaves the anchored comment box.
    Once focus leaves, the reload carries the draft unasked, with no leave prompt in
    front of the user (records/drafts.js, `beforeunload`)."""
    page = open_page(browser, serve(leaf_page("Restarted", "<h1>Rehearsal</h1>")))
    # A user who meets the prompt for a reload they never asked for stays, and the
    # tab is left on the server it can no longer read.
    prompts = []
    page.on("dialog", lambda dialog: (prompts.append(dialog.type), dialog.dismiss()))
    field = page.locator(".lf-fp-field leaf-text")
    write(field, "Hello")
    original_document = page.evaluate("performance.timeOrigin")

    answer_as_another_runtime(page)
    with page.expect_response(lambda response: response.url.endswith("/api/draft")):
        page.keyboard.insert_text(" world")
    # While focused in the anchored comment box, the forced runtime reload stays deferred.
    assert page.evaluate("performance.timeOrigin") == original_document
    expect(field).to_be_focused()
    expect(field).to_have_js_property("value", "Hello world")

    with page.expect_navigation():
        page.keyboard.press("Escape")
    wait_until_ready(page)
    page.unroute("**/api/**")
    page.unroute("**/registry.json")

    assert prompts == []
    assert page.evaluate("performance.timeOrigin") != original_document
    expect(field).to_have_js_property("value", "Hello world")


@pytest.mark.parametrize("last_answer", ["heard", "lost"])
def test_words_typed_after_the_server_restarts_are_still_saved(
    browser, serve, last_answer
):
    """A server restarted under another Leaf goes on taking the user's words while the
    reload waits for them to leave the box, so a browser that dies there loses none, also
    where the old server took a save and stopped before it answered."""
    page = open_page(browser, serve(leaf_page("Restarted", "<h1>Rehearsal</h1>")))
    field = page.locator(".lf-fp-field leaf-text")
    write(field, "Hello")
    assert stored_draft_text(page, "general") == "Hello"
    typed = "Hello"
    if last_answer == "lost":
        held = []
        page.route("**/api/draft", held.append)
        typed += ","
        page.keyboard.insert_text(",")
        holding(page, held, 1, "the save the old server took")
        page.unroute("**/api/draft")
        answer_as_another_runtime(page)
        assert held[0].fetch().json()["written"]
        refuse(held[0])
    else:
        answer_as_another_runtime(page)
    for letter in " rehearsal":
        typed += letter
        page.keyboard.insert_text(letter)
        wait_for(
            lambda: drafts_on_server(page)["general"]["text"],
            lambda text, typed=typed: text == typed,
            failure=f"the server never held {typed!r}",
        )
    expect(field).to_be_focused()
    page.unroute("**/api/**")
    page.unroute("**/registry.json")


def test_a_page_s_own_prompt_the_user_stays_at_leaves_leaf_asking_before_they_leave(
    browser, serve
):
    """Leaf's reload asks nothing, but a page's own leave prompt can keep the document,
    as when the user stays there. The next departure is the user's, so Leaf asks before
    it drops words no save has landed (records/drafts.js, `beforeunload`)."""
    page = open_page(browser, serve(leaf_page("Restarted", "<h1>Rehearsal</h1>")))
    prompts = []
    page.on("dialog", lambda dialog: (prompts.append(dialog.type), dialog.dismiss()))
    page.evaluate(
        """() => {
          window.ownPrompt = (event) => { event.preventDefault(); event.returnValue = ""; };
          addEventListener("beforeunload", window.ownPrompt);
        }"""
    )
    field = page.locator(".lf-fp-field leaf-text")
    write(field, "Hello")
    answer_as_another_runtime(page)
    with page.expect_response(lambda response: response.url.endswith("/api/draft")):
        page.keyboard.insert_text(" world")
    with page.expect_event("dialog"):
        page.keyboard.press("Escape")
    page.evaluate('() => removeEventListener("beforeunload", window.ownPrompt)')
    # A reload of the user's own, which no Leaf code asks for. The words are stranded
    # once the page hears that their save has failed, which in Firefox can be after the
    # test does; until then the save carries them, and leaving asks nothing.
    page.route("**/api/draft", refuse)
    with page.expect_event("requestfailed"):
        write(field, "Hello world!")
    page.wait_for_function(
        "() => !dispatchEvent(new Event('beforeunload', {cancelable: true}))"
    )
    with page.expect_event("dialog"):
        page.evaluate("() => location.reload()")
    assert prompts == ["beforeunload", "beforeunload"]
    expect(field).to_have_js_property("value", "Hello world!")


def test_a_runtime_reload_defers_while_typing_in_an_authored_field_and_reloads_on_blur(
    browser, serve
):
    """A forced runtime reload defers while focus sits in an authored text input, lets
    the user keep typing uninterrupted, then reloads once focus leaves and restores the
    carried value and scroll position."""
    notes = "".join(f"<p>Paragraph {n}.</p>" for n in range(40))
    url = serve(
        leaf_page(
            "Deferred runtime reload",
            f'<h1>Deferred</h1>{notes}<p><label>Note <input id="note" autocomplete="off">'
            f'</label></p><p id="after">After.</p>{notes}',
        )
    )
    page = open_page(browser, live_url(url))
    note = page.locator("#note")
    note.scroll_into_view_if_needed()
    note.click()
    page.keyboard.type("draft ")
    expect(note).to_be_focused()
    scroll_before = page.evaluate("scrollY")
    original_document = page.evaluate("performance.timeOrigin")

    answer_as_another_runtime(page)
    with page.expect_response(lambda response: response.url.endswith("/registry.json")):
        append_carried_log_record(
            serve.page_dir,
            {"kind": "comment", "author": "user", "revision": 1, "text": "Wake."},
        )
    page.keyboard.type("kept")
    assert page.evaluate("performance.timeOrigin") == original_document
    expect(note).to_have_value("draft kept")

    with page.expect_navigation():
        page.locator("#after").click()
    wait_until_ready(page)
    page.unroute("**/api/**")
    page.unroute("**/registry.json")

    assert page.evaluate("performance.timeOrigin") != original_document
    expect(note).to_have_value("draft kept")
    assert page.evaluate("scrollY") == pytest.approx(scroll_before, abs=40)


def test_a_comment_sent_while_a_runtime_reload_is_deferred_reaches_the_log(
    browser, serve
):
    """The user typing holds a reload onto an updated Leaf back. Their Send goes to the
    log as any other does, and the page then reloads by itself, with the comment on it
    and its box empty."""
    url = serve(
        leaf_page(
            "Deferred submit",
            '<h1>Deferred submit</h1><p id="body">The rollout paused at step two.</p>',
        )
    )
    page = open_page(browser, live_url(url))
    field = page_comment(page)
    write(field, "Keep these words")
    expect(field).to_be_focused()
    original_document = page.evaluate("performance.timeOrigin")

    answer_as_another_runtime(page)
    with page.expect_response(lambda response: response.url.endswith("/registry.json")):
        append_carried_log_record(
            serve.page_dir,
            {"kind": "comment", "author": "user", "revision": 1, "text": "Wake."},
        )
    page.keyboard.type(" across reload")
    assert page.evaluate("performance.timeOrigin") == original_document
    expect(field).to_have_js_property("value", "Keep these words across reload")

    with page.expect_event("load"):
        page.keyboard.press("ControlOrMeta+Enter")
    wait_until_ready(page)
    page.unroute("**/api/**")
    page.unroute("**/registry.json")

    assert page.evaluate("performance.timeOrigin") != original_document
    expect(page_comment(page)).to_have_js_property("value", "")
    assert [
        event["text"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ] == ["Wake.", "Keep these words across reload"]


def test_picks_made_as_the_server_restarts_under_another_leaf_all_reach_the_log(
    browser, serve
):
    """A user goes on answering while Leaf updates. The first pick is still out, with the
    second behind it, when a state read finds the updated server, whose runtime the page
    owes a reload. Both picks reach the log before that reload drops the document
    holding them."""
    page = open_page(browser, live_url(serve(QUESTION_PAGE)))
    held = []
    page.route("**/api/event", held.append)
    page.locator("#br-cedar").click()
    page.locator("#tl-clamp").click()
    holding(page, held, 1, "the first pick")
    answer_as_another_runtime(page)
    with page.expect_response(lambda response: response.url.endswith("/registry.json")):
        append_carried_log_record(
            serve.page_dir,
            {"kind": "comment", "author": "user", "revision": 1, "text": "Wake."},
        )
    with page.expect_event("load"):
        held[0].continue_()
    wait_until_ready(page)
    page.unroute("**/api/**")
    page.unroute("**/registry.json")
    assert [
        event["detail"]["value"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "action"
    ] == [["br-cedar"], ["tl-clamp"]]


@pytest.mark.parametrize("view", ["threads", "on-list"])
def test_a_reload_into_another_runtime_keeps_the_panel_s_list_open(
    browser, serve, view
):
    """The panel's lists are where the user is too: Threads, with the user on the row
    they were on, and On Me come back open across the reload, as the entry's record
    has them (records/history.js)."""
    url = serve(
        leaf_page(
            "Restarted",
            '<h1>Rehearsal</h1><p id="result">The backfill copied 310 million rows.</p>',
        )
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "id": "rows",
            "text": "Which rows?",
            "anchor": {"element": "result"},
        },
    )
    page = open_page(browser, live_url(url))
    if view == "threads":
        open_threads(page)
        on = page.locator(f"{panel_view('threads')} .lf-fp-thread[data-lf-key]").first
        on.focus()
    else:
        on = open_on_me(page)
        on.focus()
    expect(on).to_be_focused()
    key = on.get_attribute("data-lf-key")

    restart_under_another_runtime(page, serve)

    expect(page.locator(".lf-floating-panel")).to_have_attribute("data-lf-open", view)
    focused = page.locator(f"{panel_view(view)} :focus, {panel_view(view)}:focus")
    expect(focused).to_have_count(1)
    assert focused.get_attribute("data-lf-key") == key


def test_a_root_module_failure_leaves_authored_document_readable(browser, serve):
    """CSS never turns a broken root module into a blank or blocking page."""
    page = browser.new_page(viewport={"width": 1200, "height": 900})
    page.route(
        "**/leaf.js",
        lambda route: route.fulfill(
            status=200,
            content_type="text/javascript",
            body="throw new Error('root module failed')",
        ),
    )
    page.goto(serve(SHORT_SUGGESTION), wait_until="load")
    consume_browser_errors(page, "root module failed")
    expect(page.locator("main")).to_be_visible()
    expect(page.locator("h1")).to_have_text("Short")
    assert (
        page.evaluate("() => getComputedStyle(document.body, '::after').content")
        == "none"
    )


# What Safari 18 lacks of what the runtime calls as it draws and takes input, and the
# form in which it is told a selection's shadow roots.
SAFARI_18 = """
delete window.navigation;
delete Document.prototype.caretPositionFromPoint;
for (const { prototype } of [CSSStyleDeclaration, window.CSSStyleProperties].filter(Boolean))
  for (const name of ["anchorName", "anchorScope", "positionAnchor", "positionArea"])
    delete prototype[name];
const composed = Selection.prototype.getComposedRanges;
Selection.prototype.getComposedRanges = function (...roots) {
  if (roots.some((root) => !(root instanceof ShadowRoot))) throw new TypeError("Type error");
  return composed.call(this, { shadowRoots: roots });
};
"""


def test_an_older_safari_answers_comments_and_hears_back(webkit_browser, serve):
    """Safari before 26.2 has neither `window.navigation` nor
    `document.caretPositionFromPoint`, and before 26 it takes a selection's shadow roots
    in another form (browser/browser-support.md). There a link that carries its key still
    opens the page, an answer and a comment are recorded, the agent's reply shows, a
    dialog opens and closes, and a reload keeps the answer."""
    page = webkit_browser.new_page(viewport={"width": 1200, "height": 900})
    page.add_init_script(SAFARI_18)
    page.goto(serve(QUESTION_PAGE), wait_until="load")
    wait_until_ready(page)
    assert (
        page.evaluate(
            "() => [window.navigation, document.caretPositionFromPoint,"
            " getComputedStyle(document.body).positionAnchor].map((had) => typeof had)"
        )
        == ["undefined"] * 3
    )

    heater = page.locator("#job-heater")
    with sending(page, "the answer"):
        heater.locator(".lf-pick").click()
    expect(heater).to_have_attribute("selected", "")
    with sending(page, "the comment"):
        write(page_comment(page), "Does the heater need a socket?")
        page.keyboard.press("Enter")
    [comment] = [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "agent": "Codex",
            "parent": comment["id"],
            "text": "It runs off the panel.",
        },
    )
    told(page)
    expect(page.get_by_text("It runs off the panel.").first).to_be_visible()

    page.reload(wait_until="load")
    wait_until_ready(page)
    expect(heater).to_have_attribute("selected", "")
    page.keyboard.press("?")
    expect(page.locator(".lf-command-reference")).to_be_visible()
    page.keyboard.press("Escape")
    expect(page.locator(".lf-command-reference")).to_be_hidden()


def test_a_browser_older_than_leaf_needs_is_told_what_would_start_it(browser, serve):
    """A browser with no `URL.parse`, as Safari before 18, gets the page to read and a
    notice naming the versions Leaf starts in, by a link that carries its key as by an
    ordinary address. Leaf doesn't boot there, so nothing asks for a reload, which
    couldn't help."""
    page = browser.new_page(viewport={"width": 390, "height": 844})
    page.add_init_script("delete URL.parse;")
    states = []
    page.on(
        "request",
        lambda request: "/api/state" in request.url and states.append(request.url),
    )
    keyed = serve(QUESTION_PAGE)
    for address in (keyed, keyed.split("?")[0]):
        page.goto(address, wait_until="load")
        notice = page.get_by_role("status")
        expect(notice).to_contain_text("This browser is too old for Leaf")
        expect(notice.get_by_role("button")).to_have_count(0)
        expect(page.locator("#mounts-p")).to_be_visible()
        # The boot asks for the page's state as the entry module runs.
        page.evaluate(
            "() => import(document.querySelector('script[type=module][data-lf-runtime]').src)"
            ".then(() => null)"
        )
        assert not states
        expect(page.locator(PANEL)).to_have_count(0)


def test_the_first_startup_fault_names_the_page(browser, serve):
    """The first fault before upgrade names the page, and later faults leave the
    name alone: the first is the earliest evidence, and a later one is often its
    consequence. A later incomplete fault still gives back the readable fallback."""
    page = browser.new_page(viewport={"width": 1200, "height": 900})
    page.route(
        "**/leaf.js",
        lambda route: route.fulfill(
            status=200,
            content_type="text/javascript",
            body="for (const word of ['first fault', 'first fault', 'later fault'])"
            " setTimeout(() => { throw new Error(word); });"
            " setTimeout(() => { window.dispatchEvent(new CustomEvent("
            "'lf-startup-failed', { detail: { reason: 'declared fault' } }));"
            " window.faulted = true; });",
        ),
    )
    page.goto(asked_again(serve(SHORT_SUGGESTION)), wait_until="load")
    page.wait_for_function("() => window.faulted")
    root = page.locator("html")
    expect(root).to_have_attribute("data-lf-startup-error", re.compile("first fault"))
    assert startup_readiness.startup_fault(page) == "first fault"
    expect(root).not_to_have_attribute("data-lf-interactive", "")
    reported_browser_errors(
        page, "Error: first fault", "Error: first fault", "Error: later fault"
    )


def test_a_boot_that_fails_after_it_waits_names_the_startup_fault(browser, serve):
    """The entry boots in an async function, which the bundler needs (leaf.js), and a
    failure after its first wait still reaches the window as an uncaught error, which
    names the page's startup fault. Its annotation renderer, the module the boot
    waits for, is refused here."""
    page = browser.new_page(viewport={"width": 1200, "height": 900})
    page.route(re.compile(r"annotation-overlay(/index)?\.js$"), refuse)
    page.goto(asked_again(serve(SHORT_SUGGESTION)), wait_until="load")
    root = page.locator("html")
    expect(root).to_have_attribute(
        "data-lf-startup-error", re.compile("dynamically imported module")
    )
    assert "annotation-overlay" in startup_readiness.startup_fault(page)
    consume_browser_errors(page, "dynamically imported module")


def test_what_an_inline_classic_script_throws_reaches_the_check(browser, serve):
    """An inline classic script throws, and rejects, at once. Delivery holds it inside
    `<template id="lf-source">` until the runtime mounts the page and listens
    (`revision_delivery.wrap_source_template`, `runHeadScripts`), so
    plain `page check`, which hears what the runtime reports, names each with its
    throw site as it would a module's."""
    url = serve(
        leaf_page("Early fault", '<p id="words">Words.</p>').replace(
            "</main>",
            "</main><script>function parseTimeFault() {"
            " throw new TypeError('thrown while parsing'); }"
            " Promise.reject(new RangeError('rejected while parsing'));"
            " parseTimeFault();</script>",
        )
    )
    reports = [
        finding.values["text"]
        for finding in run_page_code(browser.unwatched, url)
        if finding.code == "page-report"
    ]
    assert any(
        "TypeError: thrown while parsing" in text and "parseTimeFault" in text
        for text in reports
    ), reports
    assert any("RangeError: rejected while parsing" in text for text in reports), (
        reports
    )


def test_an_inline_classic_script_calling_document_write_leaves_the_page_intact(
    browser, serve
):
    """Inline classic scripts execute from a blob URL so `document.write()` stays a
    no-op instead of wiping the mounted Leaf document (`page-behavior.md`)."""
    url = serve(
        leaf_page("No write wipe", '<p id="words">Words.</p>').replace(
            "</main>",
            "</main><script>document.write('<p id=\"written\">wiped</p>');"
            " window.afterWrite = true;</script>",
        )
    )
    page = open_page(browser, url)
    assert page.evaluate("() => window.afterWrite") is True
    expect(page.locator("#words")).to_have_text("Words.")
    expect(page.locator("#written")).to_have_count(0)
    expect(page.locator(".lf-chrome").first).to_be_attached()
    # Each engine says it ignored the write: Chromium "Failed to execute 'write' on
    # 'Document': It isn't possible to write into a document from an
    # asynchronously-loaded external script", Firefox "A call to document.write()
    # from an asynchronously-loaded external script was ignored".
    consume_browser_errors(page, "asynchronously-loaded external script")


def test_a_page_the_suite_opens_has_read_the_log(browser, serve):
    """`open_page` promises a page that has finished becoming itself, and the log is half
    of what that means. The instrument is a refusal of the first `/api/state`. Replay then
    lands on the 2s retry, past the document's stamp, which is where a loaded Linux runner
    put it — so this press meets the same page those runs handed the test above, on any
    machine and in a second.

    Only a press can state it. A read lives through the interval, since `expect` re-decisions
    for five seconds and the retry lands in two; a keystroke into a page that has no
    versions yet is gone, and the picker never opens."""
    url = serve(LONG_PAGE)
    _publish(
        serve.page_dir,
        2,
        LONG_PAGE.replace("Paragraph 3.", "Paragraph three."),
        "reworded a paragraph",
    )
    context = browser.new_context(
        viewport={"width": 1200, "height": 900}, color_scheme="light"
    )
    polls = itertools.count()
    context.route(
        "**/api/state*",
        lambda route: refuse(route) if next(polls) == 0 else route.continue_(),
    )
    page = open_page(browser, url.replace("v1.html", "v2.html"), context=context)
    open_versions(page)
    expect(page.locator(panel_view("versions"))).to_be_visible()


def test_unavailable_inspection_probes_create_no_agent_work(browser, serve):
    """A failed `/probes/view.js` load when About opens creates no agent debt."""
    page = browser.new_page()
    page.route("**/probes/view.js", refuse)
    page.goto(serve(SUGGESTION_PAGE), wait_until="load")
    wait_until_ready(page)
    with page.expect_event(
        "requestfailed",
        predicate=lambda request: request.url.endswith("/probes/view.js"),
    ):
        panel_control(page, "inspection").click()
    dialog = page.get_by_role("dialog", name="About this page", exact=True)
    expect(dialog).to_be_visible()
    expect(dialog).to_contain_text("Layout probes unavailable")
    page.keyboard.press("Escape")
    expect(dialog).not_to_be_visible()
    with sending(page, "the suggestion decision"):
        page.locator(
            "[data-lf-margin-for='sug-refill'] [data-lf-margin-entry-key=accept]"
        ).click()
    expect(page.locator("#sug-refill")).to_have_attribute("data-lf-state", "accept")
    assert not [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "error"
    ]
    assert not page.lf_errors


def test_a_firefox_departure_reports_none_of_the_loads_it_aborts(
    firefox_browser, serve
):
    """Firefox aborts a document's loads as a navigation lets it go, and keeps the
    document running until the destination answers (prepaint.js, the document's
    lifetime). A widget module that fails that way is the departure's, not a startup
    fault the page reports or posts to the log."""
    page = firefox_browser.new_page()
    # Neither request is answered: the module stays in flight, and the departing
    # document stays shown and running while its destination is awaited.
    for held in ("**/widgets/lf-options.js", "**/elsewhere"):
        page.route(held, lambda route: None)
    with page.expect_request("**/widgets/lf-options.js"):
        page.goto(
            serve(
                leaf_page(
                    "Departing",
                    '<lf-group id="ship-q" label="When?">'
                    '<lf-options id="ship"><lf-option id="now">Now</lf-option>'
                    '<lf-option id="later">Later</lf-option></lf-options></lf-group>',
                )
            ),
            wait_until="commit",
        )
    with page.expect_event(
        "requestfailed",
        predicate=lambda request: request.url.endswith("/widgets/lf-options.js"),
    ):
        page.evaluate("location.href = 'elsewhere'")
    # The import's rejection settles startup within the task that delivers it.
    page.evaluate("() => new Promise(done => setTimeout(() => setTimeout(done)))")
    assert page.evaluate("document.documentElement.dataset.lfStartupError") is None
    assert not page.lf_errors
    assert not [
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "error"
    ]
