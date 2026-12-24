"""How the live page adopts, stamps, reloads or refuses an arriving version, and which
URL follows which version."""

import re
from urllib.parse import urlsplit

import pytest
from click.testing import CliRunner
from in_page import focus
from playwright.sync_api import expect
from render_cases_interaction import (
    LIVE_READING,
    LIVE_V1,
    LIVE_V2,
    LIVE_V3,
    executable_revision,
    live_url,
    panel_comment,
)
from render_harness import (
    PANEL,
    ROW_STANDS,
    TOKEN,
    compare_with,
    expect_panel_says,
    hold_routes,
    holding,
    is_problem,
    latest_press,
    leaf_page,
    nudge,
    open_page,
    open_threads,
    page_comment,
    panel_control,
    panel_field,
    panel_menu,
    panel_view,
    refuse,
    select_words,
    sending,
    stamp_page,
    take_browser_errors,
    told,
    wait_for_revision,
    watched,
    write,
)

from browser.threads import open_panel_thread
from leaf.base import server as server_model
from leaf.commands import cli as cli_model
from leaf.log import event_log as events_model
from leaf.source import render_probes as render_probes_model
from leaf.source.render_probes import wait_until_ready
from leaf_dev.browser import PANEL_THREAD, ticked

pytestmark = pytest.mark.shifts_unsurveyed


def test_the_live_page_adopts_a_revision_and_stamps_it_without_replacing_main(
    browser, serve
):
    """A valid save advances the live surface; stamping only changes its label.

    Nothing here is executable, so the user keeps this document: the next file is
    fetched while they read, then its authored markup is patched onto the page they
    are reading. The URL, runtime identity, open chrome, `main` itself, and the
    passage's viewport coordinate therefore survive. Five paragraphs arrive above that
    passage so a raw scroll offset cannot satisfy the position assertion.
    """
    first = LIVE_V1.replace("<body>", '<body tabindex="0">')
    version_url = serve(first)
    page = open_page(browser, live_url(version_url))
    assert "/versions/" not in page.url, f"the live address redirected to {page.url}"

    page.locator("#live-reading").scroll_into_view_if_needed()
    page.evaluate(
        """() => { document.scrollingElement.scrollBy({
          top: document.getElementById('live-reading').getBoundingClientRect().top - 140,
          behavior: 'instant'
        }); window.__leafDocument = 'the same runtime';
          window.__leafMain = document.querySelector('main'); }"""
    )
    original_document = page.evaluate("performance.timeOrigin")
    before = page.locator("#live-reading").evaluate(
        "el => el.getBoundingClientRect().top"
    )
    open_threads(page)

    (serve.page_dir / "index.html").write_text(LIVE_V2)
    told(page)
    expect(page).to_have_title("Live second")

    assert page.evaluate("performance.timeOrigin") == original_document, (
        "the revision replaced the browser document rather than its authored page"
    )
    assert page.evaluate("window.__leafDocument") == "the same runtime", (
        "the revision replaced the browser document rather than its authored page"
    )
    assert page.evaluate("window.__leafMain === document.querySelector('main')"), (
        "the revision replaced the authored main rather than patching it"
    )
    assert "/versions/" not in page.url, (
        f"the update changed the live address to {page.url}"
    )
    expect(page.locator(PANEL)).to_have_attribute("data-lf-open", "threads")
    after = page.locator("#live-reading").evaluate(
        "el => el.getBoundingClientRect().top"
    )
    assert abs(after - before) <= 4, (
        f"the passage moved from {before}px to {after}px in the viewport"
    )
    expect(panel_control(page, "versions").locator(".lf-fp-value")).to_have_text(
        "Draft"
    )
    versions = panel_menu(page, "versions")
    expect(versions.locator(".lf-fp-version[data-lf-current]")).to_contain_text(
        "Current · Draft after v1"
    )
    page.keyboard.press("Escape")
    assert page.locator('meta[name="description"]').get_attribute("content") == "second"
    assert page.locator("html").get_attribute("lang") == "fr"
    assert page.locator("html").get_attribute("data-live-root") == "second"
    expect(page.locator("html")).to_have_attribute("data-lf-live", "")
    expect(page.locator("html")).to_have_attribute("data-lf-interactive", "")
    expect(page.locator("body")).to_have_class(re.compile(r"\blive-second\b"))
    assert page.locator("body").get_attribute("data-live-body") == "second"
    assert (
        page.locator("body").evaluate(
            "el => el.style.getPropertyValue('--live-body').trim()"
        )
        == "2"
    ), "the new version's authored root attributes did not activate"
    assert (
        page.locator("#live-reading").evaluate(
            "el => getComputedStyle(el).getPropertyValue('--live-cut').trim()"
        )
        == "2"
    ), "the new version's page-local style did not activate"

    # The revision owns authored body attributes, and the runtime's let-go still takes
    # the user off an element after the replacement.
    page.locator("#live-reading").evaluate(
        "el => { el.tabIndex = -1; el.focus({preventScroll: true}); }"
    )
    focus.release_focus(page)
    assert page.evaluate("document.activeElement === document.body")

    page.evaluate("window.__leafMain = document.querySelector('main')")
    stamped = CliRunner().invoke(
        cli_model.cli,
        ["page", "stamp", str(serve.page_dir), "--text", "new findings"],
    )
    assert stamped.exit_code == 0, stamped.output
    told(page)
    expect(panel_control(page, "versions").locator(".lf-fp-value")).to_have_text("v2")
    page.keyboard.press("Escape")
    assert page.evaluate("window.__leafMain === document.querySelector('main')"), (
        "stamping the displayed revision replaced its main"
    )

    write(page_comment(page), "This comment belongs to the live draft.")
    with sending(page, "the comment on the live draft"):
        page.keyboard.press("ControlOrMeta+Enter")
    assert events_model.read_events(serve.page_dir)[-1]["revision"] == 2


def test_a_stamped_live_draft_and_its_unstamped_view_keep_distinct_menu_rows(
    browser, serve
):
    """A newer held draft leaves two destinations on the prior revision."""
    version_url = serve(LIVE_V1)
    page = open_page(browser, live_url(version_url))

    (serve.page_dir / "index.html").write_text(LIVE_V2)
    told(page)
    stamped = CliRunner().invoke(
        cli_model.cli,
        ["page", "stamp", str(serve.page_dir), "--text", "second"],
    )
    assert stamped.exit_code == 0, stamped.output
    told(page)

    # The hold has to outlast every press this test makes through it, and it takes both
    # of the following to get there. An anchored comment box the user opened is one of the gestures
    # a revision install defers to and does not end when focus moves; words in a box the
    # user merely has focus in do, and the draft store rather than a hold is what
    # carries those across the install (`browser/runtime/records/carry.js`). The
    # anchored comment box holds only a revision that rewrites the passage it is on, so the third
    # revision rewrites it.
    page.locator("#live-reading").click(click_count=3)
    page.locator(".lf-response-control").click()
    write(
        page.locator(".lf-anchored-comment-box-draft leaf-text"),
        "Keep reading this revision.",
    )
    (serve.page_dir / "index.html").write_text(
        LIVE_V3.replace(
            LIVE_READING, LIVE_READING.replace("halfway", "most of the way")
        )
    )
    told(page)
    # The fourth row is the one the third revision brings, so wait on the news that
    # revision lights rather than on the title, which already said this before the write
    # and so states no ordering at all.
    expect(page).to_have_title("Live second")

    # Versions is reached by its launcher shortcut (`g V`), after moving focus off the
    # anchored comment box's text box so `g` is not typed into the draft. A mouse press outside the
    # anchored comment box or opening a non-launcher panel view such as Threads stands the anchored comment box
    # down (`standDown`), ending the revision hold on the next heartbeat. `g V` opens
    # Versions (`launcher: true`) directly and leaves the anchored comment box open.
    page.locator(".lf-fp-leaf").focus()
    page.keyboard.press("g")
    page.keyboard.press("Shift+V")
    expect(page.locator(PANEL)).to_have_attribute("data-lf-open", "versions")
    expect(page.locator(".lf-anchored-comment-box-draft")).to_be_visible()
    rows = page.locator(panel_view("versions")).locator(".lf-fp-version")
    # The third revision's row is what the hold leaves the page short of.
    expect(rows).to_have_count(4)
    latest = rows.filter(has_text="Current · Draft after v2").locator(".lf-fp-item")
    stamped_row = rows.filter(has_text=re.compile(r"^\s*v2\b")).locator(".lf-fp-item")
    draft_row = rows.filter(has_text="This view · v2").locator(".lf-fp-item")
    expect(stamped_row).to_have_count(1)
    expect(draft_row).to_have_count(1)

    latest.press("Enter")
    expect(page).to_have_title("Live third")
    panel_menu(page, "versions")
    expect(rows).to_have_count(3)
    # The stamped version keeps its row, and the view of its revision the page has
    # left has none.
    expect(stamped_row).to_have_count(1)
    expect(draft_row).to_have_count(0)
    stamped_row.click()
    page.wait_for_url(re.compile(r"/versions/v2\.html\?pin=$"))


def test_a_page_beneath_a_prefix_opens_its_revisions_and_versions_there(browser, serve):
    """A proxy on this machine serves the page below `/triage`. The page's newest
    revision, a comparison and an earlier version each come from below it too, as the
    rest of the host is another site."""
    serve(LIVE_V1)
    origin = serve.servers[-1].origin
    page = browser.new_context().new_page()
    watched(page)
    asked = []

    def proxy(route):
        asked.append(urlsplit(route.request.url).path)
        upstream = {
            "url": route.request.url.replace(f"{origin}/triage/", f"{origin}/", 1),
            "headers": {**route.request.headers, "X-Forwarded-Prefix": "/triage"},
        }
        # Firefox gives a document the address its request continued to.
        if route.request.is_navigation_request():
            route.fulfill(response=route.fetch(**upstream))
        else:
            route.continue_(**upstream)

    page.route(f"{origin}/**", refuse)
    page.route(f"{origin}/triage/**", proxy)
    own = server_model.page_root(serve.page_dir, TOKEN)
    page.goto(f"{origin}/triage{own}/?t={TOKEN}")
    wait_until_ready(page)
    stamp_page(serve.page_dir, LIVE_V2, "second")
    wait_for_revision(page, 2)
    expect(page).to_have_title("Live second")
    assert any(path.startswith(f"/triage{own}/revisions/r2-") for path in asked)

    compare_with(page, 1)
    expect(page.locator("main [data-lf-ins-block]")).not_to_have_count(0)
    assert f"/triage{own}/versions/v1.html" in asked

    panel_menu(page, "versions").locator(
        ".lf-fp-version:not([data-lf-current]) > .lf-fp-item"
    ).click()
    page.wait_for_url(re.compile(rf"/triage{own}/versions/v1\.html\?pin=$"))
    wait_until_ready(page)
    expect(page).to_have_title("Live first")


def test_a_live_revision_with_new_authored_code_reloads_the_document(browser, serve):
    """A new constructor and its listeners run once, with fresh local state. The
    browser here has no view transition API, since fresh-document activation does not
    depend on same-document animation; the other fresh-document journeys keep it."""
    module = """<script type="module">
customElements.define('page-counter', class extends HTMLElement {
  connectedCallback() {
    let count = 0;
    const button = document.createElement('button');
    const label = () => { button.textContent = `Count ${count}`; };
    button.addEventListener('click', () => { count += 1; label(); });
    label();
    this.append(button);
  }
});
document.querySelector('#counter').append(document.createElement('page-counter'));
</script>"""
    first = LIVE_V1.replace("</head>", module + "</head>").replace(
        "</main>", '<div id="counter"></div></main>'
    )
    second = LIVE_V2.replace(
        "</head>", module.replace("count += 1", "count += 10") + "</head>"
    ).replace("</main>", '<div id="counter"></div></main>')
    page = open_page(browser, live_url(serve(first)))
    page.get_by_role("button", name="Count 0", exact=True).click()
    expect(page.get_by_role("button", name="Count 1", exact=True)).to_be_visible()
    original_document = page.evaluate("performance.timeOrigin")
    page.evaluate("document.startViewTransition = undefined")

    (serve.page_dir / "index.html").write_text(second)
    told(page)

    expect(page).to_have_title("Live second")
    page.get_by_role("button", name="Count 0", exact=True).click()
    expect(page.get_by_role("button", name="Count 10", exact=True)).to_be_visible()
    assert page.evaluate("performance.timeOrigin") != original_document
    assert "/versions/" not in page.url
    assert "_leaf-revision" not in page.url


@pytest.mark.parametrize("engine", ["browser", "firefox_browser", "webkit_browser"])
def test_a_reloading_revision_keeps_the_old_page_until_leaf_runs(
    request, serve, engine
):
    """A version that needs a new document draws nothing until Leaf's code runs, so the
    window shows the page the user was reading rather than an empty one. A first visit
    draws at once. Firefox and WebKit stop waiting for the code after five seconds,
    so a frame that late is theirs."""
    context = request.getfixturevalue(engine).new_context()
    context.add_init_script(
        """requestAnimationFrame(() => {
          window.leafRanFirst = Boolean(customElements.get("leaf-text"));
          window.engineGaveUp = performance.now() > 4500;
        });"""
    )
    url = live_url(serve(executable_revision(LIVE_V1, "one")))
    page = open_page(context.browser, url, context=context)

    with hold_routes(context, "**/leaf.js") as held:
        (serve.page_dir / "index.html").write_text(executable_revision(LIVE_V2, "two"))
        holding(page, held, 1, "the reload's runtime entry")
        visit = context.new_page()
        watched(visit)
        visit.goto(url, wait_until="commit")
        visit.wait_for_function("window.leafRanFirst === false")
    wait_until_ready(visit)
    wait_until_ready(page)
    expect(page).to_have_title("Live second")
    assert page.evaluate("window.leafRanFirst || window.engineGaveUp")


def test_an_executable_revision_reload_defers_while_typing_and_reloads_on_blur(
    browser, serve
):
    """A forced fresh-document reload for changed executable identity defers while
    focus is inside an anchored comment box or authored text input, lets the user finish typing,
    and reloads once focus leaves — restoring draft, form value, and focus by id. A press
    that takes focus out of the field does what it says before the reload."""
    form = (
        '<p><label>Note <input id="note" autocomplete="off"></label> '
        '<label><input id="done" type="checkbox"> Done</label></p>'
    )
    first = executable_revision(LIVE_V1.replace("</main>", f"{form}</main>"), "one")
    second = executable_revision(LIVE_V2.replace("</main>", f"{form}</main>"), "two")
    third = executable_revision(LIVE_V3.replace("</main>", f"{form}</main>"), "three")
    page = open_page(browser, live_url(serve(first)))
    general = page_comment(page)
    expect(general).to_be_focused()
    first_document = page.evaluate("performance.timeOrigin")

    (serve.page_dir / "index.html").write_text(second)
    told(page)
    # Focused in the anchored comment box (even while empty): hard reload stays deferred.
    assert page.evaluate("performance.timeOrigin") == first_document
    expect(page).to_have_title("Live first")
    page.keyboard.type("Keep these words")
    expect(general).to_have_js_property("value", "Keep these words")

    # The reload renames the entry first, a navigation of its own; the new document's
    # load is what ends the reload.
    with page.expect_event("load"):
        page.keyboard.press("Escape")
    wait_until_ready(page)
    assert page.evaluate("performance.timeOrigin") != first_document
    expect(page).to_have_title("Live second")
    expect(general).to_have_js_property("value", "Keep these words")

    # Focused in an authored text input: hard reload defers until focus leaves to #done.
    note = page.locator("#note")
    note.click()
    page.keyboard.type("Author ")
    second_document = page.evaluate("performance.timeOrigin")
    (serve.page_dir / "index.html").write_text(third)
    told(page)
    assert page.evaluate("performance.timeOrigin") == second_document
    expect(page).to_have_title("Live second")
    page.keyboard.type("note")
    expect(note).to_have_value("Author note")

    done = page.locator("#done")
    done.hover()
    page.mouse.down()
    expect(done).to_be_focused()
    nudge(serve.page_dir)
    told(page)
    assert page.evaluate("performance.timeOrigin") == second_document
    with page.expect_event("load"):
        page.mouse.up()
    wait_until_ready(page)
    assert page.evaluate("performance.timeOrigin") != second_document
    expect(page).to_have_title("Live third")
    expect(note).to_have_value("Author note")
    expect(done).to_be_checked()
    expect(done).to_be_focused()
    expect(general).to_have_js_property("value", "Keep these words")


@pytest.mark.parametrize(
    "engine, where",
    [
        ("browser", "page"),
        ("webkit_browser", "page"),
        ("browser", "reply"),
        ("browser", "passage"),
    ],
)
def test_a_version_ready_while_the_user_writes_in_the_panel_waits_beside_its_open_latest(
    request, serve, engine, where
):
    """The user is writing in the panel's own box, a page comment, a thread's reply or,
    where the page draws its own annotations, a comment on a passage, as
    versions whose script changed arrive, which wait for them. The panel says one is ready
    on a line over the words, or on an open thread's head line, which moves nothing they
    are writing or reading and stays as further versions arrive, and a press on its Open
    latest draws the newest, its script running, with the words and the caret in the
    box."""

    def version(source, mark):
        if where == "passage":
            source = source.replace("<body", '<body data-annotations="page"', 1)
        return executable_revision(source, mark)

    url = live_url(serve(version(LIVE_V1, "one")))
    root = panel_comment(serve.page_dir, "Which day?", author="agent", question=True)
    page = open_page(request.getfixturevalue(engine), url)
    if where == "reply":
        open_panel_thread(page, root)
        panel_field(page).click()
    elif where == "passage":
        select_words(page, "#live-reading")
        page.keyboard.press("c")
    else:
        page_comment(page)
    box = (
        page.locator(".lf-fp-response leaf-text")
        if where == "passage"
        else panel_field(page)
    )
    expect(box).to_be_focused()
    page.keyboard.type("For the lesson I also want")
    for _ in range(4):
        page.keyboard.press("ArrowLeft")
    held = [box] + ([page.locator(PANEL_THREAD)] if where == "reply" else [])
    stands = [part.bounding_box() for part in held]
    ready = page.locator(".lf-fp-ready")
    expect(ready).to_have_count(0)

    source = serve.page_dir / "index.html"
    source.write_text(version(LIVE_V2, "two"))
    told(page)
    expect(ready).to_contain_text("A newer page is ready")
    line = ready.element_handle()
    source.write_text(version(LIVE_V3, "three"))
    told(page)
    assert line.evaluate("line => line.isConnected")
    assert [part.bounding_box() for part in held] == stands
    assert page.evaluate("window.__leafRevisionMark") == "one"

    with page.expect_event("load"):
        latest_press(page).click()
    wait_until_ready(page)
    assert page.evaluate("window.__leafRevisionMark") == "three"
    expect(ready).to_have_count(0)
    expect(box).to_be_focused()
    expect(box).to_have_js_property("value", "For the lesson I also want")
    expect(box).to_have_js_property("selectionStart", 22)


def test_open_latest_takes_the_reload_a_new_leaf_owes_while_the_user_writes(
    browser, serve
):
    """The server restarts under another Leaf while the user writes in the panel's box. The
    panel says Leaf updated over their words, and a press on Open latest there reloads the
    page with the words in the box and the caret after them."""
    page = open_page(browser, live_url(serve(LIVE_V1)))
    box = page_comment(page)
    page.keyboard.type("For the lesson I also want")
    first_document = page.evaluate("performance.timeOrigin")

    def another_leaf(route):
        response = route.fetch()
        route.fulfill(
            response=response,
            headers={**response.headers, "Leaf-Runtime": "0123456789abcdef"},
        )

    # The page asks its source, the registry, whether Leaf has moved before it reloads.
    served = ("**/api/**", "**/registry.json")
    for path in served:
        page.route(path, another_leaf)
    panel_comment(serve.page_dir, "Wake.")
    expect(page.locator(".lf-fp-ready")).to_contain_text("Leaf updated")
    for path in served:
        page.unroute(path)
    with page.expect_event("load"):
        latest_press(page).click()
    wait_until_ready(page)
    assert page.evaluate("performance.timeOrigin") != first_document
    expect(box).to_be_focused()
    expect(box).to_have_js_property("value", "For the lesson I also want")


def test_a_stamped_url_stays_pinned_while_the_live_root_follows_a_draft(browser, serve):
    version_url = serve(LIVE_V1)
    pinned = open_page(browser, version_url)
    live = open_page(browser, live_url(version_url))

    (serve.page_dir / "index.html").write_text(LIVE_V2.replace("</main>", ""))
    told(live)
    told(pinned)
    # The failed save is a held error, which the empty field says in its status's place.
    expect_panel_says(live, "Latest edit not shown")
    expect_panel_says(pinned, "Latest edit not shown", says=False)
    expect(live).to_have_title("Live first")

    (serve.page_dir / "index.html").write_text(LIVE_V2)
    told(live)
    told(pinned)

    expect(live).to_have_title("Live second")
    expect_panel_says(live, "Latest edit not shown", says=False)
    expect(panel_control(live, "versions").locator(".lf-fp-value")).to_have_text(
        "Draft"
    )
    expect(
        panel_menu(live, "versions").locator(".lf-fp-version[data-lf-current]")
    ).to_contain_text("Current · Draft after v1")
    expect(pinned).to_have_title("Live first")
    expect(pinned).to_have_url(re.compile(r"/versions/v1\.html"))
    expect(panel_control(pinned, "versions").locator(".lf-fp-value")).to_have_text("v1")


def test_the_live_page_retains_a_page_comment_while_adopting_revisions(browser, serve):
    """A page comment editor belongs to runtime chrome, so an authored patch can
    arrive while it holds unsent words. The draft and focus survive each revision."""
    version_url = serve(LIVE_V1)
    page = open_page(browser, live_url(version_url))
    general = page_comment(page)
    write(general, "Do not replace the page under these words.")
    general.evaluate("el => window.retainedComment = el")

    (serve.page_dir / "index.html").write_text(LIVE_V2)
    told(page)
    expect(page).to_have_title("Live second")
    expect(page.locator("body")).to_have_class(re.compile(r"\blive-second\b"))
    expect(page.locator("body")).to_have_attribute("data-live-body", "second")
    assert general.evaluate("el => el === window.retainedComment")
    expect(general).to_be_focused()
    expect(general).to_have_js_property(
        "value", "Do not replace the page under these words."
    )

    # Leaving the text box preserves its durable draft on the live address.
    page.keyboard.press("Escape")
    expect(general).not_to_be_focused()
    assert "/versions/" not in page.url
    expect(general).to_have_js_property(
        "value", "Do not replace the page under these words."
    )

    # Continue editing after the first release, then adopt v3 while the field stands.
    page_comment(page)
    (serve.page_dir / "index.html").write_text(LIVE_V3)
    told(page)
    expect(page).to_have_title("Live third")
    expect(general).to_be_focused()
    expect(general).to_have_js_property(
        "value", "Do not replace the page under these words."
    )

    write(general, "")
    page.locator("#live-reading").click()
    told(page)
    expect(page).to_have_title("Live third")
    assert "/versions/" not in page.url
    expect(page.locator("body")).not_to_have_class(re.compile(r"\blive-second\b"))
    assert page.locator("body").get_attribute("data-live-body") is None
    assert (
        page.locator("body").evaluate(
            "el => el.style.getPropertyValue('--live-body').trim()"
        )
        == ""
    ), "the retired version's authored inline property survived"
    assert page.locator('meta[name="description"]').get_attribute("content") == "third"


def test_a_folded_panel_says_a_newer_page_waits_while_the_user_writes(browser, serve):
    """A version whose script changed waits while the user writes a comment beside the
    page. The panel folded to its Leaf icon says so there, and a press on the icon takes
    it, keeping the words."""
    page = open_page(browser, live_url(serve(executable_revision(LIVE_V1, "one"))))
    expect(page.locator(".lf-floating-panel")).to_have_attribute("data-lf-rest", "mark")
    select_words(page, "#live-reading")
    page.keyboard.press("c")
    words = page.locator(".lf-anchored-comment-box-draft leaf-text")
    expect(words).to_be_focused()
    page.keyboard.type("Is this still so")
    waits = page.locator(".lf-fp-peek[data-lf-shown]")
    expect(waits).to_have_count(0)

    (serve.page_dir / "index.html").write_text(executable_revision(LIVE_V2, "two"))
    told(page)
    expect(waits).to_have_text("A newer page is ready")
    expect(words).to_be_focused()
    assert page.evaluate("window.__leafRevisionMark") == "one"

    with page.expect_event("load"):
        page.locator(".lf-fp-leaf").click()
    wait_until_ready(page)
    assert page.evaluate("window.__leafRevisionMark") == "two"
    expect(waits).to_have_count(0)
    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(words).to_have_js_property("value", "Is this still so")


def test_a_pending_navigation_prevents_another_live_activation(browser, serve):
    """The departing document stops applying state after its navigation starts.

    Each revision changes the page's own code, so each is followed into a fresh
    document and there is a navigation to hold.
    """
    page = open_page(browser, live_url(serve(executable_revision(LIVE_V1, "one"))))
    held = []

    def hold_navigation(route):
        if route.request.is_navigation_request():
            held.append(route)
        else:
            route.continue_()

    page.route("**/*", hold_navigation)
    try:
        (serve.page_dir / "index.html").write_text(executable_revision(LIVE_V2, "two"))
        holding(page, held, 1, "the fresh revision document")
        # A newer save overtakes this navigation. The same live root response owns
        # the final revision; the old realm cannot launch another activation.
        (serve.page_dir / "index.html").write_text(
            executable_revision(LIVE_V3, "three")
        )
        held[0].continue_()
        told(page)
        expect(page).to_have_title("Live third")
        assert len(held) == 1
    finally:
        page.unroute("**/*", hold_navigation)


def test_a_revision_the_page_has_to_refuse_leaves_the_beat_beating(browser, serve):
    """A refusal is an answer the beat has to be able to read.

    A page can adopt a newer revision without installing it. The fetch for its document
    can fail, which is reported and left for Open latest to retry, so the user
    stands on the older revision with the newer one named in the state the page applied.
    Every beat from then on asks the same preparation whether it would activate now. When
    a later fetch answers from a layer re-vendored under the page, the preparation refuses
    instead: this page is already reloading, and the revision belongs to the layer it is
    leaving. An answer only the install path knew how to read made the beat's question
    throw, and the beat carries the clock, the deferred corrections, and this retry, so a
    refusal stopped all three and reported a page failure on the way out of a document
    nobody had complained about. A re-vendor rewrites the whole page directory, so the
    registry the page probes answers in the new layer as well; that is what tells the
    page a reload has a different document to land on.
    """
    first = leaf_page(
        "Beat first",
        '<h1 id="bt-title">Beat</h1>\n<p id="bt-line">The cutover has not started.</p>',
    )
    second = first.replace("Beat first", "Beat second").replace(
        "The cutover has not started.", "The cutover finished."
    )
    page = open_page(browser, live_url(serve(first)))
    asked = []
    # The state applies the first refusal and adopts the revision anyway; the two after
    # it are beats, which is what puts the beat on the answer the fourth ask brings back.
    REFUSALS = 3

    def answer(route):
        asked.append(route)
        if len(asked) <= REFUSALS:
            refuse(route)
            return
        response = route.fetch()
        route.fulfill(
            response=response,
            headers={**response.headers, "Leaf-Layer": "re-vendored"},
        )

    # The page probes its own source before reloading, because only a source that has
    # moved has another document to give. A re-vendor moves the whole page directory, so
    # that one probe answers for the new layer; the document it brings back is the
    # re-vendored page, which this fixture leaves as the directory it really is.
    probes = []

    def revendored(route):
        probes.append(route)
        response = route.fetch()
        route.fulfill(
            response=response,
            headers={
                **response.headers,
                **({"Leaf-Layer": "re-vendored"} if len(probes) == 1 else {}),
            },
        )

    page.route("**/revisions/*", answer)
    try:
        (serve.page_dir / "index.html").write_text(second)
        page.route("**/registry.json", revendored)
        holding(page, asked, REFUSALS + 1, "the asks the beats made for the revision")
        # The refusal reloads, and the page that comes back is on the layer it was told
        # about, holding the revision it could not be given in place.
        expect(page).to_have_title(
            "Beat second", timeout=render_probes_model.HANDOVER_DEADLINE_MS
        )
        wait_until_ready(page)
        problems = take_browser_errors(page)
        assert len(problems) >= 2 and all(
            is_problem(p, "failed to load") for p in problems
        ), (
            "the beats did not come through with only their own refused asks behind "
            f"them: {problems}"
        )
    finally:
        page.unroute("**/revisions/*", answer)
        page.unroute("**/registry.json", revendored)


def test_a_latest_press_whose_revision_failed_to_load_leaves_it_waiting_on_a_comment(
    browser, serve
):
    """Open latest installs the newer revision over an unfinished comment. When that
    revision fails to load, the press stays for another and the first one is
    spent: once the revision loads, it waits for the comment as any revision does."""
    first = leaf_page(
        "Waiting first",
        '<h1>Waiting</h1>\n<p id="wt-line">The cutover has not started yet.</p>',
    )
    page = open_page(browser, live_url(serve(first)), init_script=ROW_STANDS)
    failed, loaded = [], []

    def fail(route):
        failed.append(route)
        refuse(route)

    def load(route):
        loaded.append(route)
        route.continue_()

    page.route("**/revisions/*", fail)
    try:
        (serve.page_dir / "index.html").write_text(
            first.replace("has not started yet", "finished on Tuesday")
        )
        latest = latest_press(page)
        expect(latest).to_be_visible()
        before = len(failed)
        latest.click()
        # The press's own load, after any the beat already had in flight.
        holding(page, failed, before + 2, "the revision's loads after the press")
        select_words(page, "#wt-line")
        page.keyboard.press("c")
        editor = page.locator(".lf-response-control")
        write(editor, "Hold the revision for this.")
    finally:
        page.unroute("**/revisions/*", fail)
    page.route("**/revisions/*", load)
    try:
        holding(page, loaded, 1, "the revision's load once it recovers")
        # The beat that loaded it judges the install before its tick; one more tick
        # outlasts a beat that was already past its load.
        ticked(page)
        ticked(page)
        expect(page.locator("#wt-line")).to_have_text(
            "The cutover has not started yet."
        )
        # Open latest stands at the field's end while the caret is in the comment, as
        # its word alone, and a press on it keeps the caret where it is.
        latest_press(page).click()
        wait_for_revision(page, 2)
        expect(page.locator("#wt-line")).to_have_text(
            "The cutover finished on Tuesday."
        )
        expect(editor).to_have_js_property("value", "Hold the revision for this.")
    finally:
        page.unroute("**/revisions/*", load)
    assert all(is_problem(p, "failed to load") for p in take_browser_errors(page))
