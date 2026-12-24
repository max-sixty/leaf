/**
 * Thread-message standalone document assembly (`messagePage`)
 * (`src/leaf/pages/render_check/messages.py`).
 */
import * as parse5 from "parse5";
import {
  elementAttrs,
  type HtmlNode,
  isHtmlElement,
  scriptKind,
} from "../source/html";

interface OffsetSpan {
  readonly start: number;
  readonly end: number;
}

/**
 * Wrap a thread message's HTML markup in a standalone column document with a
 * strict CSP and every non-data `<script>` removed (`messages.py:message_page`).
 */
export const messagePage = (markup: string): string => {
  let source =
    '<!doctype html><html lang="en"><head><title>Message</title>' +
    '<meta http-equiv="Content-Security-Policy"' +
    ' content="script-src \'self\' \'unsafe-eval\'; frame-src \'self\'"></head>' +
    `<body><main class="layout-column">${markup}</main></body></html>`;

  const tree = parse5.parse(source, { sourceCodeLocationInfo: true });
  const spans: Array<OffsetSpan> = [];

  const walk = (node: HtmlNode): void => {
    if (isHtmlElement(node)) {
      if (node.tagName === "script") {
        const loc = node.sourceCodeLocation;
        if (loc !== undefined && loc !== null) {
          const kind = scriptKind(elementAttrs(node));
          if (kind !== "data") {
            const endOffset = loc.endTag?.endOffset ?? loc.startTag?.endOffset ?? loc.endOffset;
            const startOffset = loc.startTag?.startOffset ?? loc.startOffset;
            spans.push({ start: startOffset, end: endOffset });
          }
        }
      }
      if (node.tagName === "template" && "content" in node) {
        walk(node.content);
      }
    }
    if ("childNodes" in node) {
      for (const child of node.childNodes) walk(child);
    }
  };
  walk(tree);

  spans.sort((a, b) => b.start - a.start);
  for (const span of spans) {
    source = source.slice(0, span.start) + source.slice(span.end);
  }
  return source;
};
