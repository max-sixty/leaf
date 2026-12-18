"""Thread response geometry through delivery refusal and retry."""

import pytest
from playwright.sync_api import expect
from render_cases_navigation import patch_value
from render_harness import (
    allow_clipboard,
    consume_browser_errors,
    heard_draft,
    hold_routes,
    leaf_page,
    open_page,
    round_trip,
    shown,
    write,
    write_draft_elsewhere,
)

from leaf.log import event_log as events_model
from leaf.records import page_data as page_data_model
from leaf.source.render_probes import rendered
from leaf_dev.browser import devtools

EDITOR_INSPECTION = """(() => {
  const attach = Element.prototype.attachShadow;
  window.replyEditorRoots = new WeakMap();
  Element.prototype.attachShadow = function(options) {
    const root = attach.call(this, options);
    replyEditorRoots.set(this, root);
    return root;
  };
})()"""


def shows_whole(editor):
    """Whether the field is at least as tall as its words."""
    return editor.evaluate(
        "box => box.getBoundingClientRect().height + 0.5 >= box.naturalBlockSize"
    )


def consume_moves_below_the_reply(page):
    """Consume the moves under a reply field that mirrored words resized, once the shift
    watch has judged every frame they painted: the task's Comment control, which stands
    under the thread, and what moved in the frames that moved it. A frame names at most
    five of the nodes it moved beside each, so the frame is what ties a move to the
    control's."""
    page.evaluate("() => window.lfShiftsJudged()")
    moves = consume_browser_errors(
        page, lambda problem: problem.code == "moved-without-input"
    )

    def frame(problem):
        return problem.values["evidence"]["paint_at"]

    frames = {
        frame(problem)
        for problem in moves
        if ".lf-test-comment." in problem.values["node"][0]
    }
    assert frames and all(frame(problem) in frames for problem in moves), shown(moves)


def reply_editing_pose(editor):
    """Read the first visible line and Send without relying on node continuity."""
    return editor.evaluate("""box => {
      const range = document.createRange();
      range.selectNodeContents(replyEditorRoots.get(box).querySelector('.cm-line'));
      const field = box.getBoundingClientRect();
      const send = box.closest('.lf-compose-field')
        .querySelector('.lf-thread-send').getBoundingClientRect();
      return {top: field.top, height: field.height,
        firstLine: range.getBoundingClientRect().top,
        sendTop: send.top, sendBottom: send.bottom};
    }""")


@pytest.mark.parametrize(
    ("place", "edit", "platform"),
    [
        ("seat", "delete", "desktop"),
        ("margin", "delete", "desktop"),
        ("seat", "mirrored", "desktop"),
        ("seat", "resize", "desktop"),
        ("seat", "resize-paste", "desktop"),
        ("seat", "resize-replace", "desktop"),
        # Android's EditContext input reaches the renderer without a DOM beforeinput.
        ("seat", "resize-insert", "android"),
        ("seat", "mirrored-composing", "android"),
    ],
)
def test_native_reply_edits_after_semantic_paint_keep_the_first_line(
    browser, serve, place, edit, platform
):
    """A semantic paint of a tall draft must not retain its height after native edits.

    These surfaces do not repaint on every keystroke as the panel does. News captures
    the same continuity extent, so a panel-only draft fix would leave them broken.
    """
    from render_cases_interaction import SEATED_QUESTION_PAGE
    from render_harness import told

    if place == "seat":
        # Room below the seat lets the page scroll up by an agent reply drawn above
        # the box being written in, which holds the box still (browser/AGENTS.md,
        # "Incoming thread updates move visible content only in the thread the user is
        # in").
        source = SEATED_QUESTION_PAGE.replace(
            "</main>", "<p>" + "Further context. " * 600 + "</p></main>"
        )
        anchor = {"element": "jobs"}
        selector = "#jobs .lf-page-thread"
    else:
        source = leaf_page(
            "Reply editing",
            '<h1 id="h">Review the release</h1><p id="plan">Keep the order visible.</p>',
        )
        anchor = {"element": "plan"}
        selector = ".lf-margin-preview .lf-page-thread"
    url = serve(source)
    parent = events_model.append_event(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Keep the review clear.",
            "anchor": anchor,
        },
    )["id"]
    viewport = (
        {"width": 560, "height": 1100}
        if edit.startswith("resize")
        else {"width": 1920, "height": 900}
    )
    device = (
        {
            "user_agent": (
                "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 "
                "(KHTML, like Gecko) Chrome/153.0.0.0 Mobile Safari/537.36"
            ),
            "is_mobile": True,
            "has_touch": True,
        }
        if platform == "android"
        else {}
    )
    context = browser.new_context(viewport=viewport, reduced_motion="reduce", **device)
    page = open_page(browser, url, context=context, init_script=EDITOR_INSPECTION)
    if place == "margin":
        page.locator('[data-lf-margin-for="plan"] .lf-margin-marker').click()
    owner = page.locator(selector)
    editor = owner.locator("leaf-text")
    rendered(page)
    # A seated card's reply box stands at most the margin card's width, so widening the
    # window sheds only a sixth of the narrow box's lines: the draft is long enough that
    # this is two lines or more in any platform's fonts.
    draft = (
        "A stable native draft that wraps at the narrow width. " * 16
        if edit.startswith("resize")
        else "First line\n\n\n\n"
    )
    write(editor, draft)
    rendered(page)
    news = (
        {
            "kind": "thread_title",
            "author": "agent",
            "thread": parent,
            "title": "Release review",
        }
        if place == "margin" or edit.startswith("resize")
        else {
            "kind": "reply",
            "author": "agent",
            "agent": "Codex",
            "parent": parent,
            "text": "The release is ready.",
        }
    )
    events_model.append_event(serve.page_dir, news)
    told(page)
    rendered(page)
    if edit.startswith("resize"):
        narrow = editor.bounding_box()
        page.set_viewport_size({"width": 1600, "height": 1100})
        rendered(page)
        before = editor.bounding_box()
        assert before["height"] < narrow["height"] - 20, (narrow, before)
        if platform == "android":
            # CodeMirror's EditContext input updates the renderer from a native
            # textupdate, without a DOM beforeinput or an already changed layout.
            editor.evaluate("""box => {
              window.androidReplyEvents = [];
              for (const type of ['beforeinput', 'lf-before-edit', 'input'])
                document.addEventListener(type, event => {
                  if (event.composedPath().includes(box))
                    window.androidReplyEvents.push(type);
                }, {capture: true});
            }""")
        expected = draft + "!"
        if edit == "resize-paste":
            # The browser's Paste command reaches CodeMirror without keydown or
            # beforeinput, as a context-menu paste does. Preserve the OS clipboard.
            allow_clipboard(page.context)
            page.evaluate("""async () => {
              window.previousReplyClipboard = await navigator.clipboard.read();
            }""")
            try:
                page.evaluate("""async () => {
                  await navigator.clipboard.writeText('!');
                  window.replyPasteEvents = [];
                  for (const type of ['keydown', 'beforeinput', 'paste'])
                    document.addEventListener(type,
                      () => window.replyPasteEvents.push(type), {capture: true});
                }""")
                devtools(page).send(
                    "Input.dispatchKeyEvent",
                    {"type": "char", "key": "Unidentified", "commands": ["Paste"]},
                )
                expect(editor).to_have_js_property("value", expected)
                assert page.evaluate("window.replyPasteEvents") == ["paste"]
            finally:
                page.evaluate("""async () => {
                  const previous = window.previousReplyClipboard;
                  if (previous.length) await navigator.clipboard.write(previous);
                  else await navigator.clipboard.writeText('');
                }""")
        elif edit == "resize-insert":
            expected = draft + "\n\n\nMore"
            page.keyboard.insert_text("\n\n\nMore")
        elif edit == "resize-replace":
            expected = "Short replacement"
            editor.evaluate("box => box.select()")
            page.keyboard.insert_text(expected)
        else:
            page.keyboard.type("!")
        rendered(page)
        if platform == "android":
            assert page.evaluate("window.androidReplyEvents") == [
                "lf-before-edit",
                "input",
            ]
        now = editor.bounding_box()
        if edit in ("resize", "resize-paste"):
            assert now["height"] == pytest.approx(before["height"], abs=0.5), (
                before,
                now,
            )
        elif edit == "resize-insert":
            # Moving Send to the new last line can also remove a wrapped row.
            assert now["height"] > before["height"], (before, now)
            assert now["height"] == pytest.approx(
                editor.evaluate("box => box.naturalBlockSize"), abs=0.5
            ), (before, now)
        else:
            assert now["height"] < before["height"] - 50, (before, now)
        assert now["y"] == pytest.approx(before["y"], abs=0.5), (before, now)
        expect(editor).to_have_js_property("value", expected)
        expect(editor).to_be_focused()
        return
    if edit.startswith("mirrored"):
        editor.evaluate("""box => {
          window.mirroredReplyEdits = [];
          for (const type of ['lf-before-edit', 'input'])
            box.addEventListener(type, () => window.mirroredReplyEdits.push(type));
        }""")
        other = open_page(browser, url, context=context)
        if edit == "mirrored-composing":
            page.bring_to_front()
            editor.focus()
            editor.evaluate("box => box.select()")
            devtools(page).send(
                "Input.imeSetComposition",
                {"text": "Composing", "selectionStart": 9, "selectionEnd": 9},
            )
            expect(editor).to_have_js_property("value", "Composing")
            rendered(page)
            page.evaluate("window.mirroredReplyEdits = []")
        else:
            other.bring_to_front()
        resting = reply_editing_pose(editor)
        if edit == "mirrored-composing":
            expect(editor).to_be_focused()
            # Two tabs writing one draft keep the first write, so the other tab
            # writes over the composing words only once it has heard them.
            heard_draft(other, "reply:" + parent, "Composing")
        # The other tab's words reach this one through the page's server.
        write_draft_elsewhere(other, "reply:" + parent, "First line")
        expect(editor).to_have_js_property("value", "First line")
        if edit == "mirrored-composing":
            expect(editor).to_be_focused()
        page.bring_to_front()
        editor.focus()
        rendered(page)
        assert page.evaluate("window.mirroredReplyEdits") == []
        # Mirrored words size the field from its top as typing would, and the seat's
        # comment box below it moves with its foot, in whichever tab the words arrive
        # (browser/AGENTS.md, "The page holds still under the user's aim").
        mirrored = reply_editing_pose(editor)
        for coordinate in ("top", "firstLine"):
            assert mirrored[coordinate] == pytest.approx(
                resting[coordinate], abs=0.5
            ), (
                resting,
                mirrored,
            )
        assert shows_whole(editor), mirrored
        if edit == "mirrored":
            assert mirrored["height"] < resting["height"] - 50, (resting, mirrored)
        consume_moves_below_the_reply(other if edit == "mirrored-composing" else page)
        before = editor.bounding_box()
        if platform == "android":
            page.keyboard.insert_text("!")
        else:
            page.keyboard.type("!")
        rendered(page)
        now = editor.bounding_box()
        assert now["y"] == pytest.approx(before["y"], abs=0.5), (before, now)
        expect(editor).to_have_js_property("value", "First line!")
        expect(editor).to_be_focused()
        page.keyboard.press("ControlOrMeta+z")
        expect(editor).to_have_js_property("value", "First line")
        page.keyboard.press("ControlOrMeta+z")
        expect(editor).to_have_js_property("value", "First line")
        if edit == "mirrored":
            # The other tab, still holding the tall draft, mirrors these words in turn.
            # Its moves are judged once they have painted, so the judgement waits for
            # the words to reach it.
            expect(other.locator(selector).locator("leaf-text")).to_have_js_property(
                "value", "First line"
            )
            consume_moves_below_the_reply(other)
        return

    # A seat holds the reply's first line, and so does a margin card beside its
    # passage while the user types in it: the lines taken away shorten the box from
    # its foot.
    before = editor.bounding_box()
    for _ in range(4):
        page.keyboard.press("Backspace")
        rendered(page)
        now = editor.bounding_box()
        assert now["y"] == pytest.approx(before["y"], abs=0.5), (before, now)
    assert now["height"] < before["height"] - 50, (before, now)
    expect(editor).to_have_js_property("value", "First line")
    expect(editor).to_be_focused()


def test_a_draft_typed_in_another_tab_shows_whole(browser, serve):
    """Words typed in another tab grow this tab's reply field as typing here would,
    from its top, rather than standing clipped in the box of the last edit here."""
    from render_cases_interaction import SEATED_QUESTION_PAGE
    from render_harness import stored_draft_text, told

    url = serve(SEATED_QUESTION_PAGE)
    parent = events_model.append_event(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Keep the review clear.",
            "anchor": {"element": "jobs"},
        },
    )["id"]
    context = browser.new_context(
        viewport={"width": 560, "height": 1100}, reduced_motion="reduce"
    )
    page = open_page(browser, url, context=context, init_script=EDITOR_INSPECTION)
    selector = "#jobs .lf-page-thread leaf-text"
    editor = page.locator(selector)
    write(editor, "First line\n\n\n\n")
    events_model.append_event(
        serve.page_dir,
        {
            "kind": "thread_title",
            "author": "agent",
            "thread": parent,
            "title": "Release review",
        },
    )
    told(page)
    rendered(page)
    resting = reply_editing_pose(editor)
    other = open_page(browser, url, context=context)
    replacement = "\n".join(
        [
            "First line",
            "Second line",
            "Third line",
            "Fourth line",
            "Fifth line",
            "Sixth line",
            "Seventh line",
            "Wrap this passage naturally at the editor's inline measure. " * 5,
        ]
    )
    # The user goes on writing in the other tab, whose words this one mirrors.
    other_editor = other.locator(selector)
    other_editor.focus()
    other.keyboard.press("ControlOrMeta+a")
    other.keyboard.insert_text(replacement)
    expect(other_editor).to_have_js_property("value", replacement)
    expect(editor).to_have_js_property("value", replacement)
    rendered(page)
    mirrored = reply_editing_pose(editor)
    for coordinate in ("top", "firstLine"):
        assert mirrored[coordinate] == pytest.approx(resting[coordinate], abs=0.5), (
            resting,
            mirrored,
        )
    assert mirrored["height"] > resting["height"] + 50, (resting, mirrored)
    assert shows_whole(editor), mirrored
    assert stored_draft_text(page, "reply:" + parent) == replacement
    consume_moves_below_the_reply(page)


# A native thread body, a scroll boundary inside the page, the floating card and the
# panel: the seat shares the outlet's native body, and the boundary with room to spare
# the one at its end.
@pytest.mark.parametrize("place", ["outlet", "nested-end", "margin", "panel"])
def test_refused_reply_retains_its_live_foot(browser, serve, place):
    """Removing a provisional turn preserves the live action and following passage.

    Native and panel thread bodies and both scroll boundaries exercise the same rule.
    The refused draft is retryable, and only its eventual acceptance reaches the log.
    """
    from browser.threads import open_panel_thread
    from render_harness import (
        holding,
        http_error_console,
        panel_field,
        scroll_settled,
        stored_draft_text,
    )

    tail = '<p id="continuity-tail">Review the next step here.</p>'
    if place in ("margin", "panel"):
        authored = leaf_page(
            "Response continuity",
            '<h1 id="h">Shipping order</h1><p id="plan">Keep the release order visible.</p>'
            + tail,
        )
        anchor = {"element": "plan"}
        # The panel's thread view stands its reply in the field, inside the panel's
        # card with the reply's Send.
        selector = (
            ".lf-margin-preview .lf-page-thread" if place == "margin" else ".lf-fp-card"
        )
    else:
        contents = (
            '<h1 id="h">Shipping order</h1><lf-diff id="patch" source="change"></lf-diff>'
            + tail
        )
        if place == "nested-end":
            contents = (
                '<lf-pane id="continuity" label="Continuity">'
                '<div id="continuity-scroll" style="height:550px;overflow:auto"><div style="height:250px"></div>'
                + contents
                + "</div></lf-pane>"
            )
        authored = leaf_page("Response continuity", contents)
        anchor = {"element": "patch", "datum": '["app.py","new",1]', "source": "change"}
        selector = "lf-diff .lf-page-thread"
    url = serve(authored)
    if place not in ("margin", "panel"):
        page_data_model.cmd_data_set(
            serve.page_dir,
            "change",
            'diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -1 +1 @@\n-return "old"\n+return "new"\n',
        )
        anchor["value"] = patch_value(serve.page_dir, "change")
    parent = events_model.append_event(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Keep the shipping order visible.",
            "anchor": anchor,
        },
    )["id"]
    context = browser.new_context(
        viewport={"width": 1600, "height": 900}, reduced_motion="reduce"
    )
    page = open_page(browser, url, context=context)
    if place == "margin":
        page.locator(".lf-margin-marker").first.click()
    elif place == "panel":
        open_panel_thread(page, parent)
    owner = page.locator(selector)
    draft = panel_field(page) if place == "panel" else owner.locator("leaf-text")
    expect(draft).to_be_visible()
    with hold_routes(
        page,
        "**/api/event",
        when=lambda route: route.request.post_data_json["kind"] == "reply",
    ) as held:
        words = "  Preserve this newer thought.\nIts spaces matter.  "
        write(draft, words)
        page.keyboard.press("Enter")
        holding(page, held, 1, "the reply that will be refused")
        rendered(page)
        if place == "nested-end":
            page.locator("#continuity-scroll").evaluate(
                "node => {node.scrollTop = node.scrollHeight}"
            )
            scroll_settled(page, "#continuity-scroll")
        attempt = held[0].request.post_data_json["attempt"]
        assert held[0].request.post_data_json["parent"] == parent

        def pose():
            return owner.evaluate("""node => {
              const rect = subject => {
                const {left, top, bottom} = subject.getBoundingClientRect();
                return {left, top, bottom, centerY: (top + bottom) / 2};
              };
              // An empty diff reply rests as the Reply field, without a visible button, and
              // so does the panel's once its send has landed the user on the thread's view.
              const press = [...node.querySelectorAll('.lf-compose-submit, .lf-compose-dictate')]
                .find(button => button.checkVisibility());
              const action = press ?? node.querySelector('leaf-text');
              const pose = {action: {...rect(action), press: Boolean(press)},
                tail: rect(document.querySelector('#continuity-tail'))};
              const close = document.querySelector('.lf-margin-preview-close');
              if (close?.checkVisibility()) pose.close = rect(close);
              const popup = node.closest('.lf-margin-preview');
              if (popup) {
                const bounds = popup.getBoundingClientRect();
                const fits = rect => rect.left >= bounds.left && rect.right <= bounds.right
                  && rect.top >= bounds.top && rect.bottom <= bounds.bottom;
                const field = node.querySelector('leaf-text').getBoundingClientRect();
                if (!fits(field) || !fits(action.getBoundingClientRect()))
                  throw new Error('the floating reply exceeds its allocated card');
              }
              return pose;
            }""")

        pending = pose()
        assert 0 < pending["action"]["top"] < pending["action"]["bottom"] < 900
        # The refusal arrives as news, past the browser's window for the user's last
        # input, so the shift watch reads whatever it moves as moved without input.
        page.wait_for_timeout(600)
        held.pop().fulfill(
            status=400,
            json={
                "ok": False,
                "attempt": attempt,
                "error": "refused before append",
                "final": True,
            },
        )
        round_trip(page)
        rendered(page)
        if place == "panel":
            # The panel's view gives the refused turn's room back, and its field grows to
            # show the words handed back whole, as typing grows it: the view's head and the
            # row over the field move, and nothing outside the panel does (browser/AGENTS.md,
            # "The page holds still under the user's aim"). Each move is read by where the
            # watch found the box after it, since only Chromium names the boxes beside one.
            panel = page.locator(".lf-floating-panel").bounding_box()
            assert panel

            def carried_in_panel(problem):
                if problem.code != "moved-without-input":
                    return False
                box = problem.values["evidence"]["comparisons"][-1]["after"]["rect"]
                return (
                    panel["x"] - 0.5 <= box["left"]
                    and box["right"] <= panel["x"] + panel["width"] + 0.5
                    and panel["y"] - 0.5 <= box["top"]
                    and box["bottom"] <= panel["y"] + panel["height"] + 0.5
                )

            consume_browser_errors(page, http_error_console(400), carried_in_panel)
            assert draft.evaluate(
                "node => node.scrollHeight <= node.clientHeight + 0.5"
            )
            restored = pose()
            for node in pending:
                if node == "action" and not pending[node]["press"]:
                    # The send landed the user on the view, so nothing stood in the
                    # reply's corner, and the words handed back bring no Send until the
                    # user is back in the reply.
                    continue
                # Dictate and Send share an aim, but Send is shorter under a mouse.
                edges = ("left", "centerY") if node == "action" else pending[node]
                for edge in edges:
                    assert abs(restored[node][edge] - pending[node][edge]) < 0.5, (
                        pending,
                        restored,
                    )
        else:
            # A card gives the refused turn's room back too, and its field grows to show
            # the words whole: the reply box, and the page after it, move. A margin card
            # holds its top through a send (`keptLine`, margin-card.js), so its reply
            # box rises into that room while its head row stands still; the watch names
            # the reply's field, beside its compose field, as what rose. A box scrolled to
            # its end gives the room back with nothing moving in it.
            def carried_by_card(problem):
                return problem.code == "moved-without-input" and any(
                    path
                    and path[-1].startswith(
                        (
                            "div.lf-thread-reply",
                            "div.lf-compose-field",
                            "lf-diff#patch",
                            "p#continuity-tail",
                        )
                    )
                    for path in [problem.values["node"], *problem.values["beside"]]
                )

            moves = () if place == "nested-end" else (carried_by_card,)
            consume_browser_errors(page, http_error_console(400), *moves)
            assert shows_whole(draft)
            restored = pose()
            if "close" in pending:
                assert abs(restored["close"]["top"] - pending["close"]["top"]) < 0.5, (
                    pending,
                    restored,
                )
        assert draft.evaluate("node => node.value") == words
        assert stored_draft_text(page, f"reply:{parent}") == words
        assert not [
            event
            for event in events_model.read_events(serve.page_dir)
            if event["kind"] == "reply"
        ]
        # The refusal covers the words it gave back in their box, wherever it stands. The
        # first Enter there only uncovers them, so nothing is sent unseen; the next sends.
        cover = draft.locator("xpath=following-sibling::p[@class='lf-compose-error']")
        expect(cover).to_contain_text("refused before append")
        draft.focus()
        expect(draft).to_be_focused()
        page.keyboard.press("Enter")
        expect(cover).to_be_hidden()
        page.keyboard.press("Enter")
        holding(page, held, 1, "the refused reply's retry")
        assert held[0].request.post_data_json["attempt"] == attempt
        held.pop().continue_()
        round_trip(page)
        rendered(page)
        replies = [
            event
            for event in events_model.read_events(serve.page_dir)
            if event["kind"] == "reply"
        ]
        assert len(replies) == 1
        assert (replies[0]["parent"], replies[0]["text"], replies[0]["attempt"]) == (
            parent,
            words,
            attempt,
        )
        assert draft.evaluate("node => node.value") == ""
        pose()
