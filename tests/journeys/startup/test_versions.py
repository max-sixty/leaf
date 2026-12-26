"""Tests scheduled by the measured cost of their boundary."""

import re

import pytest
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_harness import (
    compare_with,
    leaf_page,
    open_page,
    stamp_page,
    wait_for_revision,
)

pytestmark = pytest.mark.shifts_unsurveyed

SCRIPT_WORDS = leaf_page(
    "Script words",
    """
<h1 id="title">Script words</h1>
<p id="readout">Counting…</p>
<section id="tally"><p id="tally-note">The script appends a paragraph here.</p></section>
<div id="listed"></div>
<p id="glossed">Plain words around a <lf-gloss id="term">term<span popover>A term.</span></lf-gloss>.</p>
<p id="cloned">Words a script copies.</p>
<p id="outro">The last authored paragraph.</p>
""",
)
SCRIPT_WRITES = """
document.getElementById("readout").textContent = "42 items counted by the script.";
const cloned = document.getElementById("cloned");
const copy = cloned.cloneNode(true);
copy.className = "copied";
cloned.replaceWith(copy);
const added = document.createElement("p");
added.textContent = "A paragraph the script appended.";
document.getElementById("tally").append(added);
"""
SCRIPTED = {
    "module": SCRIPT_WORDS.replace(
        "</head>",
        '<script type="module">\n'
        f"{SCRIPT_WRITES}"
        'document.getElementById("listed").innerHTML ='
        ' "<ul><li>Item alpha</li><li>Item beta</li></ul>";\n</script>\n</head>',
    ),
    "classic": SCRIPT_WORDS.replace(
        "</main>",
        f"</main>\n<script>{SCRIPT_WRITES}"
        'document.getElementById("listed").innerHTML ='
        ' "<ul><li>Item alpha</li><li>Item beta</li></ul>";\n</script>',
    ),
}


@pytest.mark.parametrize("script", SCRIPTED)
def test_the_diff_marks_what_the_author_changed_and_no_word_a_script_wrote(
    browser, serve, script
):
    """A plain page script writes words into the page without marking them: a
    readout's `textContent`, a paragraph it appends, a list it renders. None of
    them is in either version's source, so the arriving version tints only the blocks
    the author changed and leaves the script's words standing, and comparing versions
    marks only those, on the version that arrived live and on a fresh load of it. A
    classic script writes them after the runtime has read the page, as a module does,
    since delivery defers it.

    The author rewrote the readout's placeholder too, so it is marked. On the fresh
    load the words it shows are the script's, so it compares nothing, which would set
    the source's words against the script's, while the change it stands in offers a
    card for the reworded paragraphs: the three reworded paragraphs stand together, so
    they are one change with one margin entry. A paragraph holding a gloss
    is one block, so rewording the words around the gloss marks it; a paragraph the
    script swapped for a copy is found by its id."""
    source = SCRIPTED[script]
    url = live_url(serve(source))
    page = open_page(browser, url)
    stamp_page(
        serve.page_dir,
        source.replace("Counting…", "Tallying…")
        .replace("The last authored paragraph.", "The closing authored paragraph.")
        .replace("Plain words around", "Reworded words around")
        .replace("Words a script copies.", "Reworded words a script copies."),
        "reworded four paragraphs",
    )
    wait_for_revision(page, 2)
    # The revision lands with the arrival tint on the blocks it changed, and only those.
    tinted = page.wait_for_function(
        """() => {
          const tinted = [...document.querySelectorAll("main *")]
            .filter((node) => node.getAnimations().length)
            .map((node) => node.id || node.localName);
          return tinted.length ? tinted : null;
        }"""
    ).json_value()
    assert tinted == ["readout", "glossed", "cloned", "outro"]
    expect(page.locator("#tally > p:not([id])")).to_have_text(
        "A paragraph the script appended."
    )
    expect(page.locator("#listed li")).to_have_count(2)
    fresh = open_page(browser, url)
    for shown in (page, fresh):
        compare_with(shown, 1)
        marked = shown.locator("main [data-lf-ins-block]")
        expect(marked).to_have_count(4)
        assert marked.evaluate_all("blocks => blocks.map(b => b.id)") == [
            "readout",
            "glossed",
            "cloned",
            "outro",
        ]

    def change(block):
        return fresh.locator(
            f'[data-lf-margin-for="{block}"] [data-lf-kinds~="change"]'
        )

    expect(fresh.locator("#readout")).to_have_text("42 items counted by the script.")
    expect(change("glossed")).to_have_attribute("aria-expanded", "false")
    expect(change("glossed")).to_have_attribute("aria-controls", "lf-change-card")
    expect(change("outro")).to_have_count(0)
    expect(change("readout")).not_to_have_attribute("aria-expanded", re.compile(".*"))
