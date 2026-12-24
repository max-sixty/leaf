"""The PR review package, diffs, call diffs and text-document sources: their identities,
navigation, filtering, and the drafts kept when a source changes."""

import difflib
import json
import re

import pytest
from click.testing import CliRunner
from in_page import anchors, projection_code_review
from interact_support import ROOT, append_carried_log_record
from playwright.sync_api import expect
from render_cases_interaction import live_url
from render_cases_navigation import call_diff, call_node, line_key, source_revision
from render_harness import (
    ROW_STANDS,
    leaf_page,
    open_page,
    panel_settled,
    reported_browser_errors,
    resized,
    root_overflow,
    round_trip,
    select,
    selection_field,
    sending,
    suggestion_control,
    told,
    write,
)

from browser.threads import open_panel_thread
from leaf.commands import cli as cli_model
from leaf.log import event_log as events_model
from leaf.records import page_data as page_data_model
from leaf.source import data as data_model
from leaf.source.render_probes import rendered, wait_until_ready
from leaf_dev.example_data import patch_manifest

pytestmark = pytest.mark.shifts_unsurveyed


def comment_id(page_dir, text):
    """The id of the thread whose root comment says `text`."""
    return next(
        event["id"]
        for event in events_model.read_events(page_dir)
        if event["kind"] == "comment" and event["text"] == text
    )


def test_page_state_and_browser_share_the_decision_and_bound_sources(browser, serve):
    """The two clients read the same accepted decision and the same source revisions.

    A pin is a source id nothing rewrites: the reviewed copy keeps its revision while
    the current source moves on, and each widget's origin names its own file's digest,
    the file `page state` names for that source. A write to one source, with both
    documents on the page, moves that document's words and provenance alone.
    """
    authored = leaf_page(
        "construction parity",
        '<h1 id="title">Review</h1>'
        '<lf-suggestion id="change"><lf-old>Retry twice.</lf-old>'
        "<lf-new>Retry three times.</lf-new></lf-suggestion>"
        '<lf-text-document id="current" source="instructions"></lf-text-document>'
        '<lf-text-document id="reviewed" source="reviewed-instructions" '
        'label="Reviewed"></lf-text-document>',
    )
    url = live_url(serve(authored))
    page_data_model.cmd_data_set(
        serve.page_dir, "reviewed-instructions", "Reviewed instructions.\n"
    )
    page_data_model.cmd_data_set(
        serve.page_dir, "instructions", "Earlier instructions.\n"
    )
    page_data_model.cmd_data_set(
        serve.page_dir, "instructions", "Current instructions.\n"
    )
    page = open_page(browser, url)
    suggestion_control(page, "change", "accept").click()
    round_trip(page)
    expect(page.locator("#change lf-old")).to_be_hidden()
    expect(page.locator("#change lf-new")).to_be_visible()

    result = CliRunner().invoke(cli_model.cli, ["page", "state", str(serve.page_dir)])
    assert result.exit_code == 0, result.output
    inspection = json.loads(result.output)
    [decision] = [entry for entry in inspection["state"] if entry["widget"] == "change"]
    assert (decision["verb"], decision["detail"]) == ("decide", {"outcome": "accept"})
    for identity, source, value in (
        ("current", "instructions", "Current instructions.\n"),
        ("reviewed", "reviewed-instructions", "Reviewed instructions.\n"),
    ):
        [consumer] = inspection["data_bindings"][source]["consumers"]
        assert consumer["widget"] == identity
        stored = data_model.source_file(serve.page_dir, source)
        assert stored == serve.page_dir / inspection["data"]["dir"] / f"{source}.json"
        assert (
            json.loads(data_model.PUBLICATION.file(stored).read_text())["value"]
            == value
        )
        widget = page.locator(f"#{identity}")
        expect(widget.locator("code")).to_have_text(value)
        datum = widget.locator("[data-lf-datum]")
        expect(datum).to_have_attribute("data-lf-source", source)
        expect(datum).to_have_attribute(
            "data-lf-source-revision", source_revision(serve.page_dir, source)
        )
    expect(page.locator("#reviewed figcaption")).to_have_text("Reviewed")
    expect(page.locator("#current figcaption")).to_have_text("instructions")

    page_data_model.cmd_data_set(
        serve.page_dir, "instructions", "Moved instructions.\n"
    )
    told(page)
    expect(page.locator("#current code")).to_have_text("Moved instructions.\n")
    for selector, source, text in (
        ("#current", "instructions", "Moved instructions.\n"),
        ("#reviewed", "reviewed-instructions", "Reviewed instructions.\n"),
    ):
        projection = page.locator(f"{selector} [data-lf-datum]")
        expect(projection).to_have_attribute("data-lf-source", source)
        expect(projection).to_have_attribute(
            "data-lf-source-revision", source_revision(serve.page_dir, source)
        )
        expect(projection.locator("code")).to_have_text(text)


def test_pr_review_package_keeps_the_authors_brief_distinct_and_stable(browser, serve):
    authored = leaf_page(
        "pull request brief",
        """
<h1 id="title">Review packet</h1>
<p id="agent-summary">The reviewer found one changed request path.</p>
<lf-pr-brief id="reviewed-pr" source="pr-1842"></lf-pr-brief>
""",
        head='<style>@import url("/page/theme.css");</style>',
    )
    url = serve(
        authored,
        packages=(ROOT / "examples/pr-walkthrough.page",),
        page_files={
            "theme.css": (ROOT / "examples/pr-walkthrough.page/theme.css").read_text()
        },
    )
    record = {
        "repository": "acme/leaf",
        "number": 1842,
        "title": "Preserve request identity through retries",
        "author": "mara",
        "base": "main",
        "head": "retry-ledger",
        "revision": "8f3b2cd",
        "status": "open",
        "description": (
            "**Retries** now retain the accepted request id.\n\n"
            "This keeps receipts attached after a lost response and preserves "
            "`Vec<T>` exactly; see the [retry notes](https://example.com/retry).\n\n"
            "> Reviewed against the retry ledger.\n\n"
            "Unsafe destinations stay words: [script](javascript:alert(1)), "
            "[inline data](data:text/html,boom), [local file](file:///tmp/secret), "
            "and [custom handler](editor://open/project).\n\n"
            '<span id="external-html">Raw HTML stays text.</span>'
        ),
        "observedAt": "2026-08-30T16:12:00-07:00",
        "diff": {"files": 4, "additions": 86, "deletions": 19, "commits": 3},
        "checks": {"Browser contract": "running", "Unit suite": "passed"},
    }
    page_data_model.cmd_data_set(serve.page_dir, "pr-1842", record)
    page = open_page(browser, url, init_script=ROW_STANDS)
    widget = page.locator("#reviewed-pr")
    card = widget.locator("article.pr-brief")

    expect(card).to_have_attribute("data-lf-projection", "")
    expect(card).to_have_attribute("data-lf-datum", "acme/leaf#1842")
    expect(card).to_contain_text("acme/leaf · PR #1842")
    expect(card).to_contain_text("Preserve request identity through retries")
    expect(card).to_contain_text("Opened by mara")
    expect(card).to_contain_text("main → retry-ledger · revision 8f3b2cd")
    expect(card.locator(".pr-description h4")).to_have_text("Author's description")
    description = card.locator(".pr-description > div")
    paragraphs = description.locator(":scope > p")
    assert paragraphs.count() >= 2
    first, second = paragraphs.nth(0).bounding_box(), paragraphs.nth(1).bounding_box()
    assert second["y"] > first["y"] + first["height"]
    spacing = card.evaluate("""el => {
      const description = el.querySelector('.pr-description');
      const body = description.querySelector(':scope > div');
      return {
        heading: getComputedStyle(description.querySelector('h4')).marginBlockStart,
        checks: getComputedStyle(el.querySelector('.pr-checks')).marginBlockStart,
        observed: getComputedStyle(el.querySelector('.pr-observed')).marginBlockStart,
        first: getComputedStyle(body.firstElementChild).marginBlockStart,
        last: getComputedStyle(body.lastElementChild).marginBlockEnd,
      };
    }""")
    assert spacing == dict.fromkeys(
        ("heading", "checks", "observed", "first", "last"), "0px"
    )
    expect(description.locator("strong")).to_have_text("Retries")
    expect(description.locator("code")).to_have_text("Vec<T>")
    expect(description.get_by_role("link", name="retry notes")).to_have_attribute(
        "target",
        "_blank",
    )
    expect(description.locator("blockquote")).to_contain_text(
        "Reviewed against the retry ledger."
    )
    expect(description).to_contain_text(
        '<span id="external-html">Raw HTML stays text.</span>'
    )
    expect(description.locator("#external-html")).to_have_count(0)
    expect(
        description.locator(
            'a[href^="javascript:"], a[href^="data:"], '
            'a[href^="file:"], a[href^="editor:"]'
        )
    ).to_have_count(0)
    expect(description).to_contain_text(
        "Unsafe destinations stay words: script, inline data, local file, "
        "and custom handler."
    )
    expect(card.locator("table.pr-checks")).to_have_count(1)
    expect(
        card.locator(".pr-checks th", has_text="Browser contract")
    ).to_have_js_property(
        "scope",
        "row",
    )
    expect(card.locator(".pr-checks tr", has_text="Browser contract")).to_contain_text(
        "running"
    )
    expect(card.locator(".pr-checks tr", has_text="Unit suite")).to_contain_text(
        "passed"
    )
    # Theme typography still reaches projected datums because Leaf leaves `data-lf-gen` off them.
    projected_face = card.evaluate("""el => ({
      thAlign: getComputedStyle(el.querySelector('table.pr-checks th')).textAlign,
      codeBg: getComputedStyle(el.querySelector('.pr-description code')).backgroundColor,
    })""")
    assert projected_face["thAlign"] == "start", projected_face
    assert projected_face["codeBg"] != "rgba(0, 0, 0, 0)", projected_face
    expect(page.locator("#agent-summary")).to_have_text(
        "The reviewer found one changed request path."
    )

    selected = card.locator(".pr-description > div").evaluate(
        """body => {
          const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
          const phrase = 'accepted request id';
          let text = walker.nextNode();
          while (text && !text.data.includes(phrase)) text = walker.nextNode();
          if (!text) throw new Error(`missing ${phrase}`);
          const start = text.data.indexOf(phrase);
          const range = document.createRange();
          range.setStart(text, start);
          range.setEnd(text, start + phrase.length);
          const selection = getSelection();
          selection.removeAllRanges();
          selection.addRange(range);
          body.closest('.pr-brief').__reviewIdentity = true;
          return selection.toString();
        }"""
    )
    assert selected == "accepted request id"

    changed = record | {
        "observedAt": "2026-08-30T16:18:00-07:00",
        "diff": {"files": 5, "additions": 91, "deletions": 19, "commits": 4},
        "checks": {"Browser contract": "passed", "Unit suite": "passed"},
    }
    page_data_model.cmd_data_set(serve.page_dir, "pr-1842", changed)
    told(page)
    expect(
        card.locator("dt", has_text="Files").locator("xpath=following-sibling::dd[1]")
    ).to_have_text("5")
    expect(card.locator(".pr-checks tr", has_text="Browser contract")).to_contain_text(
        "passed"
    )
    assert card.evaluate("el => el.__reviewIdentity") is True
    assert page.evaluate("() => getSelection().toString()") == selected
    selection_field(page).click()
    expect(page.locator("#lf-anchored-comment-box-quote")).to_contain_text(
        f"“{selected}”"
    )
    expect(page.locator(".lf-response-control")).to_be_focused()

    resized(page, 390, 900)
    assert root_overflow(page) == 0
    page.emulate_media(media="print")
    expect(card.locator(".pr-description > div")).to_be_visible()
    page.emulate_media(media="screen")


def test_native_call_diff_json_keeps_spaced_paths_and_exact_patch_destinations(
    browser, serve
):
    """Unedited calldiff@0.5.0 --format json: each whitespace path reaches its own
    old/new line. Capture: two exported TypeScript roots changing before() to after()."""
    url = serve(
        leaf_page(
            "native CallDiff",
            '<h1 id="title">Calls</h1>'
            '<lf-call-diff id="calls" source="calls-data" for="patch"></lf-call-diff>'
            '<lf-diff id="patch" source="patch-data" collapsed></lf-diff>',
        ),
        packages=("diff",),
    )
    capture = json.loads((ROOT / "tests/fixtures/calldiff-spaces.json").read_text())
    patch = json.loads((ROOT / "tests/fixtures/calldiff-spaces.patch.json").read_text())
    page_data_model.cmd_data_set(serve.page_dir, "calls-data", capture)
    page_data_model.cmd_data_set(serve.page_dir, "patch-data", patch)
    page = open_page(browser, url)
    widget = page.locator("#calls")
    expect(widget.locator(".lf-call-summary")).to_have_text(
        "2 call trees · 2 added · 2 removed"
    )
    paths = [entry["tree"]["file"] for entry in capture["trees"]]
    assert page.locator("#patch .lf-diff-head .lf-diff-base").all_inner_texts() == [
        path.rsplit("/", 1)[-1] for path in paths
    ]
    assert page.locator("#patch .lf-diff-metadata .lf-diff-base").all_inner_texts() == [
        "label name.txt",
        "label  name.txt",
    ]
    assert widget.locator(".lf-call-root-location a").all_inner_texts() == [
        f"{path}:1" for path in paths
    ]
    # Every root stands open, so each call's link is in reach.
    expect(
        widget.get_by_role("button", name="Collapse all 2 call trees")
    ).to_be_visible()
    for tree in capture["trees"]:
        for node in [tree["tree"], *tree["tree"]["children"]]:
            path, number = node["file"], node["line"]
            side = "old" if node["status"] == "removed" else "new"
            status = "unchanged" if node["status"] == "same" else node["status"]
            selector = (
                ".lf-call-root-location a"
                if status == "unchanged"
                else f'.lf-call-line[data-lf-status="{status}"] a'
            )
            # Playwright's text filters collapse whitespace; the source coordinates
            # intentionally distinguish these two names.
            link = widget.locator(selector).filter(
                has_text=re.compile(r"^" + re.escape(f"{path}:{number}") + r"$")
            )
            link.click()
            line = "old line 1 · new line 1" if number == 1 else f"{side} line {number}"
            target = page.locator(f"#patch [data-lf-datum-label='{path} · {line}']")
            expect(target).to_be_focused()
            expect(target).to_be_in_viewport()
            expect(page.locator(".lf-live")).to_have_text(
                f"Opened {path}:{number} in the exact patch"
            )


def test_a_long_call_name_and_its_paths_are_read_whole_on_a_phone(browser, serve):
    """A root's name and each call's path wrap where they have nowhere to break, so a
    phone shows every character without a sideways scroll."""
    word = "settlement_ledger_snapshot_exporter_for_every_region"
    path = f"services/{word}/adapters/{word}.py"
    call = {"key": "call", "label": f"{word}()", "status": "added", "children": []}
    root = {"key": "root", "label": f"{word}(ledger)", "status": "same"}
    url = serve(
        leaf_page(
            "long calls",
            '<lf-call-diff id="calls" source="calls-data" for="patch"></lf-call-diff>'
            '<lf-diff id="patch" source="patch-data"></lf-diff>',
        ),
        packages=("diff",),
    )
    page_data_model.cmd_data_set(
        serve.page_dir,
        "calls-data",
        {
            "mode": "diff",
            "from": "main",
            "to": "head",
            "trees": [
                {
                    "entry": root["label"],
                    "tree": {
                        **root,
                        "file": path,
                        "line": 7,
                        "children": [{**call, "file": path, "line": 1234567}],
                    },
                }
            ],
        },
    )
    page_data_model.cmd_data_set(serve.page_dir, "patch-data", {"files": []})
    context = browser.new_context(viewport={"width": 390, "height": 844})
    calls = open_page(browser, url, context=context).locator("#calls")
    expect(calls.locator(".lf-call-group-summary .lf-call-body")).to_have_text(
        root["label"]
    )
    expect(calls.locator(".lf-call-location")).to_have_text(
        [f"{path}:7", f"{path}:1234567"]
    )
    cut = calls.locator(
        ".lf-call-group-summary .lf-call-body, .lf-call-location, .lf-call-group-body"
    ).evaluate_all("els => els.map(el => el.scrollWidth - el.clientWidth)")
    assert cut == [0, 0, 0, 0]
    # Each row of a wrapped name but the last ends where one of its parts does.
    rows = calls.locator(".lf-call-body, .lf-call-location").evaluate_all(
        """els => els.map(el => {
          const at = new Range();
          const rows = new Map();
          const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          for (let text = texts.nextNode(); text; text = texts.nextNode())
            for (let i = 0; i < text.data.length; i++) {
              at.setStart(text, i);
              at.setEnd(text, i + 1);
              const top = Math.round(at.getBoundingClientRect().top);
              rows.set(top, (rows.get(top) ?? '') + text.data[i]);
            }
          return [...rows.values()];
        })"""
    )
    ends = [row.rstrip()[-1] for name in rows for row in name[:-1]]
    assert ends and set(ends) <= set("_(/"), rows


def test_only_a_call_location_the_patch_holds_is_a_link(browser, serve):
    url = serve(
        leaf_page(
            "source navigation",
            '<h1 id="title">Calls</h1>'
            '<lf-call-diff id="calls" source="calls-data" for="patch"></lf-call-diff>'
            '<div style="height: 1600px"></div>'
            '<lf-diff id="patch" source="patch-data" collapsed></lf-diff>',
        ),
        packages=("diff",),
    )
    page_data_model.cmd_data_set(
        serve.page_dir,
        "patch-data",
        "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n"
        "@@ -8 +8 @@\n-before()\n+after()\n",
    )
    page_data_model.cmd_data_set(
        serve.page_dir,
        "calls-data",
        call_diff(
            call_node("outside_patch()", "app.py", 1),
            call_node("after()", "app.py", 8, status="added"),
        ),
    )
    page = open_page(browser, url)
    calls = page.locator("#calls")
    expect(calls.locator(".lf-call-location:visible")).to_have_text(
        ["app.py:1", "app.py:8"]
    )
    expect(calls.get_by_role("link")).to_have_text(["app.py:8"])
    calls.get_by_role("link").click()
    expect(
        page.get_by_role("button", name="Comment on app.py · new line 8")
    ).to_be_in_viewport()
    page_data_model.cmd_data_set(
        serve.page_dir,
        "patch-data",
        "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n"
        "@@ -1 +1 @@\n-outside()\n+outside_patch()\n",
    )
    told(page)
    expect(calls.get_by_role("link")).to_have_text(["app.py:1"])


@pytest.mark.parametrize("patch", ["compared", "written"])
def test_a_call_location_links_into_a_diff_with_no_patch_source(browser, serve, patch):
    diff = {
        "compared": '<lf-diff id="patch" before="old" after="new"></lf-diff>',
        "written": '<lf-diff id="patch"><pre>\ndiff --git a/app.py b/app.py\n'
        "--- a/app.py\n+++ b/app.py\n@@ -1 +1 @@\n-before()\n+after()\n</pre></lf-diff>",
    }[patch]
    url = serve(
        leaf_page(
            "source navigation",
            '<h1 id="title">Calls</h1>'
            '<lf-call-diff id="calls" source="calls-data" for="patch"></lf-call-diff>'
            + diff,
        ),
        packages=("diff",),
    )
    if patch == "compared":
        for source, text in (("old", "before()\n"), ("new", "after()\n")):
            page_data_model.cmd_data_set(
                serve.page_dir, source, {"text": text, "name": "app.py"}
            )
    page_data_model.cmd_data_set(
        serve.page_dir, "calls-data", call_diff(call_node("after()", "app.py", 1))
    )
    page = open_page(browser, url)
    page.locator("#calls").get_by_role("link", name="app.py:1").click()
    expect(page.locator(".lf-live")).to_have_text("Opened app.py:1 in the exact patch")


def test_a_comment_on_an_undrawn_diff_line_stands_where_the_diff_data_says(
    browser, serve
):
    """A line of a folded file stands on its file's head, and stays there, outdated, once
    a revision changes the file and no longer holds the line; a comment on the head does
    too; a key no file of the data holds is gone from the diff."""
    url = serve(
        leaf_page(
            "undrawn lines",
            '<h1 id="title">Patch</h1>'
            '<lf-diff id="patch" source="patch-data" collapsed></lf-diff>',
        ),
        packages=("diff",),
    )
    patch = (
        "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n"
        "@@ -5,4 +8,4 @@\n shifted()\n-removed()\n+added()\n next()\n last()\n"
    )
    page_data_model.cmd_data_set(serve.page_dir, "patch-data", patch)
    page = open_page(browser, url)
    head = '["app.py","file"]'
    drawn_head = page.locator(f"#patch [data-lf-datum='{head}']")
    expect(drawn_head).to_be_visible()

    def placed(key):
        at = anchors.resolved(
            page, {"element": "patch", "datum": key, "source": "patch-data"}
        )
        return at and {
            "status": at["status"],
            "on": "diff" if at["element"] == "patch" else at["datum"],
        }

    line = line_key("app.py", "new", "added()")
    expect(page.locator(f"#patch [data-lf-datum='{line}']")).to_have_count(0)
    assert placed(line) == {"status": "fallback", "on": head}
    assert placed(head) == {"status": "exact", "on": head}
    # A line of a file the data doesn't hold is gone from it.
    assert placed(line_key("other.py", "new", "added()")) == {
        "status": "outdated",
        "on": "diff",
    }
    # A revision whose patch changes the file and no longer holds the line leaves its
    # comment on the file's head, outdated, and the comment on the file where it was.
    page_data_model.cmd_data_set(
        serve.page_dir,
        "patch-data",
        patch.replace("+added()", "+rewritten()"),
    )
    told(page)
    assert placed(line) == {"status": "outdated", "on": head}
    assert placed(head) == {"status": "exact", "on": head}


def test_diff_coordinates_keep_identity_separate_from_source_navigation(browser, serve):
    """An analyzer's old-source fallback must never retarget a durable new address."""
    url = serve(
        leaf_page(
            "source coordinates",
            '<h1 id="title">Call locations</h1>'
            '<lf-call-diff id="calls" source="calls-data" for="patch"></lf-call-diff>'
            '<lf-diff id="patch" source="patch-data"></lf-diff>',
        ),
        packages=("diff",),
    )
    page_data_model.cmd_data_set(
        serve.page_dir,
        "patch-data",
        "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n"
        "@@ -5,4 +8,4 @@\n shifted()\n-removed()\n+added()\n next()\n last()\n",
    )
    page_data_model.cmd_data_set(
        serve.page_dir,
        "calls-data",
        call_diff(
            call_node("shifted()", "app.py", 8),
            call_node("absent_new()", "app.py", 6),
            call_node("removed()", "app.py", 6, status="removed"),
            call_node("added()", "app.py", 9, status="added"),
            call_node("last()", "app.py", 11),
        ),
    )
    page = open_page(browser, url)

    # The datum a comment on `key` stands on, as Leaf resolves it: the row drawn for it,
    # or the one the diff's data says stands in for it, the line's own row under another
    # key and else its file's head, or none where no file of the data holds the key
    # (lf-diff.js, `standIn`).
    def resolved(key):
        at = anchors.resolved(
            page, {"element": "patch", "datum": json.dumps(key, separators=(",", ":"))}
        )
        return at and at["datum"]

    head = '["app.py","file"]'
    assert resolved(["app.py", "new", "absent()"]) == head
    # An unchanged line is one line in both texts, drawn once, and named in the new.
    last = line_key("app.py", "new", "last()")
    assert resolved(["app.py", "new", "last()"]) == last
    assert resolved(["app.py", "old", "last()"]) == head
    assert resolved(["app.py", "file", "extra"]) is None

    links = page.locator("#calls .lf-call-location:visible")
    for index, line in enumerate(
        [
            "old line 5 · new line 8",
            None,
            "old line 6",
            "new line 9",
            "old line 8 · new line 11",
        ]
    ):
        link = links.nth(index)
        if line is None:
            expect(link.and_(page.get_by_role("link"))).to_have_count(0)
            continue
        location = link.inner_text()
        link.click()
        target = page.locator(f"#patch [data-lf-datum-label='app.py · {line}']")
        expect(target).to_be_focused()
        expect(target).to_be_in_viewport()
        expect(page.locator(".lf-live")).to_have_text(
            f"Opened {location} in the exact patch"
        )

    # A note describes its exact holder, including the side, rather than reconstructing
    # a section-only address that makes two different source lines sound identical.
    keys = [
        line_key("app.py", "old", "removed()"),
        line_key("app.py", "new", "added()"),
    ]
    for key in keys:
        append_carried_log_record(
            serve.page_dir,
            {
                "kind": "comment",
                "author": "user",
                "revision": 1,
                "text": "About this line",
                "anchor": {
                    "element": "patch",
                    "datum": key,
                },
            },
        )
    told(page)
    notes = page.locator(".lf-mark-note")
    expect(notes).to_have_count(2)
    names = notes.evaluate_all(
        "notes => notes.map(note => note.getAttribute('aria-label'))"
    )
    assert any("old line 6" in name and "app.py" in name for name in names), names
    assert any("new line 9" in name and "app.py" in name for name in names), names
    for key in keys:
        assert page.locator(f"#patch [data-lf-datum='{key}']").evaluate(
            "line => line.ariaDetailsElements.some(note => note.matches('.lf-mark-note'))"
        )

    # Different unchanged lines may share one old-side number in admitted
    # overlapping hunks. A source request must not choose among them by row order.
    page_data_model.cmd_data_set(
        serve.page_dir,
        "patch-data",
        "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n"
        "@@ -5 +8 @@\n same()\n@@ -5 +20 @@\n same()\n",
    )
    page_data_model.cmd_data_set(
        serve.page_dir,
        "calls-data",
        call_diff(call_node("same()", "app.py", 5, status="removed")),
    )
    told(page)
    expect(links).to_have_count(1)
    expect(page.locator("#calls").get_by_role("link")).to_have_count(0)
    # Either old-side key names both rows, and so do the words they share, so a comment
    # on them stands on the file's head rather than on either row.
    assert resolved(["app.py", "source", "old", 5]) == head
    assert resolved(["app.py", "new", "same()"]) == head


def test_a_comment_on_words_across_diff_lines_stays_on_them(browser, serve):
    """A sentence a diff wraps across two lines is one passage to comment on: its
    thread stands beside the line it ends on and marks its words on both, and its
    anchor names both lines, so the agent can tell which lines it is about."""
    url = serve(
        leaf_page(
            "cross-line comment",
            '<h1 id="title">Wording</h1><lf-diff id="patch" source="patch-data"></lf-diff>',
        ),
        packages=("diff",),
    )
    wrapped = (
        "Instructions must reach a reader who has only",
        "that text and the files it points to.",
    )

    def show(*lines):
        page_data_model.cmd_data_set(
            serve.page_dir,
            "patch-data",
            "diff --git a/AGENTS.md b/AGENTS.md\n--- a/AGENTS.md\n+++ b/AGENTS.md\n"
            f"@@ -10,2 +10,{len(lines) + 1} @@\n Text in the tree says what holds now.\n"
            "-Old wording.\n" + "".join(f"+{line}\n" for line in lines),
        )

    show(*wrapped)
    page = open_page(browser, url)
    first, last = (line_key("AGENTS.md", "new", words) for words in wrapped)
    start, end = page.locator("#patch").evaluate(
        """(diff, [first, last]) => [[first, "reach", 0], [last, "it points to.", 1]].map(
          ([key, word, after]) => {
            const text = diff.querySelector(`[data-lf-datum='${key}']`);
            const walk = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
            for (let node = walk.nextNode(); node; node = walk.nextNode()) {
              const at = node.data.indexOf(word);
              if (at < 0) continue;
              const range = document.createRange();
              range.setStart(node, at + after * word.length);
              const box = range.getBoundingClientRect();
              return [box.left + 1 - after * 2, box.top + box.height / 2];
            }
          })""",
        [first, last],
    )
    select(page, start, end)
    page.keyboard.press("c")
    draft = page.locator(".lf-response-control")
    write(draft, "Too obvious?")
    with sending(page, "the comment across two lines"):
        draft.press("ControlOrMeta+Enter")
    comment = next(
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    )
    words = "reach a reader who has only that text and the files it points to."
    assert {
        key: comment["anchor"].get(key) for key in ("element", "from", "datum", "quote")
    } == {"element": "patch", "from": first, "datum": last, "quote": words}
    page.wait_for_function("() => (CSS.highlights.get('lf-mark')?.size ?? 0) > 0")
    assert page.evaluate("() => [...CSS.highlights.get('lf-mark')].map(String)") == [
        "reach a reader who has only",
        "that text and the files it points to.",
    ]
    outlet = page.locator(
        f"#patch .lf-diff-thread-outlet[data-lf-thread-datum='{last}']"
    )
    expect(outlet).to_be_visible()
    line = page.locator(f"#patch [data-lf-datum='{last}']").bounding_box()
    assert outlet.bounding_box()["y"] >= line["y"] + line["height"] - 1
    status = open_panel_thread(page, comment["id"]).locator(".lf-anchor-status")
    expect(status).to_have_count(0)
    # Once a fix changes the passage, its comment is on earlier words, at its last line.
    for changed in (
        ("Guidance must reach a reader who has only", wrapped[1]),
        (wrapped[0], "the words of", wrapped[1]),
    ):
        show(*changed)
        expect(status).to_have_text("Earlier data")
        at = anchors.resolved(page, comment["anchor"])
        assert (at["status"], at["datum"]) == ("outdated", last)
        show(*wrapped)
        expect(status).to_have_count(0)


def test_a_comment_on_a_removed_line_put_back_goes_to_the_files_name(browser, serve):
    """A reviewer asks for a removed line back. Once the patch no longer removes it, their
    comment stands on the file's name, as on earlier data, whether the line now stands
    beside another change or among the lines the diff hides."""
    url = serve(
        leaf_page(
            "restored line",
            '<h1 id="title">Patch</h1><lf-diff id="patch" source="patch-data"></lf-diff>',
        ),
        packages=("diff",),
    )
    before = [f"line {number}" for number in range(1, 41)]

    def show(after):
        patch = "".join(
            difflib.unified_diff(
                [f"{line}\n" for line in before],
                [f"{line}\n" for line in after],
                "a/app.py",
                "b/app.py",
            )
        )
        manifest = {
            "files": [
                {
                    "path": "app.py",
                    "patch": f"diff --git a/app.py b/app.py\n{patch}",
                    "before": "".join(f"{line}\n" for line in before),
                }
            ]
        }
        page_data_model.cmd_data_set(serve.page_dir, "patch-data", manifest)

    show([*before[:4], *before[5:]])
    page = open_page(browser, url)
    anchor = {
        "element": "patch",
        "datum": line_key("app.py", "old", "line 5"),
        "source": "patch-data",
    }
    assert anchors.resolved(page, anchor)["status"] == "exact"
    for near in (6, 35):
        show([*before[:near], f"changed {near}", *before[near + 1 :]])
        expect(page.locator("#patch")).to_contain_text(f"changed {near}")
        at = anchors.resolved(page, anchor)
        assert (at["status"], at["datum"]) == ("outdated", '["app.py","file"]')


def test_call_diff_source_paths_do_not_alias_durable_rename_coordinates(browser, serve):
    """Old source b.py and durable destination b.py identify different rename rows."""
    url = serve(
        leaf_page(
            "renamed source paths",
            '<h1 id="title">Renamed calls</h1>'
            '<lf-call-diff id="calls" source="calls-data" for="patch"></lf-call-diff>'
            '<lf-diff id="patch" source="patch-data" collapsed></lf-diff>',
        ),
        packages=("diff",),
    )
    patch = ""
    for previous, current in [("a.py", "b.py"), ("b.py", "c.py")]:
        patch += (
            f"diff --git a/{previous} b/{current}\n"
            f"similarity index 50%\nrename from {previous}\nrename to {current}\n"
            f"--- a/{previous}\n+++ b/{current}\n"
            f"@@ -1,2 +1,2 @@\n context()\n-removed_{previous[0]}()\n+added_{current[0]}()\n"
        )
    patch += (
        "diff --git a/a.py b/a.py\nnew file mode 100644\n"
        "--- /dev/null\n+++ b/a.py\n@@ -0,0 +1 @@\n+new_a()\n"
    )
    page_data_model.cmd_data_set(serve.page_dir, "patch-data", patch_manifest(patch))
    page_data_model.cmd_data_set(
        serve.page_dir,
        "calls-data",
        call_diff(
            call_node("removed_b()", "b.py", 2, status="removed"),
            call_node("removed_a()", "a.py", 2, status="removed"),
            call_node("new_a()", "a.py", 1, status="added"),
            call_node("added_b()", "b.py", 2, status="added"),
        ),
    )
    page = open_page(browser, url)
    expect(page.locator("#patch .lf-diff-head").nth(0)).to_contain_text("a.py → b.py")
    expect(page.locator("#patch .lf-diff-head").nth(1)).to_contain_text("b.py → c.py")
    links = page.locator("#calls .lf-call-location:visible")
    for index, key in enumerate(
        [
            line_key("c.py", "old", "removed_b()"),
            line_key("b.py", "old", "removed_a()"),
            line_key("a.py", "new", "new_a()"),
            line_key("b.py", "new", "added_b()"),
        ]
    ):
        links.nth(index).click()
        line = page.locator(f"#patch [data-lf-datum='{key}']")
        expect(line).to_be_focused()
        expect(line).to_be_in_viewport()
        page.keyboard.press("c")
        expect(page.locator("#lf-anchored-comment-box-quote")).to_contain_text(
            json.loads(key)[0]
        )
        expect(page.locator(".lf-response-control")).to_be_focused()
        page.keyboard.press("Escape")

    # Source navigation never replaces the projection's destination identity.
    def stands_on(key):
        """Where a comment on `key` stands (`anchors.resolved`)."""
        at = anchors.resolved(
            page, {"element": "patch", "datum": json.dumps(key, separators=(",", ":"))}
        )
        assert at, key
        return at

    assert stands_on(["b.py", "old", "removed_a()"])["words"] == "removed_a()"

    # The parser and manifest producer admit repeated preimages even though a real
    # Git comparison ordinarily has only one rename per source. Such navigation has
    # no unique owner; canonical destination identities still name each file exactly.
    header = page.locator("#patch .lf-diff-head").nth(1)
    header.evaluate("node => { node.dataset.identityProbe = 'held'; node.focus(); }")
    stat_before = header.locator(".lf-diff-stat").bounding_box()
    long_preimage = (
        patch.replace("a/b.py b/c.py", "a/legacy/very/long/original.py b/c.py")
        .replace("rename from b.py", "rename from legacy/very/long/original.py")
        .replace("--- a/b.py", "--- a/legacy/very/long/original.py")
    )
    page_data_model.cmd_data_set(
        serve.page_dir,
        "patch-data",
        patch_manifest(long_preimage),
    )
    told(page)
    expect(header).to_contain_text("legacy/very/long/original.py → c.py")
    stat_long = header.locator(".lf-diff-stat").bounding_box()
    assert stat_long["x"] == pytest.approx(stat_before["x"], abs=0.5)
    assert stat_long["y"] == pytest.approx(stat_before["y"], abs=0.5)
    ambiguous = (
        patch.replace("a/b.py b/c.py", "a/a.py b/c.py")
        .replace("rename from b.py", "rename from a.py")
        .replace("--- a/b.py", "--- a/a.py")
    )
    page_data_model.cmd_data_set(
        serve.page_dir,
        "patch-data",
        patch_manifest(ambiguous),
    )
    told(page)
    expect(header).to_contain_text("a.py → c.py")
    expect(header).to_have_attribute("data-identity-probe", "held")
    expect(header).to_be_focused()
    stat_after = header.locator(".lf-diff-stat").bounding_box()
    assert stat_after["x"] == pytest.approx(stat_before["x"], abs=0.5)
    assert stat_after["y"] == pytest.approx(stat_before["y"], abs=0.5)
    removed = page.locator("#calls").get_by_role("link", name="a.py:2", exact=True)
    expect(links.nth(1)).to_have_text("a.py:2")
    expect(removed).to_have_count(0)
    assert stands_on(["a.py", "source", "old", 2])["element"] == "patch"
    assert stands_on(["c.py", "old", "removed_b()"])["words"] == "removed_b()"

    # Copies share a preimage without owning its identity. A modified original and
    # two destinations cannot silently redirect an old-source link to the first copy.
    def copied(destination):
        return (
            f"diff --git a/a.py b/{destination}\n"
            f"similarity index 50%\ncopy from a.py\ncopy to {destination}\n"
            f"--- a/a.py\n+++ b/{destination}\n"
            f"@@ -1,2 +1,2 @@\n context()\n-removed_a()\n+copied_{destination[0]}()\n"
        )

    original = (
        "diff --git a/a.py b/a.py\n--- a/a.py\n+++ b/a.py\n"
        "@@ -1,2 +1,2 @@\n context()\n-removed_a()\n+changed_a()\n"
    )
    for copy_patch in (original + copied("b.py"), copied("b.py") + copied("c.py")):
        page_data_model.cmd_data_set(
            serve.page_dir,
            "patch-data",
            patch_manifest(copy_patch),
        )
        told(page)
        expect(removed).to_have_count(0)
        assert stands_on(["a.py", "source", "old", 2])["element"] == "patch"
        assert stands_on(["b.py", "old", "removed_a()"])["words"] == "removed_a()"
        page.get_by_role("button", name="Comment on b.py", exact=True).click()
        expect(page.locator("#lf-anchored-comment-box-quote")).to_contain_text(
            "§ b.py · file"
        )
        page.keyboard.press("Escape")

    page_data_model.cmd_data_set(
        serve.page_dir,
        "patch-data",
        patch_manifest(copied("b.py")),
    )
    told(page)
    links.nth(1).click()
    expect(
        page.locator("#patch [data-lf-datum-label='b.py · old line 2']")
    ).to_be_focused()


@pytest.mark.watch_shifts
def test_call_diff_roots_the_reader_closed_stay_closed_after_a_reload(browser, serve):
    """The tab keeps the roots the reader closed, so the call diff a reload draws closes
    them again as they arrive, before the page first shows, and one opened again opens
    on the next reload."""
    url = serve(
        leaf_page(
            "call diff folds",
            '<h1 id="title">Request call change</h1>'
            '<lf-call-diff id="kept-calls" source="kept-call-diff" for="patch">'
            '</lf-call-diff><lf-diff id="patch" source="review-patch"></lf-diff>',
        ),
        packages=("diff",),
    )
    page_data_model.cmd_data_set(
        serve.page_dir,
        "kept-call-diff",
        call_diff(
            call_node(
                "first()", "app.py", 1, children=[call_node("one()", "app.py", 2)]
            ),
            call_node("second()", "app.py", 10),
        ),
    )
    page = open_page(browser, url)
    groups = page.locator("#kept-calls .lf-call-group")
    expect(groups).to_have_count(2)

    def fold(group):
        # The reader's press, which the shift watch credits with what it moves. The
        # widget hears the fold with the `toggle` the browser queues as a task after
        # the press, so the reload waits for it.
        group.evaluate("""group => {
          window.folded = new Promise((resolve) =>
            group.addEventListener('toggle', () => setTimeout(resolve), {once: true}));
        }""")
        group.locator(":scope > summary").click()
        page.evaluate("() => window.folded")

    # A mutation observer the page registers before Leaf's styles each root as it
    # arrives, as any earlier reader can, and the first frame that draws the call diff
    # records its height: the restored fold is already closed there, not closing.
    page.add_init_script("""
      new MutationObserver(() => {
        for (const group of document.querySelectorAll('.lf-call-group'))
          getComputedStyle(group).display;
      }).observe(document, {childList: true, subtree: true});
      const firstFrame = () => {
        const calls = document.getElementById('kept-calls');
        if (calls?.querySelector('.lf-call-group'))
          window.firstCallsHeight = calls.getBoundingClientRect().height;
        else requestAnimationFrame(firstFrame);
      };
      requestAnimationFrame(firstFrame);
    """)
    fold(groups.first)
    expect(groups.first).not_to_have_attribute("open", "")
    page.reload()
    wait_until_ready(page)
    expect(groups).to_have_count(2)
    expect(groups.first).not_to_have_attribute("open", "")
    expect(groups.nth(1)).to_have_attribute("open", "")
    assert page.evaluate("window.firstCallsHeight") == page.locator(
        "#kept-calls"
    ).evaluate("calls => calls.getBoundingClientRect().height"), (
        "the restored fold closed after the call diff first painted"
    )
    fold(groups.first)
    expect(groups.first).to_have_attribute("open", "")
    page.reload()
    wait_until_ready(page)
    expect(groups.first).to_have_attribute("open", "")


def new_file(path, lines):
    """A patch that adds `path`, so a call at any of its `lines` links there."""
    body = "".join(f"+line {n}\n" for n in range(1, lines + 1))
    return (
        f"diff --git a/{path} b/{path}\nnew file mode 100644\n--- /dev/null\n"
        f"+++ b/{path}\n@@ -0,0 +1,{lines} @@\n{body}"
    )


def test_a_returning_root_the_reader_closed_opens_on_the_row_they_are_on(
    browser, serve
):
    """A root the reader closed stays closed through a later capture that keeps it, with
    their focus still on its summary, and comes back closed with a capture that brings it
    back, unless the row they are on moves into it: the user's place outweighs the fold
    they made before the row arrived, so the root opens and they stay on the row."""
    url = serve(
        leaf_page(
            "call diff returns",
            '<h1 id="title">Request call change</h1>'
            '<lf-call-diff id="returning-calls" source="returning-call-diff" '
            'for="patch"></lf-call-diff><lf-diff id="patch" source="review-patch">'
            "</lf-diff>",
        ),
        packages=("diff",),
    )
    page_data_model.cmd_data_set(
        serve.page_dir, "review-patch", new_file("utils.py", 3)
    )
    first = call_node("work()", "app.py", 1)
    second = call_node("work()", "app.py", 20)
    helper = call_node("helper()", "utils.py", 2)
    other = call_node("other()", "utils.py", 3)

    def capture(*roots):
        page_data_model.cmd_data_set(
            serve.page_dir, "returning-call-diff", call_diff(*roots)
        )

    capture(dict(first, children=[helper]), dict(second, children=[other]))
    page = open_page(browser, url)
    widget = page.locator("#returning-calls")
    groups = widget.locator(".lf-call-group")
    expect(groups).to_have_count(2)
    # The reader closes the second root, as a press does.
    groups.nth(1).evaluate("""group => {
      window.folded = new Promise((resolve) =>
        group.addEventListener('toggle', () => setTimeout(resolve), {once: true}));
    }""")
    groups.nth(1).locator(":scope > summary").click()
    page.evaluate("() => window.folded")
    # A capture that keeps it leaves it closed, the reader still on its summary.
    capture(dict(first, children=[helper]), dict(second, children=[other, helper]))
    told(page)
    expect(groups.nth(1).locator(".lf-call-group-body .lf-call-line")).to_have_count(2)
    expect(groups.nth(1).locator(":scope > summary")).to_be_focused()
    expect(groups.nth(1)).not_to_have_attribute("open", "")
    # A capture takes it away, and the next brings it back closed as they left it.
    capture(dict(first, children=[helper]))
    told(page)
    expect(groups).to_have_count(1)
    capture(dict(first, children=[helper]), dict(second, children=[other]))
    told(page)
    expect(groups).to_have_count(2)
    expect(groups.nth(1)).not_to_have_attribute("open", "")
    # Taken away again, it comes back holding the row the reader is on, and opens.
    capture(dict(first, children=[helper]))
    told(page)
    expect(groups).to_have_count(1)
    location = widget.locator(".lf-call-location", has_text="utils.py:2")
    location.focus()
    capture(first, dict(second, children=[helper]))
    told(page)
    expect(groups).to_have_count(2)
    expect(groups.nth(1)).to_have_attribute("open", "")
    expect(location).to_be_visible()
    expect(location).to_be_focused()


def test_call_diff_keeps_the_user_on_a_row_a_new_capture_moves(browser, serve):
    """A capture that reorders the roots moves the group the user is located in, and one
    that reorders a root's calls moves the row, each way keeping them on its location.
    One that moves a call under another root, folded or open, moves the row there, and
    the user on its location with it."""
    url = serve(
        leaf_page(
            "call diff order",
            '<h1 id="title">Request call change</h1>'
            '<lf-call-diff id="request-calls" source="request-call-diff" for="patch">'
            '</lf-call-diff><lf-diff id="patch" source="review-patch"></lf-diff>',
        ),
        packages=("diff",),
    )
    page_data_model.cmd_data_set(
        serve.page_dir,
        "review-patch",
        new_file("gateway/limits.py", 22)
        + new_file("utils.py", 3)
        + new_file("app.py", 10),
    )
    first = call_node(
        "Limiter.first(self)",
        "gateway/limits.py",
        10,
        children=[call_node("one()", "gateway/limits.py", 11, status="added")],
    )
    calls = [
        call_node("two()", "gateway/limits.py", 21, status="added"),
        call_node("three()", "gateway/limits.py", 22, status="added"),
    ]
    second = call_node("Limiter.second(self)", "gateway/limits.py", 20)

    def capture(*roots):
        page_data_model.cmd_data_set(
            serve.page_dir, "request-call-diff", call_diff(*roots)
        )

    capture(first, dict(second, children=calls))
    page = open_page(browser, url)
    widget = page.locator("#request-calls")
    groups = widget.locator(".lf-call-group")
    expect(groups).to_have_count(2)
    root = widget.locator(".lf-call-location", has_text="gateway/limits.py:20")
    root.focus()

    capture(dict(second, children=calls), first)
    told(page)
    expect(groups.first.locator(".lf-call-group-summary .lf-call-body")).to_have_text(
        "Limiter.second(self)"
    )
    expect(root).to_be_focused()

    row = widget.locator(".lf-call-location", has_text="gateway/limits.py:22")
    row.focus()
    capture(dict(second, children=list(reversed(calls))), first)
    told(page)
    expect(
        groups.first.locator(".lf-call-group-body .lf-call-body").first
    ).to_have_text("├─ three()")
    expect(row).to_be_focused()

    # Equal root names can share a stable call row while its group changes. A group
    # the user closed opens to show their focused row moving into it, while a
    # transfer without focus leaves its group closed.
    first_work = call_node("work()", "app.py", 1)
    second_work = call_node("work()", "app.py", 20)
    third_work = call_node("work()", "app.py", 60)
    unfocused = call_node("other_helper()", "utils.py", 3)
    shared = call_node("helper()", "utils.py", 2)
    capture(dict(first_work, children=[unfocused, shared]), second_work, third_work)
    told(page)
    expect(groups).to_have_count(3)
    for group in (groups.nth(1), groups.nth(2)):
        group.locator(":scope > summary").click()
        expect(group).not_to_have_attribute("open", "")
    location = widget.locator(".lf-call-location", has_text="utils.py:2")
    location.focus()
    for destination, roots in (
        (
            "app.py:20",
            (
                first_work,
                dict(second_work, children=[shared]),
                dict(third_work, children=[unfocused]),
            ),
        ),
        (
            "app.py:40",
            (
                call_node("work()", "app.py", 30),
                call_node("work()", "app.py", 40, children=[shared]),
                dict(third_work, children=[unfocused]),
            ),
        ),
    ):
        capture(*roots)
        told(page)
        expect(
            location.locator("xpath=ancestor::details/preceding-sibling::*[1]").locator(
                ".lf-call-location"
            )
        ).to_have_text(destination)
        expect(location).to_be_focused()
        expect(groups.last).not_to_have_attribute("open", "")

    # Native callee keys do not identify persistent invocation instances. A source
    # replacement that draws the commented call no more leaves the comment on the call
    # diff, not on another call's row; no row the widget draws now names that call's
    # own revision, so nothing says the comment is on earlier data.
    page.keyboard.press("c")
    draft = page.locator(".lf-response-control")
    write(draft, "Keep this helper")
    with sending(page, "the call comment"):
        draft.press("ControlOrMeta+Enter")
    helper = comment_id(serve.page_dir, "Keep this helper")
    expect(open_panel_thread(page, helper).locator(".lf-anchor-status")).to_have_count(
        0
    )
    [anchor] = [
        event["anchor"]
        for event in events_model.read_events(serve.page_dir)
        if event.get("id") == helper
    ]
    capture(
        call_node("work()", "app.py", 31),
        call_node("work()", "app.py", 41, children=[dict(shared, line=9)]),
        dict(third_work, line=61, children=[dict(unfocused, line=10)]),
    )
    told(page)
    assert anchors.resolved(page, anchor)["status"] == "fallback"

    # Removing one duplicate must not transfer its comment to the surviving call,
    # even when that survivor becomes occurrence zero in the next capture.
    page.locator(".lf-fp-close").click()
    panel_settled(page, open=False)
    log = call_node("log()", "app.py", 10)
    capture(
        call_node(
            "run()",
            "app.py",
            1,
            children=[log, call_node("save()", "app.py", 15), dict(log, line=20)],
        )
    )
    told(page)
    first_log = widget.locator(".lf-call-location", has_text="app.py:10")
    first_log.focus()
    page.keyboard.press("c")
    write(draft, "Remove this log")
    with sending(page, "the duplicate call comment"):
        draft.press("ControlOrMeta+Enter")
    capture(
        call_node(
            "run()",
            "app.py",
            1,
            children=[
                dict(log, status="removed"),
                call_node("save()", "app.py", 14),
                dict(log, line=19),
            ],
        )
    )
    told(page)
    removed = comment_id(serve.page_dir, "Remove this log")
    [anchor] = [
        event["anchor"]
        for event in events_model.read_events(serve.page_dir)
        if event.get("id") == removed
    ]
    assert anchors.resolved(page, anchor)["status"] == "fallback"


@pytest.mark.parametrize("quote_anchor", [True, False], ids=["passage", "whole-datum"])
def test_a_source_replacement_preserves_the_focused_draft_and_its_original_anchor(
    browser, serve, quote_anchor
):
    url = serve(
        leaf_page(
            "source comment draft",
            '<div><h1 id="title">Review</h1>'
            '<lf-text-document id="source" source="document"></lf-text-document></div>',
            layout=None,
        )
    )
    page_data_model.cmd_data_set(serve.page_dir, "document", "Original source words.")
    original_revision = source_revision(serve.page_dir, "document")
    page = open_page(browser, url)
    resized(page, 1024, 900)
    if quote_anchor:
        # The row also spans the numbers' column and blank room; drag on its words.
        words = page.locator("#source .lf-text-document-run > *").evaluate(
            """row => {
              const range = document.createRange();
              range.selectNodeContents(row);
              return range.getBoundingClientRect().toJSON();
            }"""
        )
        y = words["top"] + words["height"] / 2
        select(page, (words["left"] + 1, y), (words["right"] - 1, y))
    else:
        page.locator("#source [data-lf-datum]").click(modifiers=["Alt"])
    quote = page.locator("#lf-anchored-comment-box-quote")
    # A whole datum is named as its widget is; only a quote carries its words.
    expect(quote).to_contain_text(
        "Original source words." if quote_anchor else "§ text document"
    )
    draft = page.locator(".lf-response-control")
    write(draft, "Keep this comment about the original source.")
    expect(draft).to_be_focused()
    assert (
        page.evaluate(
            "() => CSS.highlights.get('lf-pending').size + "
            "document.querySelectorAll('#source[data-lf-mark~=pending], #source [data-lf-mark~=pending]').length"
        )
        > 0
    )
    original_bar = page.locator(".lf-anchored-comment-box").bounding_box()

    page_data_model.cmd_data_set(
        serve.page_dir, "document", "Replacement source words."
    )
    told(page)
    expect(page.locator("#source code")).to_have_text("Replacement source words.")
    expect(draft).to_be_focused()
    expect(draft).to_have_js_property(
        "value", "Keep this comment about the original source."
    )
    expect(quote).to_contain_text(
        "“Original source words.”" if quote_anchor else "§ text document"
    )
    assert page.evaluate("() => CSS.highlights.get('lf-pending').size") == 0
    # The document is the same document across the replacement, so a draft on all of it
    # stays on it, outlined. A draft on words the replacement took names no place now,
    # and the document only keeps its editor in view. Either way the editor stays where
    # it stood; sending hands that position to the first card.
    expect(
        page.locator("#source[data-lf-mark~=pending], #source [data-lf-mark~=pending]")
    ).to_have_count(0 if quote_anchor else 1)
    bar = page.locator(".lf-anchored-comment-box")
    expect(bar).to_have_attribute("data-lf-placement", re.compile("(top|bottom)-start"))
    rendered(page)
    before = bar.bounding_box()
    datum = page.locator("#source [data-lf-datum]").bounding_box()
    assert before["x"] == pytest.approx(original_bar["x"], abs=1)

    with sending(page, "the draft about the replaced source"):
        draft.press("ControlOrMeta+Enter")
    comment = next(
        event
        for event in events_model.read_events(serve.page_dir)
        if event["kind"] == "comment"
    )
    expected_anchor = {
        "element": "source",
        "datum": "document",
        "source": "document",
        "source_revision": original_revision,
        "identity": "document",
    }
    if quote_anchor:
        # The document's own words around the quote, its caption here, are its context.
        expected_anchor |= {
            "quote": "Original source words.",
            "prefix": "document",
            "suffix": "",
        }
    assert comment["anchor"] == expected_anchor
    if quote_anchor:
        # Its words are gone, so the thread stands nowhere on the page, and its head
        # says so.
        head = open_panel_thread(page, comment["id"]).locator(".lf-thread-quote-head")
        expect(head).to_have_attribute("data-lf-detached", "")
        expect(page.locator(".lf-margin-marker")).to_have_count(0)
        return
    card = page.locator(".lf-margin-preview")
    expect(card).to_have_css("opacity", "1")
    rendered(page)
    assert card.bounding_box()["x"] == pytest.approx(before["x"], abs=1)
    expect(card.locator(".lf-page-thread")).to_be_focused()
    page.keyboard.press("Escape")
    page.keyboard.press("Escape")
    expect(card).to_be_hidden()
    page.locator(".lf-margin-marker").click()
    expect(card).to_have_css("opacity", "1")
    rendered(page)
    # Reopening is a fresh placement on the document's current full-width box. The
    # document scrolls inside its box, so the card may open over that box or under it.
    # Under it, the card stands a mark's room and a gap clear (`place-clear`).
    reopened = card.bounding_box()
    clear = projection_code_review.room_below(
        page.locator("#source [data-lf-datum]").first
    )
    assert datum["x"] < reopened["x"] + reopened["width"]
    assert reopened["x"] < datum["x"] + datum["width"]
    assert datum["y"] < reopened["y"] < datum["y"] + datum["height"] + clear + 2
    # A comment on the whole document follows it, so its head has nothing to say.
    status = open_panel_thread(page, comment["id"]).locator(".lf-anchor-status")
    expect(status).to_have_count(0)


def test_a_large_diff_filters_and_navigates_lazy_files(browser, serve):
    authored = leaf_page(
        "large diff review",
        '<h1 id="title">Review</h1><lf-diff id="patch" source="review-patch" '
        "collapsed></lf-diff>",
    )
    url = serve(authored)
    manifest = {
        "files": [
            {
                "path": path,
                "patch": f"""diff --git a/{path} b/{path}
--- a/{path}
+++ b/{path}
@@ -1 +1 @@
-return "old"
+return "new"
""",
            }
            for path in ("src/first.py", "src/second file.py", "tests/third.py")
        ]
    }
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", manifest)
    page = open_page(browser, url)
    diff = page.locator("#patch")
    progress = diff.locator(".lf-diff-progress")
    summaries = diff.locator("summary")
    expect(progress).to_have_text("3 files")
    expect(summaries).to_have_count(3)
    expect(diff.locator("[data-line]")).to_have_count(0)

    # A source refresh rebuilds file shells; lazy rows inherit its new revision.
    refreshed = json.loads(json.dumps(manifest))
    refreshed["files"][0]["patch"] = (
        refreshed["files"][0]["patch"]
        .replace("@@ -1 +1 @@", "@@ -1 +1,2 @@")
        .replace('+return "new"', '+return "new"\n+return "newer"')
    )
    page_data_model.cmd_data_set(serve.page_dir, "review-patch", refreshed)
    told(page)
    summaries.nth(1).click()
    summaries.nth(2).click()
    expect(diff.locator("[data-line]")).to_have_count(4)
    shown = diff.locator("[data-lf-datum]").evaluate_all(
        """nodes => nodes.map(({dataset}) =>
          [JSON.parse(dataset.lfDatum)[0], dataset.lfSource])"""
    )
    assert {tuple(datum) for datum in shown} == {
        (file["path"], "review-patch") for file in refreshed["files"]
    }, "a file and its lines must name the source the file came from"

    summaries.nth(0).focus()
    page.keyboard.press("/")
    search = diff.locator(".lf-diff-search input")
    expect(search).to_be_focused()
    search.fill("second")
    expect(summaries.nth(0)).to_be_hidden()
    expect(summaries.nth(1)).to_be_visible()
    expect(summaries.nth(2)).to_be_hidden()
    expect(progress).to_have_text("1 of 3")

    # The frame belongs to the diff, not to the query value globally. Leaving the widget
    # retires it: Escape over page prose must not clear a hidden filter or pull focus back.
    page.locator("#title").click()
    expect(search).not_to_be_focused()
    page.keyboard.press("Escape")
    expect(search).to_have_value("second")
    expect(search).not_to_be_focused()

    # The filter is a layer of the patch and the box is inside it: the first Escape
    # clears a live query, and the second leaves the box for the patch it filters, which
    # is the box's container rather than the file header the user pressed `/` from.
    summaries.nth(1).focus()
    page.keyboard.press("/")
    expect(search).to_be_focused()
    page.keyboard.press("Escape")
    expect(search).to_have_value("")
    expect(search).to_be_focused()
    expect(summaries).to_have_count(3)
    for index in range(3):
        expect(summaries.nth(index)).to_be_visible()
    page.keyboard.press("Escape")
    expect(page.locator("lf-diff")).to_be_focused()

    page.keyboard.press("/")
    search.fill("second")
    expect(progress).to_have_text("1 of 3")

    summaries.nth(1).focus()
    page.keyboard.press("}")
    expect(summaries.nth(1)).to_be_focused()
    expect(diff.locator("details").nth(1)).to_have_attribute("open", "")
    expect(diff.locator("[data-line]")).to_have_count(4)

    resized(page, 390, 900)
    assert root_overflow(page) == 0
    printed_query = {
        "code": "words-left-screen",
        "words": "second",
        "place": search.evaluate("field => window.lfPlace(field)"),
    }
    page.emulate_media(media="print")
    # This fixture explicitly enters print rendering, where search tools disappear;
    # no native Print gesture is delivered by media emulation.
    page.evaluate("lfWordsJudged()")
    reported_browser_errors(page, printed_query)
    expect(diff.locator(".lf-diff-tools")).to_be_hidden()
    for index in range(3):
        expect(summaries.nth(index)).to_be_visible()
    page.emulate_media(media="screen")


def test_a_diff_counts_and_filters_inline_files(browser, serve):
    authored = leaf_page(
        "diff evidence",
        """
<h1>Changed files</h1>
<lf-diff id="single"><pre>
diff --git a/src/only.py b/src/only.py
--- a/src/only.py
+++ b/src/only.py
@@ -1 +1 @@
-return "old"
+return "new"
</pre></lf-diff>
<lf-diff id="patch"><pre>
diff --git a/src/first.py b/src/first.py
--- a/src/first.py
+++ b/src/first.py
@@ -1 +1 @@
-return "old"
+return "new"
diff --git a/tests/second.py b/tests/second.py
--- a/tests/second.py
+++ b/tests/second.py
@@ -1 +1 @@
-assert old
+assert new
</pre></lf-diff>
""",
    )
    page = open_page(browser, serve(authored))
    diff = page.locator("#patch")

    # One file has nothing to filter, and its header already names it.
    expect(page.locator("#single .lf-diff-search")).to_have_count(0)
    expect(diff.locator(".lf-diff-progress")).to_have_text("2 files")
    search = diff.locator(".lf-diff-search input")
    search.fill("second")
    expect(diff.locator(".lf-diff-progress")).to_have_text("1 of 2")
    expect(diff.locator("summary").nth(0)).to_be_hidden()
    expect(diff.locator("summary").nth(1)).to_be_visible()


def test_datum_travel_resolves_the_destination_after_reveal(browser, serve):
    """A reveal may rebuild the destination row, and travel lands on the rebuilt one;
    a later reveal that removes it says the row is not there."""
    url = serve(
        leaf_page(
            "reveal replaces projection",
            '<h1 id="title">Call change</h1>'
            '<lf-call-diff id="calls" source="calls-data" for="patch"></lf-call-diff>'
            '<div id="holder"><lf-diff id="patch" source="patch-data"></lf-diff></div>',
        ),
        packages=("diff",),
    )
    page_data_model.cmd_data_set(
        serve.page_dir,
        "calls-data",
        call_diff(
            call_node(
                "changed()",
                "app.py",
                1,
                children=[call_node("added()", "app.py", 2, status="added")],
            )
        ),
    )
    page_data_model.cmd_data_set(
        serve.page_dir,
        "patch-data",
        "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n"
        "@@ -1 +1,2 @@\n changed()\n+added()\n",
    )
    page = open_page(browser, url)
    expect(page.locator("#calls .lf-call-group")).to_have_attribute("open", "")
    # A container may synchronously rebuild its projection while revealing it.
    # Repeat that lifecycle on every reveal so a second reveal after resolution
    # cannot hide a stale-node scroll behind the first successful re-query.
    # Each reveal reaches the patch through a holder hidden until found.
    hide = "() => { document.querySelector('#holder').hidden = 'until-found'; }"
    page.locator("#patch").evaluate(
        """source => {
          let revealed = false;
          source.parentElement.addEventListener('beforematch', () => {
            const row = source.querySelector(
              `[data-lf-datum-label='app.py · new line 2']`);
            if (!row) return;
            if (revealed) {
              row.remove();
            } else {
              // Marked, so the rebuild is a different row and not the same one
              // written again.
              const next = row.cloneNode(true);
              next.dataset.rebuilt = '';
              row.replaceWith(next);
              revealed = true;
            }
          });
        }"""
    )
    page.evaluate(hide)
    page.locator("#calls .lf-call-location").last.click()
    expect(page.locator(".lf-live")).to_have_text("Opened app.py:2 in the exact patch")
    rebuilt = page.locator(
        "lf-diff [data-lf-datum-label='app.py · new line 2'][data-rebuilt]"
    )
    expect(rebuilt).to_be_in_viewport()
    expect(rebuilt).to_be_focused()
    page.evaluate(hide)
    page.locator("#calls .lf-call-location").last.click()
    expect(page.locator(".lf-live")).to_have_text(
        "app.py:2 is not present in the exact patch"
    )
