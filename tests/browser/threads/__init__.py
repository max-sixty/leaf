"""Comment threads on a rendered page and in the floating panel's Threads and thread
views, with the helpers and page constants their modules share."""

import base64
import json

from click.testing import CliRunner
from in_page import thread_reading
from interact_support import WIDGET_FIXTURES, append_carried_log_record, record_claim
from playwright.sync_api import TimeoutError as PlaywrightTimeout
from playwright.sync_api import expect
from render_cases_interaction import (
    PANEL_PAGE,
    SEATED_QUESTION_LAYER,
    SEATED_QUESTION_WIDGETS,
    open_seat_box,
    panel_comment,
)
from render_cases_navigation import line_key
from render_harness import (
    PASTE_PNG,
    allow_clipboard,
    go_to_versions,
    leaf_page,
    open_page,
    open_threads,
    page_comment,
    panel_field,
    panel_menu,
    panel_settled,
    panel_view,
    press_visible,
    scroll_settled,
    show_resolved,
    write,
)

from leaf.base import leases as leases_model
from leaf.commands import cli as cli_model
from leaf.records import page_data as page_data_model
from leaf.records import transaction as transaction_model
from leaf.records.event_contracts import hand_over
from leaf.source.render_probes import rendered
from leaf_dev.browser import (
    PANEL_THREAD,
    mouse_press,
)
from leaf_dev.in_page import threads_in_panel

# The open thread's reply, the editor standing in the panel's field, and the thread's
# held news, which the panel stands among its view's controls.
PANEL_REPLY = '.lf-fp-field leaf-text[name="reply"]'
PANEL_NEWS = ".lf-fp-head .lf-thread-news"

# macOS draws a thread's scrollbar as an overlay, which takes no room; a styled one
# takes room on every host, as Linux and Windows, or macOS with a mouse, draw it.
# Chromium styles a bar with `::-webkit-scrollbar` only once the standard properties
# are unset. The sheet unsets them a type selector's weight above Leaf's thin bar, so a
# rule Leaf states on the scroller's own state, such as hiding its bar, still wins.
THREAD_BARS_TAKE_ROOM = """(() => {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    .lf-margin-thread .lf-thread-transcript:not(a),
    .lf-fp-view:not(a) {
      scrollbar-width: auto;
      scrollbar-color: auto;
    }
    .lf-margin-thread .lf-thread-transcript::-webkit-scrollbar,
    .lf-fp-view::-webkit-scrollbar { width: 11px; }`);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
})()"""


def seated_reply(thread):
    """The reply row of `thread`, a selector for a thread's node (`:scope` from a
    locator on it), where the thread draws the row in its own view
    (records/thread/thread-view.js)."""
    return f"{thread} > .lf-thread-view > .lf-thread-reply-box > .lf-thread-reply"


def thread_row(page, key):
    """The thread `key`'s row in the panel's Threads view, opening Threads where it is
    not the view standing open, and unfolding Resolved for a resolved thread folded
    there; a row the standing list holds in its place is drawn already. Its
    `.lf-row-end` says the thread's state. `key` may be the thread's id: a thread this
    tab started is keyed by the attempt that sent it (state/thread/model.js, `threadKey`)."""
    held = thread_reading.thread_row(page, key)
    key, resolved = (held["key"], held["resolved"]) if held else (key, False)
    open_threads(page)
    row = page.locator(f'{panel_view("threads")} .lf-fp-thread[data-lf-key="{key}"]')
    if resolved and not row.count():
        show_resolved(page)
    return row


def open_panel_thread(page, thread_id, *, touch=False):
    """Open the thread `thread_id` in the panel the way a reader finds it, and return its
    view, standing open: Threads, then its row, among the open threads or under
    Resolved. A thread about a passage opens there for a reader who chose the panel
    for threads (`threads_in_panel.choose`), so the tab makes that choice for one; a
    thread about the whole page opens there by itself. A thread already open there is left
    as it stands. A row is keyed by the thread's key, which for a thread this tab
    started is the attempt that sent it (state/thread/model.js, `threadKey`), so the page's
    own reading finds it. Each press is a mouse's, or a finger's with `touch`; a mouse
    stays where it pressed the row, resting on whatever the thread's view draws there."""
    view = page.locator(f'{PANEL_THREAD}[data-lf-thread="{thread_id}"]')
    if view.count():
        return view
    # A thread the server's reading brings can arrive after the send's answer: the page
    # adopts that reading in a task after the frame the gesture owed (`applyState`), so
    # the trip being over doesn't mean the page holds it yet.
    try:
        row = thread_reading.thread_row.wait(page, thread_id).json_value()
    except PlaywrightTimeout:
        raise AssertionError(f"the page holds no thread {thread_id}") from None
    key, resolved = row["key"], row["resolved"]
    if row["anchored"]:
        threads_in_panel.choose(page)
    press = (lambda control: control.tap()) if touch else mouse_press
    open_threads(page, press)
    row = page.locator(f'.lf-fp-thread[data-lf-key="{key}"]')
    if resolved and not row.count():
        show_resolved(page, press)
    press(row)
    expect(view).to_be_visible()
    panel_settled(page, view="thread")
    # The row travels to the thread's passage, as every route to a thread does.
    scroll_settled(page)
    return view


# Named from the command's own answer: a page open on this directory appends a
# bookkeeping `read` of its own, so the log's tail is not reliably this summary.
def summarize_thread(page_dir, first, last, text, *, label=None):
    """Admit one agent summary through the public command door."""
    result = CliRunner().invoke(
        cli_model.cli,
        [
            "thread",
            "summarize",
            str(page_dir),
            "--from",
            first,
            "--through",
            last,
            "--text",
            text,
            *(["--label", label] if label is not None else []),
        ],
    )
    assert result.exit_code == 0, result.output
    return json.loads(result.output)


def append_user_reply(page_dir, parent, text):
    return append_carried_log_record(
        page_dir,
        {
            "kind": "reply",
            "author": "user",
            "parent": parent,
            "revision": 1,
            "text": text,
        },
    )


def append_agent_reply(page_dir, parent, text, markup=None):
    """An agent's reply; `markup` is HTML written after its words, as `leaf thread reply` reads it."""
    event = {
        "kind": "reply",
        "author": "agent",
        "agent": "Codex",
        "session": "pytest-summary",
        "parent": parent,
        "revision": 1,
        "text": text if markup is None else f"{text}\n\n{markup}",
    }
    return append_carried_log_record(page_dir, event)


def claim_for_codex(page_dir, request):
    """Claim the page for a Codex task listening on it, as App Server's adapter does."""
    claim = record_claim(page_dir, id="codex-thread", harness="codex", agent="Codex")
    lease_path = leases_model.waiter_lease_path(page_dir, claim["id"])
    assert lease_path is not None
    lease = leases_model.take_wait_lease(lease_path)
    assert lease
    request.addfinalizer(lease.close)
    with transaction_model.PageTransaction(page_dir) as transaction:
        hand_over(transaction)


# The paste key hands `target` the pictures once the watches have heard the key, as the
# browser's paste comes after its listeners, so the upload and the thumbnail that lands
# in the box are that key's rendering, as they are a user's.
PASTE_PNG_ON_KEY = f"""([target, payload]) => document.addEventListener('keydown',
  function paste(event) {{
    if (event.key !== 'v') return;
    document.removeEventListener('keydown', paste, true);
    event.preventDefault();
    ({PASTE_PNG})(target, payload);
  }}, true)"""


def press_paste(field, pixels, *, count=1):
    """Paste `count` copies of the PNG `pixels` into `field` with the paste key, waiting
    for nothing."""
    field.page.evaluate(
        PASTE_PNG_ON_KEY,
        [
            field.element_handle(),
            {"encoded": base64.b64encode(pixels).decode(), "count": count},
        ],
    )
    field.page.keyboard.press("ControlOrMeta+v")


def paste_image(field, pixels, *, count=1):
    """Paste page media with the paste key and wait for the input to finish admitting
    every upload."""
    with field.page.expect_response(
        lambda response: response.url.endswith("/api/media")
    ):
        press_paste(field, pixels, count=count)
    expect(field).not_to_have_attribute("aria-busy", "true")


def paste_from_clipboard(page, pixels):
    """Paste the PNG `pixels` as the user does, from the clipboard with the keyboard."""
    allow_clipboard(page.context)
    page.evaluate(
        """async encoded => {
      const bytes = Uint8Array.from(atob(encoded), char => char.charCodeAt(0));
      await navigator.clipboard.write([
        new ClipboardItem({"image/png": new Blob([bytes], {type: "image/png"})}),
      ]);
    }""",
        base64.b64encode(pixels).decode(),
    )
    page.keyboard.press("ControlOrMeta+v")


def dispatch_paste(field, pixels, *, count=1):
    """Paste `count` copies of the PNG `pixels` into `field`, waiting for nothing."""
    field.evaluate(
        PASTE_PNG, {"encoded": base64.b64encode(pixels).decode(), "count": count}
    )


def long_diff_thread(serve, lead=""):
    """Serve a diff long enough for its file header to stick, after `lead`, with a
    user's thread on its first line, and return the page's URL and the thread's id."""
    lines = "".join(f" line {number}\n" for number in range(2, 80))
    url = serve(
        leaf_page(
            "a long diff thread",
            f'<h1 id="title">Review</h1>{lead}<lf-diff id="patch" source="review-patch">'
            "</lf-diff><p>Reading the paragraph after the diff.</p>",
        )
    )
    page_data_model.cmd_data_set(
        serve.page_dir,
        "review-patch",
        "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n@@ -1,79 +1,79 @@\n"
        f'-return "old"\n+return "new"\n{lines}',
    )
    root = append_carried_log_record(
        serve.page_dir,
        {
            "kind": "comment",
            "author": "user",
            "revision": 1,
            "text": "Keep this check beside the changed line.",
            "anchor": {
                "element": "patch",
                "datum": line_key("app.py", "new", 'return "new"'),
                "source": "review-patch",
            },
        },
    )["id"]
    return url, root


# A widget that renders its own tag as one word into its declared shadow tree.
SHADOW_WORD_MODULE = (WIDGET_FIXTURES / "shadow-word.js").read_text()


def _shadow_tree_widget(tag):
    """A declaration and module for a widget that renders one word, its tag, into a
    declared shadow tree."""
    declaration = {
        "description": "A project-supplied tree.",
        "attributes": {
            "properties": {},
            "required": ["id"],
        },
        "content": "empty",
        "shadow": True,
        "example": f'<{tag} id="example"></{tag}>',
    }
    return declaration, SHADOW_WORD_MODULE


PAGE_CHANGE = (
    '<lf-suggestion id="tv-doc-sug">'
    '<lf-old><p id="tv-doc-old">Sessions live five minutes.</p></lf-old>'
    "<lf-new><p>Sessions live ninety seconds.</p></lf-new>"
    "</lf-suggestion>"
)


CHANGE_HEAD = "<h1 id='dc-h'>Session store</h1>"


CHANGE_PAGE = leaf_page("doc-change", CHANGE_HEAD + PAGE_CHANGE)


# A reply's widget starts a line of its own, so Markdown keeps it one block.
REPLY_CHANGE = PAGE_CHANGE.replace("tv-doc-", "tv-msg-").replace(
    "<lf-old>", "\n<lf-old>", 1
)


def seed_reply(d, markup, anchor_id, chatter=0, after=0):
    """A thread whose reply holds the HTML `markup`, with a thread anchored on it.

    `chatter` is what makes the panel a scroller of its own: a travel that lands by
    accident when the whole list already fits proves nothing about which box moved.
    `after` is what makes the middle of that list reachable — a widget in the last
    message can only be brought to the end of the scroll range, which `scrollIntoView`
    reaches on its own, so a centring assertion over one asserts nothing.
    """
    for n in range(chatter):
        append_carried_log_record(
            d,
            {
                "kind": "comment",
                "id": f"tv-pad{n}",
                "author": "user",
                "revision": 1,
                "text": f"Aside {n}. " + "Long enough to wrap in the panel. " * 4,
            },
        )
    append_carried_log_record(
        d,
        {
            "kind": "comment",
            "id": "tv-decisioned",
            "author": "user",
            "revision": 1,
            "text": "Which store?",
        },
    )
    append_carried_log_record(
        d,
        {
            "kind": "reply",
            "author": "agent",
            "parent": "tv-decisioned",
            "revision": 1,
            "text": "Depends what you want to keep:\n\n" + markup,
        },
    )
    append_carried_log_record(
        d,
        {
            "kind": "comment",
            "id": "tv-on-it",
            "author": "user",
            "revision": 1,
            "text": "Redis, and say why in the patch.",
            "anchor": {"element": anchor_id},
        },
    )
    for n in range(after):
        append_carried_log_record(
            d,
            {
                "kind": "comment",
                "id": f"tv-later{n}",
                "author": "user",
                "revision": 1,
                "text": f"Later {n}. " + "Long enough to wrap in the panel. " * 4,
            },
        )


LANDING_WORDS = (
    "This message has enough words in it to wrap over several lines in the panel, "
    "so that a thread of a dozen of them is taller than the list's scrollport. "
)


def seed_panel_threads(page_dir, threads, long_index=None, messages=12):
    """`threads` panel threads of two turns each, the one at `long_index` with
    `messages` turns, so it stands taller than the list's scrollport."""
    roots = []
    for i in range(threads):
        root = panel_comment(page_dir, f"Thread {i} opening. " + LANDING_WORDS)
        roots.append(root)
        for turn in range(1, messages if i == long_index else 2):
            agent = turn % 2 == 1
            append_carried_log_record(
                page_dir,
                {
                    "kind": "reply",
                    "author": "agent" if agent else "user",
                    **({"agent": "Codex"} if agent else {}),
                    "parent": root,
                    "text": f"Turn {turn} of thread {i}. " + LANDING_WORDS,
                },
            )
    return roots


def reply_by_keyboard(page, root):
    """Open the thread in the panel, stand on its view and press `c` into its reply,
    the panel's field; return the view."""
    view = open_panel_thread(page, root)
    view.focus()
    rendered(page)
    page.keyboard.press("c")
    reply = panel_field(page)
    expect(reply).to_be_focused()
    expect(reply).to_have_attribute("name", "reply")
    rendered(page)
    return view


# Where a node stands against the open panel view's landing band: its scrollport less
# the scroll padding the focus ring takes.
IN_LANDING_BAND = """node => {
  const list = document.querySelector('.lf-fp-view');
  const shown = list.getBoundingClientRect();
  const style = getComputedStyle(list);
  const band = [shown.top + (parseFloat(style.scrollPaddingTop) || 0),
                shown.bottom - (parseFloat(style.scrollPaddingBottom) || 0)];
  const box = node.getBoundingClientRect();
  return {inside: box.top >= band[0] - 1 && box.bottom <= band[1] + 1,
          box: [Math.round(box.top), Math.round(box.bottom)],
          band: band.map(Math.round)};
}"""


SEAT_FILLER = "".join(
    f"<p>Filler paragraph {n}, long enough to occupy a line of reading.</p>"
    for n in range(40)
)


SEAT_WORDS = (
    "This is a longer message that wraps onto a second line at a normal reading "
    "width, so a thread of a dozen of them is taller than a short window."
)


SEAT_DIFF = (
    "diff --git a/app.py b/app.py\n--- a/app.py\n+++ b/app.py\n"
    '@@ -1 +1 @@\n-return "old"\n+return "new"\n'
)
# The same file once a fix rewrites its new line, which takes that line's thread off it.
SEAT_DIFF_REWRITTEN = SEAT_DIFF.replace('"new"', '"newer"')


THIRTY_LINES = "\n".join(f"Pasted line {n}" for n in range(30))


def bounded_seat_page(steps, bound):
    """A talk seat at the foot of a command that bounds its own height with
    `data-bound`, after `steps` plain tasks, between screens of filler. Its
    stated height leaves ample overflow even when typography changes."""
    tasks = "".join(
        f'<lf-test-task id="step-{n}" status="planned"><strong>Step {n}</strong> '
        f"{SEAT_WORDS}</lf-test-task>"
        for n in range(steps)
    )
    return leaf_page(
        "bounded seat",
        f'<h1 id="h">Three jobs</h1>{SEAT_FILLER}<lf-test-plan id="hub" '
        f'label="Before the frost" data-bound="{bound}">{tasks}<lf-test-task id="jobs" '
        'status="active" talk><strong>Which jobs are worth starting?</strong> The '
        f"mounts came down in January.</lf-test-task></lf-test-plan>{SEAT_FILLER}",
        head="<style>#hub { --lf-bound: 18rem; }</style>",
    )


def seated_page(serve, kind):
    """A page whose seat sits past a screen of filler with more below it, and the
    selector of the widget holding it: `task`'s comment box offers Send & pause,
    `verdict`'s only Send. `bounded` is a task in a command that bounds its height and
    scrolls, `bounded-short` one in a block whose bound its contents do not yet fill."""
    if kind == "bounded":
        return serve(bounded_seat_page(6, "end")), "#jobs"
    if kind == "bounded-short":
        return serve(
            leaf_page(
                "bounded seat",
                f'<h1 id="h">Three jobs</h1>{SEAT_FILLER}<lf-test-plan id="hub" '
                'label="Before the frost"><lf-test-task id="jobs" status="active" talk '
                'data-bound="start"><strong>Which jobs are worth starting?</strong>'
                f"</lf-test-task></lf-test-plan>{SEAT_FILLER}",
            )
        ), "#jobs"
    if kind == "task":
        return serve(
            leaf_page(
                "seat",
                f'<h1 id="h">Three jobs</h1>{SEAT_FILLER}<lf-test-plan id="hub" '
                'label="Before the frost"><lf-test-task id="jobs" status="active" talk>'
                "<strong>Which jobs are worth starting?</strong> The mounts came "
                f"down in January.</lf-test-task></lf-test-plan>{SEAT_FILLER}",
            )
        ), "#jobs"
    return serve(
        leaf_page(
            "seat",
            f"<h1>Review the plan</h1>{SEAT_FILLER}"
            '<lf-group id="proposal-q" label="Should these jobs share a visit?">'
            '<lf-verdict id="proposal" asks>Should these jobs share a visit?</lf-verdict>'
            f"</lf-group>{SEAT_FILLER}",
        ),
        layer_registry=SEATED_QUESTION_LAYER,
        layer_widgets=SEATED_QUESTION_WIDGETS,
    ), "#proposal"


def paste(page, text):
    """Paste `text` into the focused box through the clipboard, as a user's paste
    arrives: one edit, which CodeMirror scrolls its caret into view for."""
    allow_clipboard(page.context)
    page.evaluate("text => navigator.clipboard.writeText(text)", text)
    page.keyboard.press("ControlOrMeta+v")


def to_window_foot(page, locator, gap):
    """Scroll the page so `locator`'s foot stands `gap` px above the window's."""
    page.evaluate(
        """([node, gap]) => document.scrollingElement.scrollBy({
          top: node.getBoundingClientRect().bottom - (innerHeight - gap),
          behavior: 'instant'})""",
        [locator.element_handle(), gap],
    )
    scroll_settled(page)


def clear_of_the_panel(page, locator):
    """Whether the node is wholly in the window and clear of the floating panel, which
    stands over the window's foot across the columns it spans."""
    rendered(page)
    return page.evaluate(
        """([node, card]) => {
          const box = node.getBoundingClientRect();
          const b = card.getBoundingClientRect();
          const covers = b.height > 0 && b.left < box.right && box.left < b.right;
          const foot = covers ? b.top : innerHeight;
          return box.height > 0 && box.top >= 0 && box.bottom <= foot + 0.5;
        }""",
        [locator.element_handle(), page.locator(".lf-fp-card").element_handle()],
    )


def pressed_send_surface(browser, serve, surface):
    """A page with words typed into `surface`'s box, and that box, the control that
    submits it, the thread the send leaves the user on, and the reply box a follow-up
    is written in."""
    if surface in {"pause", "handoff"}:
        url, host = seated_page(serve, "task" if surface == "pause" else "verdict")
        page = open_page(browser, url)
        page.locator(f"{host} .lf-test-comment").scroll_into_view_if_needed()
        seat, box = open_seat_box(page, host)
        send = (
            seat.get_by_role("button", name="Send & pause", exact=True)
            if surface == "pause"
            else seat.locator(".lf-compose-submit")
        )
        # The box gives way to the thread it starts, and leaves the user on it.
        after = seat.locator(":scope > .lf-page-thread")
        reply = after.locator(f"{seated_reply(':scope')} leaf-text")
    elif surface == "diff-reply":
        url, root = long_diff_thread(serve)
        page = open_page(browser, url)
        thread = page.locator(f'lf-diff .lf-page-thread[data-lf-thread="{root}"]')
        box = thread.locator(".lf-thread-reply leaf-text")
        box.click()
        send = thread.locator(".lf-thread-reply .lf-compose-submit")
        after, reply = thread, box
    elif surface == "anchored-comment-box-widget":
        url = serve(
            leaf_page(
                "diff",
                '<h1 id="title">Review</h1><lf-diff id="patch" '
                'source="review-patch"></lf-diff>',
            )
        )
        page_data_model.cmd_data_set(serve.page_dir, "review-patch", SEAT_DIFF)
        page = open_page(browser, url)
        line = page.locator(
            "lf-diff [data-line-type=\"change-addition\"][data-lf-datum-label='app.py · new line 1']"
        )
        line.hover()
        page.get_by_role(
            "button", name="Comment on app.py · new line 1", exact=True
        ).click()
        box = page.locator(".lf-response-control")
        send = page.locator(".lf-anchored-comment-box-draft .lf-compose-submit")
        after = page.locator("lf-diff .lf-page-thread")
        reply = after.locator(".lf-thread-reply leaf-text")
    else:
        url = serve(PANEL_PAGE)
        root = panel_comment(
            serve.page_dir,
            "Where should this explanation go?",
            {"element": "how-store"},
        )
        page = open_page(browser, url)
        field = page.locator(".lf-fp-field")
        if surface == "general":
            box = page_comment(page)
            holder = field
        elif surface == "card":
            page.locator('[data-lf-margin-for="how-store"] .lf-margin-marker').click()
            holder = page.locator(".lf-margin-preview")
            box = holder.locator(".lf-thread-reply leaf-text")
        elif surface in {"anchored-comment-box", "anchored-comment-box-panel"}:
            if surface == "anchored-comment-box-panel":
                open_threads(page)
            page.locator("#how-cap").click(click_count=3)
            page.locator(".lf-response-control").click()
            holder = page.locator(".lf-anchored-comment-box-draft")
            box = holder.locator("leaf-text")
        else:
            open_panel_thread(page, root)
            holder = field
            box = field.locator('leaf-text[name="reply"]')
            box.click()
        send = holder.locator(".lf-compose-submit")
        # A send lands on the thread the conversation goes on in: a card's reply on its
        # card, the panel's, and a page comment opening its thread there, on the panel's
        # view of the thread, whose reply the field then holds.
        reply_box = field.locator('leaf-text[name="reply"]')
        card = page.locator(".lf-margin-preview .lf-page-thread")
        after = {
            "card": card,
            "anchored-comment-box": card,
            "anchored-comment-box-panel": card,
            "panel": page.locator(PANEL_THREAD),
            "general": page.locator(PANEL_THREAD),
        }[surface]
        reply = (
            page.locator(".lf-margin-preview .lf-thread-reply leaf-text")
            if surface.startswith("anchored-comment-box")
            else box
            if surface == "card"
            else reply_box
        )
    write(box, "Sent from the box.")
    rendered(page)
    return page, box, send, after, reply


CAPTURE_PAGE = leaf_page(
    "Capture a page region",
    """<h1>Capture a page region</h1>
<section id="capture-target" aria-label="Area to inspect">
  <lf-capture-art id="capture-art"></lf-capture-art>
  <p id="capture-copy">The green area and blue diagram belong to this passage.</p>
</section>""",
    head="""<style>
      #capture-target { margin-top:700px; margin-bottom:700px; position:relative;
        width:min(600px,100%); height:300px; background:rgb(10,150,30); }
      #capture-art { display:block; position:absolute; left:20px; top:30px;
        width:160px; height:100px; }
      #capture-copy { position:absolute; left:20px; right:20px; top:190px; }
    </style>""",
)


def capture_page(browser, serve, *, touch=False):
    """A scrolled passage with real SVG paint inside a declared shadow widget."""
    declaration, _ = _shadow_tree_widget("lf-capture-art")
    module = (WIDGET_FIXTURES / "capture-art.js").read_text()
    context = browser.new_context(
        viewport={"width": 390 if touch else 1200, "height": 844 if touch else 900},
        has_touch=touch,
        is_mobile=touch,
        device_scale_factor=2,
    )
    page = open_page(
        browser,
        serve(
            CAPTURE_PAGE,
            layer_registry={"lf-capture-art": declaration},
            layer_widgets={"lf-capture-art.js": module},
        ),
        context=context,
    )
    page.locator("#capture-target").scroll_into_view_if_needed()
    scroll_settled(page)
    # Firefox scrolls to fractions of a pixel, and at a scale of 2 it then paints a
    # fixed layer, as the capture area is, off the page by up to that fraction. At a
    # whole pixel, as Chromium always stands, a crop at the area's box reads the
    # pixels the area shows.
    page.evaluate("scrollTo(0, Math.round(scrollY))")
    scroll_settled(page)
    assert page.evaluate("scrollY") > 0
    return page


def open_capture_area(page, *, touch=False, nested=False):
    """Enter the screenshot tool through its ordinary page-control route: the Leaf
    menu, Annotations, Capture area, and wait for it to dim the page. It opens with no
    area drawn, inviting a drag. It returns once the panel has finished folding from
    the menu to its one row, which a press on the page would otherwise land on. Where it
    is `nested` in a standing Design mode, which a press on the Leaf icon would end, the
    menu is the one behind Versions."""
    if nested:
        go_to_versions(page)
        page.keyboard.press("Escape")
    annotations = panel_menu(page, "annotate", touch=touch)
    press_visible(
        page,
        annotations.locator('.lf-fp-item[data-lf-row="command:capture.area.open"]'),
        touch=touch,
    )
    surface = page.get_by_role("region", name="Capture area", exact=True)
    expect(surface).to_be_visible()
    expect(surface.locator(".lf-region-selection")).to_be_hidden()
    panel_settled(page, open=False)
    return surface
