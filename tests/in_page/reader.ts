/* What the reader holds in the browser that accessibility doesn't report, read for
   `readerState` (tests/e2e/journeys/render-check-readings.ts). */

type Box = [x: number, y: number, width: number, height: number];
/** A caret's place in an editable: its offset in the editable's text, breaks counted,
 *  and its box. */
type Caret = [offset: number, ...Box];
type Field =
  | [value: string, start: number, end: number | null, direction: string | null, ...Box]
  | [
      text: string,
      anchor: Caret | null,
      focus: Caret | null,
      direction: string | null,
      ...Box,
    ];
type Stop = [tabIndex: number, ...Box];

/** A form control's source and selection, as an input and a textarea hold them. */
interface TextControl {
  value: string;
  selectionStart: number;
  selectionEnd: number | null;
  selectionDirection: string | null;
}
const rounded = (rect: DOMRect): Box => [
  Math.round(rect.x),
  Math.round(rect.y),
  Math.round(rect.width),
  Math.round(rect.height),
];

const isTextControl = (node: Element): node is Element & TextControl =>
  "selectionStart" in node &&
  typeof node.selectionStart === "number" &&
  "value" in node &&
  typeof node.value === "string";

/** Every keyboard stop and visible field's source and selection, with their boxes, in
 *  the document and each open shadow tree. Accessibility reports content and control
 *  state, but not native focus affordances or every field's source/caret (including a
 *  closed-root editor). */
export function browserState(): { stops: Stop[]; fields: Field[] } {
  const stops: Stop[] = [];
  const fields: Field[] = [];
  const walk = (root: Document | ShadowRoot) => {
    for (const node of root.querySelectorAll("*")) {
      if (node.closest("[inert]")) continue;
      const field = isTextControl(node);
      const editable =
        node instanceof HTMLElement &&
        node.isContentEditable &&
        !node.parentElement?.isContentEditable;
      const tabIndex =
        node instanceof HTMLElement ||
        node instanceof SVGElement ||
        node instanceof MathMLElement
          ? node.tabIndex
          : -1;
      const stop =
        !node.matches(":disabled") &&
        (tabIndex >= 0 ||
          node.hasAttribute("tabindex") ||
          (node instanceof HTMLElement &&
            node.isContentEditable &&
            node.hasAttribute("contenteditable")));
      if (
        (field || editable || stop) &&
        node.checkVisibility({ visibilityProperty: true })
      ) {
        const box = rounded(node.getBoundingClientRect());
        if (field)
          fields.push([
            node.value,
            node.selectionStart,
            node.selectionEnd,
            node.selectionDirection,
            ...box,
          ]);
        if (editable) {
          const selection = root.getSelection?.() ?? null;
          // Range text omits explicit breaks; count them to distinguish the
          // caret on either side, while permitting equivalent text wrappers.
          const offset = (at: Node, index: number): Caret => {
            const range = document.createRange();
            range.setStart(node, 0);
            range.setEnd(at, index);
            const text =
              range.toString().length +
              range.cloneContents().querySelectorAll("br").length;
            // Text endpoints also have a native caret box, distinguishing
            // the end of one block line from the start of the next.
            // An element boundary has no native box; read the equivalent
            // adjacent text endpoint so anonymous wrappers remain irrelevant.
            const edge = (branch: Node | null, last: boolean): Node | null => {
              if (
                !branch ||
                branch.nodeType === Node.TEXT_NODE ||
                (branch instanceof Element && branch.localName === "br")
              )
                return branch;
              const children = [...branch.childNodes];
              if (last) children.reverse();
              for (const child of children) {
                const found = edge(child, last);
                if (found) return found;
              }
              return null;
            };
            let caretAt = at;
            let caretIndex = index;
            if (at.nodeType === Node.ELEMENT_NODE) {
              const children = [...at.childNodes];
              const next = children
                .slice(index)
                .map((child) => edge(child, false))
                .find(Boolean);
              const previous = children
                .slice(0, index)
                .reverse()
                .map((child) => edge(child, true))
                .find(Boolean);
              if (next instanceof Text) {
                caretAt = next;
                caretIndex = 0;
              } else if (previous instanceof Text) {
                caretAt = previous;
                caretIndex = previous.length;
              }
            }
            range.setStart(caretAt, caretIndex);
            range.collapse(true);
            return [text, ...rounded(range.getBoundingClientRect())];
          };
          const anchor = selection?.anchorNode;
          const focus = selection?.focusNode;
          const selected =
            !!selection &&
            !!anchor &&
            !!focus &&
            node.contains(anchor) &&
            node.contains(focus);
          fields.push([
            node.innerText,
            selected ? offset(anchor, selection.anchorOffset) : null,
            selected ? offset(focus, selection.focusOffset) : null,
            selected ? selection.direction : null,
            ...box,
          ]);
        }
        if (stop) stops.push([tabIndex, ...box]);
      }
      if (node.shadowRoot) walk(node.shadowRoot);
    }
  };
  walk(document);
  return { stops, fields };
}
