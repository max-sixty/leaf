"""`<lf-fleet>` over the machine's pages: the address names the page Fleet shows, so a
reload or a copied address comes back to it; that page stays shown while it is off the
list; a press on a row opens its page with focus in it, while `k` keeps focus on the row
it opens; a row's tooltip stands beside the sidebar, clear of the other rows; a Sweep
steps through what waits on the user across pages, opening each at its question; a
session holding several pages has a row of its own over a row for each, whose End
session asks Fleet's agent to end the session, and each page's Close page to close that
page alone, while a session holding one page ends from its page's row; Sessions without
a page lists the running sessions holding no page Fleet lists, each of which Ask for a
page asks Fleet's agent to get one; a session shows what it has changed; each request
leaves the list where the user pressed for it; a row draws `>_` beside its
Questions count when a terminal waits; and a ring turns on the row of a session that is
working.

The test answers each news stream that asks for the machine's pages with fixture pages,
each framed as a document holding one text box, as one `pages` event
(`serving/news.py`)."""

import io
import json
import re
from datetime import datetime, timedelta
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

import pytest
from PIL import Image
from playwright.sync_api import expect
from render_harness import rgb_pixel, sending

from leaf.agents.presence import pages_reading
from leaf.log import event_log as events_model
from leaf.records import page_data as page_data_model
from leaf.source.render_probes import rendered, wait_until_ready

FLEET = (
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Fleet</title>'
    '</head><body><main class="layout-full"><lf-fleet id="fleet"></lf-fleet></main>'
    "</body></html>"
)


def _listed(origin, key, title, *, questions=(), session=None, name=None, **activity):
    """A page of the listing, held by its own session unless `session` names one, which
    `name` names. It stands at a sample's address, by which the console check knows a
    framed page and drops Firefox's warning that it was laid out while still loading
    (`console_finding`)."""
    return {
        "page_key": key,
        "url": f"{origin}/api/samples/{key}/",
        "title": title,
        "claim_session": session or f"session-{key}",
        "session_name": name,
        "session_cwd": f"/Users/max/workspace/aviary.{key[:4]}",
        "agent": "Claude",
        "activity": {
            "presence": "here",
            "state": "waiting",
            "reason": None,
            "intervention": None,
            "detail": "",
            "observed": "",
            "observed_kind": None,
            "counts": {"running": 0, "waiting": 0, "stalled": 0, "undelivered": 0},
            "ts": (datetime.now().astimezone() - timedelta(minutes=4)).isoformat(),
            "next_transition_at": None,
            **activity,
        },
        "questions": [
            {
                "id": f"widget:{q}",
                "kind": "widget",
                "title": q,
                "target": q,
                "thread": None,
            }
            for q in questions
        ],
        "threads": {"open": 0, "unread": 0},
        "unread_threads": [],
    }


def _listing(browser, pages):
    """A tab whose Fleet reads `pages` as the machine's other live pages. The stream
    ends after the list, and the page asks again a tick later and hears `pages` as it
    then stands."""
    page = browser.new_page(viewport={"width": 1280, "height": 900})

    def news(route):
        if "pages=1" not in route.request.url:
            route.continue_()
            return
        listing = json.dumps({"reading": pages_reading(pages), "pages": pages})
        route.fulfill(
            body=f"event: pages\ndata: {listing}\n\n", content_type="text/event-stream"
        )

    page.route("**/api/news*", news)
    page.route(
        "**/api/samples/**",
        lambda route: route.fulfill(
            body='<!doctype html><meta charset="utf-8"><textarea></textarea>',
            content_type="text/html",
        ),
    )
    return page


def _leave_sidebar(page):
    page.mouse.click(900, 400)


def _with_page(url, page_id):
    parts = urlsplit(url)
    query = [*parse_qsl(parts.query), ("page", page_id)]
    return urlunsplit(parts._replace(query=urlencode(query)))


def test_the_address_names_the_shown_page_and_a_sweep_steps_through_what_waits(
    browser, serve
):
    fleet_url = serve(FLEET, packages=["ui", "fleet"], reading=False)
    origin = "{0.scheme}://{0.netloc}".format(urlsplit(fleet_url))

    importer, baffles, survey = "a" * 32, "b" * 32, "c" * 32
    pages = [
        _listed(origin, importer, "Cut the importer over", questions=("q1", "q2")),
        _listed(
            origin, baffles, "Fit the baffles", state="running", intervention="terminal"
        ),
        _listed(origin, survey, "Survey notes", state="running", detail="counting"),
    ]
    page = _listing(browser, pages)

    # Arriving at an address that names a page shows that page, not the rail's first,
    # with focus in Fleet, so its keys answer at once.
    page.goto(_with_page(fleet_url, survey[:12]))
    wait_until_ready(page)
    shown = page.locator('lf-fleet .lf-fleet-row[aria-current="page"]')
    expect(shown).to_contain_text("Survey notes")
    expect(page.locator("lf-fleet")).to_be_focused()

    # Showing another page names it in the address, which a reload comes back to.
    page.locator(".lf-fleet-row", has_text="Cut the importer over").click()
    expect(page).to_have_url(re.compile(rf"[?&]page={importer[:12]}(&|$)"))
    page.reload()
    wait_until_ready(page)
    expect(shown).to_contain_text("Cut the importer over")

    # A press on a row opens its page with focus in it, so the page's keys answer at once.
    frame = page.locator('lf-fleet iframe[data-lf-active="1"]')
    page.locator(".lf-fleet-row", has_text="Survey notes").click()
    expect(shown).to_contain_text("Survey notes")
    expect(frame).to_be_focused()

    # Back in Fleet, `k` opens the previous page and keeps focus on its row, so the next
    # step answers there too.
    page.locator("lf-fleet .lf-fleet-total").click()
    page.keyboard.press("k")
    expect(shown).to_contain_text("Cut the importer over")
    expect(shown).to_be_focused()

    # A Sweep, started from that row, opens first the most urgent stop, the question
    # waiting in a terminal...
    page.keyboard.press("s")
    sweep = page.locator("lf-fleet .lf-fleet-sweep")
    expect(sweep.locator(".lf-fleet-sweep-count")).to_have_text("1 of 3")
    expect(sweep).to_contain_text("Fit the baffles · Question waiting in the terminal")
    expect(shown).to_contain_text("Fit the baffles")
    expect(frame).to_be_focused()

    # ...and its Next opens the next page at its question.
    sweep.get_by_role("button", name="Next question").click()
    expect(sweep.locator(".lf-fleet-sweep-count")).to_have_text("2 of 3")
    expect(sweep).to_contain_text("Cut the importer over · q1")
    expect(frame).to_have_attribute("src", re.compile(rf"/{importer}/#q1$"))

    # Escape, back in Fleet, ends it.
    page.locator("lf-fleet .lf-fleet-total").click()
    page.keyboard.press("Escape")
    expect(sweep).to_have_count(0)


def test_rows_hold_still_under_the_pointer_through_a_press_on_one(browser, serve):
    """A press on a row moves focus into the page it opens while the pointer stays on
    the sidebar, so a row's move that waits there goes on waiting."""
    fleet_url = serve(FLEET, packages=["ui", "fleet"], reading=False)
    origin = "{0.scheme}://{0.netloc}".format(urlsplit(fleet_url))
    survey = "c" * 32
    pages = [
        _listed(origin, "a" * 32, "Cut the importer over", questions=("q1",)),
        _listed(
            origin, "d" * 32, "Draft the minutes", state="running", detail="writing"
        ),
        _listed(origin, survey, "Survey notes", state="running", detail="counting"),
    ]
    page = _listing(browser, pages)
    page.goto(fleet_url)
    wait_until_ready(page)
    titles = page.locator("lf-fleet .lf-fleet-row .lf-fleet-row-title")
    held = ["Cut the importer over", "Draft the minutes", "Survey notes"]
    expect(titles).to_have_text(held)

    # Survey notes comes to wait on the user while the pointer rests on the sidebar,
    # which holds it below the row it would move above.
    draft = page.locator(".lf-fleet-row", has_text="Draft the minutes")
    draft.hover()
    pages[2] = _listed(origin, survey, "Survey notes", questions=("q9",))
    row = page.locator(".lf-fleet-row", has_text="Survey notes")
    expect(row.locator(".lf-fleet-count")).to_be_visible()

    draft.click()
    expect(page.locator('lf-fleet iframe[data-lf-active="1"]')).to_be_focused()
    rendered(page)
    expect(titles).to_have_text(held)


@pytest.mark.parametrize("resting", ["pointer", "focus"])
def test_a_folded_session_that_asks_shows_while_the_other_rows_hold(
    browser, serve, resting
):
    """With the pointer on the sidebar, or the focus left on New once its dialog closes, a
    session under the folded Quiet that asks the user something draws its row there at
    once, and joins Needs attention as the user leaves the sidebar."""
    fleet_url = serve(FLEET, packages=["ui", "fleet"], reading=False)
    origin = "{0.scheme}://{0.netloc}".format(urlsplit(fleet_url))
    survey = "c" * 32
    pages = [
        _listed(origin, "a" * 32, "Cut the importer over", questions=("q1",)),
        _listed(origin, survey, "Survey notes", state="idle"),
        _listed(
            origin, "d" * 32, "Draft the minutes", state="running", detail="writing"
        ),
    ]
    page = _listing(browser, pages)
    page.goto(fleet_url)
    wait_until_ready(page)
    titles = page.locator("lf-fleet .lf-fleet-row .lf-fleet-row-title")
    expect(titles).to_have_text(["Cut the importer over", "Draft the minutes"])

    if resting == "focus":
        new = page.get_by_role("button", name="New")
        new.click()
        page.keyboard.press("Escape")
        expect(new).to_be_focused()
        page.mouse.move(900, 400)
    else:
        page.locator(".lf-fleet-row", has_text="Draft the minutes").hover()
    pages[1] = _listed(origin, survey, "Survey notes", questions=("q9",))
    expect(titles).to_have_text(
        ["Cut the importer over", "Draft the minutes", "Survey notes"]
    )
    asks = page.locator(".lf-fleet-row", has_text="Survey notes")
    expect(asks.locator(".lf-fleet-count")).to_have_text("1")

    # The rows glide as the pointer leaves, which the shift watch takes for no input; a
    # press outside the sidebar that takes the focus from it is one.
    if resting == "focus":
        _leave_sidebar(page)
        expect(titles).to_have_text(
            ["Cut the importer over", "Survey notes", "Draft the minutes"]
        )


def test_a_row_s_tooltip_stands_beside_the_sidebar(browser, serve):
    """Resting the pointer on a row opens its tooltip beside the sidebar, level with the
    row, so the rows above and below it stay in view. The pointer on the row's ···, or a
    Tab onto it while the pointer rests on the row, leaves the ···'s own tooltip the only
    one standing (runtime/lib/tooltip.js, one tooltip at a time)."""
    fleet_url = serve(FLEET, packages=["ui", "fleet"], reading=False)
    origin = "{0.scheme}://{0.netloc}".format(urlsplit(fleet_url))
    titles = ("Cut the importer over", "Draft the minutes", "Survey notes")
    page = _listing(
        browser,
        [_listed(origin, c * 32, t) for c, t in zip("abc", titles, strict=True)],
    )
    page.goto(fleet_url)
    wait_until_ready(page)
    shown = page.locator(".lf-preview-face:visible")
    row = page.locator("lf-fleet .lf-fleet-row", has_text="Draft the minutes")
    card = [re.compile(r"^Draft the minutes")]
    row.hover()
    expect(shown).to_have_text(card)
    tip, at = shown.bounding_box(), row.bounding_box()
    assert tip["x"] >= at["x"] + at["width"]
    assert at["y"] < tip["y"] + tip["height"] / 2 < at["y"] + at["height"]

    more = page.get_by_role("button", name="Details and actions for Draft the minutes")
    more.hover()
    expect(shown).to_have_text(["Details and actions for Draft the minutes"])

    # The ···'s tooltip stands over the middle of the row, so the pointer comes back by
    # the row's start.
    row.hover(position={"x": 8, "y": 8})
    expect(shown).to_have_text(card)
    row.focus()
    page.keyboard.press("Tab")
    expect(more).to_be_focused()
    expect(shown).to_have_text(["Details and actions for Draft the minutes"])


def test_the_shown_page_stays_while_its_server_restarts(browser, serve):
    fleet_url = serve(FLEET, packages=["ui", "fleet"], reading=False)
    origin = "{0.scheme}://{0.netloc}".format(urlsplit(fleet_url))
    survey = _listed(origin, "c" * 32, "Survey notes")
    pages = [_listed(origin, "a" * 32, "Cut the importer over"), survey]
    page = _listing(browser, pages)
    page.goto(fleet_url)
    wait_until_ready(page)

    row = page.locator("lf-fleet .lf-fleet-row", has_text="Survey notes")
    row.click()
    box = page.frame_locator('lf-fleet iframe[data-lf-active="1"]').locator("textarea")
    box.click()
    page.keyboard.type("Half a ")

    # A restarting server takes its page off the list, and the user goes on writing.
    pages.remove(survey)
    expect(row).to_have_count(0)
    page.keyboard.type("comment")
    expect(box).to_have_value("Half a comment")
    expect(page).to_have_url(re.compile(r"[?&]page=c{12}(&|$)"))

    # Back on the list, it is still the page shown, as the user left it.
    pages.append(survey)
    expect(row).to_have_attribute("aria-current", "page")
    page.keyboard.type(", kept")
    expect(box).to_have_value("Half a comment, kept")


def test_a_page_loading_in_a_dark_browser_shows_no_white_frame(webkit_browser, serve):
    """WebKit paints white a frame whose empty first document has another color scheme
    than the page round it, so the stage would flash until the page arrives."""
    fleet_url = serve(FLEET, packages=["ui", "fleet"], reading=False)
    origin = "{0.scheme}://{0.netloc}".format(urlsplit(fleet_url))
    survey = "c" * 32
    page = _listing(webkit_browser, [_listed(origin, survey, "Survey notes")])
    page.emulate_media(color_scheme="dark")
    waiting = []
    page.route(f"**/api/samples/{survey}/**", waiting.append)
    page.goto(fleet_url)
    with page.expect_request(f"**/api/samples/{survey}/**"):
        page.locator("lf-fleet .lf-fleet-row", has_text="Survey notes").click()
    drawn = page.locator('lf-fleet iframe[data-lf-active="1"]').screenshot()
    stage = Image.open(io.BytesIO(drawn)).convert("RGB")
    assert max(rgb_pixel(stage, (stage.width // 2, stage.height // 2))) < 60
    for route in waiting:
        route.fulfill(body="<!doctype html>", content_type="text/html")


def _requested(page_dir, verb):
    """The detail of each `verb` request the log holds, each asking for the agent."""
    asked = [
        event
        for event in events_model.read_events(page_dir)
        if event.get("verb") == verb
    ]
    assert all(event["attention"] for event in asked)
    return [event["detail"] for event in asked]


def test_a_session_ends_from_its_row_and_a_page_beneath_it_closes_alone(browser, serve):
    fleet_url = serve(FLEET, packages=["ui", "fleet"], reading=False)
    origin = "{0.scheme}://{0.netloc}".format(urlsplit(fleet_url))
    baffles, poles, survey = "b" * 32, "d" * 32, "c" * 32
    prose = {"session": "prose", "name": "Campaign: prose"}
    page = _listing(
        browser,
        [
            _listed(origin, poles, "Mount the poles", **prose),
            _listed(origin, baffles, "Fit the baffles", questions=("q1",), **prose),
            _listed(origin, survey, "Survey notes", state="running"),
        ],
    )
    page.goto(_with_page(fleet_url, survey[:12]))
    wait_until_ready(page)

    # The session holding two pages has a row of its own, over a row for each page,
    # the one with something waiting first; a press on its row shows that page.
    attention = page.locator("lf-fleet .lf-fleet-band", has_text="Needs attention")
    expect(attention.locator(".lf-fleet-row")).to_have_text(
        [
            re.compile(r"^Campaign: prose"),
            re.compile(r"^Fit the baffles"),
            re.compile(r"^Mount the poles"),
        ]
    )
    head = page.locator('lf-fleet [data-lf-row="session"]')
    head.locator(".lf-fleet-row").click()
    shown = page.locator('lf-fleet .lf-fleet-row[aria-current="page"]')
    expect(shown).to_have_text(re.compile(r"^Fit the baffles"))

    # Its `···` ends the whole session, naming one of its pages, and its row says so.
    def menu(row, title):
        row.hover()
        row.get_by_role("button", name=f"Details and actions for {title}").click()
        return page.get_by_role("dialog", name=f"Details and actions for {title}")

    with sending(page, "the end request"):
        menu(head, "Campaign: prose").get_by_role(
            "button", name="End session · 2 pages"
        ).click()
    [ended] = _requested(serve.page_dir, "end")
    assert (ended["page_key"], ended["title"]) == (baffles, "Campaign: prose")
    expect(head).to_contain_text("End requested")

    # A page beneath it closes alone, from its own `···`, and its row says so.
    beneath = page.locator(
        'lf-fleet [data-lf-row="beneath"]', has_text="Mount the poles"
    )
    with sending(page, "the close request"):
        menu(beneath, "Mount the poles").get_by_role(
            "button", name="Close page"
        ).click()
    [closed] = _requested(serve.page_dir, "close")
    assert (closed["page_key"], closed["title"]) == (poles, "Mount the poles")
    expect(beneath).to_contain_text("Close requested")

    # A session holding one page ends from that page's row, which stands for it.
    alone = page.locator(".lf-fleet-row-shell", has_text="Survey notes")
    actions = menu(alone, "Survey notes")
    expect(actions.get_by_role("button", name="Close page")).to_have_count(0)
    with sending(page, "the end request"):
        actions.get_by_role("button", name="End session").click()
    expect(actions).to_be_hidden()
    assert _requested(serve.page_dir, "end")[1]["page_key"] == survey
    expect(alone).to_contain_text("End requested")

    # Each request stands in the list as a row of its own once the user leaves the
    # sidebar.
    _leave_sidebar(page)
    requests = page.locator("lf-fleet .lf-fleet-request")
    expect(requests).to_have_text(
        [
            re.compile(r"^End Survey notes.*Requested"),
            re.compile(r"^Close Mount the poles.*Requested"),
            re.compile(r"^End Campaign: prose.*Requested"),
        ]
    )


# A session gaining or losing a page moves its rows, as a new row places at once, which
# the shift watch can't tell from a stray move; the test holds what that move must keep.
@pytest.mark.shifts_unsurveyed
def test_a_row_keeps_its_menu_as_its_session_gains_and_loses_a_page(browser, serve):
    fleet_url = serve(FLEET, packages=["ui", "fleet"], reading=False)
    origin = "{0.scheme}://{0.netloc}".format(urlsplit(fleet_url))
    prose = {"session": "prose", "name": "Campaign: prose"}
    arriving = _listed(origin, "b" * 32, "Fit the baffles", **prose)
    pages = [
        _listed(origin, "d" * 32, "Mount the poles", questions=("q1",), **prose),
        _listed(origin, "c" * 32, "Survey notes", state="running"),
    ]
    page = _listing(browser, pages)
    page.goto(fleet_url)
    wait_until_ready(page)

    row = page.locator(".lf-fleet-row-shell", has_text="Mount the poles")
    row.hover()
    row.get_by_role("button", name="Details and actions for Mount the poles").click()
    actions = page.get_by_role("dialog", name="Details and actions for Mount the poles")
    head = page.locator('lf-fleet [data-lf-row="session"]')

    # A second page puts the session's own row over the page's, and the page's row keeps
    # its menu open, now with what a page beneath its session offers.
    pages.append(arriving)
    expect(head).to_contain_text("Campaign: prose")
    expect(actions.get_by_role("button", name="Close page")).to_be_visible()
    # As the page leaves, the row stands for its session again, its menu still open.
    pages.remove(arriving)
    expect(head).to_have_count(0)
    expect(actions.get_by_role("button", name="End session")).to_be_visible()

    # Fleet's keys answer once the menu closes.
    page.keyboard.press("Escape")
    expect(row).to_have_attribute("data-lf-popover-open", "0")
    page.keyboard.press("j")
    expect(page.locator('lf-fleet .lf-fleet-row[aria-current="page"]')).to_have_text(
        re.compile(r"^Survey notes")
    )


def test_a_session_shows_what_it_has_changed(browser, serve):
    """Its row totals the lines that haven't landed, in place of its age, and its menu has
    a line for each worktree or branch with lines or landed, whatever pages the session
    holds. A page beneath a session's row shows neither."""
    fleet_url = serve(
        FLEET.replace('id="fleet"', 'id="fleet" sessions="fleet-sessions"'),
        packages=["ui", "fleet"],
        reading=False,
    )
    origin = "{0.scheme}://{0.netloc}".format(urlsplit(fleet_url))
    home = "/Users/max/workspace"

    def change(branch, added=0, removed=0, *, landed=False, repository="leaf", at=None):
        return {
            "path": at,
            "repository": repository,
            "branch": branch,
            "added": added,
            "removed": removed,
            "landed": landed,
        }

    long = "launch/uncut-film-at-every-size-the-page-can-take"
    sessions = {
        ("launch", "Campaign: launch"): [
            change("launch/thread-place", 1677, 283, at=f"{home}/leaf.thread-place"),
            change("launch/untouched", at=f"{home}/leaf"),
            change(long, 12, 3, landed=True),
            change(None, 5, at=f"{home}/leaf.trial"),
        ],
        ("solo", "Survey"): [change("survey", 3, 1, landed=True)],
        ("bare", "Count"): [
            change("one", 1),
            change("two", 0, 2, repository="site"),
        ],
    }
    page_data_model.cmd_data_set(
        serve.page_dir,
        "fleet-sessions",
        {
            "agent": None,
            "sessions": [
                {
                    "harness": "claude-code",
                    "session": session,
                    "name": name,
                    "cwd": home,
                    "changes": changes,
                }
                for (session, name), changes in sessions.items()
            ],
        },
    )
    held = {"session": "launch", "name": "Campaign: launch"}
    page = _listing(
        browser,
        [
            _listed(origin, "b" * 32, "Draw the place", questions=("q1",), **held),
            _listed(origin, "d" * 32, "Cut the film", **held),
            _listed(origin, "c" * 32, "Survey notes", session="solo", state="running"),
        ],
    )
    page.goto(fleet_url)
    wait_until_ready(page)

    def menu(row, title):
        row.hover()
        row.get_by_role("button", name=f"Details and actions for {title}").click()
        return page.get_by_role("dialog", name=f"Details and actions for {title}")

    head = page.locator('lf-fleet [data-lf-row="session"]')
    survey = page.locator(".lf-fleet-row-shell", has_text="Survey notes")
    expect(head.locator(".lf-fleet-sub-end")).to_have_text("+1,682 −283")
    expect(survey.locator(".lf-fleet-sub-end")).to_have_text("4m ago")

    # The entry with no lines that hasn't landed is left out.
    lines = menu(head, "Campaign: launch").get_by_role("listitem")
    expect(lines).to_have_text(
        ["launch/thread-place+1,677 −283", f"{long}landed", "leaf.trial+5 −0"]
    )
    # A name the menu cuts says itself whole to a resting pointer.
    cut = lines.nth(1).get_by_text(long)
    cut.hover()
    expect(cut).to_have_attribute("title", long)
    page.keyboard.press("Escape")

    beneath = page.locator('lf-fleet [data-lf-row="beneath"]', has_text="Cut the film")
    under = menu(beneath, "Cut the film")
    expect(under.get_by_role("button", name="Close page")).to_be_visible()
    expect(under.get_by_role("list")).to_have_count(0)
    page.keyboard.press("Escape")

    expect(menu(survey, "Survey").get_by_role("listitem")).to_have_text("surveylanded")
    page.keyboard.press("Escape")

    # Where a list spans two repositories, each line names its own.
    page.get_by_role("button", name=re.compile(r"^Sessions without a page")).click()
    bare = page.locator(".lf-fleet-row-shell", has_text="Count")
    expect(bare.locator(".lf-fleet-sub-end")).to_have_text("+1 −2")
    expect(menu(bare, "Count").get_by_role("listitem")).to_have_text(
        ["leaf · one+1 −0", "site · two+0 −2"]
    )


def test_sessions_without_a_page_ask_fleet_s_agent_to_get_one(browser, serve):
    fleet_url = serve(
        FLEET.replace('id="fleet"', 'id="fleet" sessions="fleet-sessions"'),
        packages=["ui", "fleet"],
        reading=False,
    )
    origin = "{0.scheme}://{0.netloc}".format(urlsplit(fleet_url))
    importer = "a" * 32

    def running(session, name, harness, cwd):
        return {
            "harness": harness,
            "session": session,
            "name": name,
            "cwd": f"/Users/max/workspace/{cwd}",
            "changes": [],
        }

    page_data_model.cmd_data_set(
        serve.page_dir,
        "fleet-sessions",
        {
            "agent": None,
            "sessions": [
                running("cc-1", "restart-nudge-sessions", "claude-code", "aviary"),
                running("chat-1", "Count the visitors", "codex", "aviary.census"),
                # The importer's row names this session as its page's.
                running(f"session-{importer}", "Importer", "claude-code", "imp"),
            ],
        },
    )
    page = _listing(browser, [_listed(origin, importer, "Cut the importer over")])
    page.goto(fleet_url)
    wait_until_ready(page)

    # The group stands folded at the foot of the sidebar, counting the sessions that
    # hold no page Fleet lists, and opens on each, a session's row named with its
    # harness and place.
    group = page.get_by_role("button", name=re.compile(r"^Sessions without a page"))
    expect(group).to_have_attribute("aria-expanded", "false")
    expect(group.locator(".lf-fleet-band-count")).to_have_text("2")
    group.click()
    sessions = page.locator("lf-fleet .lf-fleet-band", has=group).locator(
        ".lf-fleet-row-shell"
    )
    expect(sessions).to_have_count(2)
    census = sessions.filter(has_text="Count the visitors")
    expect(census).to_contain_text("Codex · aviary · census")
    # The filter matches a session by what its entry says.
    page.get_by_role("searchbox", name="Filter pages").fill("Claude Code")
    expect(sessions).to_have_count(1)
    expect(sessions).to_contain_text("restart-nudge-sessions")
    page.get_by_role("searchbox", name="Filter pages").fill("")

    census.hover()
    census.get_by_role(
        "button", name="Details and actions for Count the visitors"
    ).click()
    with sending(page, "the ask"):
        page.get_by_role("button", name="Ask for a page").click()

    # The press records one request naming the session, which asks for the agent's
    # attention. The session says so, and the request stands in the sidebar as a row
    # once the user leaves it, until the agent answers.
    [detail] = _requested(serve.page_dir, "ask")
    assert (detail["harness"], detail["session"]) == ("codex", "chat-1")
    expect(census).to_contain_text("Page requested")
    _leave_sidebar(page)
    request = page.locator(
        ".lf-fleet-row", has_text="Ask Count the visitors for a page"
    )
    expect(request).to_be_visible()
    expect(request).to_contain_text("Requested")


def test_a_request_about_a_row_leaves_the_list_where_the_user_pressed(browser, serve):
    """End session at the head of the list and Ask for a page far down it each say there
    that the request was made, and leave the list and its filter as they stood; a
    second Ask while the first stands asks nothing; the requests' own rows join once
    the user leaves the sidebar."""
    fleet_url = serve(
        FLEET.replace('id="fleet"', 'id="fleet" sessions="fleet-sessions"').replace(
            "layout-full", "layout-workspace"
        ),
        packages=["ui", "fleet"],
        reading=False,
    )
    origin = "{0.scheme}://{0.netloc}".format(urlsplit(fleet_url))
    page_data_model.cmd_data_set(
        serve.page_dir,
        "fleet-sessions",
        {
            "agent": None,
            "sessions": [
                {
                    "harness": "codex",
                    "session": f"chat-{n}",
                    "name": f"Survey {n}",
                    "cwd": "/Users/max/workspace/aviary",
                    "changes": [],
                }
                for n in range(30)
            ],
        },
    )
    page = _listing(
        browser, [_listed(origin, f"{n:032x}", f"Feeder {n:02}") for n in range(30)]
    )
    page.goto(fleet_url)
    wait_until_ready(page)
    page.get_by_role("searchbox", name="Filter pages").fill("e")
    rows = page.locator("lf-fleet .lf-fleet-row-shell:not(.lf-fleet-request)")
    requests = page.locator("lf-fleet .lf-fleet-request")

    def holds_still(entry, press, what, says):
        before = entry.bounding_box()["y"]
        with sending(page, what):
            press()
        expect(entry).to_contain_text(says)
        assert entry.bounding_box()["y"] == pytest.approx(before, abs=1)
        expect(page.get_by_role("searchbox", name="Filter pages")).to_have_value("e")

    feeder = rows.filter(has_text="Feeder 02")
    feeder.hover()
    feeder.get_by_role("button", name="Details and actions").click()
    end = page.get_by_role("button", name="End session")
    holds_still(feeder, end.click, "the end request", "End requested")

    survey = rows.filter(has_text="Survey 20")
    survey.scroll_into_view_if_needed()
    actions = survey.get_by_role("button", name="Details and actions for Survey 20")
    ask = page.get_by_role("button", name="Ask for a page")

    def ask_again():
        survey.hover()
        actions.click()
        # The press stands for the request until the agent answers, so it is not
        # `disabled`, which would stop it from closing the menu.
        ask.click(force=True)

    holds_still(survey, ask_again, "the ask", "Page requested")
    ask_again()
    expect(requests).to_have_count(0)
    _leave_sidebar(page)
    expect(requests).to_have_count(2)


def test_a_ring_turns_on_a_working_session_whose_counts_look_like_any_other(
    browser, serve
):
    """A terminal wait with open questions draws `>_` beside the Questions count. A
    running session's row draws a turning ring, and the count of a page beneath it looks
    the same as the count of a session that isn't running."""
    fleet_url = serve(FLEET, packages=["ui", "fleet"], reading=False)
    origin = "{0.scheme}://{0.netloc}".format(urlsplit(fleet_url))
    prose = {"session": "prose", "name": "Campaign: prose"}
    page = _listing(
        browser,
        [
            _listed(
                origin,
                "a" * 32,
                "Fit the baffles",
                questions=("q1", "q2"),
                state="running",
                intervention="terminal",
            ),
            _listed(origin, "d" * 32, "Draft the minutes", questions=("q1",), **prose),
            _listed(origin, "e" * 32, "Review the schema", state="running", **prose),
        ],
    )
    page.goto(fleet_url)
    wait_until_ready(page)

    baffles_counts = page.locator(".lf-fleet-row", has_text="Fit the baffles").locator(
        ".lf-fleet-count"
    )
    expect(baffles_counts).to_have_text([">_", "2"])

    ring = page.locator(".lf-fleet-row", has_text="Campaign: prose").locator(
        ".lf-fleet-mark"
    )
    assert ring.evaluate(
        "mark => mark.getAnimations().map(({ playState }) => playState)"
    ) == ["running"]
    minutes_count = page.locator(".lf-fleet-row", has_text="Draft the minutes").locator(
        ".lf-fleet-count"
    )
    ground = baffles_counts.last.evaluate("count => getComputedStyle(count).background")
    expect(minutes_count).to_have_css("background", ground)
