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
    """A widget that declares `data-height` takes it in whole CSS pixels, as its
    declaration's attribute schema says."""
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
        findings,
        "attribute-schema",
        "<lf-chart>",
        keyword="pattern",
        path=["data-height"],
    )


def test_check_advises_an_allocation_leaf_ignores_where_it_stands(page_dir):
    """An allocation means something only where the kernel's `$marks` say it does,
    and the runtime paints none elsewhere, so the page would show no sign of it: a width
    on `main`, which would size the page. `page check` names each so the author can
    move it. A width on a table in the question's group means what it says. A tab set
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
            "  </lf-group>",
        )
    )
    status, findings = check_findings(page_dir)
    assert status == 0
    assert [
        (f.at, f.values["attr"], f.values["holds"], f.severity)
        for f in found(findings, "inert-allocation")
    ] == [
        ("<main>", "data-width", "content", "advice"),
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


def test_package_ergonomic_attribute_schemas(tmp_path):
    """Bundled package schemas admit omitted inferred fields and single-attribute
    shorthands while still refusing incomplete or legacy forms."""
    from PIL import Image

    from leaf.pages.vendoring import cmd_init

    page = tmp_path / "ergonomics"
    cmd_init(page, ("default", "diff", "motion", "playwright"))
    (page / "media").mkdir(exist_ok=True)
    Image.new("RGB", (200, 100), "white").save(
        page / "media" / "0000000000000001.png", "PNG"
    )

    valid = (
        '<lf-trace id="run" source="journey">'
        '<lf-trace-bookmark label="Ask" group="enter-ask"></lf-trace-bookmark>'
        '<lf-trace-bookmark label="Before" group="enter-ask" phase="before"></lf-trace-bookmark>'
        "</lf-trace>"
        '<lf-worktree-diffs id="wts">'
        '<lf-worktree id="wt-a" label="Changed" path="/repo/a" status="changed">'
        '<lf-diff id="wt-diff"><pre>diff --git a/a.py b/a.py\n--- a/a.py\n+++ a/a.py\n'
        "@@ -1 +1 @@\n-old\n+new\n</pre></lf-diff></lf-worktree>"
        '<lf-worktree id="wt-b" label="Clean" path="/repo/b" status="clean">'
        "<p>Clean</p></lf-worktree>"
        "</lf-worktree-diffs>"
        '<lf-motion id="clip" aria-label="Clip">'
        '<video muted playsinline width="160" height="90" aria-label="Clip"></video>'
        "</lf-motion>"
        '<lf-shot id="shot" alt="View" before="/media/0000000000000001.png" '
        'after="/media/0000000000000001.png" before-label="Current" '
        'after-label="Proposed" focus="10 20 100 50"></lf-shot>'
    )
    (page / "index.html").write_text(PAGE.replace("</main>", valid + "</main>"))
    status, findings = check_findings(page)
    assert status == 0, findings

    invalid = (
        '<lf-trace id="run" source="journey">'
        '<lf-trace-bookmark label="Missing target and group"></lf-trace-bookmark>'
        "</lf-trace>"
        '<lf-shot id="bad-focus" alt="View" before="/media/0000000000000001.png" '
        'after="/media/0000000000000001.png" focus="10 20 100"></lf-shot>'
        '<lf-shot id="legacy-focus" alt="View" before="/media/0000000000000001.png" '
        'after="/media/0000000000000001.png" focus-x="10"></lf-shot>'
        '<lf-shot id="empty-label" alt="View" before="/media/0000000000000001.png" '
        'after="/media/0000000000000001.png" before-label="" after-label="   "></lf-shot>'
    )
    (page / "index.html").write_text(PAGE.replace("</main>", invalid + "</main>"))
    status, findings = check_findings(page)
    assert status == 1
    assert found(findings, "attribute-schema", "<lf-trace-bookmark>")
    assert len(found(findings, "attribute-schema", "<lf-shot>")) == 4
