"""Preview and offline export tests."""

import codecs
import hashlib
import json
import re

import pytest
from click.testing import CliRunner
from interact_support import (
    append_carried_log_record,
    append_command,
    record_claim,
)
from playwright.sync_api import expect
from render_cases_interaction import QUESTION_PAGE, live_url
from render_cases_layout import solid_png
from render_cases_navigation import (
    patch_value,
)
from render_harness import (
    PREVIEW,
    file_requests,
    leaf_page,
    open_page,
    round_trip,
    scroll_settled,
    sending,
    write,
)

from browser.threads import open_panel_thread
from leaf.commands import cli as cli_model
from leaf.pages import exporting as exporting_model
from leaf.records import page_data as page_data_model
from leaf.serving import media as media_model
from leaf.source.render_probes import (
    HANDOVER_DEADLINE_MS,
    RENDER_VIEWPORT,
    rendered,
    wait_until_ready,
)
from leaf_dev.example_data import named_source, patch_manifest

pytestmark = pytest.mark.shifts_unsurveyed

from journeys.test_render_export import (  # noqa: F401 (fixtures)
    OFFLINE_REGISTRY,
    OFFLINE_WIDGET,
    PIXEL,
    POLICY_ATTEMPTS,
    _reachable,
    requested_documents,
)

COPY = (
    "This is a copy, so its controls don’t work. "
    "To answer, reply to the message it came with."
)


@pytest.mark.parametrize("draft", [False, True], ids=["stamped", "draft"])
def test_interactive_export_with_a_question_reaches_application_presentation(
    browser, serve, tmp_path, draft
):
    """Offline mode omits page controls without leaving their ticket pending."""
    serve(named_source("notification-playground"))
    interactive = tmp_path / "interactive-with-ask.html"
    result = CliRunner().invoke(
        cli_model.cli,
        [
            "page",
            "export",
            str(serve.page_dir),
            "--out",
            str(interactive),
            "--runtime",
            *(["--draft"] if draft else []),
        ],
        env={"LEAF_BROWSER_EXECUTABLE": str(tmp_path / "missing-browser")},
    )
    assert result.exit_code == 0, result.output

    page = browser.new_page()
    page.goto(interactive.as_uri(), wait_until="load")
    expect(page.locator('meta[name="viewport"]')).to_have_attribute(
        "content",
        (
            "width=device-width, initial-scale=1, viewport-fit=cover, "
            "interactive-widget=resizes-content"
        ),
    )
    expect(page.locator("body")).to_have_attribute(
        "data-lf-presented", "1", timeout=HANDOVER_DEADLINE_MS
    )
    expect(page).to_have_title("Stress-test a deployment notification")
    expect(page.locator(".lf-floating-panel")).to_be_hidden()


def test_an_interactive_export_paints_a_widget_owned_text_box(browser, serve, tmp_path):
    """A widget's own text box draws on an export, which has no page controls.

    A choosable group builds its field offline too, with its placeholder, its disabled
    Send and its empty-field flag; focus alone adds the send key to the placeholder, and
    typing takes the flag off."""
    serve(QUESTION_PAGE)
    interactive = tmp_path / "interactive-addition.html"
    result = CliRunner().invoke(
        cli_model.cli,
        ["page", "export", str(serve.page_dir), "--out", str(interactive), "--runtime"],
        env={"LEAF_BROWSER_EXECUTABLE": str(tmp_path / "missing-browser")},
    )
    assert result.exit_code == 0, result.output

    page = browser.new_page()
    page.goto(interactive.as_uri(), wait_until="load")
    expect(page.locator("body")).to_have_attribute(
        "data-lf-presented", "1", timeout=HANDOVER_DEADLINE_MS
    )
    cell = page.locator("#jobs .lf-options-write")
    field = cell.locator("leaf-text")
    send = cell.locator(".lf-compose-submit")
    expect(field).to_have_attribute("placeholder", "Something else…")
    expect(send).to_have_attribute("aria-disabled", "true")
    expect(send).to_have_attribute("data-lf-empty", "")
    expect(send).to_be_hidden()
    field.click()
    expect(field).to_have_attribute("placeholder", re.compile("^Something else… ⏎"))
    write(field, "Portrait sketch")
    expect(send).not_to_have_attribute("data-lf-empty", "")


def test_exported_workspace_tabs_open_new_evidence_below_the_pinned_strip(
    browser, serve, tmp_path
):
    """Exports register the Layout's scrollport, so nested navigation lands in it."""
    paragraphs = "".join(f"<p>Evidence paragraph {i}.</p>" for i in range(24))
    source = leaf_page(
        "Evidence review",
        f"""<header><h1>Evidence review</h1></header>
<lf-tabs id="views">
  <lf-tab id="intro" label="Introduction"><p>Open the review.</p></lf-tab>
  <lf-tab id="review" label="Review"><lf-tabs id="evidence">
    <lf-tab id="first" label="First"><h2>First evidence</h2>{paragraphs}</lf-tab>
    <lf-tab id="second" label="Second"><h2>Second evidence</h2>{paragraphs}</lf-tab>
  </lf-tabs></lf-tab>
</lf-tabs>""",
        head="<style>#views lf-tab {padding-block-start:0}</style>",
        layout="workspace",
    )
    serve(source)
    out = tmp_path / "evidence-review.html"
    exporting_model.cmd_export(serve.page_dir, out, None, runtime=True)
    page = browser.new_page(viewport={"width": 900, "height": 600})
    page.goto(out.as_uri(), wait_until="load")
    wait_until_ready(page)
    page.get_by_role("tab", name="Review", exact=True).click()
    page.locator("#first p").nth(3).hover()
    page.mouse.wheel(0, 150)
    page.wait_for_function("document.querySelector('#views').scrollTop > 100")
    scroll_settled(page, "#views")
    # A sticky tab's visible box is the input target, rather than its flow position.
    button = page.get_by_role("tab", name="Second", exact=True).bounding_box()
    page.mouse.click(
        button["x"] + button["width"] / 2, button["y"] + button["height"] / 2
    )
    rendered(page)
    heading = page.locator("#second h2").bounding_box()
    strip = page.locator("#evidence > .lf-tabstrip").bounding_box()
    assert heading["y"] >= strip["y"] + strip["height"] - 1
    assert heading["y"] + heading["height"] < 600
    # Leaving and reopening the outer view keeps the nested selection readable too.
    page.get_by_role("tab", name="Introduction", exact=True).click()
    page.get_by_role("tab", name="Review", exact=True).click()
    expect(page.get_by_role("tab", name="Second", exact=True)).to_have_attribute(
        "aria-selected", "true"
    )
    expect(page.locator("#second h2")).to_be_in_viewport()


def test_interactive_export_runs_captured_local_behavior_without_a_host(
    browser, serve, tmp_path
):
    """One file boots the captured runtime, but never resurrects its host boundary.

    The file keeps the choice recorded on the page's widget and leaves out the thread on
    another, which offers no comment box to start one in."""
    source = leaf_page(
        "offline interactive",
        """
<h1>Offline interactive</h1>
<lf-offline-test id="offline-widget" choice="idle"></lf-offline-test>
<lf-test-plan id="hub"><lf-test-task id="seated" status="active" talk>Discuss this.</lf-test-task></lf-test-plan>
<a id="jump" href="#destination">Jump locally</a>
<h2 id="destination">Destination</h2>
""",
    )
    url = serve(
        source,
        page_files={
            "registry.json": json.dumps(OFFLINE_REGISTRY),
            "widgets/lf-offline-test.js": OFFLINE_WIDGET,
        },
    )
    live = open_page(browser, url)
    with sending(live, "the accepted page-owned choice"):
        live.locator("#offline-widget").get_by_role(
            "button", name="Choose on host"
        ).click()
    round_trip(live)
    expect(live.locator("#offline-widget #choice")).to_have_text("chosen")
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "A remark the export leaves behind",
            "anchor": {"element": "seated"},
        },
    )
    expect(live.locator("#seated .lf-msg")).to_contain_text(
        "A remark the export leaves behind"
    )
    expect(live.locator("#seated .lf-test-comment")).to_be_visible()
    live.close()

    # Export resolves the stamped artifact, never the page's mutable source.
    (serve.page_dir / "page" / "widgets" / "lf-offline-test.js").write_text(
        'throw new Error("mutable widget source escaped its revision");',
        encoding="utf-8",
    )

    interactive = tmp_path / "interactive.html"
    result = CliRunner().invoke(
        cli_model.cli,
        [
            "page",
            "export",
            str(serve.page_dir),
            "--out",
            str(interactive),
            "--runtime",
        ],
        env={"LEAF_BROWSER_EXECUTABLE": str(tmp_path / "missing-browser")},
    )
    assert result.exit_code == 0, result.output
    assert json.loads(result.output)["file"] == str(interactive)

    page = browser.new_page(viewport={"width": 1000, "height": 800})
    external = []
    document_url = interactive.as_uri()
    page.on(
        "request",
        lambda request: (
            external.append(request.url)
            if request.url != document_url
            and not request.url.startswith(("data:", "blob:"))
            else None
        ),
    )
    page.goto(document_url, wait_until="load")
    expect(page.locator("body")).to_have_attribute("data-lf-presented", "1")
    expect(page.locator("#offline-widget #choice")).to_have_text("chosen")
    expect(page.locator(".lf-floating-panel")).to_be_hidden()
    expect(page.locator("#seated")).to_contain_text("Discuss this.")
    expect(page.locator("#seated .lf-msg")).to_have_count(0)
    expect(page.locator("#seated .lf-test-comment")).to_be_hidden()
    expect(page.locator("#seated .lf-response-control")).to_have_count(0)
    assert (
        page.locator("#offline-widget #local").evaluate(
            "control => getComputedStyle(control).color"
        )
        == "rgb(12, 34, 56)"
    )

    page.locator("#offline-widget").get_by_role(
        "button", name="Increment locally"
    ).click()
    expect(page.locator("#offline-widget #local-value")).to_have_text("1")
    page.locator("#jump").click()
    assert page.url.endswith("#destination")

    expect(page.locator("#offline-widget #choose")).to_be_disabled()
    page.locator("#offline-widget #force-attempt").click()
    expect(page.locator("#offline-widget #attempt-results")).to_have_text(
        "unrecorded,unrecorded"
    )
    expect(page.locator("#offline-widget #choice")).to_have_text("chosen")
    assert external == []


def test_an_export_draws_the_page_as_it_stands_with_scripts_off(
    browser, serve, tmp_path
):
    """The default file is the page as the runtime draws it, with no script: a widget
    shows the decision recorded on it and not its stand-in for loading, a suggestion
    its changed words, an image and a canvas their pixels, an age the time its author
    wrote, or its clock time where they wrote none, since no script is left to keep an
    age current, and each fold, still
    closed, what it draws once opened. It holds nothing of the conversation, nor where
    the page lives on this machine."""
    image = solid_png(64, 40, (40, 90, 160))
    shot = f"/media/{hashlib.sha256(image).hexdigest()[:16]}.png"
    serve(
        leaf_page(
            "Static export",
            f"""
<h1>Static export</h1>
<img id="shot" src="{shot}" width="64" height="40" alt="A captured screen">
<lf-offline-test id="offline-widget" choice="idle"></lf-offline-test>
<p id="rule"><lf-suggestion id="sug"><lf-old>Refill every feeder each morning</lf-old><lf-new>Refill each feeder when it runs empty</lf-new></lf-suggestion>.</p>
<pre id="sample-code"><code class="language-python">def ready():
    return "ok"
</code></pre>
<details id="fold"><summary>More</summary><p>Not drawn</p></details>
<section id="panel" hidden="until-found"><p>Not drawn</p></section>
<canvas id="plot" width="30" height="20">A red bar</canvas>
<p>Last ran <lf-age id="ran" datetime="2026-11-20T02:10:00Z">20 Nov, 02:10 UTC</lf-age></p>
<p>Last passed <lf-age id="passed" datetime="2026-11-20T02:10:00Z"></lf-age></p>
""",
            head=(
                "<style>lf-offline-test:not([data-lf-rendered])::before {content: 'Loading'}</style>"
                '<script type="module" src="/page/draw.js"></script>'
            ),
        ),
        page_files={
            "registry.json": json.dumps(OFFLINE_REGISTRY),
            "widgets/lf-offline-test.js": OFFLINE_WIDGET,
            "draw.js": """
const fold = document.querySelector("#fold");
fold.addEventListener("toggle", () => {
  fold.querySelector("p").textContent = "Drawn on opening";
});
const panel = document.querySelector("#panel");
new ResizeObserver(() => {
  if (panel.offsetWidth) panel.querySelector("p").textContent = "Drawn on showing";
}).observe(panel);
const plot = document.querySelector("#plot").getContext("2d");
plot.fillStyle = "rgb(200, 40, 40)";
plot.fillRect(0, 0, 30, 20);
""",
        },
        media={shot: image},
    )
    append_command(
        serve.page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "offline-widget",
            "verb": "choose",
            "detail": {"value": "chosen"},
        },
    )
    append_carried_log_record(
        serve.page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "PRIVATEWORD"},
    )
    out = tmp_path / "static.html"
    exporting_model.cmd_export(serve.page_dir, out, None)
    exported = out.read_text(encoding="utf-8")
    # Counted, so a failure doesn't make pytest diff the whole file.
    absent = ("<script", "PRIVATEWORD", exporting_model.DRAWING_ORIGIN)
    assert [exported.count(word) for word in absent] == [0, 0, 0]
    assert str(tmp_path) not in exported

    page = browser.new_context(java_script_enabled=False).new_page()
    page.goto(out.as_uri(), wait_until="load")
    widget = page.locator("#offline-widget")
    expect(widget.locator("#choice")).to_have_text("chosen")
    assert widget.evaluate("w => getComputedStyle(w, '::before').content") == "none"
    # Read once the load event has waited for the images: Playwright's Firefox never
    # settles `to_have_js_property` on a page whose scripts are off.
    assert page.locator("#shot").evaluate("img => img.naturalWidth") == 64
    assert page.locator("img#plot").evaluate("img => img.naturalWidth") == 30
    expect(page.locator("#ran")).to_have_text("20 Nov, 02:10 UTC")
    # The clock time, as the platform that drew the file writes it, with its zone, in
    # the page and in a widget's shadow tree.
    for age in (page.locator("#passed"), widget.locator("#chosen-at")):
        expect(age).to_have_text(re.compile(r"2026.*\d:\d\d.* \S+$"))
    expect(page.locator("#fold")).not_to_have_attribute("open", "")
    assert page.locator("#fold p").text_content() == "Drawn on opening"
    expect(page.locator("#panel")).to_have_attribute("hidden", "until-found")
    assert page.locator("#panel p").text_content() == "Drawn on showing"
    changed = page.locator('#sug lf-old [data-lf-highlight~="lf-sug-del"]')
    expect(changed.first).to_be_visible()
    assert changed.first.evaluate(
        "words => getComputedStyle(words).backgroundColor"
    ) != page.locator("#sug lf-old").evaluate(
        "slot => getComputedStyle(slot).backgroundColor"
    )
    keyword = page.locator('#sample-code [data-lf-highlight~="lf-syntax-syn-keyword"]')
    expect(keyword.first).to_have_text("def")
    assert keyword.first.evaluate(
        "token => getComputedStyle(token).color"
    ) != page.locator("#sample-code code").evaluate(
        "code => getComputedStyle(code).color"
    )


def says_why(page, control) -> bool:
    """Whether the reason a copy's control doesn't work stands beside `control`."""
    by = control.bounding_box()
    return any(
        (at := tip.bounding_box())["y"] >= 0
        and (
            abs(at["y"] + at["height"] - by["y"]) < 15
            or abs(at["y"] - by["y"] - by["height"]) < 15
        )
        for tip in page.get_by_text(COPY).filter(visible=True).all()
    )


def test_a_copy_s_forms_keep_their_words_and_say_how_to_answer(
    browser, serve, tmp_path
):
    """No press or Enter in a copy reloads it or clears a field, whichever kind of copy
    it is and whether a widget or the author wrote the form, and a button that can't send
    says how to answer when pointed at. A form that another server answers still
    sends."""
    serve(
        leaf_page(
            "Forms in a copy",
            """
<h1>Forms in a copy</h1>
<lf-group id="ask"><h2>Which venue?</h2>
<lf-playground id="venue">
<form><label id="note">Note <input type="text" name="note"></label>
<button>Send my answer</button></form>
<lf-playground-output>Book it.</lf-playground-output>
</lf-playground></lf-group>
<form id="food"><input type="hidden" name="year" value="2027">
<label>Diet <input name="method"></label>
<label><input type="checkbox" name="lunch"> Lunch</label> <button>Send</button></form>
<form id="find"><label>Find <input name="find"></label></form>
<form id="elsewhere" action="https://example.com/search"><label>Search <input name="q"></label> <button>Search</button></form>
""",
        )
    )
    for kind, runtime in (("static", False), ("interactive", True)):
        out = tmp_path / f"{kind}.html"
        exporting_model.cmd_export(serve.page_dir, out, None, runtime=runtime)
        page = browser.new_context(java_script_enabled=runtime).new_page()
        page.route(
            "https://example.com/**",
            lambda route: route.fulfill(
                body="<!doctype html>Found", content_type="text/html"
            ),
        )
        page.goto(out.as_uri(), wait_until="load")
        if runtime:
            expect(page.locator("body")).to_have_attribute(
                "data-lf-presented", "1", timeout=HANDOVER_DEADLINE_MS
            )
        loads = []
        page.on("framenavigated", lambda frame, loads=loads: loads.append(frame.url))
        note = page.locator("#venue input")
        diet = page.locator("#food input[name=method]")
        lunch = page.locator("#food input[name=lunch]")
        find = page.locator("#find input")
        if runtime:
            for field in (note, diet, find):
                field.fill("Nut allergy")
            lunch.check()
        for field in (note, find, diet):
            field.press("Enter")
        for button in ("#venue form button", "#food button"):
            page.locator(button).first.click(force=True)
            expect(page.locator(button).first).to_be_disabled()
            assert says_why(page, page.locator(button).first)

        # A navigation any press began would land before this one does.
        page.locator("#elsewhere input").fill("barn")
        for field in (note, diet, find):
            expect(field).to_have_value("Nut allergy" if runtime else "")
        expect(lunch).to_be_checked(checked=runtime)
        page.locator("#elsewhere button").click()
        page.wait_for_url("https://example.com/**")
        assert loads == ["https://example.com/search?q=barn"], kind
        page.context.close()


def test_a_control_that_only_a_script_answers_is_shut_and_says_why_in_a_copy(
    browser, serve, tmp_path
):
    """In a copy without scripts, a control nothing answers can't be changed, and says
    why while the pointer or the keyboard is on it, a question's and the author's alike.
    What the browser answers itself still works, and an answer already given shows."""
    serve(
        leaf_page(
            "Controls in a copy",
            """
<h1>Controls in a copy</h1>
<lf-group id="ask"><h2>Which venue?</h2>
<lf-options id="venue"><lf-option id="barn" label="The barn">Holds eighty.</lf-option>
<lf-option id="hall" label="The hall">Holds two hundred.</lf-option></lf-options></lf-group>
<p><button id="toss" type="button">Toss a coin</button></p>
<p><label>Heads <input id="heads" type="range" max="20" value="15"></label></p>
<p><label>Lunch <input id="lunch" type="checkbox"></label></p>
<p><label><input id="one" type="radio" name="tail"> One tail</label>
<label><input id="two" type="radio" name="tail" checked> Two tails</label></p>
<p><label>Coin <select id="coin"><option>Penny<option selected>Dime</select></label></p>
<p><label>Name <input id="name" value="Ada"></label></p>
<p><button id="more" type="button" popovertarget="extra">More</button></p>
<div id="extra" popover>Extra words</div>
<p><button id="edit" type="button" command="show-modal" commandfor="editor">Edit</button></p>
<dialog id="editor"><form><label>Title <input id="title"></label>
<button id="save">Save</button>
<button id="cancel" formmethod="dialog">Cancel</button></form>
<form method="dialog"><button id="close">Close</button></form></dialog>
<p><a id="top" role="button" href="#ask">Back to the question</a></p>
<form action="https://example.com/search"><label>Search <input id="q" name="q"></label>
<button id="search">Search</button></form>
""",
        )
    )
    append_command(
        serve.page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "venue",
            "verb": "choose",
            "detail": {"value": ["barn"]},
            "answered": True,
        },
    )
    out = tmp_path / "copy.html"
    exporting_model.cmd_export(serve.page_dir, out, None)
    page = browser.new_context(java_script_enabled=False).new_page()
    page.goto(out.as_uri(), wait_until="load")

    mark = page.locator("#hall > [role=checkbox]")
    shut = [
        mark,
        page.locator("#venue leaf-text"),
        *(
            page.locator(f"#{name}")
            for name in ("toss", "heads", "lunch", "one", "two", "coin", "name")
        ),
    ]
    height = page.evaluate("document.documentElement.scrollHeight")
    for control in shut:
        control.hover(force=True)
        assert says_why(page, control), control
        page.mouse.move(0, 0)
        assert not says_why(page, control), control
    assert page.evaluate("document.documentElement.scrollHeight") == height

    # Everything a reader reaches by keyboard: each shut control, or its label, says why,
    # and nothing typed or pressed there changes it.
    page.locator("h1").click()
    said = 0
    for _ in range(16):
        page.keyboard.press("Tab")
        focus = page.locator(":focus").last
        # The reason moves with a transition of the control's. Its `finished` never
        # resolves here in Firefox, which runs no promise callback with scripts off.
        while page.evaluate("document.getAnimations().length"):
            pass
        said += says_why(page, focus)
        if focus.get_attribute("id") not in ("more", "edit", "top", "q", "search"):
            page.keyboard.press("Space")
            page.keyboard.press("ArrowDown")
    assert said >= len(shut)
    expect(page.locator("#heads")).to_have_value("15")
    expect(page.locator("#lunch")).not_to_be_checked()
    expect(page.locator("#two")).to_be_checked()
    expect(page.locator("#coin")).to_have_value("Dime")
    expect(page.locator("#name")).to_have_value("Ada")

    # A press anywhere on an option's card says why at its mark.
    page.locator("#hall").get_by_text("Holds two hundred.").click()
    page.mouse.move(0, 0)
    assert says_why(page, mark)

    def opacity(control):
        return control.evaluate("e => Number(getComputedStyle(e).opacity)")

    assert opacity(mark) < 1
    assert opacity(page.locator("#toss")) < 1
    assert opacity(page.locator("#barn > [role=checkbox]")) == 1

    page.locator("#more").click()
    expect(page.locator("#extra")).to_be_visible()
    page.keyboard.press("Escape")
    page.locator("#q").fill("barn")
    for control in ("#more", "#edit", "#top", "#q", "#search"):
        page.locator(control).hover()
        assert not says_why(page, page.locator(control))

    # In an open dialog the reason stands over the dialog, and only its own buttons close it.
    page.locator("#edit").click()
    page.locator("#title").press("Enter")
    page.locator("#save").click(force=True)
    expect(page.locator("#editor")).to_be_visible()
    assert says_why(page, page.locator("#save"))
    for closes in ("#close", "#cancel"):
        page.locator(closes).click()
        expect(page.locator("#editor")).to_be_hidden()
        page.locator("#edit").click()


def test_a_recorded_pick_can_t_be_changed_in_a_copy(browser, serve, tmp_path):
    """The user picked another radio button than the one the author had checked."""
    serve(
        leaf_page(
            "A pick in a copy",
            """
<h1>A pick in a copy</h1>
<lf-group id="ask"><h2>Which surface?</h2>
<lf-playground id="design"><form>
<label><input id="card" type="radio" name="surface" value="card" checked> Card</label>
<label><input id="plain" type="radio" name="surface" value="plain"> Plain</label>
<button>Use this design</button></form></lf-playground></lf-group>
""",
        )
    )
    append_command(
        serve.page_dir,
        {
            "kind": "action",
            "author": "user",
            "revision": 1,
            "widget": "design",
            "verb": "tune",
            "detail": {"values": {"surface": "plain"}},
            "answered": True,
        },
    )
    out = tmp_path / "copy.html"
    exporting_model.cmd_export(serve.page_dir, out, None)
    page = browser.new_context(java_script_enabled=False).new_page()
    page.goto(out.as_uri(), wait_until="load")

    expect(page.locator("#plain")).to_be_checked()
    page.locator("#card").click(force=True)
    expect(page.locator("#plain")).to_be_checked()


def test_a_copy_on_a_phone_fits_its_drawings(browser, serve, tmp_path):
    """The file is drawn once, on a desktop, so on a phone a chart keeps no blank room
    round it, and a comparison shows both of its captures whole."""
    before, after = (
        solid_png(1600, 800, rgb) for rgb in ((40, 90, 160), (160, 90, 40))
    )
    media = {
        f"/media/{hashlib.sha256(image).hexdigest()[:16]}.png": image
        for image in (before, after)
    }
    shots = list(media)
    serve(
        leaf_page(
            "On a phone",
            '<h1>On a phone</h1><lf-chart id="load"><pre>{ariaLabel: "Load by plan", '
            "marks: [Plot.barY([1, 3, 2])]}</pre></lf-chart>"
            f'<lf-shot id="runs" alt="the runs" before="{shots[0]}" '
            f'after="{shots[1]}"></lf-shot>'
            f'<lf-shot id="pair" alt="the pair" before="{shots[0]}" '
            f'after="{shots[1]}"></lf-shot>',
        ),
        media=media,
    )
    out = tmp_path / "phone.html"
    exporting_model.cmd_export(serve.page_dir, out, None)
    page = browser.new_context(
        java_script_enabled=False, viewport={"width": 390, "height": 844}
    ).new_page()
    page.goto(out.as_uri(), wait_until="load")

    drawing = page.locator("#load .lf-chart-drawing").bounding_box()
    chart = page.locator("#load svg[role=img]")
    assert drawing["height"] == pytest.approx(chart.bounding_box()["height"], abs=1)
    width, height = chart.evaluate("svg => [svg.clientWidth, svg.clientHeight]")
    view = chart.evaluate(
        "svg => [svg.viewBox.baseVal.width, svg.viewBox.baseVal.height]"
    )
    assert width / height == pytest.approx(view[0] / view[1], rel=0.02)

    for shot in ("#runs", "#pair"):
        stage = page.locator(f"{shot} .lf-shotstage").bounding_box()
        pictures = page.locator(f"{shot} .lf-shotviewport")
        expect(pictures).to_have_count(2)
        for picture in pictures.all():
            box = picture.bounding_box()
            assert stage["x"] <= box["x"]
            assert box["x"] + box["width"] <= stage["x"] + stage["width"]
            assert box["width"] / box["height"] == pytest.approx(2, rel=0.02)


def test_an_export_without_scripts_shows_every_tab_and_card(browser, serve, tmp_path):
    """Nothing in the default file can open another tab or card, so it shows them all, one
    after another under their names, each with what its content draws once shown, and
    leaves out the controls that would have opened them. A view the page shuts again while
    the file is being drawn shows too."""
    card = (
        '<lf-group id="{0}" label="{1}"><h3>{1}</h3><lf-options id="{0}-pick">'
        '<lf-option id="{0}-yes">Yes, {0}</lf-option>'
        '<lf-option id="{0}-no">No, {0}</lf-option></lf-options></lf-group>'
    )
    serve(
        leaf_page(
            "Every view",
            '<h1>Every view</h1><section><lf-tabs id="plans">'
            '<lf-tab id="redis" label="Keep Redis"><p>No new service.</p></lf-tab>'
            '<lf-tab id="postgres" label="Move to Postgres">'
            '<lf-chart id="load"><pre>{ariaLabel: "Load by plan", '
            "marks: [Plot.barY([1, 3, 2])]}</pre></lf-chart></lf-tab>"
            '<lf-tab id="later" label="Decide later"><p id="late">Not drawn</p></lf-tab>'
            "</lf-tabs></section>"
            '<lf-tabs id="queue" list="side">'
            '<lf-tab id="canary" label="Canary" group="Noise"><p>Mute it.</p></lf-tab>'
            '<lf-tab id="lag" label="Export lag" group="Real"><p>Keep it.</p></lf-tab>'
            "</lf-tabs>"
            f'<lf-deck id="deck">{card.format("store", "Which store?")}'
            f"{card.format('notes', 'Post the notes?')}</lf-deck>",
            head='<script type="module" src="/page/draw.js"></script>',
        ),
        page_files={
            "draw.js": """
const late = document.querySelector("#late");
new ResizeObserver(() => {
  if (!late.offsetWidth) return;
  late.textContent = "Drawn on showing";
  late.closest("lf-tab").hidden = true;
}).observe(late);
""",
        },
    )
    out = tmp_path / "views.html"
    exporting_model.cmd_export(serve.page_dir, out, None)

    page = browser.new_context(java_script_enabled=False).new_page()
    page.goto(out.as_uri(), wait_until="load")
    for words in (
        "No new service.",
        "Drawn on showing",
        "Mute it.",
        "Keep it.",
        "Yes, store",
        "Yes, notes",
    ):
        expect(page.get_by_text(words, exact=True)).to_be_visible()
    chart = page.locator("#load svg[role=img]")
    expect(chart).to_be_visible()
    assert (
        chart.bounding_box()["width"]
        == page.locator("#postgres").bounding_box()["width"]
    )
    # Chromium reads the strings of one name back joined, and other engines apart.
    assert page.locator("lf-tab").evaluate_all(
        "tabs => tabs.map((tab) => getComputedStyle(tab, '::before').content"
        ".replaceAll('\" \"', ''))"
    ) == [
        '"Keep Redis"',
        '"Move to Postgres"',
        '"Decide later"',
        '"Noise · Canary"',
        '"Real · Export lag"',
    ]
    expect(page.locator("[role=tab], .lf-tabbar, .lf-deck-bar")).to_have_count(0)


def test_an_export_without_scripts_opens_views_and_shuts_folds_inside_each_other(
    browser, serve, tmp_path
):
    """However views and disclosures nest, the default file shows every view and leaves
    each disclosure as the page had it, for its reader to open."""
    serve(
        leaf_page(
            "Nesting",
            "<h1>Nesting</h1><details><summary>Regions</summary>"
            '<lf-tabs id="regions">'
            '<lf-tab id="eu" label="Europe"><p>Europe words.</p></lf-tab>'
            '<lf-tab id="us" label="America"><p>America words.</p></lf-tab>'
            '</lf-tabs></details><section><lf-tabs id="outer">'
            '<lf-tab id="plan" label="Plan"><p>Plan words.</p></lf-tab>'
            '<lf-tab id="rest" label="Rest">'
            "<details><summary>Aside</summary><p>Aside words.</p></details>"
            '<lf-tabs id="inner">'
            '<lf-tab id="before" label="Before"><p>Before words.</p></lf-tab>'
            '<lf-tab id="after" label="After"><p>After words.</p></lf-tab></lf-tabs>'
            '<lf-deck id="deck">'
            '<lf-group id="one" label="One?"><p>First card.</p></lf-group>'
            '<lf-group id="two" label="Two?"><p>Second card.</p></lf-group></lf-deck>'
            "</lf-tab></lf-tabs></section>",
        )
    )
    out = tmp_path / "nesting.html"
    exporting_model.cmd_export(serve.page_dir, out, None)

    page = browser.new_context(java_script_enabled=False).new_page()
    page.goto(out.as_uri(), wait_until="load")

    def seen(*words):
        for word in words:
            expect(page.get_by_text(word, exact=True)).to_be_visible()

    seen("Plan words.", "Before words.", "After words.", "First card.", "Second card.")
    for summary, inside in (
        ("Regions", ("Europe words.", "America words.")),
        ("Aside", ("Aside words.",)),
    ):
        for word in inside:
            expect(page.get_by_text(word, exact=True)).to_be_hidden()
        page.get_by_text(summary, exact=True).click()
        seen(*inside)


def test_an_export_without_scripts_keeps_a_page_whose_own_script_failed(
    browser, serve, tmp_path
):
    """An error in the page's own script leaves the rest of the page working, so the
    default file holds the page as Leaf drew it."""
    serve(
        leaf_page(
            "Broken script",
            '<h1>Broken script</h1><section><lf-tabs id="plans">'
            '<lf-tab id="a" label="First"><p>First words.</p></lf-tab>'
            '<lf-tab id="b" label="Second"><p>Second words.</p></lf-tab></lf-tabs></section>',
            head='<script type="module" src="/page/broken.js"></script>',
        ),
        page_files={"broken.js": 'throw new Error("the page\'s own");'},
    )
    out = tmp_path / "broken.html"
    exporting_model.cmd_export(serve.page_dir, out, None)

    page = browser.new_context(java_script_enabled=False).new_page()
    page.goto(out.as_uri(), wait_until="load")
    expect(page.get_by_text("Second words.", exact=True)).to_be_visible()


def test_an_export_without_scripts_is_written_after_its_last_redraw(
    browser, serve, tmp_path
):
    """What measures its own room, as a chart does, shows the room it has in the default
    file, where a tab draws no box. A redraw can come as late as the machine is busy, so
    here none comes once the file is being written."""
    serve(
        leaf_page(
            "Measured",
            '<h1>Measured</h1><section><lf-tabs id="plans">'
            '<lf-tab id="a" label="First"><p>First words.</p></lf-tab>'
            '<lf-tab id="b" label="Second"><p id="room"></p></lf-tab></lf-tabs></section>',
            head='<script type="module" src="/page/measure.js"></script>',
        ),
        page_files={
            "measure.js": """
const room = document.querySelector("#room");
let writing = false;
new ResizeObserver(() => {
  if (!writing) room.textContent = String(room.offsetWidth);
}).observe(room);
const exporter = globalThis.__leafStaticExport;
const write = exporter?.document;
if (exporter) exporter.document = () => {
  writing = true;
  return write();
};
""",
        },
    )
    out = tmp_path / "measured.html"
    exporting_model.cmd_export(serve.page_dir, out, None)

    page = browser.new_context(
        java_script_enabled=False, viewport=RENDER_VIEWPORT
    ).new_page()
    page.goto(out.as_uri(), wait_until="load")
    room = page.locator("#room")
    expect(room).to_have_text(str(room.evaluate("room => room.offsetWidth")))


def test_an_export_without_scripts_seeks_a_study_s_recording_as_the_page_does(
    browser, serve, tmp_path
):
    """A motion study its page starts partway in stands its recording there while the
    default file is drawn, so what the page draws from the recording says the same in the
    file."""
    url = serve(
        leaf_page(
            "Study",
            '<h1>Study</h1><lf-motion id="study" duration="8000" label="Test pattern"><figure>'
            '<video width="320" height="180" aria-label="Test pattern" '
            'src="/media/2930ad3df7819c50.mp4"></video></figure></lf-motion>'
            '<p id="standing">Not sought</p>',
            head='<script type="module" src="/page/start.js"></script>',
        ),
        packages=("motion",),
        page_files={
            "start.js": """
const sought = new Promise((resolve) => {
  document.addEventListener("seeked", ({ target }) => {
    document.querySelector("#standing").textContent = `At ${target.currentTime} s`;
    resolve();
  }, true);
});
const start = () => {
  const time = document.querySelector("#study input[type=range]");
  if (!time || document.querySelector("#study video").readyState < 2)
    return requestAnimationFrame(start);
  time.value = 5000;
  time.dispatchEvent(new Event("input", { bubbles: true }));
};
start();
const exporter = globalThis.__leafStaticExport;
const write = exporter?.document;
if (exporter) exporter.document = () => sought.then(write);
""",
        },
    )
    live = open_page(browser, url)
    expect(live.locator("#standing")).to_have_text("At 5 s")
    out = tmp_path / "study.html"
    exporting_model.cmd_export(serve.page_dir, out, None)

    page = browser.new_context(java_script_enabled=False).new_page()
    page.goto(out.as_uri(), wait_until="load")
    assert page.locator("#standing").text_content() == "At 5 s"


def test_an_export_without_scripts_stands_a_tab_s_contents_in_its_tab(
    browser, serve, tmp_path
):
    """The default file shows every tab, so a contents list in one stands at that tab's top
    rather than over the other tabs' lists. The page's own list stays the map beside the
    column, each marker at its heading's place on the page as the file lays it out."""

    def tab(name, heights):
        return (
            f'<lf-tab id="{name}" label="{name.title()}"><lf-toc id="{name}-list"></lf-toc>'
            + "".join(
                f'<h2 id="{name}-{at}">{name.title()} {at}</h2>'
                f'<div style="height: {height}px"></div>'
                for at, height in enumerate(heights)
            )
            + "</lf-tab>"
        )

    serve(
        leaf_page(
            "Lists",
            '<h1 id="top">Lists</h1><lf-toc id="page-list"></lf-toc>'
            f'<lf-tabs id="tabs" flow="page">{tab("plan", (500, 900))}'
            f"{tab('cost', (700, 600))}</lf-tabs>",
        )
    )
    out = tmp_path / "lists.html"
    exporting_model.cmd_export(serve.page_dir, out, None)

    page = browser.new_context(
        java_script_enabled=False, viewport=RENDER_VIEWPORT
    ).new_page()
    page.goto(out.as_uri(), wait_until="load")
    expect(page.locator("#page-list")).to_have_css("position", "fixed")
    for name in ("plan", "cost"):
        listed = page.locator(f"#{name}-list")
        expect(listed).to_have_css("position", "static")
        assert (
            page.locator(f"#{name}").bounding_box()["y"]
            < listed.bounding_box()["y"]
            < page.locator(f"#{name}-0").bounding_box()["y"]
        )
    off = page.evaluate("""() => {
      const main = document.querySelector("main");
      const top = (el) => el.getBoundingClientRect().top;
      const start = top(document.querySelector("#top"));
      const end = main.getBoundingClientRect().bottom
        - parseFloat(getComputedStyle(main).paddingBottom);
      const track = document.querySelector("#page-list .lf-toc-rows").offsetHeight;
      const markers = document.querySelectorAll("#page-list li");
      return [...document.querySelectorAll("h1, h2")].map((heading, at) => Math.abs(
        parseFloat(markers[at].style.getPropertyValue("--lf-toc-at"))
          - ((top(heading) - start) / (end - start)) * track));
    }""")
    assert len(off) == 5 and max(off) < 2, off
    lens = page.locator("#page-list .lf-toc-window").bounding_box()
    assert lens["height"] == 0, "a file that can't follow the scroll marks a place"


def test_an_export_without_scripts_links_its_contents_to_every_heading(
    browser, serve, tmp_path
):
    """A contents link reaches its heading in the default file whether or not the author
    gave an id to the heading or to what it titles, though no script is left to scroll
    there."""
    filler = '<div style="height: 1500px"></div>'
    shapes = {
        "Named": '<h2 id="heading-1">Named</h2>',
        "Unnamed": "<h2>Unnamed</h2>",
        "Grouped": "<hgroup><p>An eyebrow</p><h2>Grouped</h2></hgroup>",
        "Named in a group": '<hgroup><h2 id="own">Named in a group</h2></hgroup>',
        "In a named section": '<section id="part"><h2>In a named section</h2></section>',
        "In a section": "<section><h2>In a section</h2></section>",
        "Grouped in a section": "<section><hgroup><h2>Grouped in a section</h2></hgroup></section>",
        "In a header": "<header><h2>In a header</h2></header>",
    }
    serve(
        leaf_page(
            "Contents",
            '<hgroup><p>Reference</p><h1>Contents</h1></hgroup><lf-toc id="toc"></lf-toc>'
            + "".join(shape + filler for shape in shapes.values())
            + '<lf-tabs id="tabs" flow="page"><lf-tab id="a" label="First">'
            f"<h2>In a tab</h2>{filler}</lf-tab>"
            '<lf-tab id="b" label="Second"><hgroup><h2>Grouped in a tab</h2></hgroup>'
            f'{filler}</lf-tab></lf-tabs><lf-deck id="deck">'
            f"<section><p>First card.</p>{filler}</section>"
            f"<section><hgroup><p>An eyebrow</p><h2>Grouped in a card</h2></hgroup>{filler}"
            "</section></lf-deck>",
        )
    )
    out = tmp_path / "contents.html"
    exporting_model.cmd_export(serve.page_dir, out, None)

    context = browser.new_context(
        java_script_enabled=False, viewport={"width": 390, "height": 800}
    )
    for name in (*shapes, "In a tab", "Grouped in a tab", "Grouped in a card"):
        page = context.new_page()
        page.goto(out.as_uri(), wait_until="load")
        expect(page.locator('lf-toc a[href="#"]')).to_have_count(0)
        page.locator("lf-toc summary").click()
        page.get_by_role("link", name=name, exact=True).click()
        heading = page.get_by_role("heading", name=name, exact=True)
        expect(heading).to_be_in_viewport()
        assert heading.bounding_box()["y"] < 200


def test_an_interactive_export_reads_each_source_offline(browser, serve, tmp_path):
    """Each source reaches the widget bound to it, an unopened tab's and an unopened
    diff file's too, from one file with no host."""
    serve(
        leaf_page(
            "offline data",
            """<h1>Review</h1>
<lf-tabs id="notes" list="side">
  <lf-tab id="first" label="First"><lf-text-document id="one" source="notes-one" label="one.md"></lf-text-document></lf-tab>
  <lf-tab id="second" label="Second"><lf-text-document id="two" source="notes-two" label="two.md"></lf-text-document></lf-tab>
</lf-tabs>
<lf-diff id="patch" source="review-patch" collapsed></lf-diff>
<pre id="sample-code"><code class="language-python">def ready():
    return "ok"
</code></pre>""",
        )
    )
    # Text a layer of escaping would mangle: a script end, quotes, a backslash, a
    # line break and characters outside ASCII.
    texts = {
        "notes-one": 'First </script> "quoted" \\ back\nnext line é\n',
        "notes-two": "Second, in the unopened tab ✓\n",
    }
    for source, text in texts.items():
        page_data_model.cmd_data_set(serve.page_dir, source, text)
    patch = "".join(
        f"diff --git a/{name} b/{name}\n--- a/{name}\n+++ b/{name}\n"
        f'@@ -1 +1 @@\n-return "old"\n+return "{name} new"\n'
        for name in ("app.py", "lib.py")
    )
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", patch_manifest(patch))
    interactive = tmp_path / "data-interactive.html"
    result = CliRunner().invoke(
        cli_model.cli,
        [
            "page",
            "export",
            str(serve.page_dir),
            "--out",
            str(interactive),
            "--runtime",
        ],
        env={"LEAF_BROWSER_EXECUTABLE": str(tmp_path / "missing-browser")},
    )
    assert result.exit_code == 0, result.output

    page = browser.new_page()
    external = []
    document_url = interactive.as_uri()
    page.on(
        "request",
        lambda request: (
            external.append(request.url)
            if request.url != document_url
            and not request.url.startswith(("data:", "blob:"))
            else None
        ),
    )
    page.goto(document_url, wait_until="load")
    expect(page.locator("body")).to_have_attribute("data-lf-presented", "1")
    expect(page.locator("#second")).to_have_attribute("hidden", "")
    for widget, source in (("#one", "notes-one"), ("#two", "notes-two")):
        expect(page.locator(f"{widget} code")).to_have_text(texts[source])
        assert (
            page.locator(f"{widget} code").evaluate("code => code.textContent")
            == texts[source]
        )
    for name in ("app.py", "lib.py"):
        page.locator("lf-diff summary", has_text=name).click()
        expect(
            page.locator(f'lf-diff [data-lf-datum=\'["{name}","new",1]\']')
        ).to_contain_text(f"{name} new")
    expect(page.locator("#sample-code code")).to_have_attribute(
        "data-lf-syntax", "python"
    )
    keyword = page.locator("#sample-code code").evaluate("""code => {
      const range = [...(CSS.highlights.get('lf-syntax-syn-keyword') ?? [])]
        .find(r => code.contains(r.startContainer));
      return range
        ? {
            token: getComputedStyle(
              range.startContainer.parentElement,
              '::highlight(lf-syntax-syn-keyword)',
            ).color,
            plain: getComputedStyle(code).color,
          }
        : null;
    }""")
    assert keyword is not None and keyword["token"] != keyword["plain"], keyword
    assert external == []


def test_an_export_keeps_a_trace_s_images_offline(browser, serve, tmp_path):
    """The images a data source owns travel with the offline export, the ones its
    widget hasn't shown yet included: stepping a recorded trace through its timeline
    with no network draws each of its images whole."""
    gallery = named_source("playwright-trace-gallery")
    serve(gallery)
    owned = json.loads(
        gallery.with_name(gallery.stem + ".data.json").read_text(encoding="utf-8")
    )["release-journey"]["images"]
    urls = sorted({image["url"] for image in owned})
    out = tmp_path / "trace.html"
    exporting_model.cmd_export(serve.page_dir, out, None, runtime=True)
    context = browser.new_context(offline=True, viewport={"width": 1200, "height": 900})
    page = context.new_page()
    requests = file_requests(page)
    page.goto(out.as_uri(), wait_until="load")
    wait_until_ready(page)
    trace = page.locator("#release-trace")
    shown = trace.locator(".lf-trace-image img").first
    position = trace.locator(".lf-trace-position")
    timeline = trace.get_by_role("group", name="Recording timeline", exact=True)
    timeline.focus()
    timeline.press("Home")
    drawn, at = set(), None
    # Each press steps to the next point until the timeline's end, where it stays.
    while (now := position.inner_text()) != at:
        rendered(page)
        expect(shown).to_have_js_property("complete", True)
        assert shown.evaluate("image => image.naturalWidth") > 0, now
        drawn.add(shown.get_attribute("src"))
        at = now
        timeline.press("ArrowRight")
        rendered(page)
    assert len(drawn) == len(urls) > 1, drawn
    assert [url for url in requests() if not url.startswith(("blob:", "data:"))] == [
        out.as_uri()
    ]


def test_an_interactive_export_opens_where_the_browser_decodes_no_base64_bytes(
    browser, serve, tmp_path
):
    """Chrome before 140 has no `Uint8Array.fromBase64`; the exported page still opens."""
    serve(leaf_page("Handoff", "<h1>Handoff</h1>"))
    out = tmp_path / "handoff.html"
    exporting_model.cmd_export(serve.page_dir, out, None, runtime=True)
    page = browser.new_page()
    page.add_init_script("delete Uint8Array.fromBase64;")
    page.goto(out.as_uri(), wait_until="load")
    wait_until_ready(page)
    expect(page.get_by_role("heading", name="Handoff")).to_be_visible()


def test_an_export_keeps_utf8(browser, serve, tmp_path):
    literal = "urn:leaf-resource:" + "a" * 64
    source = leaf_page(
        "Café handoff",
        f'<h1>Café handoff</h1><p id="literal">{literal}</p><section id="native-shadow"><template shadowrootmode="open"><p id="shadow-text">Captured shadow text</p></template></section><script id="body-probe" type="module">window.order.push("body");</script>',
        head='<style>#literal::after {content:"</noscript>";}</style><meta name="parser-probe" content="head"><script id="head-probe" type="module">window.order = [document.querySelector("#head-probe").parentElement.tagName.toLowerCase()];</script>',
    )
    serve(source)
    out = tmp_path / "cafe.html"
    exporting_model.cmd_export(serve.page_dir, out, None, runtime=True)
    assert out.read_bytes().startswith(codecs.BOM_UTF8)

    page = browser.new_page()
    page.goto(out.as_uri(), wait_until="load")
    wait_until_ready(page)
    imports = page.evaluate("""() => JSON.parse(
        document.querySelector('script[type="importmap"]').textContent
    ).imports""")
    assert imports
    assert all(url.startswith("blob:") for url in imports.values())
    assert page.evaluate("document.characterSet") == "UTF-8"
    assert page.evaluate("window.order") == ["head", "body"]
    assert page.evaluate("document.doctype.name") == "html"
    assert page.locator("head > meta[charset]").count() == 1
    expect(page.locator("#native-shadow #shadow-text")).to_have_text(
        "Captured shadow text"
    )
    expect(page.locator("#literal")).to_have_text(literal)
    expect(page.get_by_role("heading", name="Café handoff")).to_have_count(1)
    expect(page.get_by_role("heading", name="Café handoff")).to_be_visible()
    disabled = browser.new_page(java_script_enabled=False)
    disabled.goto(out.as_uri(), wait_until="load")
    expect(disabled.get_by_role("heading", name="Café handoff")).to_have_count(1)
    expect(disabled.locator("#literal")).to_have_text(literal)
    expect(disabled.locator("#literal")).to_have_css(
        "content", '"</noscript>"', pseudo="after"
    )


def test_an_export_without_scripts_keeps_text_layout_and_alt_text(
    browser, serve, tmp_path
):
    source = (
        leaf_page(
            "Readable record",
            '<h1>Readable record</h1><p id="words">The recording compares two routes.</p>'
            '<img id="poster" src="/media/d7cf2b4e22c063dd.png?ignored=1#frame" alt="First frame: two routes">'
            '<video controls src="/media/2930ad3df7819c50.mp4#t=2"></video>'
            '<div id="layout" style="display:grid;grid-template-columns:1fr 1fr;background:url(/media/d7cf2b4e22c063dd.png)"><p>Before</p><p>After</p></div>',
            head="<style>@media screen { #words { color: rgb(12, 34, 56); background:url(/media/d7cf2b4e22c063dd.png); } }</style>",
        )
        .replace("<html ", '<html data-author="record" ')
        .replace("<body>", '<body class="authored">')
    )
    serve(source)
    out = tmp_path / "readable.html"
    exporting_model.cmd_export(serve.page_dir, out, None, runtime=True)
    page = browser.new_page(
        java_script_enabled=False, viewport={"width": 390, "height": 844}
    )
    requests = file_requests(page)
    page.goto(out.as_uri(), wait_until="load")
    expect(page.get_by_role("heading", name="Readable record")).to_be_visible()
    expect(page.get_by_role("note")).to_contain_text("JavaScript")
    expect(page.locator("#words")).to_have_css("color", "rgb(12, 34, 56)")
    expect(page.locator("#layout")).to_have_css("display", "grid")
    assert page.locator("#poster").get_attribute("alt") == "First frame: two routes"
    assert page.locator("#poster").get_attribute("src") is None
    assert page.locator("video").get_attribute("src") is None
    assert page.locator("html").get_attribute("data-author") == "record"
    assert page.locator("body").get_attribute("class") == "authored"
    assert page.locator("script[src]").count() == 0
    assert page.locator("body").bounding_box()["width"] <= 390
    assert requests() == [out.as_uri()]


def test_an_export_draws_the_widgets_its_markup_names_and_brings_no_others(
    browser, serve, tmp_path, subtests
):
    """One exported file, read for what its widgets need offline.

    An lf-chart body is a Plot expression the widget compiles, so the export's policy
    admits compiling it as the served page's does. Refused, the chart shows an error
    over its source in the file a user was sent, while it drew in the author's preview.

    A word written for a user listening (`.lf-quiet`), here a highlighted code line's,
    is clipped on screen in an export as in the live page. The rule that clips it once
    lived only in the chrome's sheet, which an export never adopts, so quiet words in an
    exported file appeared on screen as well as their tint.

    A widget the page never names brings none of its modules. The page draws code and a
    chart, and only a reply, which the file leaves out, carries a diagram. Nothing names
    a diff, so Pierre's renderer is out of the file too.
    """
    serve(
        leaf_page(
            "Reachable modules",
            '<h1>Reachable</h1><lf-chart id="c"><pre>'
            '{ariaLabel: "one bar of 3", marks: [Plot.barY([3])]}'
            '</pre></lf-chart><lf-code id="m" hi="1">'
            '<pre><code class="language-python">ship()</code></pre></lf-code>',
        )
    )
    root = append_carried_log_record(
        serve.page_dir,
        {"kind": "comment", "author": "user", "revision": 1, "text": "Sketch it?"},
    )
    append_carried_log_record(
        serve.page_dir,
        {
            "kind": "reply",
            "author": "agent",
            "parent": root["id"],
            "revision": 1,
            "text": "Here:\n\n"
            '<lf-diagram id="sketch">\n<pre>flowchart LR\n  A --> B\n'
            "</pre></lf-diagram>",
        },
    )
    out = tmp_path / "reachable.html"
    exporting_model.cmd_export(serve.page_dir, out, None, runtime=True)
    html = out.read_text(encoding="utf-8")
    match = re.search(
        r'<script type="application/json" data-lf-export>(.*?)</script>',
        html,
        re.DOTALL,
    )
    assert match is not None
    composed = json.loads(match[1])["document"]
    match_2 = re.search(
        r'<script type="importmap"[^>]*>(.*?)</script>', composed, re.DOTALL
    )
    assert match_2 is not None
    imports = json.loads(match_2[1])["imports"]
    assert "leaf:/widgets/lf-code.js" in imports
    assert not {
        "leaf:/widgets/lf-diagram.js",
        "leaf:/widgets/lf-diff.js",
        "leaf:/vendor/pierre-diffs.esm.js",
    } & set(imports)

    page = browser.new_page()
    page.goto(out.as_uri(), wait_until="load")
    expect(page.locator("body")).to_have_attribute("data-lf-presented", "1")
    with subtests.test("chart"):
        expect(page.locator("#c svg[role=img]")).to_have_attribute(
            "aria-label", "one bar of 3"
        )
        expect(page.locator("#c .lf-error")).to_have_count(0)
    with subtests.test("quiet words"):
        expect(page.locator("#m")).to_contain_text("ship")
        quiet = page.locator("#m .lf-quiet")
        expect(quiet).to_have_count(1)
        box = quiet.evaluate(
            "el => { const r = el.getBoundingClientRect();"
            " return [r.width, r.height, getComputedStyle(el).clipPath]; }"
        )
        assert box[0] <= 1 and box[1] <= 1 and box[2] != "none", box


def test_a_historical_export_embeds_its_captured_css_graph(browser, serve, tmp_path):
    """Nested imports and images come from the captured revision, not mutable files."""
    icon = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24" fill="navy"/></svg>'
    source = leaf_page(
        "Captured appearance",
        """
<h1 id="title">Captured appearance</h1>
<figure id="badge"><img src="/page/icon.svg" alt="Captured badge" width="24" height="24"></figure>
<svg id="vector" width="24" height="24"><image href="/page/icon.svg" width="24" height="24"></image></svg>
<img id="responsive" srcset="/page/icon.svg 1x, /page/icon-2.svg 2x" alt="Responsive badge">
<p id="inline" style="background-image: url('/page/icon.svg')">Inline asset</p>
<pre id="quoted"><code>url('/page/icon.svg')</code></pre>
""",
        head='<link rel="stylesheet" href="/page/styles/main.css">',
    )
    serve(
        source,
        page_files={
            "icon.svg": icon,
            "icon-2.svg": icon.replace("navy", "green"),
            "styles/main.css": """
@import "./nested/palette.css" layer(captured) supports(display: grid) screen;
#title { color: var(--export-tone) !important; }
""",
            "styles/nested/palette.css": """
@import "../main.css";
body { --export-tone: rgb(12, 34, 56); }
#badge { background-image: url('../../icon.svg'); }
""",
        },
    )
    files = serve.page_dir / "page"
    (files / "styles/nested/palette.css").write_text("body { --export-tone: red; }")
    (files / "icon.svg").write_text(icon.replace('"24"', '"48"'))
    out = tmp_path / "captured.html"
    exporting_model.cmd_export(serve.page_dir, out, None, runtime=True)
    page = browser.new_page()
    requests = file_requests(page)
    page.goto(out.as_uri(), wait_until="load")
    expect(page.locator("body")).to_have_attribute("data-lf-presented", "1")
    expect(page.locator("#title")).to_have_css("color", "rgb(12, 34, 56)")
    expect(page.get_by_role("img", name="Captured badge")).to_have_js_property(
        "naturalWidth", 24
    )
    assert page.locator("#vector image").get_attribute("href").startswith("blob:")
    assert page.locator("#responsive").get_attribute("srcset").count("blob:") == 2
    expect(page.locator("#quoted")).to_have_text("url('/page/icon.svg')")
    for selector in ("#badge", "#inline"):
        assert (
            page.locator(selector)
            .evaluate("el => getComputedStyle(el).backgroundImage")
            .startswith('url("blob:')
        )
    assert [url for url in requests() if not url.startswith(("data:", "blob:"))] == [
        out.as_uri()
    ]


def test_a_link_and_a_frame_open_the_files_beside_the_page(browser, serve, tmp_path):
    """A file the author keeps under `page/` opens from a link and in a frame wherever
    its reader has the page: from the server, and in an export with the runtime or
    without, its words in the encoding the server states. No browser lets a link open a
    data URL, which is all the file without the runtime can hold, so its link saves the
    file under its own name."""
    url = serve(
        leaf_page(
            "Files",
            """
<h1>Files</h1>
<p><a id="notes" href="page/notes.txt">The notes</a>,
<a id="style" href="page/report.css">the report's stylesheet</a>,
<a id="script" href="page/tool.js">its script</a>,
<a id="importer" href="page/importer.js">one that imports it</a></p>
<iframe id="report" title="Report" src="page/report.html"></iframe>
""",
        ),
        page_files={
            "notes.txt": "Kept beside the page ✓",
            "report.html": "<!doctype html><title>Report</title><p>All passed ✓</p>",
            "report.css": "p { color: green }",
            "tool.js": "export const passed = true;",
            "importer.js": 'import { passed } from "./tool.js";',
        },
    )
    interactive, static = tmp_path / "interactive.html", tmp_path / "static.html"
    exporting_model.cmd_export(serve.page_dir, interactive, None, runtime=True)
    exporting_model.cmd_export(serve.page_dir, static, None)

    for address in (url, interactive.as_uri()):
        page = open_page(browser, address)
        expect(page.frame_locator("#report").locator("p")).to_have_text("All passed ✓")
        page.locator("#notes").click()
        expect(page.locator("body")).to_have_text("Kept beside the page ✓")

    page = browser.new_context(java_script_enabled=False).new_page()
    page.goto(static.as_uri(), wait_until="load")
    expect(page.frame_locator("#report").locator("p")).to_have_text("All passed ✓")
    with page.expect_download() as saved:
        page.locator("#notes").click()
    assert saved.value.suggested_filename == "notes.txt"
    assert saved.value.path().read_text(encoding="utf-8") == "Kept beside the page ✓"
    for link, words in (
        ("#style", "p { color: green }"),
        ("#script", "export const passed = true;"),
    ):
        with page.expect_download() as saved:
            page.locator(link).click()
        assert saved.value.path().read_text() == words
    with page.expect_download() as saved:
        page.locator("#importer").click()
    assert exporting_model.DRAWING_ORIGIN not in saved.value.path().read_text()


def test_a_gloss_keeps_its_explanation_in_print(browser, serve):
    """Hover is only the live page's presentation. Print has no pointer contract, so
    the author-written tip becomes visible inline."""
    source = leaf_page(
        "gloss export",
        """
<h1>Rollout</h1>
<p>Start with a <lf-gloss
  >walking skeleton<span popover>A thin path through the real system.</span></lf-gloss> before parallelizing.</p>
""",
    )
    url = serve(source)

    live = browser.new_page(viewport={"width": 1200, "height": 900})
    live.goto(url, wait_until="load")
    live.wait_for_function("() => document.body.dataset.lfUpgraded === '1'")
    tip = live.locator(".lf-gloss-popover")
    expect(tip).to_be_hidden()
    live.emulate_media(media="print")
    expect(tip).to_be_visible()
    assert tip.evaluate("el => getComputedStyle(el).position") == "static"


@pytest.mark.parametrize("resolved", [False, True], ids=["open", "resolved"])
def test_inline_threads_keep_their_words_without_live_controls_in_print(
    browser, serve, tmp_path, resolved
):
    """Paper shows even a closed thread, and none of its live controls."""
    url = serve(
        leaf_page(
            "thread export",
            '<h1>Review</h1><lf-diff id="patch" source="review-patch"></lf-diff>',
        )
    )
    page_data_model.cmd_data_set(
        serve.page_dir,
        "review-patch",
        "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n"
        '@@ -1 +1 @@\n-return "old"\n+return "new"\n',
    )
    image = tmp_path / "evidence.svg"
    image.write_text(
        '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24">'
        '<rect width="24" height="24" fill="navy"/></svg>'
    )
    image_url = media_model.cmd_media(serve.page_dir, [image])[0]["path"]
    root = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Keep this check beside the changed line.\n\n"
            f"![Review evidence]({image_url})",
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
    if not resolved:
        record_claim(serve.page_dir)
        result = CliRunner().invoke(
            cli_model.cli,
            [
                "task",
                "status",
                str(serve.page_dir),
                root["id"],
                "running",
                "--text",
                "checking the shard",
            ],
        )
        assert result.exit_code == 0, result.output
    if resolved:
        append_carried_log_record(
            serve.page_dir,
            {"kind": "resolve", "author": "user", "thread": root["id"]},
        )
    selector = f'lf-diff .lf-page-thread[data-lf-thread="{root["id"]}"]'
    live = open_page(browser, url)
    thread = live.locator(selector)
    expect(thread).to_have_count(1)
    expect(thread.locator("button")).not_to_have_count(0)
    if not resolved:
        inline_workflow = thread.locator(".lf-msg-sending")
        expect(inline_workflow).to_have_text("On it")
        # The same message in the panel's view of the thread says it the same way.
        panel_workflow = open_panel_thread(live, root["id"]).locator(".lf-msg-sending")
        expect(panel_workflow).to_have_text("On it")
        workflow_face = """node => {
          const style = getComputedStyle(node);
          const separator = getComputedStyle(node, '::before');
          return [style.color, style.fontWeight, style.whiteSpace,
            separator.content, separator.color];
        }"""
        assert inline_workflow.evaluate(workflow_face) == panel_workflow.evaluate(
            workflow_face
        )
    live.emulate_media(media="print")
    expect(thread.locator(".lf-msg-body")).to_be_visible()
    assert (
        thread.locator(
            "button:visible, leaf-text:visible, .lf-msg-sending:visible"
        ).count()
        == 0
    )


def test_an_export_runs_what_its_served_page_runs(browser, serve, tmp_path):
    """A page's scripts, a deferred classic file and a module, run the same in the
    served page and its export, so a library draws in both or neither: its code may
    compile at run time, start a blob: worker, and reach any server."""
    source = leaf_page(
        "One page",
        "<h1>One page</h1>",
        head='<script defer src="/page/classic.js"></script>\n'
        '<script type="module" src="/page/attempts.js"></script>',
    )
    version = serve(
        source,
        page_files={
            "classic.js": "window.classicRan = 'ran';\n",
            "attempts.js": POLICY_ATTEMPTS,
        },
    )
    out = tmp_path / "offline.html"
    exporting_model.cmd_export(serve.page_dir, out, None, runtime=True)
    expected = {
        "eval": "ran",
        "blob worker": "ran",
        "classic script": "ran",
        "remote image": "ran",
        "remote fetch": "data",
    }

    def outside(route):
        is_image = route.request.url.endswith(".png")
        route.fulfill(
            body=PIXEL if is_image else b"data",
            content_type="image/png" if is_image else "text/plain",
            headers={"Access-Control-Allow-Origin": "*"},
        )

    for url in (live_url(version), out.as_uri()):
        context = browser.new_context(viewport={"width": 1200, "height": 900})
        context.route("https://outside.invalid/**", outside)
        page = open_page(browser, url, context=context)
        assert page.evaluate("() => window.policyOutcomes") == expected, url


def test_a_page_script_fetches_the_page_s_files_served_and_exported(
    browser, serve, tmp_path
):
    """A page names its files as `/page/…` in its markup, and a script's `fetch` of that
    path, encoded and with a query as any URL may be, gets the newest copy on the live
    page, and the version's own at its address and in its export."""
    version = serve(
        leaf_page(
            "Readings",
            '<h1>Readings</h1><p id="reading">None yet</p>',
            head='<script src="/page/app.js"></script>',
        ),
        page_files={
            "app.js": 'fetch("/page/my%20data.json?v=2").then((answer) => answer.json())'
            '.then((reading) => { document.querySelector("#reading").textContent = reading; });',
            "my data.json": '"first"',
        },
    )
    out = tmp_path / "offline.html"
    exporting_model.cmd_export(serve.page_dir, out, None, runtime=True)
    (serve.page_dir / "page" / "my data.json").write_text('"second"', encoding="utf-8")
    for url, reading in (
        (live_url(version), "second"),
        (version, "first"),
        (out.as_uri(), "first"),
    ):
        page = open_page(browser, url)
        expect(page.locator("#reading")).to_have_text(reading)


def test_an_export_s_tooltip_takes_escape_before_the_dialog_around_it(
    browser, serve, tmp_path
):
    """Offline, as on a live page, a tooltip over a control in a modal dialog goes on the
    first Escape and the dialog stays open; the next Escape closes the dialog."""
    serve(
        leaf_page(
            "Dialog",
            "<h1>Dialog</h1><p>Words beside it.</p>"
            '<dialog id="dialog" style="width: 40rem; padding: 4rem"><lf-code id="code"><pre><code>x = 1</code></pre>'
            '<lf-note at="1">Sets it.</lf-note></lf-code></dialog>',
        )
    )
    exported = tmp_path / "dialog.html"
    result = CliRunner().invoke(
        cli_model.cli,
        ["page", "export", str(serve.page_dir), "--out", str(exported), "--runtime"],
        env={"LEAF_BROWSER_EXECUTABLE": str(tmp_path / "missing-browser")},
    )
    assert result.exit_code == 0, result.output
    page = browser.new_page()
    page.goto(exported.as_uri(), wait_until="load")
    expect(page.locator("body")).to_have_attribute(
        "data-lf-presented", "1", timeout=HANDOVER_DEADLINE_MS
    )
    dialog = page.locator("#dialog")
    dialog.evaluate("dialog => dialog.showModal()")
    tip = page.locator(PREVIEW)
    dialog.locator(".lf-code-notes-toggle").hover()
    expect(tip).to_be_visible()
    page.keyboard.press("Escape")
    expect(tip).to_have_count(0)
    expect(dialog).to_have_attribute("open", "")
    page.keyboard.press("Escape")
    expect(dialog).not_to_have_attribute("open", "")


def test_an_interactive_export_gates_thread_actions_and_comment_affordances(
    browser, serve, tmp_path
):
    """An interactive export mounts Leaf offline without a host.

    Widgets using `/runtime/threads.js` see `commentable === false` (so a diff draws no
    Comment buttons) and `ThreadAction` returns `"unrecorded"` before optimistic enqueue
    (so starting a conversation keeps the draft and shows no provisional thread)."""
    from render_harness import ROOT

    companion = ROOT / "examples/developer/feature-gallery.page"
    registry = {
        "lf-conversation-workspace": json.loads(
            (companion / "registry.json").read_text()
        )["lf-conversation-workspace"]
    }
    patch = (
        "diff --git a/app.py b/app.py\n"
        "--- a/app.py\n"
        "+++ b/app.py\n"
        "@@ -1 +1 @@\n"
        "-old = 1\n"
        "+new = 2\n"
    )
    serve(
        leaf_page(
            "Offline threads",
            f'<h1>Offline threads</h1><lf-diff id="patch"><pre>{patch}</pre></lf-diff>'
            '<lf-conversation-workspace id="workspace"></lf-conversation-workspace>',
            head='<style>@import url("/page/theme.css");</style>',
        ),
        layer_registry=registry,
        layer_widgets={
            "lf-conversation-workspace.js": (
                companion / "widgets/lf-conversation-workspace.js"
            ).read_text(),
        },
        page_files={"theme.css": (companion / "theme.css").read_text()},
    )
    exported = tmp_path / "offline-threads.html"
    result = CliRunner().invoke(
        cli_model.cli,
        ["page", "export", str(serve.page_dir), "--out", str(exported), "--runtime"],
        env={"LEAF_BROWSER_EXECUTABLE": str(tmp_path / "missing-browser")},
    )
    assert result.exit_code == 0, result.output

    page = browser.new_page()
    page.goto(exported.as_uri(), wait_until="load")
    expect(page.locator("body")).to_have_attribute(
        "data-lf-presented", "1", timeout=HANDOVER_DEADLINE_MS
    )
    expect(
        page.locator('lf-diff [data-lf-datum=\'["app.py","new",1]\']')
    ).to_be_visible()
    expect(page.locator("lf-diff button[aria-label^='Comment on']")).to_have_count(0)

    workspace = page.locator("#workspace")
    box = workspace.get_by_role("textbox", name="New conversation")
    write(box, "Offline thought")
    workspace.get_by_role("button", name="Start conversation").click()
    rendered(page)
    expect(workspace.locator(".thread-row")).to_have_count(0)
    expect(box).to_have_value("Offline thought")
