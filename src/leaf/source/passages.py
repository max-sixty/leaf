"""Text-passage readings of authored HTML: the page's words as a reader reads them
(`page_passages`), and the words that name an element (`element_name`)."""

import re
import weakref
from collections.abc import Mapping
from functools import lru_cache
from html import escape
from typing import NamedTuple
from urllib.parse import urlsplit

import turbohtml

from leaf.source.registry.contract import (
    NAME_ATTRIBUTE,
    body_is_data,
    is_element_name,
    upgraded,
)
from leaf.source.registry.kernel import kernel_passages
from leaf.source.structure import (
    HEADINGS,
    SECTION_TAGS,
    VOID_TAGS,
    SourceDocument,
    element_attrs,
    pre_body,
)

# ---------- passages: the page's words as a reader reads them ----------
# The browser alone finds an anchor's words, in the page it draws. This reading of the
# files gives the rest of Leaf the page's words: what an element says (`spoken`), the
# page's text the turn-end fork reads, the words an action names, word counts, and the
# advice `leaf thread create` gives on a quote (`anchor_capture`). It reads by the
# runtime's rules for words (readings/passages.js): the same skip list, the same space
# between blocks and between elements' words, the same collapse, so the words read as
# the page shows them. Nothing holds the two readings to each other: where they differ,
# the agent reads words a little apart from what the page draws, and `anchor_capture`
# says what its advice then gets wrong.
#
# A popover's words, such as a gloss's explanation, are none of the words the page
# says until the reader opens it, so a quote runs across a closed gloss. A reader of
# everything the page can show, such as the turn-end fork and the repairs it leads to,
# reads them where they stand, a block of their own (`popovers_open`), so a quote it
# takes of the words around them is one the page says.
#
# What the file cannot know is what a widget's module will write, and the registry is
# where that is declared rather than guessed at per widget:
#
#   `verbatim`  an upgraded element that keeps its own words. Without this key the
#               upgraded element is opaque, since its module may insert or replace
#               words, and a data body it holds is withheld, as a diagram's notation
#               is once its module has drawn a picture.
#   `retired-when`  the outcome under which this element leaves the page: a
#               decided suggestion's losing slot. The browser builds its anchor pass's
#               skip list from this key too (`retiredSlot` in readings/passages.js), so
#               a reading given the log's outcomes drops here what drops there — and a
#               widget whose decision leaves nothing showing goes with its slots
#               (settledAway there, `gone` here). Its values are also the vocabulary's
#               decision verbs, which is where `questions` reads them from.
#   `owners` with content markup  direct prose members remain readable inside a
#               data widget; its other body content is source notation, withheld.
#   `verbs`, record kind "body"  the verb whose detail text becomes this
#               element's body once the user sends one (lf-draft's `edit`): replay
#               writes the newest surviving one into the DOM verbatim (a widget's
#               render is absolute), so a reading given the fold's word
#               (rewritten_bodies) holds their words in the authored body's place. It
#               asks nothing of the browser, whose page already shows the text this
#               substitutes.
#
# A module writes between the children of the element it upgrades — a column's heading, a
# milestone's chips, a diff's gutters — so an opaque element and each of its children is
# fenced, as the browser fences them (readings/passages.js, `opaque`). A copy across a
# fence is no copy (`anchor_capture.occurrences`), since the page has words there the
# file doesn't, so a quote across one draws the note that the file doesn't find it. A native editing
# value is fenced too, since the user may change it.
#
# A textarea's child text initializes its native value rather than showing as the
# page's words, so the reading skips it.

# The characters a whitespace run is made of, as the browser's reading collapses them
# (kernel-registry.json's `$passages` says why the set is spelled out).
COLLAPSE_CHARS = frozenset(kernel_passages()["collapse"])
COLLAPSE = re.compile("[" + re.escape("".join(sorted(COLLAPSE_CHARS))) + "]+")


def _rendered(markup: str):
    """Rendered Markdown as the browser's tree holds it once set as a block's
    content."""
    return turbohtml.parse_fragment(markup, context="div", positions=False)


def _rendered_words(markup: str, *, image_alt=False) -> str:
    """Read rendered text as the DOM does; image labels also read nested image alts."""
    parts = []

    def read(node):
        if isinstance(node, turbohtml.Text):
            parts.append(node.data)
        elif isinstance(node, turbohtml.Element):
            if image_alt and node.tag == "img":
                parts.append(node.attrs["alt"])
            for child in node.children:
                read(child)

    read(_rendered(markup))
    return "".join(parts)


def _raw_html(state) -> None:
    """Note in the parse's `env` whether the Markdown holds raw HTML: an `html_block`
    or `html_inline` token. It runs before the task-list rule, whose checkboxes are
    `html_inline` tokens of the dialect's own (`drawn_markup`)."""
    state.env["raw_html"] = any(
        token.type == "html_block"
        or any(child.type == "html_inline" for child in token.children or ())
        for token in state.tokens
    )


def _fence_words(state) -> None:
    """A message's fence shows the words on its opening line as its code's first line,
    unless one word names the language of the code below (lib/markdown.js,
    `fence_words`)."""
    for token in state.tokens:
        words = token.info.strip()
        if token.type != "fence" or not words:
            continue
        if token.content and not re.search(r"\s", words):
            continue
        token.content = f"{words}\n{token.content}"
        token.info = ""


_MARK = re.compile(r"(?:[-+*]|[0-9]{1,9}[.)])(?=[ \t]|$)|#{1,6}$")


def _line_start(state, line: int, end: int, silent: bool) -> bool:
    """A message reads each line by how it starts: which marks are words, and which
    quotes and items the line leaves (lib/markdown.js, `line_start`)."""
    from markdown_it.rules_block import paragraph

    start = state.bMarks[line]
    at = start + state.tShift[line]
    words = state.src[at : state.eMarks[line]]
    mark = _MARK.match(words)
    lone = mark is not None and mark[0] == words
    if silent:
        return (
            (
                state.parentType == "paragraph"
                and mark is not None
                and not lone
                and state.skipSpaces(at + mark.end()) == state.eMarks[line]
                and (len(mark[0]) == 1 or int(mark[0][:-1]) == 1)
            )
            or state.parentType == "blockquote"
            or (state.parentType == "list" and lone)
            or state.sCount[line] < state.blkIndent
        )
    in_item = bool(state.src[start:at].strip())
    return bool(mark and (lone or in_item) and paragraph(state, line, end, silent))


# The blocks that hold no block, by the token that opens or is each (lib/markdown.js,
# `LEAF`).
_LEAVES = frozenset(
    "paragraph_open heading_open fence code_block hr table_open html_block".split()
)


def _blank_lines(state) -> None:
    """Each block's count of the source lines before it the body draws nothing for,
    on the outermost block opening on a line, and the count after the last block, so a
    draft's first paint spaces its blocks as its module will (lib/markdown.js,
    `blank_lines`). A fence's counts stand on its `pre` (`fence_counts`)."""
    tokens = state.tokens
    lines = state.src.split("\n")
    drawn = 0
    paragraph_end = -1
    last = None
    for at, token in enumerate(tokens):
        if not token.map or not (token.nesting == 1 or token.type in _LEAVES):
            continue
        start, end = token.map
        gap = max(0, start - drawn)
        token.attrSet("data-lf-gap", str(gap))
        drawn = max(drawn, start)
        if token.level == 0:
            last = token
        # A tight item's paragraph that opens below the item's marker shows, so its
        # space has a box to stand on.
        if gap and token.hidden:
            for shown in tokens[at : at + 3 : 2]:
                shown.hidden = False
        if (
            token.type == "list_item_open"
            and at + 1 < len(tokens)
            and tokens[at + 1].type == "list_item_close"
        ):
            drawn = max(drawn, start + 1)
        if token.type not in _LEAVES:
            continue
        underline = token.type == "heading_open" and token.markup in ("=", "-")
        drawn = max(drawn, end - underline)
        if token.type == "paragraph_open":
            paragraph_end = end
    trail = len(lines) - drawn
    bare = not re.sub(r"^[\s>]*", "", lines[-1])
    if trail and bare and paragraph_end == len(lines) - 1:
        trail -= 1
    if trail and last is not None:
        last.attrSet("data-lf-trail", str(trail))


def _file_formulas(state) -> None:
    """A file's inline formula, a code span with a `$` against each backtick, as a code
    span in the math language without the dollars (lib/markdown.js, `file_formulas`)."""
    for block in state.tokens:
        if block.type != "inline" or not block.children:
            continue
        children = block.children
        for at in range(1, len(children) - 1):
            before, code, after = children[at - 1 : at + 2]
            if (
                code.type == "code_inline"
                and before.type == "text"
                and after.type == "text"
                and before.content.endswith("$")
                and after.content.startswith("$")
            ):
                before.content = before.content[:-1]
                after.content = after.content[1:]
                code.attrJoin("class", "language-math")


def _underscores(state, silent: bool) -> bool:
    """Two or more underscores together as words (lib/markdown.js, `underscores`)."""
    if silent or not state.src.startswith("__", state.pos):
        return False
    length = state.scanDelims(state.pos, False).length
    state.pending += "_" * length
    state.pos += length
    return True


@lru_cache(maxsize=3)
def markdown_dialect(message: bool, html: bool = False):
    """The browser's safe Markdown dialect for one of its readings, with its linkify
    and task lists (lib/markdown.js, `makeMarkdown`; `renderMarkdown` says how the
    readings differ). A thread message and a user-created child's words read as a
    message, and a Markdown body reads as a file. `html` keeps the raw HTML an
    agent's message holds (`message_markup`), which every other reading shows as
    text."""
    from markdown_it import MarkdownIt
    from markdown_it.renderer import RendererHTML
    from mdit_py_plugins.tasklists import tasklists_plugin

    class PageMarkdown(MarkdownIt):
        def validateLink(self, url: str) -> bool:
            return True

    parser = PageMarkdown("gfm-like", {"html": html, "breaks": message}).use(
        tasklists_plugin
    )
    if message:
        parser.disable("lheading")
        # A message reads no indented code, and no block starts on a line indented four
        # spaces, as the browser's markdown-it reads it. markdown-it-py starts one there
        # once its `code` rule is off, so the rule stays on and reads nothing.
        parser.block.ruler.at("code", lambda state, start, end, silent: False)
        parser.core.ruler.after("block", "fence_words", _fence_words)
        parser.block.ruler.before(
            "list",
            "line_start",
            _line_start,
            {"alt": ["paragraph", "list", "blockquote"]},
        )
        parser.inline.ruler.before("emphasis", "underscores", _underscores)
        if html:
            parser.core.ruler.before("github-tasklists", "raw_html", _raw_html)
    else:
        parser.core.ruler.before("text_join", "file_formulas", _file_formulas)
        parser.core.ruler.after("block", "blank_lines", _blank_lines)
    assert parser.linkify is not None
    parser.linkify.set({"fuzzy_link": False})
    # The browser accepts syntax first, then removes unsafe link destinations while
    # retaining their label. Parse those links here too, where only visible text is read.
    renderer = parser.renderer
    assert isinstance(renderer, RendererHTML)
    fence = renderer.rules["fence"]

    def fence_counts(_renderer, tokens, idx, options, env):
        attrs = tokens[idx].attrs
        counts = {
            name: attrs.pop(name) for name in list(attrs) if name.startswith("data-lf-")
        }
        markup = fence(tokens, idx, options, env)
        shown = "".join(f' {name}="{value}"' for name, value in counts.items())
        return markup.replace("<pre>", f"<pre{shown}>", 1)

    parser.add_render_rule("fence", fence_counts)
    # Nested image labels may retain entity/escape tokens after text joining.
    renderer.rules["text_special"] = renderer.rules["text"]

    # A picture with no alt text, `![](src)`, has no children.
    def safe_image(_renderer, tokens, idx, options, env):
        token = tokens[idx]
        alt = _rendered_words(
            renderer.renderInline(token.children or [], options, env), image_alt=True
        )
        token.attrSet("alt", alt)
        if urlsplit(token.attrGet("src") or "").scheme not in (
            "",
            "http",
            "https",
            "mailto",
        ):
            return escape(alt)
        return renderer.renderToken(tokens, idx, options, env)

    parser.add_render_rule("image", safe_image)
    link = renderer.rules.get("link_open")

    def safe_link(_renderer, tokens, idx, options, env):
        token = tokens[idx]
        if urlsplit(token.attrGet("href") or "").scheme not in (
            "",
            "http",
            "https",
            "mailto",
        ):
            for following in tokens[idx + 1 :]:
                if following.type == "link_close":
                    following.meta["unsafe"] = True
                    break
            return ""
        return (
            link(tokens, idx, options, env)
            if link
            else renderer.renderToken(tokens, idx, options, env)
        )

    parser.add_render_rule("link_open", safe_link)

    def safe_link_close(_renderer, tokens, idx, options, env):
        return (
            ""
            if tokens[idx].meta.get("unsafe")
            else renderer.renderToken(tokens, idx, options, env)
        )

    parser.add_render_rule("link_close", safe_link_close)
    return parser


def markdown_markup(source: str) -> str:
    """A Markdown body (`content: markdown`) as the browser draws it, read as
    a file (lib/markdown.js, `markdownBodyFragment`), as inert markup for passage
    reading."""
    return markdown_dialect(False).render(source)


@lru_cache(maxsize=4096)
def message_words(text: str, html: bool) -> str:
    """The words a message shows, collapsed, with the `html` an agent's may hold read as
    markup. Cached, since every fold of the log names its threads by their messages'
    (`log.events.thread_name`)."""
    return collapse(
        _rendered_words(markdown_dialect(True, html=html).render(text), image_alt=True)
    )


@lru_cache(maxsize=16)
def file_words(text: str) -> str:
    """The words a Markdown file's preview shows, collapsed: the file read as Markdown
    with the HTML its author wrote (widgets/markdown-file.js, `markdownFileFragment`).
    The preview's sanitizer takes out script, whose words this keeps. Cached, since
    each thread on a bound file asks of the same text."""
    return collapse(_rendered_words(markdown_dialect(False, html=True).render(text)))


def message_markup(text: str) -> str:
    """The markup an agent's message draws: its Markdown read as a message, with the
    raw HTML in it kept, as the browser renders
    it (lib/markdown.js, `renderAuthoredMarkdown`). Every reading of the message's
    elements, its check among them, parses this."""
    return markdown_dialect(True, html=True).render(text)


def drawn_markup(text: str) -> str:
    """The markup an agent's message draws from `text` (`message_markup`) where its
    Markdown holds raw HTML; else none, and the message is Markdown alone.

    Raw HTML is what markdown-it reads as an `html_block` or `html_inline` token, and
    the message dialect notes whether it read any as it parses (`_raw_html`). So one
    parse both decides whether the message holds HTML and renders it. Raw HTML opens
    with `<`, so text without one holds none."""
    if "<" not in text:
        return ""
    parser = markdown_dialect(True, html=True)
    env: dict = {}
    tokens = parser.parse(text, env)
    return (
        parser.renderer.render(tokens, parser.options, env) if env["raw_html"] else ""
    )


def created_words(words: str) -> str:
    """A created child's words (`creates`) as the browser shows them: the user typed
    them, so they read as inline Markdown, as a message does."""
    return _rendered_words(markdown_dialect(True).renderInline(words))


def shown_words(words: str, entry: dict, *, added: bool) -> str:
    """The words an element's text shows: an `added` child's (one a user created,
    `data-lf-added`) as `created_words`, else as its entry's `content` reads them."""
    if added:
        return created_words(words)
    if entry.get("content") == "markdown":
        return _rendered_words(markdown_markup(words))
    return words


def collapse(text: str) -> str:
    """One space per whitespace run, none at the edges — the reading every quote and
    state comparison uses, the browser's quoteFrom in Python."""
    return COLLAPSE.sub(" ", text).strip(" ")


def fitted(words: str, limit: int) -> str:
    """`words` on one line, cut at a word to fit `limit` characters, ending in an
    ellipsis where it was cut, for derived excerpts such as section previews and
    threads' names."""
    line = " ".join(words.split())
    if len(line) <= limit:
        return line
    return line[: limit - 1].rsplit(" ", 1)[0].rstrip(" ,;:") + "…"


# The elements a line of words runs through (`$passages.phrasing`), as the runtime's
# `enter` reads it. Every other element, a text block among them, and a widget unless it
# is declared `inline`, reads its words apart from those around it: one space goes
# between two runs of words read in different elements. Two runs read in one meet with
# nothing between them, or with a space by the rule below, since only the page's CSS
# says whether `<strong>Status</strong><span>Ready</span>` shows one word or two.
JOINS_WORDS_TAGS = frozenset(kernel_passages()["phrasing"])
# The tags whose words are prose: inside one, two runs of words that meet show nothing
# between them, as `set<em>up</em>` reads "setup"; outside any, where two elements meet
# they show a space, as a chip beside its title does, unless a closing mark follows it
# or an opening one precedes it (`CLOSING`, `OPENING`; `_write`, the runtime's
# `shownApart`).
TEXT_BLOCK_TAGS = frozenset(kernel_passages()["blocks"])
# The marks no shown space stands before (`CLOSING`) or after (`OPENING`) where two
# elements' words meet (`$passages.why-closing-and-opening`).
CLOSING = frozenset(kernel_passages()["closing"])
OPENING = frozenset(kernel_passages()["opening"])
# Text no anchor can reach: executable/style content, native field defaults, and the
# fallback a browser running Leaf's scripts never draws (`noscript`). head is outside
# the browser's tree altogether, which starts at document.body — without it a page's
# <title> would be quotable and land nowhere.
UNQUOTABLE_TAGS = {"script", "style", "head", "textarea", "noscript"}


class _Context(NamedTuple):
    """The part of the enclosing element's reading its children inherit."""

    node: turbohtml.Element
    wid: str | None
    ids: tuple
    block: turbohtml.Element
    prose: bool
    opaque: bool
    editable: bool
    retired_by: str | None
    silenced: bool
    popover: bool
    withheld: bool
    reads_text: bool


class _Reader:
    """A document's prose as the anchor pass reads it. `text` is the whole page
    collapsed the way a captured quote is; `owner[i]` is the ids enclosing text[i],
    outermost first, so a match can name the section it fell in and be re-read within
    it.

    `decided` is the outcome each suggestion stands under (`retirement_outcomes`). A
    decision retires a slot — the registry's `retired-when` names which outcome —
    and the browser's anchor pass reads the same key (`retiredSlot` in
    readings/passages.js), so this reading drops it the same way. A decision that leaves
    its widget with nothing — a deletion accepted, an insertion refused — empties the
    wrapper too (`gone`), because an element showing nothing is one nobody can point at,
    however present its markup. `rewrites` is the user's current text per element whose
    element declaration records a verb as the body (`rewritten_bodies`): their words
    stand in the authored body's place, because replay writes exactly that into the DOM.
    Without either, the reading is the document as authored — every slot pending, every
    body Claude's. `additions` supplies the generated children in force from the same projection. They
    pass through the ordinary element reading at the end of their declared owner,
    including retirement, ancestry, and the fences around opaque widgets.

    `popovers_open` reads each popover's words where they stand, a block of their own,
    as the page shows them once the reader opens it, for a reader of everything the
    page can show rather than of the words a quote stands on."""

    def __init__(
        self,
        registry=None,
        decided=None,
        rewrites=None,
        additions=None,
        popovers_open=False,
    ):
        self.registry = registry or {}
        self.decided = decided or {}
        self.rewrites = rewrites or {}
        self.additions = additions or {}
        self.popovers_open = popovers_open
        self.runs = []  # collapsed text, one entry per run that contributes words
        self.owner = []  # per character: the tuple of enclosing ids
        self.spans = {}  # id → [first, end): the characters it holds
        self.fences = set()  # indices a quote may not span
        self.breaks = set()  # indices of the spaces that end one block's words
        self.retired = {}  # id under a retired slot → the suggestion whose decision did it
        self.gone = {}  # decided id whose decision left it empty → the outcome that did it
        # id → the ids enclosing it, outermost first, itself last. Structure, not
        # words: an element is somewhere on the page whether or not it says
        # anything, which is what the containment questions downstream ask (see
        # `spoken`). Written for every id the markup carries, since a widget's
        # detail may name one the page holds outside the vocabulary.
        self.enclosing = {}
        # An id still shows something if it has text or a surviving child.
        self.bearing = set()
        self._last: _Context | None = None
        self._space = False
        self._break = False

    def _write(self, data: str, context: _Context) -> None:
        """Collapse a run. Whitespace and a change of block leave a separator
        pending until the next word. Adjacent elements outside prose can also
        show apart without a written space (the runtime's `shownApart`)."""
        if data.strip():
            self.bearing.update(context.ids)
        if self._last and context.block is not self._last.block:
            self._break = True
        words = collapse(data)
        if not words:
            self._space |= bool(data)
            return

        start = len(self.owner)
        if self._break:
            self.breaks.add(start)
        if self._last and (
            self._break
            or self._space
            or data[0] in COLLAPSE_CHARS
            or (
                not context.prose
                and context.node is not self._last.node
                and words[0] not in CLOSING
                and self.runs[-1][-1] not in OPENING
            )
        ):
            words = " " + words
        self.runs.append(words)
        self.owner.extend([context.ids] * len(words))
        end = len(self.owner)
        for wid in context.ids:
            self.spans.setdefault(wid, [start, end])[1] = end
        self._last = context
        self._space = data[-1] in COLLAPSE_CHARS
        self._break = False

    def visit(self, node, parent: _Context | None = None) -> None:
        """Read one subtree, including a body's replacement words and any
        children the user added. The DOM gives each block and text holder its
        identity for as long as the reader needs it."""
        if isinstance(node, turbohtml.Text):
            if parent and parent.reads_text:
                entry = self.registry.get(parent.node.tag, {})
                added = "data-lf-added" in parent.node.attrs
                self._write(shown_words(node.data, entry, added=added), parent)
            return
        if not isinstance(node, turbohtml.Element):
            return

        tag = node.tag
        attrs = element_attrs(node)
        wid = attrs.get("id")
        ids = parent.ids if parent else ()
        if wid:
            ids = self.enclosing[wid] = (*ids, wid)
        if tag in VOID_TAGS:
            if tag == "br" and parent and parent.reads_text:
                self._write(" ", parent)
            # A foreign element sharing a void tag's name can have children.
            for child in node.children:
                self.visit(child, parent)
            return

        entry = self.registry.get(tag) or {}
        joins = (
            tag in JOINS_WORDS_TAGS or entry.get("inline")
        ) and "popover" not in attrs
        opaque = upgraded(self.registry, tag) and not entry.get("verbatim")
        editable = bool(parent and parent.editable)
        if "contenteditable" in attrs:
            value = (attrs["contenteditable"] or "").lower()
            if value in {"", "true", "plaintext-only"}:
                editable = True
            elif value == "false":
                editable = False
        fenced = (
            opaque
            or bool(parent and parent.opaque)
            or editable != bool(parent and parent.editable)
        )
        if fenced:
            self.fences.add(len(self.owner))

        parent_id = parent.wid if parent else None
        retired_by = parent.retired_by if parent else None
        if (
            not retired_by
            and (outcome := entry.get("retired-when"))
            and self.decided.get(parent_id) == outcome
        ):
            retired_by = parent_id
        if retired_by and wid:
            self.retired[wid] = retired_by

        # A retired or hidden subtree shows nothing. A closed popover, by
        # contrast, still keeps its owner on the page. A data body's notation
        # is withheld but its direct prose members show their own words.
        silenced = bool(
            (parent and parent.silenced)
            or retired_by
            or tag in UNQUOTABLE_TAGS
            or "lf-ui" in (attrs.get("class") or "").split()
        )
        if parent and not silenced:
            self.bearing.add(parent_id)
        popover = bool(parent and parent.popover) or (
            "popover" in attrs and not self.popovers_open
        )
        member = (
            parent
            and parent.node.tag in entry.get("owners", ())
            and entry.get("content") == "markup"
        )
        withheld = bool(
            (parent and parent.withheld and not member)
            or (opaque and body_is_data(entry))
        )
        sub = self.rewrites.get(wid) if not silenced and not popover else None
        context = _Context(
            node=node,
            wid=wid,
            ids=ids,
            block=parent.block if parent and joins else node,
            prose=tag in TEXT_BLOCK_TAGS or bool(parent and parent.prose),
            opaque=opaque,
            editable=editable,
            retired_by=retired_by,
            silenced=silenced,
            popover=popover,
            withheld=withheld,
            # A rewrite supplies the body's own text. Its descendants still
            # inherit the boundary around data notation.
            reads_text=sub is not None or not (silenced or popover or withheld),
        )

        markdown = entry.get("content") == "markdown"
        if sub is not None:
            _verb, words = sub
            if markdown:
                for child in _rendered(markdown_markup(words)).children:
                    self.visit(child, context)
            else:
                self._write(words, context)
            # The original subtree still contributes ids and fences.
            context = context._replace(silenced=True, reads_text=False)

        # A layer change can leave a Markdown body without a pre. The
        # browser leaves its original markup in place in that case.
        body = pre_body(node) if markdown else None
        children = (
            _rendered(markdown_markup(body)).children
            if body is not None
            else node.children
        )
        for child in children:
            self.visit(child, context)
        for added in self.additions.get(wid, ()):
            self.visit(
                turbohtml.E(
                    added["tag"],
                    {"id": added["id"], "data-lf-added": ""},
                    added["text"],
                ),
                context,
            )

        if fenced:
            self.fences.add(len(self.owner))
        if wid in self.decided and context.reads_text and wid not in self.bearing:
            self.gone[wid] = self.decided[wid]


class Passages(NamedTuple):
    """A document's words, and what a search over them needs to know."""

    text: str  # collapsed the way a captured quote is
    owner: list  # per character: the tuple of enclosing ids, outermost first
    fences: set  # indices a quote may not span: where a module may write
    retired: dict  # id under a retired slot → the suggestion whose decision did it
    gone: dict  # decided id whose decision left it empty → the outcome that did it
    enclosing: dict  # id → the ids enclosing it, outermost first, itself last
    breaks: set  # indices of the spaces that end one block's words and start the next's
    # id → the half-open range of characters inside it, for each id with text in it.
    # An element is contiguous in document order, so its characters are too, which
    # is what lets a search be scoped by slicing.
    spans: dict


def page_passages(
    document: SourceDocument,
    registry=None,
    decided=None,
    rewrites=None,
    additions=None,
    *,
    popovers_open=False,
) -> Passages:
    reader = _Reader(registry, decided, rewrites, additions, popovers_open)
    for child in document.tree.children:
        reader.visit(child)
    return Passages(
        "".join(reader.runs),
        reader.owner,
        reader.fences,
        reader.retired,
        reader.gone,
        reader.enclosing,
        reader.breaks,
        {wid: (lo, hi) for wid, (lo, hi) in reader.spans.items()},
    )


class Spoken(NamedTuple):
    """What one element says, and where it sits."""

    words: str  # the words under it, as the anchor pass reads them
    within: tuple  # the ids enclosing it, outermost first, itself last


# An id this document doesn't carry — nothing said, and nowhere it sits. An element
# that is here and silent is not this: it has a chain, which is what lets a fold
# reach a card holding one diagram.
EMPTY = Spoken("", ())


def _is_element(node) -> bool:
    return isinstance(node, (dict, turbohtml.Element))


def _node_tag(node) -> str:
    return node.tag if isinstance(node, turbohtml.Element) else node["tag"]


def _node_attrs(node) -> Mapping:
    return element_attrs(node) if isinstance(node, turbohtml.Element) else node["attrs"]


def _node_children(node):
    if isinstance(node, turbohtml.Element):
        return node.children
    return node.get("content", ())


def _text(node, root: bool = True) -> str:
    """A node's words as a name reads them. Two kinds of words below the node name
    nothing: a popover's, such as a gloss's explanation, which stand apart until shown,
    and a `.lf-tag` chip's, such as "new" beside a heading, which label the element
    (readings/passages.js, `named`)."""
    if isinstance(node, str):
        return node
    if isinstance(node, turbohtml.Text):
        return node.data
    if not _is_element(node):
        return ""
    attrs = _node_attrs(node)
    if not root and (
        "popover" in attrs or "lf-tag" in (attrs.get("class") or "").split()
    ):
        return ""
    return "".join(_text(child, root=False) for child in _node_children(node))


def _registered(node, registry: Mapping) -> bool:
    tag = _node_tag(node)
    return is_element_name(tag) and tag in registry


def caption_node(node, *, group: bool = False):
    """The caption that names plain markup, or a `reading-role: group` element when
    `group` is true: a disclosure's first <summary>, an <hgroup>'s heading, or the
    heading a section, article, or group opens with, alone or in an <hgroup>. No other
    element is named by a heading inside it, and a <strong> names nothing."""
    tag = _node_tag(node)
    children = _node_children(node)
    elements = [child for child in children if _is_element(child)]
    if tag == "details":
        return next(
            (child for child in elements if _node_tag(child) == "summary"), None
        )
    if tag == "hgroup":
        return next((child for child in elements if _node_tag(child) in HEADINGS), None)
    if not group and tag not in SECTION_TAGS:
        return None
    first = next((child for child in children if not _blank(child)), None)
    if first is None or not _is_element(first):
        return None
    if _node_tag(first) == "hgroup":
        return caption_node(first)
    return first if _node_tag(first) in HEADINGS else None


def _blank(node) -> bool:
    if isinstance(node, str):
        return not node.strip()
    if isinstance(node, turbohtml.Text):
        return not node.data.strip()
    return not _is_element(node)


def element_name(node, registry: Mapping) -> str:
    """What the authoring contract calls an element away from itself, in the words the
    author wrote: a widget's `label` attribute (`contract.NAME_ATTRIBUTE`), falling back
    to its opening heading or `<hgroup>` for `reading-role: group`, else plain markup's
    caption. Other widgets take no name from their markup. The browser's
    `addressableName` reads the same rule off the live page; `tests/name_cases.json`
    holds both to the same cases."""
    if _registered(node, registry):
        if label := (_node_attrs(node).get(NAME_ATTRIBUTE) or "").strip():
            return label
        if registry[_node_tag(node)].get("reading-role") != "group":
            return ""
        caption = caption_node(node, group=True)
        return collapse(_text(caption)) if caption is not None else ""
    caption = caption_node(node)
    return collapse(_text(caption)) if caption is not None else ""


def enclosing_of(spk: dict) -> dict:
    """The containment half of a `spoken` reading, keyed the same.

    What liveness asks of a page is where an element sits, never what it says —
    so a caller holding the whole reading hands over the half that answers."""
    return {wid: said.within for wid, said in spk.items()}


def enclosing_ids(document: SourceDocument) -> dict:
    """id → the ids enclosing it, outermost first, itself last, with no
    vocabulary loaded.

    The same answer `spoken` gives against the real layer: the walk records where
    an element sits in the tree before it asks the registry what the element
    shows. Words are the other half and the vocabulary's word entirely, so this
    is the reading for a caller that may not raise on the registry gate — it can
    have where an element sits, and must not ask what it says.

    A document is immutable, so the walk runs once per document: checking a page
    reads its containment once for each live sample it declares."""
    if (held := _ENCLOSING.get(document)) is None:
        held = _ENCLOSING[document] = page_passages(document, {}).enclosing
    return held


_ENCLOSING: "weakref.WeakKeyDictionary[SourceDocument, dict]" = (
    weakref.WeakKeyDictionary()
)
