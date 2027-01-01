/* Leaf's shared Markdown dialect rules: one canonical parser configuration for both
   the browser runtime (`browser/runtime/shared/markdown.ts`) and the Bun server
   (`server/source/passages.ts`), free of DOM globals and `/vendor/` imports.

   What a person writes on a page, a message, or a draft's body keeps the line breaks
   and spaces its writer typed, reads neither four leading spaces as code nor `---`
   under a line as a heading underline, preserves words on a fence's opening line
   (`fence_words`), guards line-start markers (`line_start`), keeps `__` runs literal
   (`underscores`), keeps a trailing backslash before a newline (`line_backslash`),
   turns $`...`$ spans into inline math (`inline_formulas`), disables fuzzy bare-domain
   links, records block blank-line gaps (`blank_lines`), and strips unsafe link/image
   destinations while keeping their visible labels (`safe_links`).

   A Markdown file (`file`) reads instead as GitHub renders one, its YAML front matter
   included (`frontMatter`). */
import type { MarkdownIt, StateCore, Token } from "markdown-it";

/** The blocks that hold no block, by the token that opens or is each. */
export const LEAF =
  /^(?:paragraph_open|heading_open|fence|code_block|hr|table_open|html_block)$/;

/** A list's marker, before a space or alone on its line, or a heading's `#` alone. */
const MARK = /^(?:(?:[-+*]|\d{1,9}[.)])(?=[ \t]|$)|#{1,6}$)/;

const WEB_PROTOCOLS = new Set(["http:", "https:", "mailto:"]);

type DialectTokenSource = {
  source?: [number, number];
  markers?: [number, number, number][];
  url?: string | null;
};

type SourcedToken = Token & { lfSource?: DialectTokenSource };

export type DialectEnv = {
  links?: {
    link?: (href: string) => Record<string, string> | undefined;
  };
  block?: () => Readonly<Record<string, string>>;
};

type ParserConstructor = {
  new (): MarkdownIt;
  new (options: { html?: boolean; breaks?: boolean; linkify?: boolean }): MarkdownIt;
};

/** js-yaml, or the part of it that reads a file's front matter. */
export type YamlParser = Pick<typeof import("js-yaml"), "load" | "FAILSAFE_SCHEMA">;

export type MarkdownDialectOptions<Env extends DialectEnv = DialectEnv> = {
  readonly Parser: ParserConstructor;
  readonly taskLists: (
    md: MarkdownIt,
    options?: { readonly enabled?: boolean },
  ) => void;
  readonly baseUrl: string;
  readonly renderedWords: (html: string, imageAlt?: boolean) => string;
  readonly wrapPicture?: (markup: string, env: Env) => string;
  /** Given where the source reads as a Markdown file: the parser that draws its front
   * matter as a table, or null to keep the front matter as code. */
  readonly file?: YamlParser | null | undefined;
  /** Whether raw HTML is kept, as a file's is. */
  readonly html?: boolean | undefined;
};

/** Native parser offsets become editor coordinates only through this boundary. An
 * invalid offset must fail here rather than reach a caret as undefined or NaN. */
export function parserItem<T>(values: readonly T[], index: number): T {
  const value = values[index];
  if (value === undefined)
    throw new Error(
      `leaf: Markdown parser index ${index} is outside its ${values.length} source positions`,
    );
  return value;
}

export function admittedUrl(
  href: string | number | null,
  baseUrl: string,
): string | null {
  if (href === null) return null;
  href = String(href);
  if (href.startsWith("#")) return href;
  return WEB_PROTOCOLS.has(URL.parse(href, baseUrl)?.protocol ?? "") ? href : null;
}

const isInlineToken = (
  token: Token,
): token is Token & { type: "inline"; children: Token[] } => token.type === "inline";

// Each code span between a text's closing `$` and the next text's opening one, before
// text joining, while an escaped `\$` is still a token of its own.
function inlineFormulas(state: StateCore) {
  for (const block of state.tokens) {
    if (!isInlineToken(block)) continue;
    const children = block.children;
    for (let at = 1; at < children.length - 1; at++) {
      const [before, code, after] = children.slice(at - 1, at + 2) as [
        SourcedToken | undefined,
        SourcedToken | undefined,
        SourcedToken | undefined,
      ];
      if (
        code?.type !== "code_inline" ||
        before?.type !== "text" ||
        after?.type !== "text" ||
        !before.content.endsWith("$") ||
        !after.content.startsWith("$")
      )
        continue;
      before.content = before.content.slice(0, -1);
      after.content = after.content.slice(1);
      code.attrJoin("class", "language-math");
      // The dollars are the formula's markers, as its backticks are, in the reading that
      // places tokens in the source (`sourcePositions`), so a field treats them as it
      // does the backticks.
      code.markup = "$" + code.markup;
      const [a, b, c] = [before, code, after].map((token) => token.lfSource?.source);
      if (a && b && c && before.lfSource && code.lfSource && after.lfSource) {
        before.lfSource.source = [a[0], a[1] - 1];
        code.lfSource.source = [b[0] - 1, b[1] + 1];
        after.lfSource.source = [c[0] + 1, c[1]];
      }
    }
  }
}

// A file's front matter, the YAML from the `---` on its first line to the next `---`,
// draws as a table with a row for each key. Every value shows as the text it is written
// as (`FAILSAFE_SCHEMA`), so a version `1.0` or a date stays as typed, a list draws as a
// list, and a map as a table of its own. A key stays on one line, where a narrow column
// would break one such as `allowed-tools` at its hyphen. YAML that doesn't parse, as
// while its author is partway through a line, shows as code, and so does all of it where
// no parser is given, as in an editor, which draws a file's source. A file may also open with a
// rule: a blank line under the `---`, or lines that hold no keys, leave it one.
const FRONT_MATTER = /^---[ \t]*\n(\S[^]*?\n)---[ \t]*(?:\n|$)/;
/** A line that opens with a YAML key, which says the lines hold keys where no parser does. */
const YAML_KEY = /^["']?\w[^:\n]*:(?:\s|$)/m;

function frontMatter(
  markdown: MarkdownIt,
  parser: YamlParser | null,
  renderedWords: (html: string) => string,
) {
  const escape = markdown.utils.escapeHtml;
  const draw = (value: unknown): string => {
    if (Array.isArray(value))
      return `<ul>${value.map((item) => `<li>${draw(item)}</li>`).join("\n")}</ul>`;
    if (typeof value !== "object" || value === null)
      return escape(String(value).trim()).replaceAll("\n", "<br>");
    const rows = Object.entries(value).map(
      ([key, held]) =>
        `<tr><th scope="row" style="white-space: nowrap">${escape(key)}</th>\n<td>${draw(held)}</td></tr>`,
    );
    return `<table><tbody>${rows.join("\n")}</tbody></table>`;
  };
  markdown.block.ruler.before("table", "front_matter", (state, line) => {
    const yaml = line === 0 && FRONT_MATTER.exec(state.src)?.[1];
    if (!yaml || (!parser && !YAML_KEY.test(yaml))) return false;
    const end = yaml.split("\n").length;
    let markup: string | null = null;
    if (parser)
      try {
        const schema = parser.FAILSAFE_SCHEMA;
        const keys = parser.load(yaml, { schema, maxAliases: 0 });
        if (typeof keys !== "object" || Array.isArray(keys)) return false;
        markup = draw(keys);
      } catch {
        // YAML that doesn't parse shows as code.
      }
    let token: SourcedToken;
    if (markup === null) {
      token = state.push("fence", "code", 0);
      token.info = "yaml";
      token.content = yaml;
      token.lfSource = {
        markers: [
          [0, 0, 3],
          [end, 0, 3],
        ],
      };
    } else {
      token = state.push("front_matter", "", 0);
      token.meta = { markup };
      token.content = renderedWords(markup);
    }
    state.line = end + 1;
    token.map = [0, state.line];
    return true;
  });
  markdown.renderer.rules.front_matter = (tokens, at) =>
    `${parserItem(tokens, at).meta?.markup}\n`;
}

export function createMarkdownDialect<Env extends DialectEnv = DialectEnv>({
  Parser,
  taskLists,
  baseUrl,
  renderedWords,
  wrapPicture,
  file,
  html = file !== undefined,
}: MarkdownDialectOptions<Env>): MarkdownIt {
  const markdown = new Parser({
    html,
    breaks: file === undefined,
    linkify: true,
  }).use(taskLists, { enabled: false });
  if (file !== undefined) frontMatter(markdown, file, renderedWords);
  else {
    markdown.disable(["lheading", "code"]);
    // Each line reads by how it starts, where CommonMark surprises a person typing one,
    // whose draft is drawn key by key:
    // - A list's marker or a heading's `#` is words until a space follows it. CommonMark
    //   reads one alone on its line as an empty item or heading, so the first key of
    //   `*word*` or `+1` would draw a bullet. With its space, a bullet or a first
    //   number can start a list right below prose even while the item is empty.
    // - A list's marker straight after an item's is words. CommonMark opens a list in the
    //   item, so `- *word*` would pass through a bullet in a bullet, and a marker typed
    //   again after the one Shift+Enter wrote would leave it there. A list in an item
    //   starts on a line of its own.
    // - A line with neither the `>` of the quote above nor the item's indent leaves them.
    //   CommonMark reads it on into their last paragraph, so a reply typed under a quote
    //   would join the quote.
    // Words are the paragraph rule's, the last of them. `alt` has the rule asked whether a
    // line ends the paragraph, list or quote above it.
    const paragraph = markdown.block.ruler.getRules("").at(-1);
    if (!paragraph) throw new Error("leaf: markdown-it has no paragraph rule");
    markdown.block.ruler.before(
      "list",
      "line_start",
      (state, line, end, silent) => {
        const [from, tab] = [state.bMarks[line]!, state.tShift[line]!];
        const words = state.src.slice(from + tab, state.eMarks[line]);
        const [mark] = MARK.exec(words) ?? [];
        const lone = mark === words;
        if (silent)
          return (
            (state.parentType === "paragraph" &&
              mark !== undefined &&
              !lone &&
              state.skipSpaces(from + tab + mark.length) === state.eMarks[line] &&
              (mark.length === 1 || Number(mark.slice(0, -1)) === 1)) ||
            state.parentType === "blockquote" ||
            (state.parentType === "list" && lone) ||
            state.sCount[line]! < state.blkIndent
          );
        const inItem = /\S/.test(state.src.slice(from, from + tab));
        return (
          mark !== undefined && (lone || inItem) && paragraph(state, line, end, silent)
        );
      },
      { alt: ["paragraph", "list", "blockquote"] },
    );
    // CommonMark takes all of a fence's opening line as its info string and shows none
    // of it, so a person who typed or pasted code after the marks lost those words. Only
    // one word over code below it stays a language. Rejected: a label on the box for
    // every info string, which would caption each block an agent names a language for.
    markdown.core.ruler.after("block", "fence_words", (state) => {
      for (const raw of state.tokens) {
        const token = raw as SourcedToken;
        const words = token.info.trim();
        if (token.type !== "fence" || !words) continue;
        if (token.content && !/\s/.test(words)) continue;
        token.content = `${words}\n${token.content}`;
        token.info = "";
        const opening = token.lfSource?.markers?.[0];
        if (opening) opening[2] = opening[1] + token.markup.length;
      }
    });
    // CommonMark reads a line break in a code span as a space. A person's stays a line,
    // each line a span of its own, as the field draws them.
    const spans = new Parser();
    spans.inline.ruler.enableOnly(["backticks"]);
    const backticks = parserItem(spans.inline.ruler.getRules(""), 0);
    markdown.inline.ruler.at("backticks", (state, silent) => {
      const from = state.pos;
      if (!backticks(state, silent)) return false;
      const code = state.tokens.at(-1);
      if (!silent && !state.pending && code?.type === "code_inline") {
        const marks = code.markup.length;
        const typed = state.src.slice(from + marks, state.pos - marks);
        // A space at both ends, as beside a backtick in the code, is markup.
        code.content = /^ .*[^ ].* $/s.test(typed) ? typed.slice(1, -1) : typed;
      }
      return true;
    });
    markdown.renderer.rules.code_inline = (tokens, at, _options, _env, renderer) => {
      const token = parserItem(tokens, at);
      // A formula's lines typeset as one.
      const lines = token.attrs ? [token.content] : token.content.split("\n");
      return lines
        .map((line) => {
          const words = markdown.utils.escapeHtml(line);
          return line && `<code${renderer.renderAttrs(token)}>${words}</code>`;
        })
        .join("<br>");
    };
    markdown.inline.ruler.before("emphasis", "underscores", (state, silent) => {
      if (silent || !state.src.startsWith("__", state.pos)) return false;
      const { length } = state.scanDelims(state.pos, false);
      state.pending += "_".repeat(length);
      state.pos += length;
      return true;
    });
    markdown.inline.ruler.before("escape", "line_backslash", (state, silent) => {
      if (!state.src.startsWith("\\\n", state.pos)) return false;
      if (!silent) state.pending += "\\";
      state.pos++;
      return true;
    });
  }
  // A message's or a body's own paragraphs show the spaces their lines start with, as
  // they show those among the words (rendered.css, `.lf-msg-text > p`; draft.css): a
  // first line's, which markdown-it trims, come back below (`blank_lines`), and a later
  // line's here, where its own rule is the same but for skipping them. In a list item or a
  // quote those spaces place the line in its container, and in a message holding HTML they
  // lay out its tags, so neither shows them.
  const indents = file === undefined && !html;
  if (indents)
    markdown.inline.ruler.at("newline", (state, silent) => {
      if (state.src[state.pos] !== "\n") return false;
      if (!silent) {
        state.pending = state.pending.replace(/ +$/, "");
        state.push("softbreak", "br", 0);
      }
      state.pos++;
      return true;
    });
  // An inline formula is GitHub's: a code span with a `$` against each of its
  // backticks, as in $`x^2`$. It draws as the page writes a formula, a code span in
  // the math language (readings/formulas.js), without the dollars. An escaped `\$`
  // beside a code span leaves it code. Left out: GitHub's bare `$x$`, whose dollars
  // GitHub tells from prices by rules of its own.
  markdown.core.ruler.before("text_join", "inline_formulas", inlineFormulas);
  // A bare domain is indistinguishable from a file name such as setup.py. Require
  // an explicit URL or Markdown link instead of inventing an external destination.
  markdown.linkify.set({ fuzzyLink: false });
  // Each block says how many source lines before it the body draws nothing for, so a
  // message and a draft's body stand a line of space where the field they are edited
  // in draws a row (rendered.css, `data-lf-gap`): a blank line, a line
  // holding only a quote's `>`, a link's definition, and an item's marker line where the
  // item's words start below it. A leaf block draws its lines, and an item holding
  // nothing its marker's. The blocks come in source order, so one pass keeps the line
  // after the last one drawn; the outermost block opening on a line takes the lines
  // since, and the blocks it opens with take none, so the space stands once without
  // collapsing margins. The last block outside every other says how many lines stand
  // after it (`data-lf-trail`), but for a bare last line the field reads into the
  // paragraph before it (annotations/composing/field-editor-reading.js, `read`). A
  // fence's counts stand on its `pre`, the box that stands the block, where markdown-it
  // writes a fence's attributes on its `code`. It runs once the parser has dropped the
  // definitions it reads as blocks.
  const countBlankLines = (state: StateCore) => {
    const { tokens } = state;
    const lines = state.src.split("\n");
    let drawn = 0;
    let paragraphEnd = -1;
    let last: Token | undefined;
    tokens.forEach((token, at) => {
      if (!token.map) return;
      if (token.nesting !== 1 && !LEAF.test(token.type)) return;
      const [start, end] = token.map;
      const gap = Math.max(0, start - drawn);
      token.attrSet("data-lf-gap", String(gap));
      drawn = Math.max(drawn, start);
      if (token.level === 0) last = token;
      // A tight item's paragraph that opens below the item's marker shows, so its
      // space has a box to stand on.
      if (gap && token.hidden)
        for (const shown of [token, tokens[at + 2]]) if (shown) shown.hidden = false;
      if (token.type === "list_item_open" && tokens[at + 1]?.type === "list_item_close")
        drawn = Math.max(drawn, start + 1);
      if (!LEAF.test(token.type)) return;
      drawn = Math.max(drawn, end);
      if (token.type !== "paragraph_open") return;
      paragraphEnd = end;
      const words = tokens[at + 1];
      if (indents && token.level === 0 && words)
        words.content =
          (/^[ \t]*/.exec(parserItem(lines, start))?.[0] ?? "") + words.content;
    });
    let trail = lines.length - drawn;
    const bare = !parserItem(lines, lines.length - 1).replace(/^[\s>]*/, "");
    if (trail && bare && paragraphEnd === lines.length - 1) trail--;
    if (trail) last?.attrSet("data-lf-trail", String(trail));
  };
  if (file === undefined)
    markdown.core.ruler.after("strip_references", "blank_lines", countBlankLines);
  const fence = markdown.renderer.rules.fence;
  if (!fence) throw new Error("leaf: markdown-it has no fence rule");
  markdown.renderer.rules.fence = (tokens, at, options, env, renderer) => {
    const token = parserItem(tokens, at);
    const counts = (token.attrs ?? []).filter(([name]) => name.startsWith("data-lf-"));
    token.attrs = token.attrs?.filter(([name]) => !name.startsWith("data-lf-")) ?? null;
    const markup = fence(tokens, at, options, env, renderer);
    const added = Object.entries((env as Env | undefined)?.block?.() ?? {});
    const attributes = [...counts, ...added]
      .map(([name, value]) => ` ${name}="${markdown.utils.escapeHtml(String(value))}"`)
      .join("");
    return markup.replace("<pre>", `<pre${attributes}>`);
  };
  // Message paragraphs preserve typed spaces. A break has one visible carrier:
  // MarkdownIt's formatting newline after <br> would become a second line there.
  markdown.renderer.rules.softbreak = (_tokens, _at, options) =>
    options.breaks ? "<br>" : "\n";
  markdown.renderer.rules.hardbreak = () => "<br>";
  // Parse unsafe destinations to retain their visible labels. This owner strips the
  // destinations before HTML exists; there is no active unsafe intermediate markup.
  markdown.validateLink = () => true;
  const admitLinks = (tokens: Token[]): void => {
    const links: (string | null)[] = [];
    for (const raw of tokens) {
      const token = raw as SourcedToken;
      if (token.type === "link_open") {
        const url = admittedUrl(token.attrGet("href"), baseUrl);
        token.lfSource = { ...token.lfSource, url };
        links.push(url);
      } else if (token.type === "link_close") {
        const url = links.pop();
        if (url === undefined)
          throw new Error("leaf: Markdown link closed without its opening");
        token.lfSource = { ...token.lfSource, url };
      }
      // Image labels may contain parsed links or further images. Their inline
      // rendering follows the same URL admission as ordinary document prose.
      if (token.children) admitLinks(token.children);
    }
  };
  markdown.core.ruler.push("safe_links", (state) => {
    for (const block of state.tokens)
      if (isInlineToken(block)) admitLinks(block.children);
  });
  // Nested image labels can retain special text tokens beyond the core's joining
  // pass. Entities and escapes are text there, just as they are in document prose.
  markdown.renderer.rules.text_special = (tokens, at) =>
    markdown.utils.escapeHtml(parserItem(tokens, at).content);
  markdown.renderer.rules.link_open = (tokens, at, options, env, renderer) => {
    const token = parserItem(tokens, at) as SourcedToken;
    const href = token.lfSource?.url;
    if (href === null || href === undefined) return "";
    const attrs = (env as Env | undefined)?.links?.link?.(href);
    for (const [name, value] of Object.entries(attrs ?? {})) token.attrSet(name, value);
    return renderer.renderToken(tokens, at, options);
  };
  markdown.renderer.rules.link_close = (tokens, at, options, _env, renderer) => {
    const url = (parserItem(tokens, at) as SourcedToken).lfSource?.url;
    return url !== null && url !== undefined
      ? renderer.renderToken(tokens, at, options)
      : "";
  };
  markdown.renderer.rules.image = (tokens, at, options, env, renderer) => {
    const token = parserItem(tokens, at);
    const href = admittedUrl(token.attrGet("src"), baseUrl);
    if (!token.children) throw new Error("leaf: Markdown image has no parsed label");
    const alt = renderedWords(
      renderer.renderInline(token.children, options, env),
      true,
    );
    token.attrSet("alt", alt);
    if (href === null) return markdown.utils.escapeHtml(alt);
    const markup = renderer.renderToken(tokens, at, options);
    return wrapPicture ? wrapPicture(markup, env as Env) : markup;
  };
  return markdown;
}
