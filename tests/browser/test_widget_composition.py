"""Two packages written apart work together through one contract.

`tests/fixtures/packages/shortlist` owns a recorded answer: it holds its candidates and
picks as its `shortlist` output and takes the invoker command `--toggle`. `tests/fixtures/packages/finalists` was written
from the shipped references and the contract's text alone, without the shortlist's
source: it reads whatever its `for` names through an input of that contract and asks
for a drop with the command. Neither names the other's tag, verb or output.

The pick is the shortlist's own recorded action whichever widget the user pressed, so
Undo and a revision treat it as one fact.
"""

from click.testing import CliRunner
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import leaf_page, open_page, round_trip, sending, told, undo

from leaf.base.schema import PLUGIN_ROOT
from leaf.commands import cli as cli_model
from leaf.log import event_log

FIXTURES = PLUGIN_ROOT / "tests" / "fixtures" / "packages"
SHORTLIST = FIXTURES / "shortlist"
FINALISTS = FIXTURES / "finalists"


def candidate(key: str, name: str) -> str:
    return (
        f'<li><button type="button" commandfor="hires" command="--toggle" '
        f'value="{key}">{name}</button></li>'
    )


def pair(*candidates: tuple[str, str]) -> str:
    rows = "".join(candidate(key, name) for key, name in candidates)
    return (
        f'<lf-shortlist id="hires"><ul>{rows}</ul></lf-shortlist>'
        '<lf-finalists id="finalists" for="hires"></lf-finalists>'
    )


ADA, GRACE, KATHERINE = (
    ("ada", "Ada Lovelace"),
    ("grace", "Grace Hopper"),
    ("katherine", "Katherine Johnson"),
)


def test_a_second_package_edits_the_owner_s_answer_across_undo_and_a_revision(
    browser, serve
):
    url = live_url(
        serve(
            leaf_page("Final round", pair(ADA, GRACE)), packages=(SHORTLIST, FINALISTS)
        )
    )
    page = open_page(browser, url)
    hires, finalists = page.locator("#hires"), page.locator("#finalists")
    pick = lambda name: hires.get_by_role("button", name=name)
    drop = lambda name: finalists.get_by_role("button", name=f"Drop {name}")

    expect(finalists).to_contain_text("Nobody is picked")
    pick("Ada Lovelace").click()
    pick("Grace Hopper").click()
    expect(drop("Ada Lovelace")).to_be_visible()
    expect(drop("Grace Hopper")).to_be_visible()

    # The other package's control changes the owner's answer, and the owner records it.
    with sending(page, "the drop"):
        drop("Ada Lovelace").click()
    expect(pick("Ada Lovelace")).to_have_attribute("aria-pressed", "false")
    expect(finalists).not_to_contain_text("Ada Lovelace")
    actions = [
        (event["widget"], event["action"], event["detail"])
        for event in event_log.read_events(serve.page_dir)
        if event["kind"] == "action"
    ]
    assert actions == [
        ("hires", "pick", {"candidate": "ada", "picked": True}),
        ("hires", "pick", {"candidate": "grace", "picked": True}),
        ("hires", "pick", {"candidate": "ada", "picked": False}),
    ]

    # Undo takes back that one action, wherever it was pressed, and both widgets follow.
    undo(page)
    expect(pick("Ada Lovelace")).to_have_attribute("aria-pressed", "true")
    expect(drop("Ada Lovelace")).to_be_visible()

    # A revision replaces the shortlist's element: the picks stand over the new markup,
    # and the finalists, which the revision left alone, read the element now standing.
    before = finalists.element_handle()
    (serve.page_dir / "index.html").write_text(
        leaf_page("Final round", pair(ADA, GRACE, KATHERINE))
    )
    told(page)
    expect(pick("Katherine Johnson")).to_be_visible()
    assert before.evaluate("node => node === document.getElementById('finalists')")
    expect(drop("Ada Lovelace")).to_be_visible()
    expect(drop("Grace Hopper")).to_be_visible()
    pick("Katherine Johnson").click()
    expect(drop("Katherine Johnson")).to_be_visible()
    drop("Grace Hopper").click()
    expect(pick("Grace Hopper")).to_have_attribute("aria-pressed", "false")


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
