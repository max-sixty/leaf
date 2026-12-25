"""The website route adapter preserves Leaf's canonical served-page contract."""

import json
import os
import re
import shutil
from datetime import datetime, timedelta

import pytest
from browser.threads import open_panel_thread
from interact_support import answer_refs, declare_work
from playwright.sync_api import expect
from render_harness import (
    LONG_PAGE,
    expect_preview_words,
    leaf_page,
    open_page,
    page_comment,
    panel_field,
    panel_settled,
    told,
    write,
)

from journeys.website_server._support import write_manifest
from leaf.agents.codex import prepare_codex_delivery, record_taken
from leaf.agents.presence import read_work
from leaf.agents.thread import cmd_resolve, post_answer
from leaf.base.event_reader import read_events
from leaf.base.files import revision_name
from leaf.base.harnesses.base import EmbeddedHarness
from leaf.base.sessions import (
    close_session_turn,
    session_record,
    start_session_turn,
)
from leaf.records import revisioning
from leaf.source.render_probes import rendered
from leaf.source.vocabulary import page_layer
from leaf_dev import ROOT, website
from leaf_dev.browser import PANEL_THREAD


@pytest.mark.parametrize("read_elsewhere", [False, True], ids=["here", "elsewhere"])
def test_a_website_turn_posts_its_answer_when_the_move_is_settled_first(
    browser, serve, read_elsewhere
):
    """A resolve during a turn cannot hide the agent's answer from Open Threads.

    Exercise a hosted turn and the publication gate's actual browser observer: the
    agent posts its progress message, resolves the thread, and then answers with
    `leaf thread reply` before its turn completes.
    """
    url = serve(LONG_PAGE)
    page_dir = serve.page_dir
    page = open_page(browser, url)
    website.observe_startup(page)
    page.reload()
    told(page)
    box = page_comment(page)
    page.evaluate("window.__leafVerifier.startVisibleReplyClock")
    write(box, "edit the page")
    box.press("ControlOrMeta+Enter")
    told(page)
    [comment] = [event for event in read_events(page_dir) if event["kind"] == "comment"]
    prepared = prepare_codex_delivery(
        page_dir,
        EmbeddedHarness(
            session="hosted-thread", agent=website.WEBSITE_AGENT, pid=os.getpid()
        ),
    )
    [ref] = answer_refs(prepared.payload)
    admitted = start_session_turn(
        "hosted-thread", "app-server-turn", session_record("hosted-thread")
    )
    assert admitted is not None
    # The send opens the new thread's view in the panel and leaves the user on it.
    thread = page.locator(f'{PANEL_THREAD}[data-lf-thread="{comment["id"]}"]')
    expect(thread).to_be_focused()
    # The user goes on writing in the reply, which the agent's resolve below must not
    # take from under them.
    reply = panel_field(page)
    write(reply, "While you look")
    assert record_taken(prepared.payload, "hosted-thread", "app-server-turn")
    post_answer(ref, "Looking at the page.", ephemeral=True)
    # Present the accepted turn before resolving it: coalescing these server writes
    # would never exercise a workflow receipt disappearing beside the news control.
    told(page)
    rendered(page)
    # The agent's progress message stands in the open thread at its end as its working
    # step, where it moves none of the words above it.
    expect(thread.locator(".lf-thread-working")).to_contain_text("Looking at the page")
    metadata = thread.locator(".lf-msg").first.locator(":scope > .lf-msg-head")
    receipt = metadata.locator(".lf-msg-sending")
    expect(receipt).to_have_text("On it")
    news = page.locator(".lf-fp-head .lf-thread-news")

    def receipt_words():
        return receipt.evaluate("""node => {
          const range = document.createRange();
          range.selectNodeContents(node);
          return range.getBoundingClientRect().width;
        }""")

    receipt_width = receipt_words()
    initial_receipt = receipt.inner_text()
    assert receipt.evaluate("node => node.scrollWidth <= node.clientWidth")
    # The thread's view is still gliding to the height its working step gave it, so
    # the head is read where the box comes to rest.
    panel_settled(page, view="thread")
    head = metadata.bounding_box()
    # A line from before the hosted session took the page changes On it to the longer
    # Stopped while its answer still waits. The words spend their own retained box.
    renewed = datetime.now().astimezone() - timedelta(hours=1)
    declare_work(
        page_dir, "Looking at the page.", item=comment["id"], ts=renewed.isoformat()
    )
    told(page)
    rendered(page)
    expect(receipt).to_have_text("Stopped")
    expect_preview_words(receipt, "Stopped · Looking at the page.")
    assert receipt_words() > receipt_width, (
        initial_receipt,
        receipt_width,
        receipt_words(),
    )
    assert metadata.bounding_box() == head
    cmd_resolve(page_dir, comment["id"])
    told(page)
    rendered(page)
    # The agent's resolution is news, so the thread the user is writing in stays open
    # in front of them, holding it behind its notice.
    expect(thread).to_be_visible()
    expect(news).to_have_text("1 new")
    expect_preview_words(news, "Resolved")
    expect(metadata.locator(".lf-msg-sending")).to_have_count(0)
    if read_elsewhere:
        box = page_comment(page)
        write(box, "A separate thread")
        box.press("ControlOrMeta+Enter")
        told(page)
        [other] = [
            event
            for event in read_events(page_dir)
            if event["kind"] == "comment" and event["id"] != comment["id"]
        ]
        other_thread = page.locator(f'{PANEL_THREAD}[data-lf-thread="{other["id"]}"]')
        expect(other_thread).to_be_visible()

    committed = page.evaluate("Date.now()")
    post_answer(ref, "deployment verified")
    assert close_session_turn(
        "hosted-thread", "app-server-turn", expected=session_record("hosted-thread")
    )

    told(page)
    rendered(page)
    if read_elsewhere:
        # The user's new thread stands in the view, so the answer shows nowhere yet.
        expect(other_thread).to_be_visible()
        expect(thread).to_have_count(0)
        assert set(read_work(page_dir, read_events(page_dir)).answer_by_input) == {
            other["id"]
        }
        [elsewhere] = [
            event
            for event in read_events(page_dir)
            if event["kind"] == "reply"
            and event["parent"] == comment["id"]
            and not event.get("ephemeral")
        ]
        # The resolve does not hide it: Threads still lists the thread among the open
        # ones, and opening it there shows the answer, which the page times then.
        view = open_panel_thread(page, comment["id"])
        message = view.locator(".lf-msg[data-lf-author=agent]").filter(
            has_text="deployment verified"
        )
        expect(message).to_be_visible()
        shown = page.evaluate(
            "window.__leafVerifier.replyShownAt",
            {"thread": comment["id"], "id": elsewhere["id"]},
        )
        assert shown["by"] == "message"
        assert committed <= shown["at"]
    else:
        # The answer stands at the thread's end, where the progress message stood, so it
        # moves nothing the user reads or writes and shows at once, the resolve it
        # reopens with it. The page times its notice and its own message.
        expect(news).to_be_hidden()
        expect(
            page.locator(".lf-fp-thread-controls :is(.lf-resolve, .lf-reopen)")
        ).to_have_accessible_name("Resolve thread")
        expect(
            thread.locator(".lf-msg[data-lf-author=agent]").filter(
                has_text="deployment verified"
            )
        ).to_be_visible()
        expect(reply).to_have_js_property("value", "While you look")
        answer_id = next(
            event["id"]
            for event in read_events(page_dir)
            if event["kind"] == "reply"
            and event["parent"] == comment["id"]
            and not event.get("ephemeral")
        )
        page.wait_for_function(
            "address => window.__leafVerifier.replyShownAt(address)?.message != null",
            arg={"thread": comment["id"], "id": answer_id},
        )
        shown = page.evaluate(
            "window.__leafVerifier.replyShownAt",
            {"thread": comment["id"], "id": answer_id},
        )
        assert shown["message"] is not None
        assert committed <= shown["at"] <= shown["message"]
        assert read_work(page_dir, read_events(page_dir)).answer_by_input == {}
    [answer] = [
        event
        for event in read_events(page_dir)
        if event["kind"] == "reply" and not event.get("ephemeral")
    ]
    assert (answer["parent"], answer["responds"]) == (comment["id"], comment["id"])
    assert answer["text"] == "deployment verified"


def test_a_hosted_page_shows_a_file_its_agent_changed(page_dir, tmp_path, browser):
    """A published page loads its files from its release, and a revision the hosted agent
    makes loads them from the page. A preview takes the new file across the two."""
    (page_dir / "page").mkdir()
    (page_dir / "page/rows.html").write_text("<!doctype html><p>loose</p>")
    (page_dir / "page/tiles.html").write_text("<!doctype html><input>")
    frames = "".join(
        f'<iframe id="{name}" src="/page/{name}.html"></iframe>'
        for name in ("rows", "tiles")
    )
    (page_dir / "index.html").write_text(leaf_page("Designs", frames))
    site = tmp_path / "site"
    published = site / "examples" / "designs"
    published.parent.mkdir(parents=True)
    shutil.copytree(page_dir, published)
    assert revisioning.activate_source(published).revision == 1
    write_manifest(site, {"/examples/designs": ("examples/designs", "example")})
    path = site / website.SITE_MANIFEST
    manifest = json.loads(path.read_text())
    manifest["pages"]["/examples/designs"].update(
        revisions=[revision_name(published, 1)],
        layer=page_layer(published, 1)["identity"],
    )
    path.write_text(json.dumps(manifest))
    log = tmp_path / "website.log"
    with (
        website.logged(log) as output,
        website.serving(
            [*website.serve_site(ROOT), "--port", "0", "--site-root", str(site)],
            output,
            lambda: website.ready_origin(log, "container_http_ready", "/health"),
            30,
            cwd=ROOT,
        ) as origin,
        browser.new_context() as context,
    ):
        root = f"{origin}/examples/designs/"
        page = open_page(browser, root, context=context)
        expect(page.locator("#rows")).to_have_attribute(
            "src", re.compile("_leaf-release")
        )
        typed = page.frame_locator("#tiles").locator("input")
        typed.fill("typed")
        for words in ("tight", "tighter"):
            (published / "page/rows.html").write_text(f"<!doctype html><p>{words}</p>")
            assert context.request.get(f"{root}api/state").ok
            expect(page.frame_locator("#rows").locator("p")).to_have_text(words)
        expect(typed).to_have_value("typed")
