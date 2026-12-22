"""Live version, report, replay, and projection tests."""

import json
import re
import threading

import pytest
from click.testing import CliRunner
from in_page import widget_verbs
from interact_support import (
    ROOT,
    WIDGET_FIXTURES,
    add_test_widget,
    append_carried_log_record,
    append_command,
    record_claim,
    running_http_server,
    trial_family,
    working,
)
from playwright.sync_api import expect
from render_cases_interaction import (
    ACTIONS_IN_FORCE,
    COMMAND_HUB_EXAMPLE,
    IN_FORCE_PAGE,
    LIVE_V1,
    LIVE_V2,
    LIVE_V3,
    RELATIVE_WIDGET_MODULE,
    RELATIVE_WIDGET_PAGE,
    THREAD_QUESTIONS,
    TWO_HOLDER_PAGE,
    TWO_HOLDER_SPARE_PAGE,
    drifting_widget,
    executable_revision,
    live_url,
)
from render_cases_navigation import (
    call_diff,
    call_node,
    painted,
    value_digest,
)
from render_harness import (
    EXAMPLE_PACKAGES,
    IMPORTER_CARD,
    REPLAYED_PAGE,
    REPLY_HOST_PAGE,
    ROW_STANDS,
    TOKEN,
    expect_on_me,
    expect_questions_answered,
    holding,
    leaf_page,
    names,
    nudge,
    open_latest,
    open_page,
    page_comment,
    page_declarations,
    panel_field,
    panel_view,
    resized,
    root_overflow,
    round_trip,
    selection_field,
    sending,
    stamp_page,
    told,
    wait_for_revision,
    write,
)

from journeys import first_thread_head
from leaf.base import files as files_model
from leaf.commands import cli as cli_model
from leaf.log import event_log as events_model
from leaf.pages import hosting as hosting_model
from leaf.pages.page_snapshot import capture_page_snapshot
from leaf.pages.render_check import version as render_check_model
from leaf.pages.render_check.preview import preview_server
from leaf.pages.render_check.readings import undeclared_attributes
from leaf.records import page_data as page_data_model
from leaf.serving import http as http_model
from leaf.source import render_probes as render_probes_model
from leaf.source import structure as structure_model
from leaf.source import vocabulary as vocabulary_model
from leaf.source.render_probes import rendered, wait_until_ready
from leaf_dev.browser import (
    PANEL_THREAD,
    ticked,
)

pytestmark = pytest.mark.shifts_unsurveyed

from browser.threads import open_panel_thread


def test_the_render_check_reports_a_server_that_stops_answering(
    browser, tmp_path, monkeypatch
):
    """A read that never comes back is a sentence, not a hang.

    `page.evaluate` sends the driver no timeout at all: an evaluate awaiting a fetch
    that never answers keeps running. So a document the gate fetched inside the page,
    from a server that accepted the request and then went quiet, would leave
    `page check --render` running with nothing printed, which is the one failure a user
    cannot tell from slowness: the gate stopping is loud, and the gate never stopping
    looks like a slow machine.

    Stall the gate's second read of this version, after its first read delivered the
    page. Stalling that first read would wedge navigation instead and report the
    banner the gate never saw. Only the stalled read's deadline is shortened, since
    its answer never comes: the number is not the subject, the bound is. Every other
    read and probe keeps the suite's deadline, so a slow machine still renders.
    """
    monkeypatch.chdir(tmp_path)
    bounded = render_check_model.served
    shortened = []

    def served(page, url, path, timeout_ms=None):
        if path == "/versions/v2.html" and not shortened:
            shortened.append(path)
            timeout_ms = 1500
        return bounded(page, url, path, timeout_ms)

    monkeypatch.setattr(render_check_model, "served", served)
    d = tmp_path / "page"
    assert CliRunner().invoke(cli_model.cli, ["page", "init", str(d)]).exit_code == 0
    for _ in (1, 2):
        stamp_page(d, REPLY_HOST_PAGE, "t")

    delivered = threading.Event()
    asked = threading.Event()
    release = threading.Event()

    class Stalls(http_model.PageEndpoint):
        """Delivers the document, then accepts and drops the gate's file read."""

        def _get(self):
            if self.path.startswith("/versions/v2.html"):
                if not delivered.is_set():
                    delivered.set()
                elif not asked.is_set():
                    asked.set()
                    release.wait()
                    return None
                else:
                    # The next render attempt begins after the bounded read timed out.
                    release.set()
            return super()._get()

    httpd = hosting_model.LeafHTTPServer(
        ("127.0.0.1", 0), http_model.page_endpoint(d, TOKEN, endpoint=Stalls)
    )
    with running_http_server(httpd):
        try:
            failures = render_check_model.render_revision(
                browser,
                f"http://127.0.0.1:{httpd.server_address[1]}/versions/v2.html?t={TOKEN}",
            ).findings
        finally:
            release.set()

    assert asked.is_set(), "nothing ever asked for the stalled file, so nothing stalled"
    assert failures and all(f.code == "server-stopped" for f in failures), (
        f"a wedged server has to come back as its finding, and this came back as {failures}"
    )


def test_render_allows_authored_state_the_log_replays_over(browser, serve):
    """A revision may change its baseline while the recorded decision still paints.

    Historical state is a complete-state fold, not permission to edit. Placement
    belongs to the new authored container when its contents change.
    """
    url = serve(REPLAYED_PAGE)
    d = serve.page_dir
    for widget, action, detail, word in [
        ("approach", "choose", {"value": ["opt-shim"]}, {"answered": True}),
        (
            "work",
            "move",
            {"unit": "card-importer", "value": "col-done", "rank": "0i"},
            {},
        ),
    ]:
        append_command(
            d,
            {
                "kind": "action",
                "author": "user",
                "revision": 1,
                "widget": widget,
                "verb": action,
                "detail": detail,
                **word,
            },
        )

    # v2 changes the baseline pick and the card's column order. Rendering remains
    # valid: the user's choice paints over the baseline; the new order is authored.
    # A version that honors either decision, or says nothing of one, is the weaker
    # case of the same rule.
    contradicted = REPLAYED_PAGE.replace(
        'id="opt-stage"', 'id="opt-stage" selected'
    ).replace(IMPORTER_CARD, "")
    contradicted = contradicted.replace(
        "</lf-card></lf-column>", f"</lf-card>{IMPORTER_CARD}</lf-column>"
    )
    document = structure_model.SourceDocument(contradicted)
    revision = files_model.latest_revision(d)
    assert revision is not None
    snapshot = capture_page_snapshot(d, document, revision + 1, url="/")
    with preview_server(d, snapshot) as at:
        reading = render_check_model.render_revision(browser.unwatched, at)
    assert reading.failures == []
    stamp_page(d, contradicted, "t")
    page = open_page(browser, url.replace("v1.html", "v2.html"))
    expect(page.locator("#opt-shim")).to_have_attribute("selected", "")
    expect(page.locator("#opt-stage")).not_to_have_attribute("selected", "")


def test_the_render_check_applies_every_action_in_force_a_second_time(
    browser, serve, tmp_path, monkeypatch
):
    """Absoluteness is what makes a fold a fold, and it is the one thing about a widget
    module no reading of a rendered page can see: a relative implementation renders
    perfectly and costs the user their gesture later, on the poll that replays it. So
    the gate applies each action in force again and asks what moved, and the page's
    composed vocabulary has nothing to do — a card placed where it already is, a pick set to
    what it already holds, a body assigned the words it already reads.

    The corpus cannot say this on its own: `test_page_fixture_renders` serves every page
    under a log holding one note, so the fold is empty there and the reading passes
    without applying anything. This page is the log the examples haven't got, and the
    floor is that the state in force covers every verb the registry declares — a verb
    added without an event here fails rather than going unexercised.

    Beside that clean vocabulary stands the bug-back for the module contract's first
    state rule, and for both readings the gate takes of it: a project widget that steps
    its count from the count it reads and appends its caption to the caption it reads,
    right once and wrong every time after. Its findings name the widget, both verbs, and
    what moved, and they are the only findings. Two verbs on one unit exercise the two
    readings that catch different things: the count is markup, so `shallowSigs` sees
    it; the caption is text, which that signature excludes on purpose, so only the
    verb's declared record form reaches it."""
    monkeypatch.chdir(tmp_path)
    add_test_widget(tmp_path / ".leaf", "lf-tally", upgrade=True)
    registry_path = tmp_path / ".leaf" / "registry.json"
    declarations = json.loads(registry_path.read_text())
    declarations["lf-tally"]["attributes"]["properties"]["count"] = {
        "type": "string",
        "pattern": "^[0-9]+$",
    }
    declarations["lf-tally"]["attributes"].setdefault("required", []).append("count")
    declarations["lf-tally"]["content"] = "data"
    declarations["lf-tally"]["example"] = (
        '<lf-tally id="tally-example" count="0"><pre>Nothing yet.</pre></lf-tally>'
    )
    # The registry holds a widget-unit verb to the attribute a version retracts a
    # decision with, so a state channel arrives with its way out of one.
    declarations["lf-tally"]["attributes"]["properties"]["restated"] = {
        "type": "boolean"
    }
    declarations["lf-tally"]["verbs"] = {
        "step": {
            "unit": "widget",
            "record": {"kind": "value", "attr": "count"},
        },
        "caption": {
            "unit": "widget",
            "record": {"kind": "body"},
        },
    }
    registry_path.write_text(json.dumps(declarations, indent=2))
    (tmp_path / ".leaf" / "widgets" / "lf-tally.js").write_text(RELATIVE_WIDGET_MODULE)
    tallies = RELATIVE_WIDGET_PAGE[
        RELATIVE_WIDGET_PAGE.index(
            '<lf-tally id="tally-fitted"'
        ) : RELATIVE_WIDGET_PAGE.rindex("</lf-tally>") + len("</lf-tally>")
    ]
    url = serve(
        IN_FORCE_PAGE.replace("</main>", tallies + "</main>"),
        packages=(*EXAMPLE_PACKAGES, ROOT / "tests/fixtures/packages/work", "./.leaf"),
    )
    relative_actions = [
        ("tally-fitted", "step", {"value": "3"}, {}),
        ("tally-fitted", "caption", {"value": "Two greys at the north feeder."}, {}),
    ]
    for widget, action, detail, word in [*ACTIONS_IN_FORCE, *relative_actions]:
        append_command(
            serve.page_dir,
            {
                "kind": "action",
                "author": "user",
                "revision": 1,
                "widget": widget,
                "verb": action,
                "detail": detail,
                **word,
            },
        )
    # The agent channel through its own door, which is the only way a report is
    # written: both channels replay, so both rest on the same contract. A roster row
    # carries recorded state and a generated clause under one verb, so re-applying has
    # to leave both where they stand. Splitting the clause into another verb would make
    # the two reports compete for one fold key.
    for widget, verb, fields in [
        ("ab-baffles", "status", ["value=done"]),
        ("ab-wren", "state", ["value=blocked", "text=waiting on the fixture"]),
    ]:
        sent = CliRunner().invoke(
            cli_model.cli,
            ["page", "report", str(serve.page_dir), widget, verb, *fields],
        )
        assert sent.exit_code == 0, sent.output

    page = open_page(browser, url)
    in_force_ids = sorted(
        {
            widget
            for widget, _action, _detail, _word in [
                *ACTIONS_IN_FORCE,
                *relative_actions,
            ]
        }
        | {"ab-baffles", "ab-wren"}
    )
    # Each action in force, on the whole widget or on one of its units.
    in_force = [
        (
            widget,
            page.locator(f"#{widget}").evaluate("el => el.localName"),
            verb,
            action,
        )
        for widget in in_force_ids
        for verb, held in widget_verbs.verbs(page.locator(f"#{widget}")).items()
        for action in (
            held["units"].values() if held["units"] is not None else [held["action"]]
        )
        if action
    ]
    page.close()
    registry = vocabulary_model.load_registry(serve.page_dir)
    declared = {
        (tag, verb)
        for tag, entry in registry.items()
        if tag.startswith("lf-")
        for verb in entry.get("verbs", {})
    }
    assert {(tag, verb) for _id, tag, _key, verb in in_force} == declared, (
        "the gate applies the state in force, so a declared verb missing from it is a "
        f"verb nothing here re-applies: page holds {in_force}, registry declares "
        f"{sorted(declared)}"
    )
    assert {
        (key, action) for widget, _tag, key, action in in_force if widget == "ab-pick"
    } == {("choose", "choose"), ("answer", "answer"), ("add", "add")}
    failures = render_check_model.render_revision(browser, url).failures
    assert [
        (f.at, f.values["changed"]) for f in failures if f.code == "relative-render"
    ] == [
        ("<lf-tally id=tally-fitted>", ["tally-fitted", "body text"]),
        ("<lf-tally id=tally-seen>", ["body text"]),
    ], failures
    # The relative widget's appended caption is its own fault in other readings too;
    # the current vocabulary beside it leaves the gate nothing to say.
    assert all(names(f, "lf-tally") for f in failures), failures


def test_the_render_check_reads_a_page_that_has_finished_arriving(
    browser, serve, tmp_path, monkeypatch
):
    """A page finishes twice, and the second ending arrives moving.

    `data-lf-upgraded` is the first: every widget upgraded, the geometry final. The
    first read starts earlier but its answer cannot apply before that boundary, so a
    gate reading there can still read the authored page — here, a widget standing 120px
    out of place with its words over the paragraphs below it.
    `data-lf-applied` is the second, and the frame it lands in is the first frame of the
    move it describes: a read that brings nothing presents the authored page
    deliberately, so the replay after it crosses the presentation boundary and moves
    rather than teleports.

    Both windows are load-shaped — a busy server, a few hundred milliseconds — which
    is how this page can pass at a desk and report words drawn over words under a
    full suite. Holding the action back until the page's first read has answered, and
    the gate's own read until the action is in, makes the window the same every run:
    the page reads as broken for about three seconds, and the gate must have nothing
    to say about it. Either wait on its own leaves this failing."""
    # For the page directory and its vendored layer; this test serves it itself.
    serve(
        drifting_widget(tmp_path, monkeypatch), packages=(*EXAMPLE_PACKAGES, "./.leaf")
    )
    landed = []
    # The action is in the log and the gate may read it. Both halves of the window are
    # this one fact, so the hold below and the append are the same statement made twice.
    arrived = threading.Event()
    expired = []
    settle = {
        "kind": "action",
        "author": "user",
        "revision": 1,
        "widget": "drift-note",
        "verb": "settle",
        "detail": {"value": "0"},
    }

    class TheLogArrivesLate(http_model.PageEndpoint):
        """The action reaches the log between the page's first read and the gate's.

        A page whose first read brings nothing is presented on the authored markup
        deliberately, so the replay that follows is past the presentation boundary
        and moves rather than teleports. The page's read is told from the gate's own
        reading of the same document by the Referer a page fetch carries and an
        APIRequestContext does not: the action goes in behind the page's read, and
        the gate's is held until it has, so the gate always sees a log with the action
        in it and always has a caught-up stamp to wait for.

        Holding it is the whole arrangement rather than a margin. The page stamps
        itself upgraded without awaiting its first read, so the gate is free to reach
        `/api/state` while that read is still in flight — and under a busy server it
        does, whereupon it counts an empty log, waits for nothing, and reads the page
        mid-move. That is this test's own failure and not the gate's."""

        def _get(self):
            state_read = self.path.startswith("/api/state")
            page_read = state_read and self.headers.get("Referer")
            # Bounded, and inside the gate's own deadline for a served document: a
            # runtime that stopped reading state at startup is named by the assertion
            # below rather than by a gate whose server appeared to stop answering.
            held_for = render_probes_model.SERVED_TIMEOUT_MS / 2000
            if state_read and not page_read and not arrived.wait(held_for):
                expired.append(self.path)
            answer = super()._get()
            if page_read and not landed:
                landed.append(self.headers["Referer"])
                append_command(serve.page_dir, settle)
                arrived.set()
            return answer

    httpd = hosting_model.LeafHTTPServer(
        ("127.0.0.1", 0),
        http_model.page_endpoint(serve.page_dir, TOKEN, endpoint=TheLogArrivesLate),
    )
    with running_http_server(httpd):
        late = f"http://127.0.0.1:{httpd.server_address[1]}/versions/v1.html?t={TOKEN}"
        failures = render_check_model.render_revision(browser, late).failures
    # The window first, because the gate's verdict on a window that never opened says
    # nothing: an empty log is a page with nothing to replay and nothing to report.
    assert landed and "/versions/v1.html" in landed[0], (
        "the action never went in behind the page's first read, so the window this "
        f"rests on never opened: {landed}"
    )
    assert not expired, (
        "the gate's read was released by the 10s bound rather than by the append, so "
        f"it read a log with nothing in it to wait for: {expired}"
    )
    assert failures == []


def test_a_moved_card_identifies_its_user_origin_across_tabs(browser, serve):
    """A move outlives its notice: the card the user moved stays explicitly
    identified as overriding authored placement in the tab that moved it and in a fresh
    replay alike, because the runtime compares the page's state against the version's
    own snapshot rather than remembering who wrote what. The runtime's quiet word and
    Page Map row carry that origin while the grip names the move and its destination.
    The card the move displaced stays unmarked — the log named one card, not its
    neighbours. The honoring version says the state itself, so on it the
    disagreement and both renderings are gone."""
    url = serve(REPLAYED_PAGE)
    record_claim(serve.page_dir)
    page = open_page(browser, url)

    # The keyboard gesture takes the same #send path as a drag. The sender's own
    # replay is a no-op, which is exactly the case the version snapshot covers.
    page.get_by_role("button", name="Move: Wire the importer — Doing").focus()
    page.keyboard.press("Enter")
    page.keyboard.press("ArrowRight")
    page.keyboard.press("Enter")
    expect(page.locator("#card-importer")).to_have_attribute(
        "data-lf-user-override", "1"
    )
    expect(page.locator("#card-notes")).not_to_have_attribute(
        "data-lf-user-override", "1"
    )
    expect(
        page.get_by_role(
            "button",
            name="Move: Wire the importer — Done",
            exact=True,
        )
    ).to_be_visible()

    # A fresh tab reads the same fact from replay alone, and paints both its Page Map
    # reading and its durable spoken state.
    second = open_page(browser, url)
    expect(second.locator("#card-importer")).to_have_attribute(
        "data-lf-user-override", "1"
    )
    expect(second.locator("#card-importer .lf-quiet")).to_have_text("my change")
    expect(
        second.get_by_role(
            "button",
            name="Move: Wire the importer — Done",
            exact=True,
        )
    ).to_be_visible()
    # The Page Map names the move once: while the agent owes it an answer, under the
    # row saying the move was sent, which is the user's change as much as its own row.
    second.keyboard.press("g")
    second.keyboard.press("Shift+p")
    expect(
        second.get_by_role("button", name=re.compile(r"^Show Queued for "))
    ).to_be_visible()
    expect(
        second.get_by_role("button", name=re.compile(r"^Show My change"))
    ).to_have_count(0)
    second.keyboard.press("Escape")
    assert (
        second.locator("#card-importer").evaluate(
            "el => getComputedStyle(el).outlineStyle"
        )
        == "none"
    )
    second.evaluate("""() => {
        window.__originWrites = [];
        new MutationObserver(records => {
            window.__originWrites.push(...records.map(record => record.target.id));
        }).observe(document.getElementById('work'), {
            subtree: true, attributes: true, attributeFilter: ['data-lf-user-override'],
        });
    }""")
    ticked(second)
    assert second.evaluate("() => window.__originWrites") == [], (
        "an unchanged heartbeat rewrote the origin marks and woke the board's "
        "card-name observer"
    )

    # The honoring version authors the card where the user put it; replay
    # no-ops against it and the mark has nothing left to say.
    d = serve.page_dir
    honored = REPLAYED_PAGE.replace(IMPORTER_CARD, "").replace(
        'label="Done">', f'label="Done">{IMPORTER_CARD}'
    )
    stamp_page(d, honored, "t")
    third = open_page(browser, url.replace("v1.html", "v2.html"))
    expect(third.locator("#col-done #card-importer")).to_be_visible()
    # Absence only counts once replay has decided every action.
    third.wait_for_function("() => document.body.dataset.lfApplied === '1'")
    expect(third.locator("#card-importer")).not_to_have_attribute(
        "data-lf-user-override", "1"
    )
    expect(third.locator("#card-importer .lf-quiet")).to_have_count(0)
    expect(
        third.get_by_role("button", name="Move: Wire the importer — Done", exact=True)
    ).to_be_visible()


def test_a_settled_third_party_holder_wears_the_layers_mark(
    browser, serve, tmp_path, monkeypatch
):
    """A settlement is the layer's rendering of the log's decision, never a module's
    duty: the trial's module is the test wrapper's, which only defines the
    element — a plain custom element with no `render()` of its own — and
    once its decision replays the holder wears
    data-lf-state, the retired slot is marked and hidden by the theme's one generic
    rule, and the quote anchored in it detaches instead of pointing at words the
    page's reading has dropped. The mark and the hide are not each holder module's
    own duty, which the module contract and the key table would state and nothing
    enforce, so the first family that forgot would split the page's reading from the
    file's in silence; nor does the layer paint them only through a controller the
    module subscribes to, which leaves the same duty under another name. The second
    half drives it all back out: the fold
    keeps the last surviving action per verb and unit, so a decision on an outcome
    that settles nothing displaces the one before it, and the mark, the marker and
    the hide follow it."""
    monkeypatch.chdir(tmp_path)
    trial_family(tmp_path)
    module = (tmp_path / ".leaf" / "widgets" / "lf-trial.js").read_text()
    assert "render(" not in module, "the holder's module must leave the mark to Leaf"

    url = serve(
        TWO_HOLDER_PAGE,
        anchored=[("th-next", "warmed on the first request")],
        packages=(*EXAMPLE_PACKAGES, "./.leaf"),
    )
    append_command(
        serve.page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "th-cache",
            "verb": "decide",
            "detail": {"outcome": "shelve"},
        },
    )
    page = open_page(browser, url)
    expect(page.locator("#th-cache")).to_have_attribute("data-lf-state", "shelve")
    expect(page.locator("#th-cache lf-proposed")).to_be_hidden()
    expect(first_thread_head(page, serve.page_dir)).to_have_attribute(
        "data-lf-detached", ""
    )
    assert painted(page, "lf-mark") == "", (
        "the quote matched inside a slot the logged decision retired: nothing wrote "
        "the settlement mark for a module that doesn't"
    )
    assert not any(
        event["kind"] == "reanchor"
        for event in events_model.read_events(serve.page_dir)
    ), (
        "reading an unchanged revision must not persist a temporary decision's detachment"
    )
    page.close()

    # The mark follows the fold out as well as in: the file's current state is the
    # last surviving action per verb and unit, so a decision on an outcome that
    # settles nothing displaces the one before it, and a mark left in place would
    # silence a slot the log has handed back.
    append_command(
        serve.page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "th-cache",
            "verb": "decide",
            "detail": {"outcome": "pause"},
        },
    )
    page = open_page(browser, url)
    assert page.locator("#th-cache").get_attribute("data-lf-state") is None
    expect(page.locator("#th-cache lf-proposed")).to_be_visible()
    expect(first_thread_head(page, serve.page_dir)).not_to_have_attribute(
        "data-lf-detached", ""
    )
    assert painted(page, "lf-mark") != "", (
        "the displaced decision's slot is back on the page, so its quote must "
        "anchor again"
    )


def test_the_render_check_holds_a_settled_slot_to_the_logs_decision(
    browser, serve, tmp_path, monkeypatch
):
    """Bug-back for the settlement reading, in both directions. The bare family first
    proves the gate accepts a holder that brings nothing of its own — the layer's
    default hide is the whole of its disappearance. Then two independent faults go in
    together. The page's own unlayered style outranks the one generic hide rule,
    standing in for whatever re-shows a retired slot (a later layer's rule
    outranking the default, a module re-showing what it folded): the words stay on
    screen where the user can select what no comment can anchor to, and the gate
    must say so. And the page's own module for the family marks every trial after
    the controller publishes: on the undecided
    spare that is a settlement the log never decided, styling as settled words the
    page still reads, and the gate must say that too. Both failures render perfectly, which
    is why each is put back deliberately."""
    monkeypatch.chdir(tmp_path)
    trial_family(tmp_path)

    url = serve(TWO_HOLDER_SPARE_PAGE, packages=(*EXAMPLE_PACKAGES, "./.leaf"))
    append_command(
        serve.page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "th-cache",
            "verb": "decide",
            "detail": {"outcome": "shelve"},
        },
    )
    assert render_check_model.render_revision(browser, url).failures == []

    module = serve.page_dir / "page" / "widgets" / "lf-trial.js"
    module.parent.mkdir(parents=True, exist_ok=True)
    module.write_text((WIDGET_FIXTURES / "false-settlement-trial.js").read_text())
    stamp_page(
        serve.page_dir,
        (serve.page_dir / "index.html")
        .read_text()
        .replace(
            "</head>", "<style>[data-lf-retired] { display: block; }</style>\n</head>"
        ),
        "capture the visible settled slot and the false settlement mark",
    )
    failures = render_check_model.render_revision(browser, live_url(url)).failures
    assert any(
        failure.code == "retired-slot"
        and failure.at == "<lf-trial id=th-cache>"
        and (failure.values["outcome"], failure.values["slot"])
        == ("shelve", "lf-proposed")
        for failure in failures
    ), failures
    assert any(
        failure.code == "settlement-mark"
        and failure.at == "<lf-trial id=th-spare>"
        and (failure.values["mark"], failure.values["outcome"]) == ("shelve", None)
        for failure in failures
    ), failures


def test_a_followed_link_arrives_as_a_fresh_load_of_it_does(browser, serve):
    """A link followed on the page and the same URL opened in a new tab are one
    destination, so they arrive alike: the worker's worktree sits in a disclosure
    the command hub keeps shut, and the browser's own jump landed on nothing where
    the fresh load revealed it. Back then returns the user to where they pressed,
    and Forward to the link's entry after the disclosure is shut again arrives
    there as well: the offset that entry was left at was read over the open
    disclosure, and restoring it over the shut one landed further down the page
    with the worktree still hidden."""
    url = live_url(serve(COMMAND_HUB_EXAMPLE))
    shown = """(id) => { const t = document.getElementById(id);
                         const r = t.getBoundingClientRect();
                         return t.checkVisibility() && r.top >= 0 && r.bottom <= innerHeight
                           && r.top < 150; }"""

    fresh = open_page(browser, f"{url}#tree-w-5")
    fresh.wait_for_function(shown, arg="tree-w-5")
    fresh.close()

    page = open_page(browser, url)
    assert not page.evaluate(shown, "tree-w-5")
    link = page.locator('a[href="#tree-w-5"]')
    link.scroll_into_view_if_needed()
    pressed_at = page.evaluate("() => document.scrollingElement.scrollTop")
    link.click()
    page.wait_for_function(shown, arg="tree-w-5")

    # Shut again and followed again: a press on a link to the fragment the page already
    # shows is still a trip there.
    worker = page.locator("#w-5 summary:has(.atlas-worker-state)")
    worker.click()
    expect(page.locator("#tree-w-5")).to_be_hidden()
    link.click()
    page.wait_for_function(shown, arg="tree-w-5")

    page.go_back()
    page.wait_for_function(
        "(at) => Math.abs(document.scrollingElement.scrollTop - at) <= 1",
        arg=pressed_at,
    )

    worker.click()
    expect(page.locator("#tree-w-5")).to_be_hidden()
    page.go_forward()
    page.wait_for_function(shown, arg="tree-w-5")


def test_a_thread_question_waits_until_answered(browser, serve):
    """A question in a thread is one of the page's questions — a question for the user
        wherever it stands — and `m` reaches it. A single-answer group
    is answered by its pick, as on the page; a `multiple` group's toggles each reach the
    agent live, so only its Done press closes it, as an `answer` action
    the group says answers a `multiple` group. The thread's own reply box is
    the words'
        home, so the group brings no box of its own. `g T` leaves option-digit scope for
    Threads, while `t` reaches a particular thread and `c` reaches its reply box.

    The answer is said once, when the log takes it. The log is where it is recorded,
    and the group's own markup stays the author's: a module writes there only where the
    registry declares the attribute as a record form, which a thread verb can never
    have, no version being able to carry a thread's markup."""
    url = serve(REPLY_HOST_PAGE)
    for event in THREAD_QUESTIONS:
        append_carried_log_record(serve.page_dir, event)
    page = open_page(browser, url, init_script=ROW_STANDS)
    expect_questions_answered(page, "0/2")

    page.keyboard.press("m")
    one = page.locator(f'{PANEL_THREAD}[data-lf-thread="c-which"]')
    expect(one).to_be_visible()
    # The arrival stands on the question's own region; its picks are the next Tab stops.
    expect(page.locator("#tq-one-decision")).to_be_focused()
    page.keyboard.press("Tab")
    expect(page.locator("#tq-one .lf-pick").first).to_be_focused()
    reply = panel_field(page)
    page.keyboard.press("Enter")
    expect(reply).to_be_focused()
    expect(reply).to_have_attribute("name", "reply")
    expect(page.locator("#tq-one lf-option[selected]")).to_have_count(0)
    # The box hands the user back to the thread it belongs to, which is the
    # container it is part of rather than the pick they pressed Enter from.
    page.keyboard.press("Escape")
    expect(one).to_be_focused()

    page.locator("#tq-redis").click()
    expect_questions_answered(page, "1/2")

    open_panel_thread(page, "c-any")
    expect(page.locator("#tq-set .lf-done")).to_be_visible()

    # The group's hairline stands between the cells, so the Done press keeps its own
    # frame whole. Drawn on the press instead, the divider recolored its top edge and
    # left the seam above it to nothing.
    assert page.locator("#tq-set .lf-done").evaluate(
        """el => { const s = getComputedStyle(el);
                   return s.borderTopColor === s.borderBottomColor
                       && s.borderTopWidth === s.borderBottomWidth; }"""
    ), "the group's divider recolors the Done press's own frame"

    # And it butts that hairline, like every other cell of the control. This is the one
    # place the reading is asked at all: the joined-cell readings in the render check see
    # a served version, and a thread group lives in the panel the runtime builds, so the
    # gate never reaches it. The group is a grid and stretches the press to the full
    # column, so an 8px margin of the press's own draws a hairline with dead ground
    # under it, on every thread the agent asks a set question in.
    seam = page.locator("#tq-set").evaluate(
        """el => { const done = el.querySelector('.lf-done');
                   // A thread's group draws no add field, so the cell above Done is
                   // its last option.
                   const last = [...el.querySelectorAll('lf-option')].at(-1);
                   const a = last.getBoundingClientRect();
                   const b = done.getBoundingClientRect();
                   return {gap: Math.round((b.top - a.bottom) * 10) / 10,
                           stretched: Math.abs(a.width - b.width) < 1}; }"""
    )
    assert seam["stretched"], (
        "the Done press no longer fills the column, so what follows is about a shape "
        "this test no longer describes"
    )
    # The hairline is the group's ground in a 1px gap; more is dead ground.
    assert seam["gap"] < 1.5, (
        f"the hairline above the Done press floats {seam['gap']}px above it"
    )

    page.locator("#tq-logs").click()
    expect(page.locator("#tq-logs")).to_have_attribute("selected", "")
    expect_questions_answered(page, "1/2")
    with sending(page, "the answer"):
        page.locator("#tq-set .lf-done").click()
    expect_questions_answered(page, "2/2")
    expect(page.locator("#tq-set .lf-done")).to_have_attribute("aria-pressed", "true")
    expect(page.locator(".lf-live")).to_have_text("Marked answered")
    # Said once, by the log's answer. An `answered` attribute on the group would say it
    # again in the author's namespace, where the entry admits nothing undeclared and no
    # version could ever have carried a record of a thread verb — invisible to every
    # consumer but shallowSigs, which reads what no version can assert as state one
    # authored.
    assert undeclared_attributes(page, page_declarations(page)) == [], (
        "the Done press left an attribute on a widget its entry never declared"
    )
    actions = [
        e for e in events_model.read_events(serve.page_dir) if e["kind"] == "action"
    ]
    assert actions[-1]["widget"] == "tq-set" and actions[-1]["verb"] == "answer"
    assert actions[-1]["detail"] == {}

    # And a second tab reads it off the log, which is the only place it is written.
    # A user who made no gesture gets the same pressed press and the same closed
    # decision — replay is what puts it there, and the one representation is what replay
    # writes, so there is nothing for a version or a markup copy to fall behind. A
    # message's widgets draw where its thread is open, so the tab opens it to look.
    other = open_page(browser, url, init_script=ROW_STANDS)
    expect_questions_answered(other, "2/2")
    open_panel_thread(other, "c-any")
    expect(other.locator("#tq-set .lf-done")).to_have_attribute("aria-pressed", "true")
    assert undeclared_attributes(other, page_declarations(other)) == [], (
        "replaying the answer left an attribute the entry never declared"
    )
    other.close()

    # Taking back a recordless chrome answer rebuilds its authored controls at once —
    # the withdrawal is the user's own gesture on their own widget. The selection is
    # another verb, so it survives that rebuild. Whether the decision is open again is
    # the group's own word, which the withdrawal carries, so the count moves at once,
    # while the withdrawal is still held at the wire, and the log's reading agrees. In
    # particular, the surviving `choose` action cannot answer a `multiple` set, which
    # says it is answered only while its Done stands.
    held = []
    page.route("**/api/event", lambda route: held.append(route))
    with page.expect_request("**/api/event"):
        page.keyboard.press("ControlOrMeta+z")
    expect(page.locator("#tq-set .lf-done")).to_have_attribute("aria-pressed", "false")
    expect(page.locator("#tq-logs")).to_have_attribute("selected", "")
    expect(page.locator("#tq-set-decision > h3")).to_have_text("Which extras apply?")
    expect_questions_answered(page, "1/2")
    holding(page, held, 1, "the thread answer's withdrawal")
    held[0].continue_()
    page.unroute("**/api/event")
    round_trip(page)
    expect_questions_answered(page, "1/2")

    # The sequence's promise holds from a mark: g T leaves the option's digit scope and
    # reaches Threads. A stray digit there neither travels nor picks; t then c makes the
    # repeatable category walk and the thread-local reply route explicit. The Threads
    # view stands in the thread's place, so the log says whether the digit picked.
    open_panel_thread(page, "c-which")
    page.locator("#tq-one .lf-pick").first.focus()
    page.keyboard.press("g")
    page.keyboard.press("Shift+t")
    threads = page.locator(panel_view("threads"))
    expect(threads).to_be_visible()
    page.keyboard.press("1")
    expect(threads).to_be_visible()
    page.keyboard.press("t")
    page.keyboard.press("c")
    expect(panel_field(page)).to_be_focused()
    expect(panel_field(page)).to_have_attribute("name", "reply")
    sent = [
        e for e in events_model.read_events(serve.page_dir) if e["kind"] == "action"
    ]
    assert sent[-1]["verb"] == "answer", "the sequence's digit must not pick"


def test_a_live_revision_preserves_a_reply_after_native_tab(browser, serve):
    """Thread editing follows its log identity, independently of page-source changes."""
    first = leaf_page(
        "Reply continuity",
        '<h1 id="h">Review</h1><p id="subject">Work under discussion.</p>',
    )
    question = (
        '<lf-group id="question" label="Decision?"><h2 id="question-h">Decision?</h2><lf-options id="options">'
        '<lf-option id="yes">Yes</lf-option></lf-options></lf-group>'
    )
    second = first.replace("</main>", question + "</main>")
    url = serve(first)
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Please review this.",
            "anchor": {"element": "subject"},
        },
    )
    page = open_page(browser, live_url(url))
    thread = next(
        event["id"]
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    )
    open_panel_thread(page, thread)
    editor = panel_field(page)
    words = "Keep my reply while questions arrive."
    write(editor, words)
    editor.evaluate(
        "node => { window.heldReply = node; node.setSelectionRange(5, 9); }"
    )
    editor.press("Tab")
    send = page.locator(".lf-fp-field .lf-compose-submit")
    expect(send).to_be_focused()

    (serve.page_dir / "index.html").write_text(second)
    expect_on_me(page, 1)
    expect(send).to_be_focused()

    third = second.replace('<p id="subject">Work under discussion.</p>', "")
    (serve.page_dir / "index.html").write_text(third)
    expect(page.locator("#subject")).to_have_count(0)
    expect(send).to_be_focused()
    assert editor.evaluate("node => node === window.heldReply")
    expect(editor).to_have_js_property("value", words)
    assert editor.evaluate("node => [node.selectionStart, node.selectionEnd]") == [5, 9]

    # A fresh document cannot claim native retention and still waits for composition.
    (serve.page_dir / "index.html").write_text(executable_revision(third, "reload"))
    # Once the page has heard of it, a state read after that asks again whether the
    # page may follow, and the composition still says no.
    told(page)
    nudge(serve.page_dir)
    told(page)
    assert editor.evaluate("node => node === window.heldReply")
    send.press("Shift+Tab")
    expect(editor).to_be_focused()
    editor.press("Escape")
    page.wait_for_function("window.heldReply === undefined")
    expect_on_me(page, 1)


def test_an_old_document_state_request_cannot_update_the_new_revision(browser, serve):
    """A request started by the old realm cannot apply a later response in the new one."""

    # A new executable identity requires the fresh-document path. An in-place patch
    # can retain the page-comment editor and doesn't wait for this draft.
    version_url = serve(executable_revision(LIVE_V1, "one"))
    page = open_page(browser, live_url(version_url))
    general = page_comment(page)
    write(general, "Do not replace the page under these words.")

    # Let the page learn that the second revision exists before holding a read. The
    # draft, with the caret in it, keeps the first revision shown. It holds only while
    # the caret stays: opening the Leaf menu moves focus to its search, and the next
    # heartbeat then installs the second revision under the menu. So every press below
    # leaves the caret where it is.
    (serve.page_dir / "index.html").write_text(executable_revision(LIVE_V2, "two"))
    told(page)
    expect(page).to_have_title("Live first")

    # One read, held open while it still names the first revision. Releasing it below is
    # what sends it, so the server answers it against the log and versions of that
    # moment while the request still asks for the revision the page has since left.
    held = []
    sent = []

    def hold_the_first_read(route):
        if held:
            route.continue_()
        else:
            held.append(route)

    def release_the_held_read():
        # Released, not popped: the list is the record and the armed flag both, so
        # emptying it would arm the route again and hold the page's next read for good.
        # `sent` is what lets the cleanup below run this after a failed assertion
        # without answering the same route twice.
        if held and not sent:
            sent.append(True)
            held[0].continue_()

    page.route("**/api/state*", hold_the_first_read)
    try:
        working(serve.page_dir, "exercising the held state request")
        holding(page, held, 1, "the read from revision 1")

        # Open latest's own read remains independent of the background read held
        # above. It moves the page to the second revision, then the third revision is
        # written before the held request is released.
        open_latest(page)
        expect(page).to_have_title("Live second")
        page_comment(page)
        (serve.page_dir / "index.html").write_text(
            executable_revision(LIVE_V3, "three")
        )

        # The premise of the whole reading arrangement, stated rather than inferred: a read the
        # page took while it still stood on the first revision. Held after the press it
        # would name the second, and the answer would carry the view the page wants.
        assert held[0].request.headers.get("leaf-view-revision") == "1", (
            "the held read was not the one taken on the first revision"
        )
        identity = vocabulary_model.page_layer(serve.page_dir, 1)["identity"]
        assert held[0].request.headers.get("leaf-layer") == identity
        release_the_held_read()
        told(page)
        expect(page).to_have_title("Live second")
        assert [
            event
            for event in events_model.read_events(serve.page_dir)
            if event["kind"] == "error"
        ] == [], "the page reported a stale answer as a fault"

        # Nothing about the drop cost the page the version it was holding.
        write(general, "")
        page.locator("#live-reading").click()
        told(page)
        expect(page).to_have_title("Live third")
        assert "/versions/" not in page.url
    finally:
        # A route handler is a live browser resource after the verdict stops depending
        # on it, and an abandoned one hangs context teardown even when every assertion
        # passed.
        release_the_held_read()
        page.unroute("**/api/state*")


@pytest.mark.parametrize("fresh", [False, True], ids=["patched", "fresh"])
def test_activity_held_targets_follow_the_current_document(browser, serve, fresh):
    """Held history keeps its words and seat, but never a departed destination."""

    def source(destination, executable=""):
        return leaf_page(
            "Route",
            '<h1>Route history</h1><lf-activity id="feed"></lf-activity>' + destination,
        ).replace("</head>", executable + "</head>")

    route = """<lf-group id="route-ask" label="Which route?"><h2 id="route-ask-h">Which route?</h2>
      <lf-options id="route">
        <lf-option id="route-fast">Fast path</lf-option>
        <lf-option id="route-slow">Slow path</lf-option>
      </lf-options></lf-group>"""
    url = live_url(serve(source(route)))
    page = open_page(browser, url)
    page.locator("#route-fast .lf-pick").click()
    round_trip(page)
    page.locator("#feed .lf-activity-news").click()
    row = page.locator("#feed .lf-activity-row", has_text="chose")
    target = row.locator(".lf-activity-target")
    expect(target).to_have_attribute("href", "#route")
    page.keyboard.press("Tab")
    expect(target).to_be_focused()
    before = row.bounding_box()
    what = row.locator(".lf-activity-what").text_content()
    label = target.text_content()
    fragment = page.evaluate("location.hash")
    executable = '<script type="module">void 0;</script>' if fresh else ""
    if fresh:
        page.add_init_script("""
          // Read every frame until the test reads the list: the test holds the
          // runtime that draws the target, so no frame count bounds when it appears.
          window.activityTargetFrames = [];
          function readTarget() {
            const target = document.querySelector('#feed a.lf-activity-target');
            if (target) window.activityTargetFrames.push({
              href: target.getAttribute('href'), label: target.textContent,
              parsed: document.readyState !== 'loading'
            });
            requestAnimationFrame(readTarget);
          }
          requestAnimationFrame(readTarget);
        """)

    stamp_page(serve.page_dir, source("", executable), "Remove the route")
    wait_for_revision(page, 2)
    wait_until_ready(page)
    expect(row.locator(".lf-activity-what")).to_have_text(what)
    expect(target).to_have_text(label)
    expect(target).not_to_have_attribute("href", "#route")
    expect(row.get_by_role("link")).to_have_count(0)
    expect(target).to_be_focused()
    assert row.bounding_box() == before
    target.press("Enter")
    assert page.evaluate("location.hash") == fragment
    target.click()
    assert page.evaluate("location.hash") == fragment
    if fresh:
        frames = page.evaluate("window.activityTargetFrames")
        assert frames
        assert all(
            frame["href"] is None and frame["label"] == label for frame in frames
        )

    # A destination returning is current capability too; held labels stay historical.
    restored = '<section id="route"><h2>A different route heading</h2></section>'
    restored_executable = '<script type="module">void 1;</script>' if fresh else ""
    blocked = []
    if fresh:
        page.route("**/leaf.js", lambda route: blocked.append(route))
    stamp_page(
        serve.page_dir, source(restored, restored_executable), "Restore a destination"
    )
    if fresh:
        # Generated history is drawn by the runtime, after the authored destination
        # has parsed. Holding that runtime must not wait for its own drawing.
        page.wait_for_function("""() => document.readyState === 'interactive' &&
          document.querySelector('template#lf-source')?.content.getElementById('route') !== null""")
        assert blocked, "startup module must remain pending after parsing"
        assert page.locator("body").get_attribute("data-lf-presented") is None
        page.unroute("**/leaf.js")
        for route in blocked:
            route.continue_()
    wait_for_revision(page, 3)
    expect(target).to_have_attribute("href", "#route")
    expect(row.locator(".lf-activity-what")).to_have_text(what)
    expect(target).to_have_text(label)
    expect(target).to_be_focused()
    assert row.bounding_box() == before
    if fresh:
        frames = page.evaluate(
            "window.activityTargetFrames.filter(frame => frame.parsed)"
        )
        assert frames
        assert all(
            frame["href"] == "#route" and frame["label"] == label for frame in frames
        )
    target.press("Enter")
    expect(page).to_have_url(re.compile(r"#route$"))
    expect(page.locator("#route")).to_be_in_viewport()


def test_call_diff_projects_stable_commentable_rows(browser, serve):
    authored = leaf_page(
        "call diff",
        """
<h1 id="title">Request call change</h1>
<pre id="code-surface">reference code surface</pre>
<lf-call-diff id="request-calls" source="request-call-diff" for="patch"></lf-call-diff>
<lf-diff id="patch" source="review-patch" collapsed></lf-diff>
""",
    )
    url = serve(authored, packages=("diff",))
    capture = call_diff(
        call_node(
            "Limiter.bucket_key(self, request)",
            "gateway/limits.py",
            38,
            children=[
                call_node(
                    "if request.token",
                    "gateway/limits.py",
                    40,
                    status="added",
                    kind="branch",
                )
            ],
        )
    )
    patch = """diff --git a/gateway/limits.py b/gateway/limits.py
--- a/gateway/limits.py
+++ b/gateway/limits.py
@@ -38,3 +38,5 @@ class Limiter:
 class Limiter:
-    def bucket_key(self, request):
-        return request.remote_addr
+    def bucket_key(self, request):
+        if request.token:
+            return f"tok:{request.token.id}"
+        return f"ip:{request.remote_addr}"
"""
    page_data_model.cmd_data_set(serve.page_dir, "request-call-diff", capture)
    page_data_model.cmd_data_set(
        serve.page_dir,
        "review-patch",
        {
            "files": [
                {
                    "path": "gateway/limits.py",
                    "patch": patch,
                },
                # A second file, so the diff draws the filter a reveal clears.
                {
                    "path": "gateway/README.md",
                    "patch": "diff --git a/gateway/README.md b/gateway/README.md\n"
                    "--- a/gateway/README.md\n+++ b/gateway/README.md\n"
                    "@@ -1 +1 @@\n-Limits by address.\n+Limits by token.\n",
                },
            ]
        },
    )
    page = open_page(browser, url, init_script=ROW_STANDS)
    widget = page.locator("#request-calls")
    lines = widget.locator(".lf-call-line")

    expect(lines).to_have_count(3)
    expect(widget.locator(".lf-call-summary")).to_have_text(
        "1 call tree · 1 added · 0 removed · 2 items"
    )
    # The counts are this widget's account of the tree, not words the page holds:
    # data-lf-gen is what keeps them out of the version diff, which parses the base.
    expect(widget.locator(".lf-call-summary")).to_have_attribute("data-lf-gen", "1")
    expect(widget.locator(".lf-call-group-count")).to_have_attribute("data-lf-gen", "1")
    groups = widget.locator(".lf-call-group")
    expect(groups).to_have_count(1)
    group = groups.first
    summary = group.locator(":scope > summary")
    root_location = widget.locator(".lf-call-root-location .lf-call-location").first
    expect(root_location).to_have_text("gateway/limits.py:38")
    expect(root_location).to_be_visible()
    expect(summary.locator("a, button")).to_have_count(0)
    assert group.evaluate("el => getComputedStyle(el).backgroundColor") == page.locator(
        "#code-surface"
    ).evaluate("el => getComputedStyle(el).backgroundColor")
    expect(group.locator(":scope > summary")).to_have_count(1)
    expect(group).to_have_attribute("open", "")
    expect(widget.locator(".lf-call-toggle")).to_have_attribute(
        "aria-label", "Collapse call tree"
    )
    expect(lines.nth(0)).to_have_attribute("data-lf-meta", "")
    expect(lines.nth(0).locator(".lf-call-body")).to_have_text(
        "Call diff: main → feature"
    )
    resized(page, 900, 900)
    assert lines.nth(0).evaluate("line => line.scrollWidth <= line.clientWidth")
    # Ordinary buttons keep the same ink on tinted document and shadow surfaces.
    colors = []
    for control in (".lf-call-toggle", ".lf-diff-file-comment"):
        colors.append(
            page.locator(control).first.evaluate("""button => {
            const parent = button.parentElement;
            const prior = parent.style.color;
            const before = getComputedStyle(button).color;
            parent.style.color = 'rgb(200, 0, 100)';
            const tinted = getComputedStyle(button).color;
            parent.style.color = prior;
            return [before, tinted];
        }""")
        )
    assert all(before == tinted for before, tinted in colors), colors
    widget.locator(".lf-call-toggle").click()
    expect(group).not_to_have_attribute("open", "")
    expect(widget.locator(".lf-call-toggle")).to_have_attribute(
        "aria-label", "Expand call tree"
    )
    widget.locator(".lf-call-toggle").click()
    expect(group).to_have_attribute("open", "")
    expect(widget.locator(".lf-call-toggle")).to_have_attribute(
        "aria-label", "Collapse call tree"
    )
    file_header = page.locator("#patch .lf-diff-file summary").first
    expect(file_header).to_have_attribute(
        "data-lf-datum", '["gateway/limits.py","file"]'
    )
    expect(file_header).to_have_attribute(
        "data-lf-datum-label", "gateway/limits.py · file"
    )
    expect(lines.nth(1)).to_have_attribute("data-lf-root", "")
    expect(lines.nth(1)).to_have_attribute("data-lf-projection", "")
    expect(lines.nth(1)).to_have_attribute("data-lf-datum", re.compile(r".+"))
    expect(lines.nth(2)).to_have_attribute("data-lf-status", "added")
    expect(lines.nth(2).locator(".lf-call-marker")).to_have_text("+")
    expect(lines.nth(2)).to_have_attribute(
        "data-lf-datum-label",
        "added call if request.token at gateway/limits.py:40",
    )
    expect(lines.nth(2).locator(".lf-call-location")).to_have_text(
        "gateway/limits.py:40"
    )
    assert (
        lines.nth(2)
        .locator(".lf-call-marker")
        .evaluate("el => getComputedStyle(el).userSelect")
        == "none"
    )

    selected = (
        lines.nth(2)
        .locator(".lf-call-body")
        .evaluate(
            """body => {
          const range = document.createRange();
          range.selectNodeContents(body);
          const selection = getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          body.closest('.lf-call-line').__callIdentity = true;
          return selection.toString();
        }"""
        )
    )
    assert selected == "└─ if request.token"
    expect(selection_field(page)).to_be_visible()

    updated = call_diff(
        capture["trees"][0]["tree"],
        call_node(
            "Limiter.secondary(self)",
            "gateway/limits.py",
            50,
            children=[
                call_node("return True", "gateway/limits.py", 51, status="added")
            ],
        ),
        to="feature-2",
    )
    page_data_model.cmd_data_set(serve.page_dir, "request-call-diff", updated)
    told(page)
    # A row of a tree the capture left as it was names that tree still.
    expect(lines.nth(2)).to_have_attribute(
        "data-lf-value", value_digest(updated["trees"][0]["tree"])
    )
    expect(group).to_have_attribute("open", "")
    expect(groups).to_have_count(2)
    # A root the capture adds opens as it arrives, as the first did.
    expect(groups.nth(1)).to_have_attribute("open", "")
    expect(widget.locator(".lf-call-toggle")).to_have_attribute(
        "aria-label", "Collapse all 2 call trees"
    )
    expect(lines.nth(2).locator(".lf-call-location")).to_have_text(
        "gateway/limits.py:40"
    )
    assert lines.nth(2).evaluate("el => el.__callIdentity") is True
    assert page.evaluate("() => getSelection().toString()") == selected
    selection_field(page).click()
    expect(page.locator("#lf-anchored-comment-box-quote")).to_contain_text(
        f"“{selected}”"
    )
    expect(page.locator(".lf-response-control")).to_be_focused()

    page.keyboard.press("Escape")
    expect(page.locator("#patch [data-line-type]")).to_have_count(0)
    entries = page.evaluate("history.length")
    summary.click()
    expect(group).not_to_have_attribute("open", "")
    expect(root_location).to_be_visible()
    root_location.click()
    expect(group).not_to_have_attribute("open", "")
    context = page.locator(
        'lf-diff [data-lf-datum=\'["gateway/limits.py","both",38,38]\']'
    )
    expect(context).to_be_in_viewport()
    expect(page.locator(".lf-live")).to_have_text(
        "Opened gateway/limits.py:38 in the exact patch"
    )
    expect(context).to_be_focused()
    summary.click()
    expect(group).to_have_attribute("open", "")

    search = page.locator("#patch .lf-diff-search input")
    search.fill("nothing-matches")
    expect(context).to_be_hidden()
    lines.nth(2).locator(".lf-call-location").click()
    expect(search).to_have_value("")
    added = page.locator('lf-diff [data-lf-datum=\'["gateway/limits.py","new",40]\']')
    expect(added).to_be_in_viewport()
    expect(page.locator(".lf-live")).to_have_text(
        "Opened gateway/limits.py:40 in the exact patch"
    )
    expect(added).to_be_focused()
    # Each trip lands the user on a line they weren't on, so each is a Back step, as a
    # followed link is, though the diff had already brought the line into the window.
    assert page.evaluate("history.length") == entries + 2

    page_data_model.cmd_data_set(
        serve.page_dir,
        "review-patch",
        patch.replace(" class Limiter:", " class Limiter:  # raw source"),
    )
    told(page)
    expect(context).to_contain_text("class Limiter:  # raw source")
    root_location.click()
    expect(context).to_be_in_viewport()
    expect(page.locator(".lf-live")).to_have_text(
        "Opened gateway/limits.py:38 in the exact patch"
    )

    # Native tab order exposes source navigation even with the call tree closed.
    summary.click()
    expect(group).not_to_have_attribute("open", "")
    page.keyboard.press("Shift+Tab")
    expect(root_location).to_be_focused()
    assert root_location.evaluate("node => node.matches(':focus-visible')")
    page.keyboard.press("Enter")
    expect(context).to_be_focused()
    expect(group).not_to_have_attribute("open", "")
    expect(context).to_be_in_viewport()
    summary.click()
    expect(group).to_have_attribute("open", "")
    # The widget's Model follows each fold at the next frame (Effect UI's controlled
    # `open`), so a press within the same frame would meet the fold before it.
    rendered(page)
    page.keyboard.press("Space")
    expect(group).not_to_have_attribute("open", "")
    rendered(page)
    page.keyboard.press("Enter")
    expect(group).to_have_attribute("open", "")

    page.evaluate("() => getSelection().removeAllRanges()")
    lines.nth(2).click(modifiers=["Alt"])
    expect(page.locator(".lf-response-control")).to_be_focused()
    write(
        page.locator(".lf-anchored-comment-box-draft leaf-text"),
        "Review this added call.",
    )
    page.keyboard.press("ControlOrMeta+Enter")
    round_trip(page)
    expect(first_thread_head(page, serve.page_dir)).to_have_text(
        "§ added call if request.token at gateway/limits.py:40"
    )

    page_data_model.cmd_data_set(
        serve.page_dir,
        "review-patch",
        """diff --git a/gateway/limits.py b/gateway/limits.py
--- a/gateway/limits.py
+++ b/gateway/limits.py
@@ -100 +102 @@
 shifted_call()
""",
    )
    page_data_model.cmd_data_set(
        serve.page_dir,
        "request-call-diff",
        call_diff(call_node("shifted_call()", "gateway/limits.py", 102)),
    )
    told(page)
    shifted = page.locator(
        'lf-diff [data-lf-datum=\'["gateway/limits.py","both",100,102]\']'
    )
    root_location.click()
    expect(shifted).to_be_in_viewport()
    expect(page.locator(".lf-live")).to_have_text(
        "Opened gateway/limits.py:102 in the exact patch"
    )

    # Native trees can contain synthetic nodes without source coordinates.
    page_data_model.cmd_data_set(
        serve.page_dir, "request-call-diff", call_diff(call_node("synthetic()"))
    )
    told(page)
    expect(widget.locator(".lf-call-group-summary")).to_contain_text("synthetic()")
    expect(widget.locator(".lf-call-location:visible")).to_have_count(0)

    page_data_model.cmd_data_set(
        serve.page_dir,
        "request-call-diff",
        call_diff(message="No callstack changes for requested entrypoints."),
    )
    told(page)
    expect(widget.locator(".lf-call-line")).to_have_text(
        "No callstack changes for requested entrypoints."
    )
    expect(widget.locator(".lf-call-root-location, .lf-call-group")).to_have_count(0)

    resized(page, 390, 900)
    assert root_overflow(page) == 0
