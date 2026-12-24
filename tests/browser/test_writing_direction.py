"""Words laid out in their own direction, whichever way the page reads: what a user or an
agent writes, and Leaf's own words in the chrome."""

import json

import pytest
from click.testing import CliRunner
from playwright.sync_api import expect
from render_cases_interaction import panel_comment
from render_harness import leaf_page, open_page, open_threads, sending, write

from browser.threads import open_panel_thread
from leaf.commands import cli as cli_model
from leaf_dev.browser import open_questions

pytestmark = pytest.mark.shifts_unsurveyed

ENGINES = pytest.mark.parametrize(
    "engine",
    ["browser", "firefox_browser", "webkit_browser"],
    ids=["chromium", "firefox", "webkit"],
)
ARABIC = "هل هذا الزر أوضح من Cancel؟"
GERMAN = "Alles klar!"
PAGES = {
    "ltr": (leaf_page("Plan", '<p id="lede">Which button reads best?</p>'), ARABIC),
    "rtl": (
        leaf_page("خطة", '<p id="lede">أي زر أوضح للقارئ؟</p>').replace(
            '<html lang="en">', '<html lang="ar" dir="rtl">'
        ),
        GERMAN,
    ),
}
# The field's words stand in a closed tree, which this lets the test read.
KEEP_ROOTS = """() => {
  const attach = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (options) {
    return (this.testRoot = attach.call(this, options));
  };
}"""
# Which way the line `words` reads: `rtl` where its last character stands left of its
# first.
READS = """(node, words) => {
  const root = node.testRoot?.querySelector('.cm-content') ?? node;
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const letters = [];
  let said = '';
  for (let text; (text = walk.nextNode()); said += text.data)
    for (let at = 0; at < text.data.length; at++) letters.push([text, at]);
  const from = said.indexOf(words);
  if (from < 0) return `no ${words} in ${said}`;
  const left = ([text, at]) => {
    const range = document.createRange();
    range.setStart(text, at);
    range.setEnd(text, at + 1);
    return range.getBoundingClientRect().left;
  };
  return left(letters[from + words.length - 1]) < left(letters[from]) ? 'rtl' : 'ltr';
}"""


@ENGINES
@pytest.mark.parametrize("page_reads", ["ltr", "rtl"])
def test_words_read_in_their_own_direction(request, serve, engine, page_reads):
    """A comment in another script than the page's reads in its own direction as it is
    typed and once sent, and so do its reply, the thread's name and its quote."""
    source, words = PAGES[page_reads]
    own = "rtl" if page_reads == "ltr" else "ltr"
    url = serve(source.replace("</main>", f'<p id="other">{words}</p></main>'))
    root = panel_comment(
        serve.page_dir, words, {"element": "other", "quote": words}, author="agent"
    )
    page = open_page(
        request.getfixturevalue(engine), url, init_script=f"({KEEP_ROOTS})()"
    )
    open_threads(page)
    assert page.locator(".lf-fp-thread .lf-fp-label").evaluate(READS, words) == own
    thread = open_panel_thread(page, root)
    reply = page.locator(".lf-fp-field leaf-text")
    write(reply, words)
    assert reply.evaluate(READS, words) == own
    with sending(page, "reply"):
        page.keyboard.press("Enter")
    messages = thread.locator(".lf-msg-body")
    expect(messages).to_have_count(2)
    for drawn in (*messages.all(), thread.locator(".lf-thread-quote")):
        assert drawn.evaluate(READS, words) == own
    write(page.locator(".lf-fp-field leaf-text"), f"{words} `run()` {words}")
    assert page.locator(".lf-fp-field leaf-text").evaluate(READS, "run()") == "ltr"


@ENGINES
def test_leaf_s_own_words_read_left_to_right_on_an_arabic_page(request, serve, engine):
    """Leaf's words are English, so on a page that reads right to left a search's count
    and a field's prompt, in the panel and in the page, still read left to right, and the
    page's own words in the panel read right to left."""
    question = "أي زر أوضح: Cancel أم Close؟"
    source = PAGES["rtl"][0].replace(
        "</main>",
        f'<lf-group id="asks"><h2>{question}</h2><lf-options id="pick">'
        '<lf-option id="a" label="الأول"></lf-option>'
        '<lf-option id="b" label="الثاني"></lf-option>'
        "</lf-options></lf-group></main>",
    )
    page = open_page(
        request.getfixturevalue(engine), serve(source), init_script=f"({KEEP_ROOTS})()"
    )
    # The prompt's words stand in the field's closed tree, its first line.
    prompts = page.locator("leaf-text").evaluate_all(
        """(fields, reads) => fields.map((field) => {
          const words = field.testRoot.querySelector('.lf-field-placeholder-words');
          const text = words.textContent.trim();
          return [text, new Function('return ' + reads)()(words, text)];
        })""",
        READS,
    )
    assert ["Something else…", "ltr"] in prompts and len(prompts) == 2
    assert {reads for _, reads in prompts} == {"ltr"}, prompts
    open_questions(page)
    assert page.locator(".lf-fp-work-item").first.evaluate(READS, question) == "rtl"
    page.keyboard.press("/")
    page.keyboard.type("Cancel")
    count = page.locator(".lf-page-search-status")
    expect(count).to_contain_text("1 of 1")
    assert count.evaluate(READS, "1 of 1") == "ltr"


LONG = " ".join(["هل هذا الزر أوضح من غيره"] * 6)
# Whether a line's box shows the first letter of `words` and cuts its last.
CUTS_ITS_END = """(node, words) => {
  const text = [node, ...node.querySelectorAll('*')]
    .flatMap((at) => [...at.childNodes])
    .find((at) => at.nodeType === Node.TEXT_NODE && at.data.includes(words));
  if (!text) return `no ${words} in ${node.textContent}`;
  const box = node.getBoundingClientRect();
  const shows = (at) => {
    const range = document.createRange();
    range.setStart(text, at);
    range.setEnd(text, at + 1);
    const { left, right } = range.getBoundingClientRect();
    // WebKit gives a letter it cut no width, at the ellipsis.
    return right > left && left >= box.left - 1 && right <= box.right + 1;
  };
  const from = text.data.indexOf(words);
  return [shows(from), shows(from + words.length - 1)];
}"""

# Whether a box's words start at its right.
STARTS_AT_ITS_RIGHT = """(node) => {
  const words = document.createTreeWalker(node, NodeFilter.SHOW_TEXT).nextNode();
  const range = document.createRange();
  range.setStart(words, 0);
  range.setEnd(words, 1);
  const { right } = range.getBoundingClientRect();
  const inner = parseFloat(getComputedStyle(node).paddingRight);
  return Math.abs(node.getBoundingClientRect().right - inner - right) < 2;
}"""


@ENGINES
@pytest.mark.parametrize("width", [1200, 390])
def test_a_long_arabic_title_is_cut_at_its_end(request, serve, engine, width):
    """Leaf cuts a line at the end of its words, which in Arabic is the left, so a list
    still shows how each title starts, and a plan in the page starts each at the right."""
    source = PAGES["ltr"][0].replace(
        "</main>",
        '<p>See <a href="#facts">the facts</a>.</p><section id="facts"><h2>Facts</h2>'
        f"<ul><li>{LONG}</li></ul></section>"
        '<lf-work-plan id="work"></lf-work-plan></main>',
    )
    url = serve(source)

    def leaf(*args):
        written = CliRunner().invoke(cli_model.cli, [*args])
        assert written.exit_code == 0, written.output
        return json.loads(written.output.splitlines()[-1])["id"]

    page_dir = str(serve.page_dir)
    goal = leaf("task", "create", page_dir, "page", "--title", LONG)
    under = ("--parent", goal, "--title")
    leaf("task", "create", page_dir, "page", *under, LONG)
    ask = ("--question", "--text", "Which one?")
    leaf("thread", "create", page_dir, "--element", "lede", *under, LONG, *ask)
    page = open_page(request.getfixturevalue(engine), url)
    page.set_viewport_size({"width": width, "height": 850})
    for drawn in (".lf-plan-goal", ".lf-plan-title"):
        title = page.locator("lf-work-plan").locator(drawn, has_text=LONG).first
        assert title.evaluate(STARTS_AT_ITS_RIGHT), drawn
    link = page.get_by_role("link", name="the facts")
    link.hover()
    assert page.locator(".lf-place-item").evaluate(CUTS_ITS_END, LONG) == [True, False]
    open_threads(page)
    row = page.locator(".lf-fp-thread .lf-fp-label")
    assert row.evaluate(CUTS_ITS_END, LONG) == [True, False]
    open_questions(page)
    band = page.locator(".lf-rows-head .lf-row-main", has_text=LONG)
    assert band.evaluate(CUTS_ITS_END, LONG) == [True, False]
    page.locator(".lf-fp-filters button", has_text="Tasks").click()
    plan = page.locator(".lf-fp-settled .lf-row-main", has_text="Plan")
    expect(plan).to_contain_text(LONG)
    assert plan.evaluate(CUTS_ITS_END, LONG) == [True, False]
    plan.click()
    step = page.locator(".lf-fp-plan-title", has_text=LONG).first
    assert step.evaluate(STARTS_AT_ITS_RIGHT)


@ENGINES
def test_a_widget_s_line_starts_where_its_words_do(request, serve, engine):
    """On a page that reads right to left, a line a widget draws starts at the right where
    its words are Arabic, though they stand in an element inside the line."""
    question = "أي زر أوضح: Cancel أم Close؟"
    source = PAGES["rtl"][0].replace(
        "</main>",
        f'<lf-group id="asks"><h2>{question}</h2><lf-options id="pick">'
        '<lf-option id="a" label="الأول"></lf-option>'
        '<lf-option id="b" label="الثاني"></lf-option>'
        '</lf-options></lf-group><lf-my-work id="mine"></lf-my-work></main>',
    )
    url = serve(source)
    panel_comment(serve.page_dir, "لماذا؟", {"element": "pick"})
    page = open_page(request.getfixturevalue(engine), url)
    mine = page.locator("lf-my-work")
    mine.locator("summary").click()
    row = mine.locator(".lf-my-work-record", has_text=question)
    assert row.evaluate(STARTS_AT_ITS_RIGHT)


@ENGINES
def test_a_label_a_widget_boxes_reads_in_its_own_direction(request, serve, engine):
    """A widget's label in a script the page doesn't read in keeps its order where the
    widget draws it in a box of its own."""
    label = "تم!"
    source = PAGES["ltr"][0].replace(
        "</main>",
        f'<lf-filter id="find" by="{label}"><ul>'
        + "".join(f'<li data-تم!="{done}">{done}</li>' for done in ("Yes", "No"))
        + "</ul></lf-filter></main>",
    )
    page = open_page(request.getfixturevalue(engine), serve(source))
    assert page.locator(".lf-filter-trigger").evaluate(READS, label) == "rtl"
