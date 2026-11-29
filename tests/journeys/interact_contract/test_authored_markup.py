"""Tests scheduled by the measured cost of their boundary."""

import pytest
from interact_support import (
    PAGE,
    PAGE_GROUP,
    append_carried_log_record,
    check,
    check_findings,
    command_findings,
    found,
    published,
)


def test_check_takes_a_stated_height_in_whole_css_pixels(page_dir):
    """`data-height` states the box of a widget that draws into one, in whole CSS
    pixels."""
    chart = '<lf-chart id="c" data-height="{}"><pre>{{ariaLabel: "x", marks: []}}</pre></lf-chart>'
    (page_dir / "index.html").write_text(
        PAGE.replace("<h2>Plan</h2>", "<h2>Plan</h2>" + chart.format(240))
    )
    result = check(page_dir)
    assert result.exit_code == 0, result.output
    (page_dir / "index.html").write_text(
        PAGE.replace("<h2>Plan</h2>", "<h2>Plan</h2>" + chart.format("240px"))
    )
    status, findings = check_findings(page_dir)
    assert status == 1
    assert found(
        findings, "allocation-value", attr="data-height", value="240px", allowed=None
    )


def test_check_advises_an_allocation_leaf_ignores_where_it_stands(page_dir):
    """An allocation means something only where the kernel's `$marks` say it does,
    and delivery paints none elsewhere, so the page would show no sign of it: a width
    on `main`, which would size the page, and a stated height on a block no module
    draws into. `page check` names each so the author can move it. A width on a table
    in the question's group, and a height on a chart, mean what they say. A tab set
    draws no box of its own only where
    it is written `flow="page"`, so a width there means nothing and on a boxed set it
    holds."""
    tabs = (
        '<lf-tabs id="{id}"{flow} data-width="wide">'
        '<lf-tab id="{id}-one" label="One"><p>One.</p></lf-tab></lf-tabs>'
    )
    (page_dir / "index.html").write_text(
        PAGE.replace("<main>", '<main data-width="wide">')
        .replace(
            "</section>",
            "</section>"
            + tabs.format(id="page-tabs", flow=' flow="page"')
            + tabs.format(id="boxed-tabs", flow=""),
        )
        .replace(PAGE_GROUP, '<lf-options id="plan-choice">')
        .replace(
            "</lf-options>\n  </lf-group>",
            "</lf-options>\n"
            '<table id="kept" data-width="wide"><tr><td>A</td></tr></table>\n'
            '<div id="sized" data-height="200">box</div>\n'
            '<lf-chart id="c" data-height="240"><pre>{ariaLabel: "x", marks: []}</pre>'
            "</lf-chart>\n  </lf-group>",
        )
    )
    status, findings = check_findings(page_dir)
    assert status == 0
    assert [
        (f.at, f.values["attr"], f.values["holds"], f.severity)
        for f in found(findings, "inert-allocation")
    ] == [
        ("<main>", "data-width", "content", "advice"),
        ("<div id=sized>", "data-height", "declared", "advice"),
        ("<lf-tabs id=page-tabs>", "data-width", "flow", "advice"),
    ]


@pytest.mark.parametrize(
    "items,advised",
    [
        ("<section id=open-items>{}</section>", True),
        ("<section id=open-items hidden=until-found>{}</section>", True),
        ("<section id=open-items hidden>{}</section>", False),
        ("<dialog id=open-items open>{}</dialog>", False),
    ],
)
def test_check_advises_a_workspace_to_keep_one_body(page_dir, items, advised):
    """A workspace's bodies share the window's height evenly, so a list written between
    its header and its regions halves them and leaves blank space under its own lines,
    with nothing out of reach for the render check to see. A body that takes no room
    takes no share, as a script, a dialog or one the page hides does, while one hidden
    until found keeps its box."""
    (page_dir / "index.html").write_text(
        PAGE.replace(
            "<main>",
            '<main class="layout-workspace"><header><h1>Plan</h1></header>'
            + items.format("<ul><li>Merge it</li></ul>")
            + "<script>void 0</script>",
        )
    )
    status, findings = check_findings(page_dir)
    assert status == 0
    tag = items[1 : items.index(" ")]
    assert [
        (f.at, f.values["line"], f.values["bodies"], f.severity)
        for f in found(findings, "workspace-bodies")
    ] == [
        (
            "<main>",
            7,
            [f"<{tag} id=open-items>", "<lf-group id=plan-questions>"],
            "advice",
        )
    ] * advised


def test_an_id_the_log_gives_an_event_is_refused_in_a_page_and_a_message(page_dir):
    """A command's ID names a widget or a message in one address space, so markup may
    not take an id the log already gives an event. An id that only looks like one, as
    a hash written as a section's id, names nothing else and passes."""
    shaped = '<section id="6d1d57ac"><h2>Shaped</h2></section>'
    (page_dir / "index.html").write_text(PAGE.replace("</main>", shaped + "</main>"))
    status, findings = check_findings(page_dir)
    assert status == 0, findings
    append_carried_log_record(
        page_dir,
        {"kind": "comment", "id": "6d1d57ac", "author": "user", "text": "A question"},
    )
    status, findings = check_findings(page_dir)
    assert status == 1
    assert [(f.code, f.values) for f in findings] == [
        ("ids-taken-by-events", {"ids": ["6d1d57ac"]})
    ]
    (page_dir / "index.html").write_text(PAGE)
    published(page_dir)
    message = command_findings(
        "thread",
        "create",
        page_dir,
        "--text",
        'See:\n\n<lf-code id="6d1d57ac">\n<pre><code>1</code></pre></lf-code>',
        "--title",
        "Agent thread",
    )
    assert [(f.code, f.values) for f in message] == [
        ("ids-taken-by-events", {"ids": ["6d1d57ac"]})
    ]
