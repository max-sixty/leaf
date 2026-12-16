"""The harness as the user of an agent's page, in a browser.

An authored-task eval plays its user on whatever page the agent built, so nothing
here knows the page's structure. Two moves cover what the user does there:

- A comment on a passage (`comment_on_passage`), made as a reader makes one on a
  Leaf page: select the passage's rendered words, press the selection's comment
  action, type and send. The words are found in the text the browser draws, so a
  passage a script renders anchors as well as authored markup. Where none of the
  candidate words is drawn, a click on the `reveal` text opens what holds them, as
  a reader opens a ticket; where that fails, the comment goes on the page whole.
- A decision (`decide`), which no fixed script can make on a page it has never
  seen. A user agent (`MODELS["user"]`) makes it through the page's own controls
  with `playwright-cli`, attached to a tab this module opened, and reports what the
  page offered to copy. The tab records every clipboard write and copy, so what a
  copy button put on the clipboard is read exactly rather than from the agent.

Both moves use the pointer the window declares (`browser.Window.touch`): in a touch
window the comment's presses are taps, and the decision's `click` reaches the page as
a touch (`decide`). A tap is Playwright's touch emulation, so it shows neither a
selection handle dragged to the passage, which the script replaces by selecting the
range directly, nor the soft keyboard's effect on the layout.

The simulated user's prompt lives in `evals/workflows/eval_user.yaml`.
"""

import json
import re
import shlex
import shutil
import socket
import subprocess
import tempfile
from pathlib import Path

import click
from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import Page, expect

from leaf.base.harnesses.antigravity import AntigravityHarness
from leaf.base.harnesses.codex import CodexHarness
from leaf_dev.arms import MODELS, environment
from leaf_dev.browser import PANEL, Window, headless_shell, load, settle, tab, unfold
from leaf_dev.eval_cases import definition
from leaf_dev.sandbox import scratch
from leaf_dev.serving import PageClient
from leaf_dev.sessions import run_agent
from leaf_dev.traces import trace_result, trace_summary
from leaf_dev.website import sent_gesture

# A decision can leave the page through Copy. User and judge browsers accept that
# permission alike; the headless shell otherwise refuses a normal clicked write.
CLIPBOARD_PERMISSIONS = ["clipboard-read", "clipboard-write"]

# Elements a reader clicks to open what a list or a disclosure holds.
OPENERS = (
    "a, button, summary, label, li, tr, [role=button], [role=tab], [role=option], "
    "[role=link], [role=row], [role=treeitem], [tabindex]"
)

# The words a reader can comment on that the browser draws, each mapped back to its
# text node, with runs of space collapsed as rendering collapses them. `quotable` is
# the set of text nodes in the page's own reading (`pageText`, readings/passages.js), which
# keeps a tab label or a board's column heading and leaves out Leaf's chrome and the
# copies its routes echo, such as a contents outline's copy of a heading; hidden text
# is skipped too.
DRAWN = """(quotable) => {
  const chars = [], map = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let space = true;
  for (let node; (node = walker.nextNode()); ) {
    const parent = node.parentElement;
    if (!parent || !quotable.has(node)) continue;
    if (!parent.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
      continue;
    for (let i = 0; i < node.data.length; i++) {
      const blank = /\\s/.test(node.data[i]);
      if (blank && space) continue;
      chars.push(blank ? " " : node.data[i]);
      map.push([node, i]);
      space = blank;
    }
  }
  return { text: chars.join(""), map };
}"""

SELECT = (
    """async (quotes) => {
  const { pageText } = await import("/runtime/check-api.js");
  const quotable = new Set(pageText().segments.map((segment) => segment.node));
  const { text, map } = ("""
    + DRAWN
    + """)(quotable);
  for (const quote of quotes) {
    const at = text.indexOf(quote);
    if (at < 0) continue;
    const [start, from] = map[at], [end, to] = map[at + quote.length - 1];
    const range = document.createRange();
    range.setStart(start, from);
    range.setEnd(end, to + 1);
    if (!range.getClientRects().length) continue;
    start.parentElement.scrollIntoView({ block: "center", behavior: "instant" });
    getSelection().removeAllRanges();
    getSelection().addRange(range);
    return quote;
  }
  return null;
}"""
)

SHOWS = """(pattern) => new RegExp(pattern).test(
  [...document.body.children]
    .filter((el) => !el.matches(".lf-chrome") && el.checkVisibility())
    .map((el) => el.innerText)
    .join("\\n"))"""

# Whether an opener already says its item is open or selected, as ARIA and a
# disclosure's own state report it, so clicking it again would close it.
OPEN = """(element) =>
  element.getAttribute("aria-expanded") === "true"
  || element.getAttribute("aria-selected") === "true"
  || ![null, "false"].includes(element.getAttribute("aria-current"))
  || (element.matches("summary") && element.parentElement?.open === true)"""

# Records every write a page makes to the clipboard, and every copy of a selection.
COPY_SPY = """(() => {
  const copies = (globalThis.__leafEvalCopies = []);
  const clip = navigator.clipboard;
  if (clip?.writeText) {
    const writeText = clip.writeText.bind(clip);
    clip.writeText = (text) => (copies.push(String(text)), writeText(text));
  }
  if (clip?.write) {
    const write = clip.write.bind(clip);
    clip.write = async (items) => {
      for (const item of items)
        if (item.types.includes("text/plain"))
          copies.push(await (await item.getType("text/plain")).text());
      return write(items);
    };
  }
  const setData = DataTransfer.prototype.setData;
  DataTransfer.prototype.setData = function (type, data) {
    if (/^text(\\/plain)?$/i.test(type)) copies.push(String(data));
    return setData.call(this, type, data);
  };
  document.addEventListener("copy", () => {
    const field = document.activeElement;
    const text = field && "selectionStart" in field && field.value != null
      ? field.value.slice(field.selectionStart, field.selectionEnd)
      : String(getSelection() ?? "");
    if (text) copies.push(text);
  }, true);
})()"""


def shows(page: Page, pattern: str) -> bool:
    """Whether the page draws words matching `pattern`, outside Leaf's chrome."""
    return page.evaluate(SHOWS, pattern)


def reveal(page: Page, target: str, pattern: str) -> str:
    """Open the item `target` names, as a reader opens a ticket from a queue: click
    the first drawn control naming it, the innermost where one holds another, as a
    reader presses the button rather than its row, unless the control says its
    item is already open, and the next ones until words matching `pattern` are
    drawn. The words may also be drawn elsewhere, such as in a summary, so the
    item is opened whether or not they are; a click that hides them is undone,
    since it closed an item that was open. Return `opened` once they are drawn,
    or `hidden`."""
    # The innermost drawn controls: those holding no other drawn control naming
    # the item. A click can draw new ones, so each round reads them again and
    # takes the first not yet pressed.
    drawn = page.locator(OPENERS).filter(has_text=target, visible=True)
    innermost = drawn.filter(has_not=drawn)
    pressed = []
    for _ in range(6):
        try:
            unpressed = [
                found
                for found in innermost.element_handles()
                if not found.evaluate("(el, pressed) => pressed.includes(el)", pressed)
            ]
        except PlaywrightError:
            # A press navigated: the controls pressed belong to the last document.
            pressed = []
            unpressed = innermost.element_handles()
        opener = next(iter(unpressed), None)
        if opener is None:
            break
        pressed.append(opener)
        if not opener.evaluate(OPEN):
            shown = shows(page, pattern)
            opener.click()
            settle(page)
            if shown and not shows(page, pattern):
                opener.click()
                settle(page)
                return "opened"
        if shows(page, pattern):
            return "opened"
    return "opened" if shows(page, pattern) else "hidden"


def comment_on_passage(
    url: str,
    quotes: tuple[str, ...],
    text: str,
    fallback: str,
    target: str = "",
    *,
    window: Window,
) -> dict:
    """Comment as the reader of the Leaf page at `url`, in `window`: on the first
    drawn occurrence of the first of `quotes` the page draws, which the selection's
    own context anchors, opening `target` first where none is drawn, or otherwise
    on the page whole with `fallback`. Return the route, the quote, and the
    `attempt` key that finds the admitted comment in the log, once a state read
    shows it admitted (`sent_gesture`)."""
    with (
        headless_shell() as browser,
        tab(browser, window) as view,
    ):

        def press(each):
            each.tap() if window.touch else each.click()

        load(view, url)
        quote = view.evaluate(SELECT, list(quotes))
        opened = None
        if quote is None and target:
            opened = reveal(view, target, "|".join(map(re.escape, quotes)))
            quote = view.evaluate(SELECT, list(quotes))
        # Workspaces, custom-layout pages, and `giveWay` leave the panel folded
        # to the leaf, hiding its field; unfold it (and close any view, such as
        # On Me, that unfolding opened) before reaching the field.
        host = view.locator(PANEL)
        if host.get_attribute("data-lf-rest") == "mark":
            unfold(view, press)
            if host.get_attribute("data-lf-open") is not None:
                press(view.locator(".lf-fp-close"))
                expect(host).not_to_have_attribute("data-lf-open", re.compile("."))
            if quote is not None:
                quote = view.evaluate(SELECT, [quote])
        if quote is not None:
            # A finger's selection is offered in the panel's field, which the next
            # press takes; a mouse's selection ends in a release first.
            if not window.touch:
                view.dispatch_event("body", "mouseup")
            press(view.locator('.lf-fp-field leaf-text[data-lf-says="selection"]'))
            box = view.locator(".lf-composer leaf-text")
        else:
            box = view.locator(".lf-fp-field leaf-text")
            press(box)
        box.focus()
        view.keyboard.insert_text(text if quote is not None else fallback)

        def send():
            if window.touch:
                press(view.locator(".lf-compose-submit:visible").first)
            else:
                box.press("ControlOrMeta+Enter")

        comment, _ = sent_gesture(view, PageClient(url).state_url, send)
        return {
            "route": "selection" if quote is not None else "page",
            "quote": quote,
            "revealed": opened,
            "attempt": comment["attempt"],
        }


# A user who has not decided in this long is stuck, and one browser command that
# takes this long has hung; either ends the round rather than the session.
DECIDING_LIMIT = 30 * 60
COMMAND_LIMIT = 120

DEFINITION = definition("eval_user")
USER = DEFINITION["prompt"]
REPORT = DEFINITION["output_schema"]


def cli(cwd: Path) -> list[str]:
    """The browser CLI supplied by Leaf's pinned Playwright development dependency,
    for an agent working in `cwd`. The CLI prints its own location, and Node runs a
    linked script from the file the link names, so the package is copied into `cwd`
    rather than linked: a path in the checkout would name the branch."""
    from leaf_dev import ROOT

    node = shutil.which("node")
    if node is None or not (ROOT / "node_modules/playwright/cli.js").is_file():
        raise click.ClickException(
            "Browser agents need Node and eval dependencies; run pnpm install --frozen-lockfile"
        )
    modules = cwd / "node_modules"
    if not modules.exists():
        # pnpm keeps a package beside the packages it depends on.
        shutil.copytree((ROOT / "node_modules/playwright").resolve().parent, modules)
    return [node, str(modules / "playwright/cli.js"), "cli"]


def decide(
    url: str,
    task: str,
    evidence: Path,
    *,
    window: Window,
    harness: str = CodexHarness.name,
) -> dict:
    """Have the user agent make the decision `task` on the page at `url`, in a
    tab in `window`. Return what it reported (`made`, `copied`, `notes`), what the
    page put on the clipboard (`copies`), and what the agent spent (`trace`)."""
    evidence.mkdir(parents=True, exist_ok=True)
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    with (
        headless_shell(args=[f"--remote-debugging-port={port}"]) as browser,
        tab(browser, window, motion="no-preference") as view,
        scratch() as cwd,
        tempfile.TemporaryDirectory(prefix="leaf-pw-", dir="/tmp") as sockets,
    ):
        view.context.grant_permissions(CLIPBOARD_PERMISSIONS)
        if window.touch:
            # The CLI's `click` is a mouse click; while this session lives the
            # browser turns it into the touch a finger makes.
            touch_from_mouse = view.context.new_cdp_session(view)
            touch_from_mouse.send(
                "Emulation.setEmitTouchEventsForMouse",
                {"enabled": True, "configuration": "mobile"},
            )
        view.context.add_init_script(COPY_SPY)
        view.goto(url, wait_until="load")
        session = f"leaf-user-{cwd.parent.name}"
        # Both the harness and its user attach through the same private daemon.
        variables = {
            "PWTEST_SOCKETS_DIR": sockets,
            "PWTEST_DAEMON_SESSION_DIR": str(cwd / "daemon"),
        }

        def playwright(*args: str) -> subprocess.CompletedProcess:
            return subprocess.run(
                [*cli(cwd), f"-s={session}", *args],
                cwd=cwd,
                env=environment(**variables),
                capture_output=True,
                text=True,
                check=False,
                timeout=COMMAND_LIMIT,
            )

        attached = playwright("attach", f"--cdp=http://127.0.0.1:{port}")
        if attached.returncode:
            raise click.ClickException(
                f"playwright-cli could not attach: {attached.stdout}{attached.stderr}"
            )
        prompt = USER.format(cli=shlex.join(cli(cwd)), session=session, task=task)
        (evidence / "prompt.txt").write_text(prompt)
        try:
            trace = run_agent(
                cwd,
                prompt,
                "--tools",
                "Bash",
                "--json-schema",
                json.dumps(REPORT),
                out=evidence / "stream.jsonl",
                err=evidence / "err.txt",
                env=variables,
                harness=harness,
                dirs=[Path(sockets)],
                model=(
                    MODELS["user-antigravity"]
                    if harness == AntigravityHarness.name
                    else MODELS["user"]
                ),
                limit=DECIDING_LIMIT,
            )
            copies = view.evaluate("() => globalThis.__leafEvalCopies ?? []")
        finally:
            playwright("detach")
    reported = trace_result(trace).get("structured_output") or {}
    return {
        "made": reported.get("made") is True,
        "copied": reported.get("copied") or None,
        "notes": reported.get("notes") or "",
        "copies": copies,
        "trace": trace_summary(trace),
    }
