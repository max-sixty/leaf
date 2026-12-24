"""Words the page's server never took, kept by the browser past the tab they were
written in: back in their box as unsent words when the page next opens there, and gone
from the browser once the server has answered for them. What the user did without words,
such as a pick, is only named there."""

import re
from contextlib import contextmanager

import pytest
from in_page import tab_drafts
from interact_support import append_command, append_event
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_cases_navigation import NOTED_PAGE, compose
from render_harness import (
    SHOW_AS,
    TOKEN,
    draft_control,
    expect_error_waits_in_menu,
    expect_panel_says,
    heard_draft,
    heard_draft_settled,
    holding,
    leaf_page,
    open_page,
    page_comment,
    panel_menu,
    panel_view,
    press_draft_control,
    refuse,
    restarting,
    round_trip,
    sending,
    stamp_page,
    stored_draft_text,
    stored_drafts,
    take_browser_errors,
    told,
    undo_offered,
    write,
)

from leaf.log import event_log as events_model
from leaf.pages import hosting as hosting_model
from leaf.serving.drafts import DRAFTS

pytestmark = pytest.mark.shifts_unsurveyed

BOX = ".lf-response-control"
FIRST, SECOND = "About the first passage.", "Then a second thought."
NOT_SENT = "Not sent. Kept as a draft"
SEND = "ControlOrMeta+Enter"
# The entries the browser keeps for the page (`unsentStore`, runtime/state/storage.ts).
KEPT = """() => Object.keys(localStorage).filter((key) => key.includes("lf-unsent:"))"""
# A page that never hears it is going, as one the system or a phone ends.
UNHEARD = """addEventListener(
  "pagehide", (event) => event.stopImmediatePropagation(), true)"""
# A page that never hears it is going or hidden, as one whose browser ends at once.
ENDED = """for (const [target, kind] of [[window, "pagehide"], [document, "visibilitychange"]])
  target.addEventListener(kind, (event) => event.stopImmediatePropagation(), true);"""


@pytest.fixture(params=["browser", "firefox_browser", "webkit_browser"])
def user(request):
    """One user's browser, in each engine, since each has a store of its own."""
    return request.getfixturevalue(request.param).new_context(
        viewport={"width": 1200, "height": 900}, color_scheme="light"
    )


@contextmanager
def server_gone(serve, *pages):
    """Stop the page's server for the span, close `pages` at its end, and serve the page
    again at its address after them. No request of theirs is left on its way then, nor
    starts as they close, as if the server were gone for longer than the test waits."""
    port = serve.httpd.server_address[1]
    for page in pages:
        page.evaluate(
            """() => {
              const { fetch } = window;
              const asked = new Set();
              window.fetch = (...request) => {
                const answer = fetch(...request);
                asked.add(answer);
                const gone = () => asked.delete(answer);
                answer.then(gone, gone);
                return answer;
              };
              window.fallsSilent = () => {
                window.fetch = () => Promise.reject(new TypeError("gone"));
                return Promise.allSettled(asked);
              };
            }"""
        )
    next(each for each in serve.servers if each.httpd is serve.httpd).close()
    yield
    for page in pages:
        page.evaluate("async () => { await fallsSilent(); }")
        page.close()
        # Each engine words a request no server answers in its own way.
        take_browser_errors(page)
    server = hosting_model.TemporaryPageServer(
        serve.page_dir, token=TOKEN, port=port
    ).start()
    serve.servers.append(server)
    serve.httpd = server.httpd


def unanswered(page, count=1):
    """Wait until the browser holds `count` entries: the writes no server answered."""
    page.wait_for_function(f"(count) => ({KEPT})().length === count", arg=count)


def nothing_kept(page):
    """Wait until the server has answered for every entry the browser kept."""
    page.wait_for_function(f"() => ({KEPT})().length === 0")


def comments(serve):
    return [
        event["text"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    ]


@pytest.mark.parametrize("sent", [True, False], ids=["sent", "typed"])
def test_words_written_while_the_server_was_gone_come_back_unsent(serve, user, sent):
    """A comment sent, or only typed, once the page's server has gone outlives its tab.
    It comes back in its box, nothing sends it but the user, and Resume writing finds
    it. The panel says so of one the user had sent."""
    url = serve(NOTED_PAGE)
    page = open_page(None, url, context=user)
    with server_gone(serve, page):
        compose(page, "#p1", FIRST)
        if sent:
            page.keyboard.press(SEND)
            expect(page.locator(".lf-msg-sending")).to_have_count(1)
            # A tab the browser brings back is at the address of the comment's thread.
            page.wait_for_url("**thread=pending*")
            url = page.url
        unanswered(page)

    page = open_page(None, url, context=user)
    if sent:
        expect_panel_says(page, NOT_SENT)
    nothing_kept(page)
    if not sent:
        expect(page.locator(".lf-live")).not_to_contain_text(NOT_SENT)
    page.keyboard.press("g")
    page.keyboard.press("i")
    box = page.locator(BOX)
    expect(box).to_be_focused()
    expect(box).to_have_js_property("value", FIRST)
    assert [draft["text"] for draft in stored_drafts(page).values()] == [FIRST]
    assert comments(serve) == []

    with sending(page, "the comment"):
        page.keyboard.press(SEND)
    assert comments(serve) == [FIRST]
    nothing_kept(page)


def test_a_tab_at_an_unsent_comments_address_reports_no_missing_thread(serve, user):
    """The tab comes back at the address of a thread that only the page that sent the
    comment knew, though that page ended without hearing it was going. It says once that
    the comment wasn't sent, and never, however often it reloads, that the page has no
    such thread."""
    url = serve(NOTED_PAGE)
    page = open_page(None, url, context=user, init_script=ENDED)
    with server_gone(serve, page):
        compose(page, "#p1", FIRST)
        page.keyboard.press(SEND)
        page.wait_for_url("**thread=pending*")
        url = page.url
        unanswered(page)

    page = open_page(None, url, context=user)
    expect_panel_says(page, NOT_SENT)
    nothing_kept(page)
    with restarting(page):
        page.reload()
    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(page.locator(BOX)).to_have_js_property("value", FIRST)
    expect(page.locator(".lf-live")).not_to_contain_text("no such thread")
    expect(page.locator(".lf-live")).not_to_contain_text(NOT_SENT)


@pytest.mark.parametrize("entry", ["{}", "not JSON"])
def test_an_entry_the_page_cannot_read_leaves_the_others(serve, user, entry):
    """A Leaf that keeps these entries in another shape can have left one. The page opens
    all the same, with the words of every entry it can read."""
    url = serve(NOTED_PAGE)
    page = open_page(None, url, context=user)
    with server_gone(serve, page):
        compose(page, "#p1", FIRST)
        unanswered(page)
        page.evaluate(
            f"""(entry) => {{
              const [key] = ({KEPT})();
              localStorage.setItem(key.replace(/lf-unsent:.*/, "lf-unsent:other"), entry);
            }}""",
            entry,
        )

    page = open_page(None, url, context=user)
    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(page.locator(BOX)).to_have_js_property("value", FIRST)


def test_words_written_on_a_page_that_never_read_its_state_come_back(serve, user):
    """A browser restores a tab from its own disk while nothing answers at the page's
    address, so the page draws without ever reading its state. A comment sent there and
    one only typed are both kept."""
    url = serve(NOTED_PAGE)
    page = user.new_page()
    page.route("**/api/**", refuse)
    page.goto(url)
    page.wait_for_function("() => document.body.dataset.lfPresented === '1'")
    compose(page, "#p1", FIRST)
    page.keyboard.press(SEND)
    write(page_comment(page), SECOND)
    unanswered(page, 2)
    with server_gone(serve, page):
        pass

    page = open_page(None, url, context=user)
    nothing_kept(page)
    assert sorted(draft["text"] for draft in stored_drafts(page).values()) == [
        FIRST,
        SECOND,
    ]
    assert comments(serve) == []


@pytest.mark.parametrize("then", [None, SECOND], ids=["alone", "then another"])
def test_a_comment_the_log_took_does_not_come_back(serve, user, then):
    """The log takes a comment whose answer never reaches its tab, and which no draft
    write had carried. Its words stay out of the box when the page opens again, and
    words begun after it on the same passage come back alone."""
    url = serve(NOTED_PAGE)
    page = open_page(None, url, context=user)
    page.route("**/api/draft", refuse)
    compose(page, "#p1", FIRST)
    unanswered(page)

    taken = []

    def lose_the_answer(route):
        if not taken and route.request.post_data_json.get("kind") == "comment":
            taken.append(route.fetch())
        refuse(route)

    page.route("**/api/event", lose_the_answer)
    page.route("**/api/news*", refuse)
    page.route("**/api/state*", refuse)
    page.keyboard.press(SEND)
    if then:
        compose(page, "#p1", then)
        unanswered(page, 2)
    holding(page, taken, 1, "the comment")
    with server_gone(serve, page):
        assert comments(serve) == [FIRST]

    page = open_page(None, url, context=user)
    nothing_kept(page)
    assert [draft["text"] for draft in stored_drafts(page).values()] == (
        [then] if then else []
    )
    expect(page.locator(".lf-live")).not_to_contain_text(NOT_SENT)
    assert comments(serve) == [FIRST]


def test_a_refused_comment_says_it_was_not_sent_when_the_page_opens_again(serve, user):
    """The server refuses a comment and the page reloads, as onto an updated Leaf, which
    takes the refusal's error with it. The new page says the words were not sent, once."""
    url = serve(NOTED_PAGE)
    page = open_page(None, url, context=user)
    page.route(
        "**/api/event",
        lambda route: route.fulfill(
            status=400, json={"ok": False, "final": True, "error": "refused"}
        ),
    )
    compose(page, "#p1", FIRST)
    page.keyboard.press(SEND)
    expect(page.locator(".lf-msg-sending")).to_have_count(0)
    expect(page.locator(BOX)).to_have_js_property("value", FIRST)
    stored_drafts(page)
    take_browser_errors(page)
    with restarting(page):
        page.reload()
    expect_panel_says(page, NOT_SENT)
    with restarting(page):
        page.reload()
    nothing_kept(page)
    expect(page.locator(".lf-live")).not_to_contain_text(NOT_SENT)


def test_words_put_away_while_the_server_was_gone_stay_away(serve, user):
    """The user clears a box the server holds words for, and one whose words only the
    browser held. Neither's words come back."""
    url = serve(NOTED_PAGE)
    page = open_page(None, url, context=user)
    write(page_comment(page), FIRST)
    assert stored_draft_text(page, "general") == FIRST
    with server_gone(serve, page):
        write(page_comment(page), "")
        compose(page, "#p1", SECOND)
        unanswered(page, 2)
        write(page.locator(BOX), "")
        page.wait_for_function(
            f"(words) => !({KEPT})().some((key) => localStorage[key].includes(words))",
            arg=SECOND,
        )

    page = open_page(None, url, context=user)
    nothing_kept(page)
    assert not any(draft["text"] for draft in stored_drafts(page).values())


def test_an_edit_discarded_while_the_server_was_gone_stays_away(serve, user):
    """The user discards an edit of the page's own words that the server holds."""
    url = serve(
        leaf_page(
            "Noted",
            '<h1>Noted</h1><lf-draft id="note"><pre>As it was.</pre></lf-draft>',
        )
    )
    page = open_page(None, url, context=user)
    draft_control(page, "edit", "note").click()
    write(page.locator("#note leaf-text"), FIRST)
    assert [draft["text"] for draft in stored_drafts(page).values()] == [FIRST]
    with server_gone(serve, page):
        press_draft_control(page, "cancel", "note")
        unanswered(page)

    page = open_page(None, url, context=user)
    nothing_kept(page)
    assert stored_drafts(page) == {}


@pytest.mark.parametrize("finish", ["sends", "clears"])
def test_words_finished_in_another_tab_stay_finished(serve, user, finish):
    """A tab closes before it hears that the server took its words. The user corrects
    them in another and sends or clears them. What the first tab left stays away."""
    url = serve(NOTED_PAGE)
    first, second = (open_page(None, url, context=user) for _ in range(2))
    first.bring_to_front()

    def take_unheard(route):
        route.fetch()
        refuse(route)

    first.route("**/api/draft", take_unheard)
    for unheard in ("**/api/news*", "**/api/state*", "**/api/drafts"):
        first.route(unheard, refuse)
    write(page_comment(first), FIRST)
    unanswered(first)
    second.bring_to_front()
    heard_draft(second, "general", FIRST)
    first.close()
    take_browser_errors(first)
    write(page_comment(second), SECOND if finish == "sends" else "")
    stored_drafts(second)
    if finish == "sends":
        with sending(second, "the page comment"):
            page_comment(second).press(SEND)
    second.close()

    page = open_page(None, url, context=user)
    nothing_kept(page)
    assert not any(draft["text"] for draft in stored_drafts(page).values())


def test_two_tabs_closed_at_once_lose_neither_s_words(serve, user):
    """Two tabs hold words for one box that the server never took. Both are in it when
    the page opens again."""
    url = serve(NOTED_PAGE)
    tabs = [open_page(None, url, context=user) for _ in range(2)]
    with server_gone(serve, *tabs):
        for count, (tab, words) in enumerate(
            zip(tabs, (FIRST, SECOND), strict=True), 1
        ):
            tab.bring_to_front()
            write(page_comment(tab), words)
            unanswered(tab, count)

    page = open_page(None, url, context=user)
    heard_draft(page, "general", f"{FIRST}\n\n{SECOND}")
    nothing_kept(page)
    assert stored_draft_text(page, "general") == f"{FIRST}\n\n{SECOND}"


@pytest.mark.parametrize("saved", [False, True], ids=["unsaved", "saved draft"])
def test_two_comments_sent_on_one_passage_come_back_together(serve, user, saved):
    """Two comments sent on one passage while the server was gone come back in its box
    in the order they were written, whether the server had taken the first's draft."""
    url = serve(NOTED_PAGE)
    page = open_page(None, url, context=user)
    if saved:
        compose(page, "#p1", FIRST)
        stored_drafts(page)
    with server_gone(serve, page):
        if not saved:
            compose(page, "#p1", FIRST)
        page.keyboard.press(SEND)
        expect(page.locator(".lf-msg-sending")).to_have_count(1)
        compose(page, "#p1", SECOND)
        page.keyboard.press(SEND)
        unanswered(page, 2)

    page = open_page(None, url, context=user)
    nothing_kept(page)
    assert [draft["text"] for draft in stored_drafts(page).values()] == [
        f"{FIRST}\n\n{SECOND}"
    ]
    expect_panel_says(page, NOT_SENT)
    page.keyboard.press("g")
    page.keyboard.press("i")
    expect(page.locator(BOX)).to_have_js_property("value", f"{FIRST}\n\n{SECOND}")
    assert comments(serve) == []


def test_a_reply_under_an_unsent_comment_comes_back_with_it(serve, user):
    """A reply written under a comment the server never took is kept as the comment is,
    and stands in its thread's box once the comment is sent."""
    url = serve(NOTED_PAGE)
    page = open_page(None, url, context=user)
    with server_gone(serve, page):
        compose(page, "#p1", FIRST)
        page.keyboard.press(SEND)
        expect(page.locator(".lf-msg-sending")).to_have_count(1)
        page.keyboard.press("c")
        page.keyboard.insert_text(SECOND)
        unanswered(page, 2)

    page = open_page(None, url, context=user)
    nothing_kept(page)
    assert sorted(draft["text"] for draft in stored_drafts(page).values()) == [
        FIRST,
        SECOND,
    ]
    compose(page, "#p1")
    with sending(page, "the comment"):
        page.keyboard.press(SEND)
    expect(page.locator('leaf-text[name="reply"]:visible')).to_have_js_property(
        "value", SECOND
    )


def test_saved_words_outlive_a_tab_a_phone_drops_in_the_background(serve, user):
    """A phone hides the page and later ends it unheard. The page next opens on a server
    that never had the user's words, as leaf.page's does for another visitor. They are
    back in their box, and saved there."""
    url = serve(NOTED_PAGE)
    page = open_page(None, url, context=user, init_script=UNHEARD)
    write(page_comment(page), FIRST)
    assert stored_draft_text(page, "general") == FIRST
    page.evaluate(SHOW_AS, "hidden")
    page.close()
    DRAFTS.file(serve.page_dir / "drafts.json").unlink()

    page = open_page(None, url, context=user)
    heard_draft(page, "general", FIRST)
    assert stored_draft_text(page, "general") == FIRST
    nothing_kept(page)


def test_words_stay_kept_on_a_page_that_hears_of_no_drafts(serve, user):
    """A user whose browser quit comes back to leaf.page as another visitor, on its
    published page, which hears of no drafts. Their words show there and stay in the
    browser, so they are there again after that page ends unheard."""
    url = serve(NOTED_PAGE)
    page = open_page(None, url, context=user)
    write(page_comment(page), FIRST)
    assert stored_draft_text(page, "general") == FIRST
    page.close()
    DRAFTS.file(serve.page_dir / "drafts.json").unlink()

    def published(route):
        if route.request.resource_type != "document":
            return route.fallback()
        response = route.fetch()
        drafts = r'<script[^>]*id="lf-drafts".*?</script>'
        body = re.sub(drafts, "", response.text(), flags=re.DOTALL)
        assert body != response.text()
        return route.fulfill(response=response, body=body)

    page = user.new_page()
    page.add_init_script(UNHEARD)
    page.route("**/api/**", refuse)
    page.route("**/*", published)
    page.goto(url)
    page.wait_for_function("() => document.body.dataset.lfPresented === '1'")
    heard_draft(page, "general", FIRST)
    assert len(page.evaluate(KEPT)) == 1
    page.close()
    take_browser_errors(page)

    page = open_page(None, url, context=user)
    assert stored_draft_text(page, "general") == FIRST
    nothing_kept(page)


def test_an_ordinary_session_leaves_the_browser_no_words(serve, user):
    """With the server up, typing writes no entry, and neither a saved draft nor a sent
    comment leaves one. Closing the page leaves a saved draft's, which the next
    opening takes away."""
    url = serve(NOTED_PAGE)
    page = open_page(
        None,
        url,
        context=user,
        init_script="""window.keptWrites = 0;
          const set = Storage.prototype.setItem;
          Storage.prototype.setItem = function (key, value) {
            if (key.includes("lf-unsent:")) window.keptWrites += 1;
            return set.call(this, key, value);
          };""",
    )
    compose(page, "#p1")
    page.keyboard.type("Fifty characters typed one after another, no less.")
    with sending(page, "the comment"):
        page.keyboard.press(SEND)
    write(page_comment(page), SECOND)
    stored_drafts(page)
    assert page.evaluate(KEPT) == []
    assert page.evaluate("window.keptWrites") == 0
    with restarting(page):
        page.reload()
    assert tab_drafts.holds_words(page, "general", SECOND)
    assert page.evaluate(KEPT) == []
    with sending(page, "the page comment"):
        page_comment(page).press(SEND)
    heard_draft_settled(page, "general")
    assert page.evaluate(KEPT) == []
    assert sorted(comments(serve)) == [
        "Fifty characters typed one after another, no less.",
        SECOND,
    ]


def choice(name, *options):
    drawn = "".join(f'<lf-option id="{o.lower()}">{o}</lf-option>' for o in options)
    return (
        f'<lf-group id="{name}-q" label="{name.title()}?">'
        f'<lf-options id="{name}">{drawn}</lf-options></lf-group>'
    )


TRIP_PAGE = leaf_page(
    "Trip",
    "<h1>Trip</h1>"
    + choice("when", "June", "July")
    + choice("where", "North", "South")
    + choice("how", "Train", "Car"),
)


def pick(page, option):
    page.locator(f"#{option}").click()
    expect(page.locator(f"#{option}")).to_have_attribute("selected", "")


def acts(serve):
    return [
        event["kind"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] in {"action", "undo"}
    ]


def left_behind(context, serve, words, count=1):
    """Wait until another tab finds `count` acts kept by a page that closed, the last
    one's words among them, and return them. Firefox shows them to it some time after
    the close."""
    watcher = context.new_page()
    watcher.route("**/*", lambda route: route.fulfill(body=""))
    watcher.goto(f"http://127.0.0.1:{serve.httpd.server_address[1]}/")
    kept = watcher.wait_for_function(
        """([words, count]) => Object.entries(localStorage)
          .filter(([key, value]) =>
            key.includes("lf-unsent-acts") && value.includes(words))
          .map(([, value]) => JSON.parse(value))
          .find((acts) => acts.length === count)""",
        arg=[words, count],
    ).json_value()
    watcher.close()
    return kept


def test_a_pick_the_server_never_took_is_named_and_not_sent(serve, user):
    """An option picked while the page's server was gone isn't picked when the page next
    opens, which says so once, until the user acts again."""
    url = serve(TRIP_PAGE)
    page = open_page(None, url, context=user)
    with server_gone(serve, page):
        pick(page, "north")

    left_behind(user, serve, "North")
    page = open_page(None, url, context=user)
    expect_panel_says(page, "Not sent: Chose “North”")
    expect(page.locator("#north")).not_to_have_attribute("selected", "")
    assert acts(serve) == []
    pick(page, "north")
    expect_panel_says(page, "Not sent", says=False)
    round_trip(page)
    assert acts(serve) == ["action"]

    with restarting(page):
        page.reload()
    round_trip(page)
    expect(page.locator(".lf-live")).not_to_contain_text("Not sent")


def test_a_pick_left_as_the_page_closes_is_named(serve, user):
    """The page closes with a pick the server, which is up, has yet to take."""
    url = serve(TRIP_PAGE)
    page = open_page(None, url, context=user)
    user.route("**/api/event", refuse)
    pick(page, "north")
    page.close()

    left_behind(user, serve, "North")
    user.unroute("**/api/event", refuse)
    page = open_page(None, url, context=user)
    expect_panel_says(page, "Not sent: Chose “North”")
    assert acts(serve) == []


def test_a_pick_left_with_a_comment_is_named(serve, user):
    """The page's comment comes back in the panel's field, over the words that would name
    the pick left with it, so the Leaf icon's dot leads to them until the comment is
    sent, and the field says them then."""
    url = serve(TRIP_PAGE)
    page = open_page(None, url, context=user)
    with server_gone(serve, page):
        pick(page, "north")
        write(page_comment(page), FIRST)
        page.keyboard.press(SEND)
        unanswered(page)

    left_behind(user, serve, "North")
    page = open_page(None, url, context=user)
    box = page_comment(page)
    expect(box).to_have_js_property("value", FIRST)
    expect_error_waits_in_menu(page, "Not sent: Chose “North” in “Where?”")
    page_comment(page)
    with sending(page, "the comment"):
        page.keyboard.press(SEND)
    assert comments(serve) == [FIRST]
    expect_panel_says(page, "Not sent: Chose “North”")
    pick(page, "north")
    expect_panel_says(page, "Not sent", says=False)


def test_a_change_made_meanwhile_leaves_what_was_not_sent_named(serve, user):
    """The agent changed the page after it closed with a pick unsent. The news of the
    change leaves the pick named, since nothing else on the page says it was lost."""
    url = live_url(serve(TRIP_PAGE))
    append_event(serve.page_dir, {"kind": "seen", "author": "user", "revision": 1})
    page = open_page(None, url, context=user)
    with server_gone(serve, page):
        pick(page, "north")

    left_behind(user, serve, "North")
    changed = TRIP_PAGE.replace("<h1>Trip</h1>", "<h1>Trips</h1>")
    stamp_page(serve.page_dir, changed, "renamed")
    page = open_page(None, url, context=user)
    expect(page.locator(".lf-live")).to_have_text(re.compile("^1 change since"))
    expect_panel_says(page, "Not sent: Chose “North”")


def test_each_act_the_server_never_took_is_named(serve, user):
    """The page names each act the log doesn't hold, and its question, until the user
    does it again. A pick the user undid, and one the log took though its answer never
    came, aren't named."""
    url = serve(TRIP_PAGE)
    page = open_page(None, url, context=user)
    with server_gone(serve, page):
        pick(page, "june")
        undo_offered(page)
        page.keyboard.press("ControlOrMeta+z")
        expect(page.locator("#june")).not_to_have_attribute("selected", "")
        for option in ("south", "july", "train"):
            pick(page, option)

    south, *_ = left_behind(user, serve, "Train", 3)
    append_command(
        serve.page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "where",
            "verb": "choose",
            "detail": {"value": ["south"]},
            "answered": True,
            "attempt": south["attempt"],
        },
    )
    page = open_page(None, url, context=user)
    expect(page.locator("#south")).to_have_attribute("selected", "")
    expect_panel_says(page, "Not sent: Chose “Train” in “How?”")
    pick(page, "train")
    expect_panel_says(page, "Not sent: Chose “July” in “When?”")
    panel_menu(page).locator('.lf-fp-item[data-lf-row="errors"]').click()
    named = page.locator(panel_view("errors")).locator(".lf-fp-error-words b")
    expect(named).to_have_text(["Not sent: Chose “July” in “When?”"])


@pytest.mark.parametrize("late", [False, True], ids=["landed", "late"])
def test_a_first_pick_the_log_holds_is_not_called_unsent(serve, user, late):
    """A leaf.page visitor picks an option and reloads before the answer that makes the
    page their own. The page asks for their own, and shows the pick where the log holds
    it. Where the pick lands only later, the page takes back that it wasn't sent."""
    url = serve(TRIP_PAGE)
    published, first, own = [], [], []

    def document(route):
        response = route.fetch()
        body = response.text().replace(
            " data-lf-server", " data-lf-release='r' data-lf-server", 1
        )
        route.fulfill(response=response, body=body)

    def state(route):
        if own:
            return answer(route)
        if not published:
            published.append(route.fetch())
        return route.fulfill(
            response=published[0],
            headers={**published[0].headers, "Leaf-Session": "passive"},
        )

    def answer(route):
        """The visitor's own page answers, which makes it theirs from then on."""
        response = route.fetch()
        own.append(route.request.url)
        route.fulfill(
            response=response, headers={**response.headers, "Leaf-Session": "active"}
        )

    def hold_the_first(route):
        first.append(route.request)
        refuse(route)

    def land():
        request = first[0]
        user.request.post(request.url, data=request.post_data, headers=request.headers)

    user.route(re.compile(r"/versions/v1\.html"), document)
    user.route("**/api/drafts*", answer)
    user.route("**/api/state*", state)
    user.route("**/api/event", hold_the_first)
    page = open_page(None, url, context=user)
    pick(page, "north")
    holding(page, first, 1, "the pick")
    assert own == []
    if not late:
        land()
    with restarting(page):
        page.reload()
    if late:
        expect_panel_says(page, "Not sent: Chose “North”")
        land()
    expect(page.locator("#north")).to_have_attribute("selected", "")
    told(page)
    expect_panel_says(page, "Not sent", says=False)
    if not late:
        expect(page.locator(".lf-live")).not_to_contain_text("Not sent")
    assert acts(serve) == ["action"]
    take_browser_errors(page)
