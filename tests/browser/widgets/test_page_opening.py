"""What a widget shows while its page is still opening, read with one of its files held:
the words the author wrote stand, and what follows the widget is where it will stay."""

import re
from contextlib import contextmanager

import pytest
from playwright.sync_api import expect
from render_harness import displayed, hold_routes, leaf_page

from leaf.source.render_probes import wait_until_ready
from leaf_dev.example_data import named_source


@contextmanager
def opening(browser, url, file):
    """The page at `url` opened up to the draw that waits on `file`, which arrives when
    the block ends."""
    page = browser.new_page(viewport={"width": 1280, "height": 900})
    with hold_routes(page, re.compile(re.escape(file))) as held:
        with page.expect_request(re.compile(re.escape(file))):
            page.goto(url, wait_until="commit")
        displayed(page)
        yield page
        assert held, f"{file} was not held"
    wait_until_ready(page)


def tops(page, selector):
    return page.locator(selector).evaluate_all(
        "els => els.map(el => Math.round(el.getBoundingClientRect().top + scrollY))"
    )


def test_a_code_block_keeps_its_note_and_place_while_its_colours_load(browser, serve):
    url = serve(
        leaf_page(
            "Code",
            '<h1>Code</h1><lf-code id="code" class="language-python"><pre>'
            "def retry():\n    return charge()</pre>"
            '<lf-note at="1">Every tap charges.</lf-note></lf-code><p id="after">After.</p>',
        )
    )
    with opening(browser, url, "/vendor/syntax.esm.js") as page:
        expect(page.locator("#code")).to_contain_text("return charge()")
        expect(page.get_by_text("Every tap charges.")).to_be_visible()
        expect(page.locator("#code [data-lf-syn]")).to_have_count(0)
        before = tops(page, "#code lf-note, #after")
    expect(page.locator("#code [data-lf-syn]").first).to_be_visible()
    assert tops(page, "#code lf-note, #after") == before


def test_a_code_block_stands_where_it_will_while_its_module_loads(browser, serve):
    url = serve(
        leaf_page(
            "Code",
            '<h1>Code</h1><lf-code id="code"><pre>first line\nsecond line</pre>'
            '<lf-note at="2">A note.</lf-note></lf-code><p id="after">After.</p>',
        )
    )
    left = """() => {
      const words = document.createTreeWalker(
        document.getElementById('code'), NodeFilter.SHOW_TEXT);
      while (words.nextNode())
        if (words.currentNode.data.includes('first line')) {
          const range = document.createRange();
          range.selectNodeContents(words.currentNode);
          return Math.round(range.getClientRects()[0].left);
        }
    }"""
    with opening(browser, url, "/widgets/lf-code.js") as page:
        expect(page.locator("#code[inert]")).to_be_visible()
        before = page.evaluate(left), tops(page, "#after")
    expect(page.locator("#code .lf-code-line")).to_have_count(2)
    assert (page.evaluate(left), tops(page, "#after")) == before


def test_a_closed_worktree_opens_folded_under_its_name(browser, serve):
    worktree = (
        '<lf-worktree id="{0}" label="{0}" path="/tmp/{0}" status="clean" {1}>'
        "<p>Evidence of {0}.</p></lf-worktree>"
    )
    url = serve(
        leaf_page(
            "Worktrees",
            '<h1>Worktrees</h1><lf-worktree-diffs id="trees">'
            f"{worktree.format('north', '')}{worktree.format('south', '')}"
            '</lf-worktree-diffs><p id="after">After.</p>',
        ),
        packages=("diff",),
    )
    with opening(browser, url, "/widgets/lf-worktree.js") as page:
        expect(page.locator("#north[inert]")).to_be_visible()
        name = "el => getComputedStyle(el, '::before').content"
        assert page.locator("#north").evaluate(name) == '"north"'
        expect(page.get_by_text("Evidence of north.")).to_be_hidden()
        before = tops(page, "#south, #after")
    expect(page.locator("#north summary")).to_be_visible()
    expect(page.get_by_text("Evidence of north.")).to_be_hidden()
    assert tops(page, "#south, #after") == before


def test_an_open_worktree_shows_its_evidence_where_it_will_stay(browser, serve):
    url = serve(
        leaf_page(
            "Worktrees",
            '<h1>Worktrees</h1><lf-worktree-diffs id="trees">'
            '<lf-worktree id="north" label="north" path="/tmp/north" status="clean" open>'
            '<p id="evidence">Evidence.</p></lf-worktree>'
            '</lf-worktree-diffs><p id="after">After.</p>',
        ),
        packages=("diff",),
    )
    with opening(browser, url, "/widgets/lf-worktree.js") as page:
        expect(page.locator("#north[inert] #evidence")).to_be_visible()
        before = tops(page, "#evidence, #after")
    expect(page.locator("#north summary")).to_be_visible()
    assert tops(page, "#evidence, #after") == pytest.approx(before, abs=1)


def test_a_file_tree_claims_nothing_about_files_it_is_still_waiting_for(browser, serve):
    with opening(
        browser, serve(named_source("deploy-config")), "/widgets/lf-file-editor.js"
    ) as page:
        tree = page.locator("#dc-files")
        expect(tree.locator(".lf-file-tree")).to_be_attached()
        expect(tree).to_contain_text("No files yet.")
    expect(tree.get_by_text("values-production.yaml")).to_be_visible()
