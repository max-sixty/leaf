/* Leaf's shared Markdown dialect rules: one canonical parser configuration for both
   the browser runtime (`browser/runtime/shared/markdown.ts`) and the Bun server
   (`server/source/passages.ts`), free of DOM globals and `/vendor/` imports.

   Everything reads as GitHub renders it. What a person writes on a page, a message, or a
   draft's body reads as a comment there, which keeps its writer's line breaks. A Markdown
   file (`file`) reads as a file there, which joins its lines, keeps its HTML and draws its
   YAML front matter (`frontMatter`).

   Leaf adds what its own pages need: a block says how many blank lines stand before it
   (`blank_lines`), a bare domain is no link, an unsafe link or image loses its
   destination and keeps its visible label (`safe_links`), and bold, italic and struck
   words may start or end at a bracket or quotation mark against Chinese, Japanese or
   Korean words, which put no space there (`cjkFriendly`). GitHub shows the asterisks. */
import type { MarkdownIt, StateCore, Token } from "markdown-it";

/** The blocks that hold no block, by the token that opens or is each. */
export const LEAF =
  /^(?:paragraph_open|heading_open|fence|code_block|hr|table_open|html_block)$/;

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
  new (options: { html?: boolean; breaks?: boolean; linkify?: boolean }): MarkdownIt;
};

/** js-yaml, or the part of it that reads a file's front matter. */
export type YamlParser = Pick<typeof import("js-yaml"), "load" | "FAILSAFE_SCHEMA">;

export type MarkdownDialectOptions<Env extends DialectEnv = DialectEnv> = {
  readonly Parser: ParserConstructor;
  readonly cjkFriendly: (md: MarkdownIt) => void;
  readonly taskLists: (
    md: MarkdownIt,
    options?: { readonly enabled?: boolean },
  ) => void;
  readonly baseUrl: string;
  readonly renderedWords: (html: string, imageAlt?: boolean) => string;
  readonly wrapPicture?: (markup: string, env: Env) => string;
  /** Given where the source reads as a Markdown file, to parse its front matter. */
  readonly file?: YamlParser | undefined;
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
// while its author is partway through a line, shows as code. A file may also open with a
// rule: a blank line under the `---`, or lines that hold no keys, leave it one.
const FRONT_MATTER = /^---[ \t]*\n(\S[^]*?\n)---[ \t]*(?:\n|$)/;

function frontMatter(
  markdown: MarkdownIt,
  { load, FAILSAFE_SCHEMA }: YamlParser,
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
    if (!yaml) return false;
    let token: SourcedToken;
    try {
      const keys = load(yaml, { schema: FAILSAFE_SCHEMA, maxAliases: 0 });
      if (typeof keys !== "object" || Array.isArray(keys)) return false;
      const markup = draw(keys);
      token = state.push("front_matter", "", 0);
      token.meta = { markup };
      token.content = renderedWords(markup);
    } catch {
      token = state.push("fence", "code", 0);
      token.info = "yaml";
      token.content = yaml;
      token.lfSource = { markers: [[0, 0, 3]] };
    }
    state.line = yaml.split("\n").length + 1;
    token.map = [0, state.line];
    return true;
  });
  markdown.renderer.rules.front_matter = (tokens, at) =>
    `${parserItem(tokens, at).meta?.markup}\n`;
}

export function createMarkdownDialect<Env extends DialectEnv = DialectEnv>({
  Parser,
  cjkFriendly,
  taskLists,
  baseUrl,
  renderedWords,
  wrapPicture,
  file,
  html = file !== undefined,
}: MarkdownDialectOptions<Env>): MarkdownIt {
  const markdown = new Parser({
    html,
    breaks: !file,
    linkify: true,
  })
    .use(cjkFriendly)
    .use(taskLists, { enabled: false });
  if (file) frontMatter(markdown, file, renderedWords);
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
  // holding only a quote's `>`, a link's definition, a heading's underline, and an item's
  // marker line where the item's words start below it. A leaf block draws its lines, and an item holding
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
      if (token.type === "heading_open" && !token.markup.startsWith("#")) drawn--;
      if (token.type === "paragraph_open") paragraphEnd = end;
    });
    let trail = lines.length - drawn;
    const bare = !parserItem(lines, lines.length - 1).replace(/^[\s>]*/, "");
    if (trail && bare && paragraphEnd === lines.length - 1) trail--;
    if (trail) last?.attrSet("data-lf-trail", String(trail));
  };
  if (!file)
    markdown.core.ruler.after("strip_references", "blank_lines", countBlankLines);
  // Indented code draws as a fence that names no language.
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
  markdown.renderer.rules.code_block = markdown.renderer.rules.fence;
  // Code reads from the left in a sentence of any script, as the editor shows it, and
  // leaves `dir="auto"` to the words around it.
  const inlineCode = markdown.renderer.rules.code_inline!;
  markdown.renderer.rules.code_inline = (tokens, at, options, env, renderer) => {
    parserItem(tokens, at).attrSet("dir", "ltr");
    return inlineCode(tokens, at, options, env, renderer);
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
