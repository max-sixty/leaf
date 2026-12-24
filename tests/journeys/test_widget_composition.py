"""Tests scheduled by the measured cost of their boundary."""

from click.testing import CliRunner
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import leaf_page, open_page, round_trip, sending

from leaf.base.schema import PLUGIN_ROOT
from leaf.commands import cli as cli_model

FIXTURES = PLUGIN_ROOT / "tests" / "fixtures" / "packages"
SHORTLIST = FIXTURES / "shortlist"
FINALISTS = FIXTURES / "finalists"
ADA = ("ada", "Ada Lovelace")
GRACE = ("grace", "Grace Hopper")


def pair(*candidates: tuple[str, str]) -> str:
    rows = "".join(
        f'<li><button type="button" commandfor="hires" command="--toggle" '
        f'value="{key}">{name}</button></li>'
        for key, name in candidates
    )
    return (
        f'<lf-shortlist id="hires"><ul>{rows}</ul></lf-shortlist>'
        '<lf-finalists id="finalists" for="hires"></lf-finalists>'
    )


def test_an_exported_page_keeps_the_pair_reading_the_recorded_pick(
    browser, serve, tmp_path
):
    """One file, with no server: the owner draws the pick the log recorded, and the
    other package's widget reads it off the owner as it does on the live page."""
    url = live_url(
        serve(
            leaf_page("Final round", pair(ADA, GRACE)), packages=(SHORTLIST, FINALISTS)
        )
    )
    live = open_page(browser, url)
    with sending(live, "the pick"):
        live.locator("#hires").get_by_role("button", name="Ada Lovelace").click()
    round_trip(live)
    live.close()

    exported = tmp_path / "final-round.html"
    result = CliRunner().invoke(
        cli_model.cli, ["page", "export", str(serve.page_dir), "--out", str(exported)]
    )
    assert result.exit_code == 0, result.output

    page = browser.new_page()
    page.goto(exported.as_uri(), wait_until="load")
    expect(page.locator("body")).to_have_attribute("data-lf-presented", "1")
    hires, finalists = page.locator("#hires"), page.locator("#finalists")
    expect(hires.get_by_role("button", name="Ada Lovelace")).to_have_attribute(
        "aria-pressed", "true"
    )
    expect(finalists.get_by_role("button", name="Drop Ada Lovelace")).to_be_visible()
    expect(finalists).not_to_contain_text("Grace Hopper")
