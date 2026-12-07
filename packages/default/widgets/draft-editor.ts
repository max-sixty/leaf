/* A draft's editor: ProseMirror over the draft's Markdown, drawn as the very elements
 * the draft's prose is drawn as.
 *
 * At rest a draft is markdown-it's rendering of its source (lib/markdown.js,
 * `paintMarkdown`), which the server draws too. The editor reads the same source with
 * the same markdown-it, Leaf's file dialect (`makeMarkdown`), into a ProseMirror
 * document whose schema draws each node as the element markdown-it writes for it: a
 * `<p>`, an `<h2>`, a `<blockquote>`, a `<ul>` of `<li>`, a `<pre><code>`, a `<table>`
 * with its head and body. So the editor's DOM is the prose's, under the same page CSS,
 * and the browser lays out both: no word moves as the editor opens, whatever the
 * page's own rules say, with no measuring and no spacing of the editor's own. The one
 * difference markdown-it leaves is a tight list item, whose words it writes bare in the
 * `<li>`; the editor stands them in a `<span>`, which lays out as bare words do, so a
 * rule for `li > p` reaches neither. Rejected: drawing the prose at rest from the
 * schema instead, which the server, drawing the same body without a browser, can't
 * match, so comments anchored to the body would read other words.
 *
 * The draft's value is still Markdown, the agent's to read. Saving writes back only
 * the top-level blocks the user changed, serialized and spliced into the source at the
 * lines markdown-it read the old blocks from (`splice`), so every block the user left
 * keeps the spelling the agent wrote. Rejected: serializing the whole document, which
 * respells what nobody touched: an indented code block as a fence, `*` emphasis as
 * `_`, a link's reference as inline, and drops a link's definition.
 *
 * Typing Markdown's block marks at a line's start makes the block (`- `, `1. `, `> `,
 * `# `, three backticks and a space), and an inline pair (`**`, `*`, `` ` ``, `~~`)
 * marks the words between as it closes; Backspace straight after takes the mark back
 * to the typed characters. Pasted text reads as Markdown, and copied words leave as
 * Markdown. Enter splits the block, Shift+Enter breaks the line, Tab and Shift+Tab
 * nest a list item and take it out. Escape and Mod+Enter stay Leaf's keys (lf-draft.js).
 */
import { makeMarkdown, type MarkdownLinks } from "/runtime/lib/markdown.js";
import type * as PM from "/vendor/prosemirror.esm.js";
import type {
  DOMOutputSpec,
  Mark,
  MarkType,
  Node as ProseNode,
  NodeType,
  Schema as ProseSchema,
} from "prosemirror-model";
import type { EditorState, Transaction } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import type { MarkdownSerializerState } from "prosemirror-markdown";
import type { Token } from "markdown-it";

type Kit = ReturnType<typeof draftKit>;
export type DraftProse = HTMLDivElement & {
  value: string;
  readOnly: boolean;
  /** Put the caret at the point a press made on the prose this editor replaced. */
  caretAt(x: number, y: number): void;
  destroy(): void;
  /** What a measurement of the editor reads: the source it opened on, and the whole
   * document serialized, as against `value`'s splice. */
  lfProse: {
    saved: string;
    whole(): string;
    caretAtFirstParagraphEnd(): boolean;
    view: EditorView;
  };
};
type Options = {
  source: string;
  links: MarkdownLinks;
  label: string;
  readOnly: boolean;
  onEdit: () => void;
};

let kit: Kit | null = null;
let loading: Promise<Kit> | null = null;
/** ProseMirror and the Markdown reader under the editor, loaded once. */
export const loadDraftEditor = () =>
  (loading ??= Promise.all([
    import("/vendor/prosemirror.esm.js"),
    import("/vendor/markdown-it.esm.js"),
  ]).then(([pm, md]) => (kit = draftKit(pm, makeMarkdown(md, false)))));
/** The loaded editor, or null while it loads. */
export const draftEditor = () => kit;

// A task item's box, as markdown-it-task-lists writes it.
const TASK_BOX = /^<input class="task-list-item-checkbox"/;

function draftKit(pm: typeof PM, markdown: ReturnType<typeof makeMarkdown>) {
  let links: MarkdownLinks = {};
  // A link as the prose draws it, through the page's own links (`links.link`); a
  // destination the reading doesn't admit draws its words and no link.
  const linkElement = (mark: Mark) => {
    const { href, title, admitted } = mark.attrs;
    if (admitted === null) return document.createElement("span");
    const link = document.createElement("a");
    link.setAttribute("href", href);
    if (title) link.setAttribute("title", title);
    for (const [name, value] of Object.entries(links.link?.(admitted) ?? {}))
      link.setAttribute(name, value);
    return link;
  };
  const isTask = (item: ProseNode) =>
    item.firstChild?.firstChild?.type.name === "task_box";
  const listAttrs = (list: ProseNode) => {
    let tasks = false;
    list.forEach((item) => (tasks ||= isTask(item)));
    return tasks ? { class: "contains-task-list" } : {};
  };
  const cell = (tag: string) => ({
    content: "inline*",
    attrs: { style: { default: null } },
    isolating: true,
    toDOM: (node: ProseNode): DOMOutputSpec => [
      tag,
      node.attrs.style ? { style: node.attrs.style } : {},
      0,
    ],
  });
  const schema: ProseSchema = new pm.Schema({
    nodes: {
      doc: { content: "block+" },
      paragraph: {
        group: "block",
        content: "inline*",
        attrs: { tight: { default: false } },
        parseDOM: [{ tag: "p" }],
        toDOM: (node) => [node.attrs.tight ? "span" : "p", 0],
      },
      heading: {
        group: "block",
        content: "inline*",
        defining: true,
        attrs: { level: { default: 1 } },
        parseDOM: [1, 2, 3, 4, 5, 6].map((level) => ({ tag: `h${level}`, attrs: { level } })),
        toDOM: (node) => [`h${node.attrs.level}`, 0],
      },
      blockquote: {
        group: "block",
        // A quote may hold nothing, as a line holding only `>` does, which the prose
        // draws as an empty box.
        content: "block*",
        defining: true,
        parseDOM: [{ tag: "blockquote" }],
        toDOM: () => ["blockquote", 0],
      },
      code_block: {
        group: "block",
        content: "text*",
        marks: "",
        code: true,
        defining: true,
        attrs: { params: { default: "" }, markup: { default: "```" } },
        parseDOM: [{ tag: "pre", preserveWhitespace: "full" }],
        toDOM: (node) => {
          const language = String(node.attrs.params).trim().split(/\s+/)[0];
          return ["pre", ["code", language ? { class: `language-${language}` } : {}, 0]];
        },
      },
      horizontal_rule: {
        group: "block",
        attrs: { markup: { default: "---" } },
        parseDOM: [{ tag: "hr" }],
        toDOM: () => ["hr"],
      },
      bullet_list: {
        group: "block",
        content: "list_item+",
        attrs: { tight: { default: true }, bullet: { default: "-" } },
        parseDOM: [{ tag: "ul" }],
        toDOM: (node) => ["ul", listAttrs(node), 0],
      },
      ordered_list: {
        group: "block",
        content: "list_item+",
        attrs: {
          order: { default: 1 },
          tight: { default: true },
          delimiter: { default: "." },
        },
        parseDOM: [
          {
            tag: "ol",
            getAttrs: (dom) => ({ order: Number(dom.getAttribute("start") ?? 1) }),
          },
        ],
        toDOM: (node) => [
          "ol",
          {
            ...listAttrs(node),
            ...(node.attrs.order === 1 ? {} : { start: node.attrs.order }),
          },
          0,
        ],
      },
      list_item: {
        content: "block+",
        defining: true,
        parseDOM: [{ tag: "li" }],
        toDOM: (node) => ["li", isTask(node) ? { class: "task-list-item" } : {}, 0],
      },
      table: {
        group: "block",
        content: "table_head table_body?",
        isolating: true,
        parseDOM: [{ tag: "table" }],
        toDOM: () => ["table", 0],
      },
      table_head: { content: "table_row", toDOM: () => ["thead", 0] },
      table_body: { content: "table_row+", toDOM: () => ["tbody", 0] },
      table_row: { content: "(table_header | table_cell)+", toDOM: () => ["tr", 0] },
      table_header: cell("th"),
      table_cell: cell("td"),
      text: { group: "inline" },
      image: {
        inline: true,
        group: "inline",
        draggable: true,
        attrs: { src: {}, alt: { default: "" }, title: { default: null } },
        parseDOM: [
          {
            tag: "img[src]",
            getAttrs: (dom) => ({
              src: dom.getAttribute("src"),
              alt: dom.getAttribute("alt") ?? "",
              title: dom.getAttribute("title"),
            }),
          },
        ],
        // As the prose draws it, through the page's own pictures (`links.picture`).
        toDOM: (node) => {
          const image = document.createElement("img");
          image.setAttribute("src", node.attrs.src);
          image.setAttribute("alt", node.attrs.alt);
          if (node.attrs.title) image.setAttribute("title", node.attrs.title);
          return links.picture?.(image) ?? image;
        },
      },
      hard_break: {
        inline: true,
        group: "inline",
        selectable: false,
        parseDOM: [{ tag: "br" }],
        toDOM: () => ["br"],
      },
      // A line break among a paragraph's words, which the prose draws as the space it
      // collapses to, kept as a node so the source keeps its lines (`splice`).
      soft_break: {
        inline: true,
        group: "inline",
        selectable: false,
        leafText: () => " ",
        toDOM: () => ["span", " "],
      },
      task_box: {
        inline: true,
        group: "inline",
        atom: true,
        attrs: { checked: { default: false } },
        toDOM: (node) => [
          "input",
          {
            class: "task-list-item-checkbox",
            disabled: "",
            type: "checkbox",
            ...(node.attrs.checked ? { checked: "" } : {}),
          },
        ],
      },
    },
    marks: {
      // A link first, so it wraps the marks inside it as the prose's `<a>` does.
      link: {
        attrs: {
          href: {},
          title: { default: null },
          admitted: { default: null },
          markup: { default: "" },
        },
        inclusive: false,
        parseDOM: [
          {
            tag: "a[href]",
            getAttrs: (dom) => ({
              href: dom.getAttribute("href"),
              admitted: dom.getAttribute("href"),
              title: dom.getAttribute("title"),
            }),
          },
        ],
        toDOM: (mark) => linkElement(mark),
      },
      em: { parseDOM: [{ tag: "em" }, { tag: "i" }], toDOM: () => ["em", 0] },
      strong: { parseDOM: [{ tag: "strong" }, { tag: "b" }], toDOM: () => ["strong", 0] },
      s: { parseDOM: [{ tag: "s" }, { tag: "del" }], toDOM: () => ["s", 0] },
      code: { parseDOM: [{ tag: "code" }], toDOM: () => ["code", 0] },
    },
  });
  const nodes = schema.nodes as Record<string, NodeType>;
  const marks = schema.marks as Record<string, MarkType>;

  const listIsTight = (tokens: Token[], at: number) => {
    while (++at < tokens.length)
      if (tokens[at]!.type !== "list_item_open") return tokens[at]!.hidden;
    return false;
  };
  const cellAttrs = (token: Token) => ({ style: token.attrGet("style") });
  const parser = new pm.MarkdownParser(schema, markdown, {
    blockquote: { block: "blockquote" },
    paragraph: { block: "paragraph", getAttrs: (token) => ({ tight: token.hidden }) },
    list_item: { block: "list_item" },
    bullet_list: {
      block: "bullet_list",
      getAttrs: (token, tokens, at) => ({
        tight: listIsTight(tokens, at),
        bullet: token.markup,
      }),
    },
    ordered_list: {
      block: "ordered_list",
      getAttrs: (token, tokens, at) => ({
        order: Number(token.attrGet("start") ?? 1),
        tight: listIsTight(tokens, at),
        delimiter: token.markup,
      }),
    },
    heading: { block: "heading", getAttrs: (token) => ({ level: Number(token.tag.slice(1)) }) },
    code_block: { block: "code_block", noCloseToken: true, attrs: { markup: "" } },
    fence: {
      block: "code_block",
      noCloseToken: true,
      getAttrs: (token) => ({ params: token.info, markup: token.markup }),
    },
    hr: { node: "horizontal_rule", getAttrs: (token) => ({ markup: token.markup }) },
    image: {
      node: "image",
      getAttrs: (token) => ({
        src: token.attrGet("src"),
        title: token.attrGet("title"),
        alt: token.content,
      }),
    },
    hardbreak: { node: "hard_break" },
    softbreak: { node: "soft_break" },
    em: { mark: "em" },
    strong: { mark: "strong" },
    s: { mark: "s" },
    link: {
      mark: "link",
      getAttrs: (token) => ({
        href: token.attrGet("href"),
        title: token.attrGet("title"),
        admitted: token.lfSource?.url ?? null,
        markup: token.markup,
      }),
    },
    code_inline: { mark: "code", noCloseToken: true },
    // The dialect writes no HTML of its author's; the one tag it makes is a task box.
    html_inline: {
      node: "task_box",
      getAttrs: (token) => {
        if (!TASK_BOX.test(token.content)) throw new Error("unexpected inline HTML");
        return { checked: / checked=""/.test(token.content) };
      },
    },
    table: { block: "table" },
    thead: { block: "table_head" },
    tbody: { block: "table_body" },
    tr: { block: "table_row" },
    th: { block: "table_header", getAttrs: cellAttrs },
    td: { block: "table_cell", getAttrs: cellAttrs },
  });
  // Escapes and entities that outlive the parser's joining are their text.
  const handlers = (parser as unknown as { tokenHandlers: Record<string, unknown> })
    .tokenHandlers;
  handlers.text_special = handlers.text;
  const read = (source: string) => {
    const tokens = markdown.parse(source, {});
    const lines = tokens
      .filter((token) => token.level === 0 && token.nesting >= 0 && token.map)
      .map((token) => token.map as [number, number]);
    return { doc: parser.parse(source), lines };
  };

  const { defaultMarkdownSerializer: plain } = pm;
  type LinkSyntax = (
    state: MarkdownSerializerState,
    mark: Mark,
    parent: ProseNode,
    index: number,
  ) => string;
  const plainLink = plain.marks.link as { open: LinkSyntax; close: LinkSyntax };
  const inline = (node: ProseNode) =>
    serializer
      .serialize(schema.node("doc", null, [schema.node("paragraph", null, node.content)]))
      .replace(/\|/g, "\\|")
      .trim();
  const align = (style: string | null) =>
    style?.includes("center")
      ? ":-:"
      : style?.includes("right")
        ? "--:"
        : style?.includes("left")
          ? ":--"
          : "---";
  const serializer = new pm.MarkdownSerializer(
    {
      ...plain.nodes,
      code_block(state, node) {
        if (!node.attrs.markup) {
          state.wrapBlock("    ", null, node, () => state.text(node.textContent, false));
          return;
        }
        state.write(`${node.attrs.markup}${node.attrs.params}\n`);
        state.text(node.textContent, false);
        state.ensureNewLine();
        state.write(node.attrs.markup);
        state.closeBlock(node);
      },
      bullet_list(state, node) {
        state.renderList(node, "  ", () => `${node.attrs.bullet || "-"} `);
      },
      ordered_list(state, node) {
        const start = node.attrs.order ?? 1;
        const width = String(start + node.childCount - 1).length;
        state.renderList(node, " ".repeat(width + 2), (at) => {
          const number = String(start + at);
          return `${" ".repeat(width - number.length)}${number}${node.attrs.delimiter} `;
        });
      },
      // A line of the paragraph's own, which the serializer's inline text then
      // prefixes with its quotes' and items' marks as it does every line. A hard
      // break's backslash goes the same way: prosemirror-markdown 1.14.1's own writes
      // it past the paragraph's inline text, which puts the gap before the paragraph
      // after its first words (`# Title hereBroken line`).
      soft_break(state) {
        state.text("\n", false);
      },
      hard_break(state, _node, parent, index) {
        for (let at = index + 1; at < parent.childCount; at++)
          if (parent.child(at).type !== nodes.hard_break)
            return state.text("\\\n", false);
      },
      task_box(state, node) {
        state.write(node.attrs.checked ? "[x]" : "[ ]");
      },
      table(state, node) {
        const rows: ProseNode[] = [];
        node.forEach((part) => part.forEach((row) => rows.push(row)));
        const head = rows[0];
        if (!head) return state.closeBlock(node);
        const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
        const cells = (row: ProseNode) => {
          const words: string[] = [];
          row.forEach((cell) => words.push(inline(cell)));
          return words;
        };
        const aligns: string[] = [];
        head.forEach((cell) => aligns.push(align(cell.attrs.style)));
        for (const [at, text] of [
          line(cells(head)),
          line(aligns),
          ...rows.slice(1).map((row) => line(cells(row))),
        ].entries()) {
          if (at) state.ensureNewLine();
          state.write(text);
        }
        state.closeBlock(node);
      },
    },
    {
      ...plain.marks,
      s: { open: "~~", close: "~~", mixable: true, expelEnclosingWhitespace: true },
      // A bare address the reading made a link stays bare.
      link: {
        open: (state, mark, parent, index) =>
          mark.attrs.markup === "linkify" ? "" : plainLink.open(state, mark, parent, index),
        close: (state, mark, parent, index) =>
          mark.attrs.markup === "linkify" ? "" : plainLink.close(state, mark, parent, index),
        mixable: true,
      },
    },
  );
  const write = (node: ProseNode) => serializer.serialize(node);
  const parse = (source: string) => parser.parse(source);

  // A paragraph in a tight list item is drawn as markdown-it draws its words: bare.
  // Edits that move one in or out of such an item restate whether it is.
  const tightness = new pm.Plugin({
    appendTransaction(transactions, _old, state) {
      if (!transactions.some((tr) => tr.docChanged)) return null;
      let tr: Transaction | null = null;
      state.doc.descendants((node, pos, parent) => {
        if (node.type !== nodes.paragraph) return true;
        const item = parent;
        const list = state.doc.resolve(pos).node(-1);
        const tight =
          item?.type === nodes.list_item && list !== item && Boolean(list?.attrs.tight);
        if (node.attrs.tight !== tight)
          (tr ??= state.tr).setNodeMarkup(pos, undefined, { ...node.attrs, tight });
        return false;
      });
      return tr;
    },
  });

  // Markdown typed at a line's start makes its block; an inline pair marks the words
  // between as it closes.
  const marked = (pattern: RegExp, type: MarkType) =>
    new pm.InputRule(pattern, (state, match, start, end) => {
      const words = match[2] ?? "";
      if (!words) return null;
      const from = start + match[0].indexOf(match[1]!);
      return state.tr
        .replaceWith(from, end, schema.text(words, [...state.storedMarks ?? [], type.create()]))
        .removeStoredMark(type);
    });
  const rules = pm.inputRules({
    rules: [
      pm.wrappingInputRule(/^\s*([-+*])\s$/, nodes.bullet_list!, (match) => ({
        bullet: match[1],
      })),
      pm.wrappingInputRule(
        /^(\d+)([.)])\s$/,
        nodes.ordered_list!,
        (match) => ({ order: Number(match[1]), delimiter: match[2] }),
        (match, node) => node.childCount + node.attrs.order === Number(match[1]),
      ),
      pm.wrappingInputRule(/^\s*>\s$/, nodes.blockquote!),
      pm.textblockTypeInputRule(/^(#{1,6})\s$/, nodes.heading!, (match) => ({
        level: match[1]!.length,
      })),
      pm.textblockTypeInputRule(/^```([\w-]*)\s$/, nodes.code_block!, (match) => ({
        params: match[1],
      })),
      new pm.InputRule(/^(?:---|\*\*\*|___)\s$/, (state, _match, start, end) =>
        state.tr.replaceRangeWith(start - 1, end, nodes.horizontal_rule!.create()),
      ),
      marked(/(\*\*([^*]+)\*\*)$/, marks.strong!),
      marked(/(?:^|[^*])(\*([^*\s][^*]*)\*)$/, marks.em!),
      marked(/(?:^|[^_\w])(_([^_\s][^_]*)_)$/, marks.em!),
      marked(/(`([^`]+)`)$/, marks.code!),
      marked(/(~~([^~]+)~~)$/, marks.s!),
    ],
  });

  const { baseKeymap, keymap, toggleMark } = pm;
  const breakLine = (state: EditorState, dispatch?: (tr: Transaction) => void) => {
    if (state.selection.$from.parent.type.spec.code) {
      dispatch?.(state.tr.insertText("\n").scrollIntoView());
      return true;
    }
    dispatch?.(state.tr.replaceSelectionWith(nodes.hard_break!.create()).scrollIntoView());
    return true;
  };
  // Home and End go to the ends of the row the caret stands on, as in Leaf's other
  // fields; macOS otherwise scrolls the page for them and leaves the caret. The
  // platform finds the row's ends (`Selection.modify`), and ProseMirror reads the
  // selection it leaves.
  const rowEdge = (forward: boolean, extend: boolean) => () => {
    document
      .getSelection()
      ?.modify(extend ? "extend" : "move", forward ? "forward" : "backward", "lineboundary");
    return true;
  };
  // Mod+Home and Mod+End go to the draft's ends, as in Leaf's other fields.
  const end =
    (atEnd: boolean) => (state: EditorState, dispatch?: (tr: Transaction) => void) => {
      const { Selection } = pm;
      const to = atEnd ? Selection.atEnd(state.doc) : Selection.atStart(state.doc);
      dispatch?.(state.tr.setSelection(to).scrollIntoView());
      return true;
    };
  const keys = keymap({
    "Mod-z": pm.undo,
    "Mod-Shift-z": pm.redo,
    "Mod-y": pm.redo,
    Backspace: pm.undoInputRule,
    Enter: pm.splitListItem(nodes.list_item!),
    "Shift-Enter": breakLine,
    Tab: pm.sinkListItem(nodes.list_item!),
    "Shift-Tab": pm.liftListItem(nodes.list_item!),
    "Mod-b": toggleMark(marks.strong!),
    "Mod-i": toggleMark(marks.em!),
    "Mod-e": toggleMark(marks.code!),
    "Mod-Home": end(false),
    "Mod-End": end(true),
    Home: rowEdge(false, false),
    End: rowEdge(true, false),
    "Shift-Home": rowEdge(false, true),
    "Shift-End": rowEdge(true, true),
  });

  function open({ source, links: drawn, label, readOnly, onEdit }: Options) {
    links = drawn;
    let base = { source, ...read(source) };
    const element = document.createElement("div") as DraftProse;
    let editable = !readOnly;
    const state = (doc: ProseNode) =>
      pm.EditorState.create({
        doc,
        plugins: [rules, keys, keymap(baseKeymap), pm.history(), tightness],
      });
    const view: EditorView = new pm.EditorView(
      { mount: element },
      {
        state: state(base.doc),
        editable: () => editable,
        attributes: {
          class: "lf-draft-edit lf-draft-body lf-markdown-body",
          role: "textbox",
          "aria-multiline": "true",
          "aria-label": label,
          "data-lf-runtime": "",
        },
        // Words pasted as text read as Markdown; words copied leave as Markdown.
        clipboardTextParser: (text) => {
          const { doc } = read(text);
          return pm.Slice.maxOpen(doc.content);
        },
        clipboardTextSerializer: (slice) =>
          write(
            schema.topNodeType.create(
              null,
              slice.content.firstChild?.isInline
                ? nodes.paragraph!.create(null, slice.content)
                : slice.content,
            ),
          ),
        // Leaf marks a link that leaves the page as it arrives, as it marks the prose's
        // (`data-lf-external`); ProseMirror would otherwise draw the link again for the
        // attribute it didn't write, and Leaf mark the new one, without end.
        markViews: {
          link: (mark) => ({
            dom: linkElement(mark),
            ignoreMutation: (mutation) => mutation.type === "attributes",
          }),
        },
        // Escape and Mod+Enter stay Leaf's, which discard and save the edit:
        // ProseMirror otherwise takes both whole, preventing them, and Leaf leaves a key
        // prevented in a page's content to the page.
        handleDOMEvents: {
          keydown: (_view, event) =>
            event.key === "Escape" ||
            (event.key === "Enter" && (event.metaKey || event.ctrlKey)),
        },
        // The page scrolls, not the draft: ProseMirror's own walk writes to every box
        // around the editor, the draft's boxes that draw nothing among them.
        handleScrollToSelection(view) {
          const caret = view.coordsAtPos(view.state.selection.head);
          const room = 8;
          const over = caret.top - room;
          const under = caret.bottom + room - window.innerHeight;
          if (over < 0) window.scrollBy(0, over);
          else if (under > 0) window.scrollBy(0, under);
          return true;
        },
        dispatchTransaction(tr) {
          view.updateState(view.state.apply(tr));
          if (tr.docChanged) onEdit();
        },
      },
    );
    Object.defineProperties(element, {
      value: {
        get: () => splice(base, view.state.doc, write, parse),
        // A value written from outside, as another tab's edit, starts afresh: its
        // words are the new base and undo doesn't walk back past them.
        set: (text: string) => {
          if (text === splice(base, view.state.doc, write, parse)) return;
          base = { source: text, ...read(text) };
          view.updateState(state(base.doc));
        },
      },
      readOnly: {
        get: () => !editable,
        set: (value: boolean) => {
          editable = !value;
          view.setProps({});
        },
      },
    });
    element.caretAt = (x, y) => {
      const at = view.posAtCoords({ left: x, top: y });
      if (!at) return;
      view.dispatch(
        view.state.tr.setSelection(pm.TextSelection.near(view.state.doc.resolve(at.pos))),
      );
    };
    element.destroy = () => view.destroy();
    element.lfProse = {
      get saved() {
        return base.source;
      },
      whole: () => write(view.state.doc),
      caretAtFirstParagraphEnd: () => {
        let end = -1;
        view.state.doc.descendants((node, pos) => {
          if (end >= 0) return false;
          if (node.type === nodes.paragraph && node.textContent.trim())
            end = pos + node.nodeSize - 1;
          return end < 0;
        });
        if (end < 0) return false;
        view.focus();
        view.dispatch(
          view.state.tr.setSelection(pm.TextSelection.create(view.state.doc, end)),
        );
        return true;
      },
      view,
    };
    return element;
  }
  return { open };
}

type Base = { source: string; doc: ProseNode; lines: [number, number][] };

/** The source with only the top-level blocks that differ from `base` written anew: the
 * unchanged blocks before and after them keep their source lines, and the gaps between
 * blocks theirs. Where the written blocks read back otherwise standing against the kept
 * ones, as a paragraph does after a list it would continue, a blank line parts them,
 * and where that reads back otherwise too, the whole document is written. */
function splice(
  base: Base,
  doc: ProseNode,
  write: (node: ProseNode) => string,
  parse: (source: string) => ProseNode,
) {
  const old = base.doc;
  if (old.eq(doc)) return base.source;
  const n = old.childCount;
  const m = doc.childCount;
  // An empty draft opens on an empty paragraph markdown-it read from no line.
  if (base.lines.length !== n || n === 0) return write(doc);
  let first = 0;
  while (first < n && first < m && old.child(first).eq(doc.child(first))) first++;
  let kept = 0;
  while (
    kept < n - first &&
    kept < m - first &&
    old.child(n - 1 - kept).eq(doc.child(m - 1 - kept))
  )
    kept++;
  const lines = base.source.split("\n");
  const replaced = first < n - kept;
  const from = replaced ? base.lines[first]![0] : first ? base.lines[first - 1]![1] : 0;
  const to = replaced ? base.lines[n - 1 - kept]![1] : from;
  const written: ProseNode[] = [];
  for (let at = first; at < m - kept; at++) written.push(doc.child(at));
  const head = lines.slice(0, from);
  const tail = lines.slice(to);
  const middle = written.length
    ? [write(doc.copy(doc.content.cut(0, 0).append(fragmentOf(doc, written))))]
    : [];
  const blank = (line: string | undefined) => line === undefined || !line.trim();
  const parted = [
    ...head,
    ...(middle.length && !blank(head.at(-1)) ? [""] : []),
    ...middle,
    ...(middle.length && !blank(tail[0]) ? [""] : []),
    ...tail,
  ];
  for (const lines of [[...head, ...middle, ...tail], parted]) {
    const source = lines.join("\n");
    if (parse(source).eq(doc)) return source;
  }
  return write(doc);
}

const fragmentOf = (doc: ProseNode, blocks: ProseNode[]) => {
  let fragment = doc.content.cut(0, 0);
  for (const block of blocks) fragment = fragment.addToEnd(block);
  return fragment;
};
