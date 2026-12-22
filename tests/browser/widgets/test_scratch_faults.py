from pathlib import Path
"""Playgrounds: first paint from authored defaults, the working state and contributor
drafts, sending a choice, quoted playgrounds, and their layout in a workspace."""

import json
import re
from contextlib import contextmanager
from html import escape

import pytest
from in_page import on_lists, reading_regions, widgets_playgrounds
from interact_support import wait_for
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_cases_navigation import actions
from render_harness import (
    command_reference_rows,
    consume_browser_errors,
    displayed,
    holding,
    http_error_console,
    leaf_page,
    open_page,
    panel_field,
    post_event,
    refuse,
    rendered,
    reported_browser_errors,
    resized,
    round_trip,
    scroll_settled,
    sending,
    stamp_page,
    tab_onto,
    told,
    undo,
    undo_offered,
    wait_for_revision,
    write,
)

from browser.threads import open_panel_thread
from browser.widgets import (
    PLAYGROUND_PAGE,
)
from leaf.log import event_log as events_model
from leaf.source.render_probes import wait_until_ready
from leaf_dev.browser import open_on_me, text_field
from leaf_dev.example_data import named_source

pytestmark = pytest.mark.shifts_unsurveyed
ROTA_PAGE = leaf_page(
    "Rota",
    """<h1>Rota</h1><lf-playground id="rota" label="Rota"><form><table><tbody>
<tr><th scope="row">3 Jan</th><td><select name="d3" aria-label="Driver, 3 January">
<option value="a" selected>Ama</option><option value="b">Bryn</option>
<option value="c">Cleo</option></select></td>
<td><input name="p3" type="number" aria-label="Packers, 3 January" value="4"></td></tr>
<tr><th scope="row">10 Jan</th><td><select name="d10" aria-label="Driver, 10 January">
<option>Ama</option><option selected>Bryn</option><option>Cleo</option></select></td></tr>
</tbody></table>
<fieldset><legend>Door</legend><label><input type="radio" name="door" value="g" checked>
Gwen</label><label><input type="radio" name="door" value="h"> Hamid</label></fieldset>
<label>Note <input name="note" value="None"></label><button>Use it</button></form>
<p id="message"><output for="d3"></output> on the 3rd, <output for="d10"></output> on
the 10th, <output for="p3"></output> packers</p></lf-playground>""",
)


def tunes(d):
    return [e["detail"]["values"] for e in events_model.read_events(d) if e.get("verb") == "tune"]


def note_down(name, d, page):
    page.wait_for_timeout(2500)
    out = {"case": name, "log": tunes(d), "packers": page.get_by_label("Packers").input_value(), "note": page.get_by_label("Note").input_value(), "3rd": page.get_by_label("Driver, 3").input_value()}
    with open(Path(__file__).parents[3] / ".tmp/faults.txt", "a") as f:
        f.write(json.dumps(out) + "\n")
    take_browser_errors(page)


def test_reset(browser, serve):
    page = open_page(browser, live_url(serve(ROTA_PAGE.replace('type="number"', 'type="number" max="9"').replace("</form>", '<button type="reset">Start again</button></form>'))))
    packers, note = page.get_by_label("Packers"), page.get_by_label("Note")
    with sending(page, "six"):
        packers.fill("6"); packers.press("Tab")
    packers.fill("50"); packers.press("Tab")
    page.get_by_role("button", name="Start again").click()
    note.click()
    note_down("Reset, then into another box: the log should end without packers", serve.page_dir, page)


@pytest.mark.parametrize("typing", [True, False])
def test_version(browser, serve, typing):
    page = open_page(browser, live_url(serve(ROTA_PAGE)))
    packers, note = page.get_by_label("Packers"), page.get_by_label("Note")
    packers.fill("7"); packers.press("Tab"); note.click()
    if typing:
        page.keyboard.type(" at 8")
    stamp_page(serve.page_dir, ROTA_PAGE.replace("Bryn</option>", "Bryn B</option>"), "Second")
    wait_for_revision(page, 2)
    note_down(f"a new version as the person goes on, typing={typing}: the log should end with packers 7", serve.page_dir, page)


def test_version_in_pause(browser, serve):
    page = open_page(browser, live_url(serve(ROTA_PAGE)))
    page.get_by_label("Note").press_sequentially(" at 8")
    stamp_page(serve.page_dir, ROTA_PAGE.replace("Bryn</option>", "Bryn B</option>"), "Second")
    wait_for_revision(page, 2)
    note_down("a new version inside the pause: the log should end with the note", serve.page_dir, page)


@pytest.mark.parametrize("how", ["module", "inline"])
def test_script_at_load(browser, serve, how):
    tag = '<script type="module">' if how == "module" else "<script>"
    script = f"""{tag}document.querySelector("#rota form").elements.p3.value = 5;</script>"""
    page = open_page(browser, live_url(serve(ROTA_PAGE.replace("</main>", f"{script}</main>"))))
    with sending(page, "nine packers"):
        page.get_by_label("Packers").fill("9"); page.get_by_label("Packers").press("Tab")
    page.reload(); wait_until_ready(page)
    shown = page.get_by_label("Packers").input_value()
    with sending(page, "the 10th"):
        page.get_by_label("Driver, 10").select_option("Cleo")
    note_down(f"a {how} script sets packers to 5 at load, 9 was the user's; after the reload it showed {shown}", serve.page_dir, page)


@pytest.mark.parametrize("away", ["heard", "offline"])
def test_two(browser, serve, one_user, away):
    url = live_url(serve(ROTA_PAGE))
    page, other = (open_page(browser, url, context=one_user) for _ in range(2))
    if away == "offline":
        page.route("**/api/event", refuse)
        page.get_by_label("Note").fill("Van"); page.wait_for_timeout(1500)
    with sending(other, "the packers"):
        other.get_by_label("Packers").fill("7"); other.get_by_label("Packers").press("Tab")
    if away == "heard":
        expect(page.get_by_label("Packers")).to_have_value("7")
    if away == "offline":
        page.unroute("**/api/event", refuse)
    else:
        with sending(page, "the note"):
            page.get_by_label("Note").fill("Van"); page.get_by_label("Note").press("Tab")
    note_down(f"two tabs, this one {away}: the log should end with both", serve.page_dir, page)
    take_browser_errors(other)
