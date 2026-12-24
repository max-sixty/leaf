/* A formatted passage pasted into a field, as the Markdown that draws it the same way. */
import { TurndownService } from "/vendor/turndown.esm.js";
import { EditorView } from "/vendor/codemirror.esm.js";
import { codeAt, item, lineParts, reading } from "./field-editor-reading.js";
import type { EditorState } from "@codemirror/state";
import type { Placement } from "./field-editor-reading.js";

const markdown = new TurndownService({
  headingStyle: "atx",
  hr: "---",
  codeBlockStyle: "fenced",
  emDelimiter: "*",
  br: "",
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
        ? `${(list as HTMLOListElement).start + [...list.children].indexOf(node)}. `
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

/** The Markdown for `html`, or null where its plain text says as much. A passage of
 *  blocks needs its lines to itself (`alone`). A list pasted into an item the user has
 *  just begun (`begun`) starts with that item. */
function markdownOf(html: string, alone: boolean, begun: boolean) {
  const { body } = new DOMParser().parseFromString(html, "text/html");
  for (const undrawn of body.querySelectorAll("img, svg, style, script"))
    undrawn.remove();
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
    (blocks ? !alone : !passage.querySelector(INLINE))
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

/** What a paste of `html` writes at the selection, or null to paste its plain text. */
export function pastedMarkdown(state: EditorState, html: string) {
  const { from, to } = state.selection.main;
  const inCode = ({ token, from: start, to: end }: Placement) =>
    token.type === "code_inline" && start < from && from < end;
  if (state.readOnly || codeAt(state, from) || state.field(reading).placed.some(inCode))
    return null;
  const { containers, markers } = lineParts(state, state.doc.lineAt(from));
  const alone =
    !state.sliceDoc(markers, from).trim() &&
    !state.sliceDoc(to, state.doc.lineAt(to).to).trim();
  return markdownOf(html, alone, from >= markers && item(containers.at(-1)));
}

export const pastes = EditorView.domEventHandlers({
  paste(event, view) {
    const html = event.clipboardData?.getData("text/html");
    const text = html ? pastedMarkdown(view.state, html) : null;
    if (text === null) return false;
    view.dispatch(view.state.replaceSelection(text), {
      scrollIntoView: true,
      userEvent: "input.paste",
    });
    return true;
  },
});
