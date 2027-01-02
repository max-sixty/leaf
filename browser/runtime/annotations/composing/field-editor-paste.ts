/* A formatted passage pasted into a field, as the Markdown that draws it the same way. The
   clipboard's HTML says what is a link, emphasis, a list or code. Its plain text says
   where lines end and what stands between words, which HTML leaves to styles. */
import { TurndownService } from "/vendor/turndown.esm.js";
import { EditorView } from "/vendor/codemirror.esm.js";
import { isCode, item, lineParts, reading } from "./field-editor-reading.js";
import type { EditorState } from "@codemirror/state";
import type { Placement } from "./field-editor-reading.js";

const markdown = new TurndownService({
  headingStyle: "atx",
  hr: "---",
  codeBlockStyle: "fenced",
  emDelimiter: "*",
  blankReplacement: () => "",
  defaultReplacement: (content) => content,
});
markdown.addRule("line", {
  filter: ["p", "br"],
  replacement: (content, node) => content || (node as HTMLElement).title,
});
// The passage's own characters stand as they do in a plain paste, so `a_name` gains no
// backslash.
markdown.escape = (text) => text;
markdown.addRule("item", {
  filter: "li",
  replacement(content, node) {
    const list = node.parentElement;
    const marker =
      list?.localName === "ol"
        ? `${(list as HTMLOListElement).start + [...list.querySelectorAll(":scope > li")].indexOf(node)}. `
        : "- ";
    const words = content.trim().replaceAll("\n", `\n${" ".repeat(marker.length)}`);
    return `${marker}${words}${node.nextSibling ? "\n" : ""}`;
  },
});

// What a passage loses as plain text. `<b>` and `<i>` alone don't count: macOS hands a
// browser a terminal's bold output as HTML, a paragraph to each line.
const BLOCKS = "li, h1, h2, h3, h4, h5, h6, blockquote, pre";
const INLINE = "a[href], strong, em";
// What a copy from within one block, such as a heading's words, can arrive in. Google
// Docs wraps all it copies in a `<b>`.
const WRAPPER = "h1, h2, h3, h4, h5, h6, div, ul, ol, li, pre, b";

/** Puts between the words of `passage` what stands between them in `plain`: a `<br>` that
 *  holds the line ends, for turndown in its title and for code in its text, or the
 *  spaces. False where `plain` lacks a word. */
function spaced(passage: Element, plain: string) {
  const texts = document.createTreeWalker(passage, NodeFilter.SHOW_TEXT);
  let at = 0;
  let last: Text | null = null;
  while (texts.nextNode()) {
    const text = texts.currentNode as Text;
    for (const word of text.data.match(/\S+/g) ?? []) {
      const from = plain.indexOf(word, at);
      if (from < 0) return false;
      const lines = plain.slice(at, from).split("\n");
      const end = document.createElement("br");
      end.title = end.textContent = "\n".repeat(lines.length - 1);
      let start: ChildNode = text;
      while (start.parentNode !== passage && !start.parentNode!.contains(last))
        start = start.parentNode as Element;
      if (end.title) start.before(end);
      last = new Text(lines.at(-1)!.match(/\s*$/)![0] + word);
      text.before(last);
      at = from + word.length;
    }
    text.data = "";
  }
  return true;
}

/** The Markdown for `html`, or null where `plain` says as much. A passage of
 *  blocks needs its lines to itself (`alone`). A list pasted into an item the user has
 *  just begun (`begun`) starts with that item. */
function markdownOf(html: string, plain: string, alone: boolean, begun: boolean) {
  const { body } = new DOMParser().parseFromString(html, "text/html");
  for (const undrawn of body.querySelectorAll("img, svg, style, script"))
    undrawn.remove();
  // Turndown fences only a block that holds a `<code>`, which GitHub's and Slack's don't.
  for (const block of body.querySelectorAll("pre:not(:has(code))"))
    block.innerHTML = `<code>${block.innerHTML}</code>`;
  let passage: Element = body;
  for (
    let only = passage.firstElementChild;
    only?.matches(WRAPPER) && only.textContent!.trim() === passage.textContent!.trim();
    only = passage.firstElementChild
  )
    passage = only;
  const blocks = passage.querySelector(BLOCKS);
  if (
    passage.matches("pre") ||
    passage.querySelector("table") ||
    (blocks ? !alone : !passage.querySelector(INLINE)) ||
    !spaced(passage, plain)
  )
    return null;
  // A link within this page keeps the part it names and leaves out the page's address,
  // which holds the key that opens it.
  const address = (href: string) => href.split("#")[0];
  for (const link of passage.querySelectorAll("a"))
    if (!link.textContent!.trim()) link.remove();
    else if (address(link.href) === address(location.href))
      link.setAttribute("href", link.hash);
  // Markdown draws nothing inside code but its characters.
  for (const code of passage.querySelectorAll("code"))
    code.replaceChildren(code.textContent!);
  const text = markdown.turndown(passage as HTMLElement);
  const words = document.createTreeWalker(passage, NodeFilter.SHOW_TEXT);
  while (words.nextNode()?.textContent!.trim() === "");
  return begun && passage.querySelector("li")?.contains(words.currentNode)
    ? text.replace(/^(?:-|\d+\.) /, "")
    : text;
}

/** What a paste of `html` writes at the selection, or null to paste `plain`. */
export function pastedMarkdown(state: EditorState, html: string, plain: string) {
  const { from, to } = state.selection.main;
  const inCode = ({ token, from: start, to: end }: Placement) =>
    token.type === "code_inline" && start < from && from < end;
  const { containers, markers, block } = lineParts(state, state.doc.lineAt(from));
  if (state.readOnly || isCode(block) || state.field(reading).placed.some(inCode))
    return null;
  const alone =
    !state.sliceDoc(markers, from).trim() &&
    !state.sliceDoc(to, state.doc.lineAt(to).to).trim();
  return markdownOf(html, plain, alone, from >= markers && item(containers.at(-1)));
}

const put = (view: EditorView, text: string) =>
  view.dispatch(view.state.replaceSelection(text), {
    scrollIntoView: true,
    userEvent: "input.paste",
  });

/** Pastes what the clipboard held at the selection, for a paste the editor didn't hear. */
export const pasteInto = (view: EditorView, html: string, plain: string) =>
  put(view, (html ? pastedMarkdown(view.state, html, plain) : null) ?? plain);

export const pastes = EditorView.domEventHandlers({
  paste(event, view) {
    const html = event.clipboardData?.getData("text/html");
    const plain = event.clipboardData?.getData("text/plain") ?? "";
    const text = html ? pastedMarkdown(view.state, html, plain) : null;
    if (text === null) return false;
    put(view, text);
    return true;
  },
});
