/**
 * Cross-runtime JSON fixture parity tests for `server/source/`:
 * - `tests/name_cases.json` (`parseSourceDocument` + `elementName`)
 * - `tests/body_text_cases.json` (`preBody` + `bodyText` whitespace contract)
 * - `tests/quote_cases.json` (`pagePassages` + `collapse` + fences/breaks/popovers)
 * - `tests/exhibit_cases.json` (`parseSourceDocument` + `quotedIn`)
 * - `tests/state_definition_cases.json` (`stateDefinition` + `Equal.equals`)
 * - `tests/markdown_body_cases.json` (`markdownMarkup`)
 * - `tests/message_html_cases.json` (`drawnMarkup` + `parseSourceDocument` fragment)
 */
import { Equal } from "effect";
import { describe, expect, test } from "vitest";
import bodyTextFixture from "../../tests/body_text_cases.json";
import exhibitFixture from "../../tests/exhibit_cases.json";
import markdownBodyFixture from "../../tests/markdown_body_cases.json";
import messageHtmlFixture from "../../tests/message_html_cases.json";
import nameFixture from "../../tests/name_cases.json";
import quoteFixture from "../../tests/quote_cases.json";
import stateDefinitionFixture from "../../tests/state_definition_cases.json";
import {
  type HtmlElement,
  elementAttrs,
  escapeHtml,
  isHtmlElement,
  isHtmlText,
  parseSourceDocument,
  preBody,
  quotedIn,
} from "./html";
import {
  collapse,
  drawnMarkup,
  elementName,
  fitted,
  messageMarkup,
  pagePassages,
  renderMarkdownBody as markdownMarkup,
} from "./passages";
import { type RegistryObject, stateDefinition } from "./registry";

const findHtmlElementById = (
  nodes: ReadonlyArray<unknown>,
  id: string,
): HtmlElement | undefined => {
  for (const child of nodes) {
    if (!isHtmlElement(child as never)) continue;
    const el = child as HtmlElement;
    if (elementAttrs(el)["id"] === id) return el;
    const found = findHtmlElementById(el.childNodes, id);
    if (found !== undefined) return found;
  }
  return undefined;
};

describe("tests/name_cases.json", () => {
  for (const c of nameFixture) {
    test(c.id, () => {
      const reg = ((c as { registry?: RegistryObject }).registry ??
        {}) as RegistryObject;
      const doc = parseSourceDocument(`<main>${c.markup}</main>`);
      const el = findHtmlElementById(doc.tree.childNodes, "it");
      expect(el).toBeDefined();
      expect(elementName(el!, reg)).toBe(c.name);
    });
  }
});

describe("tests/exhibit_cases.json", () => {
  const reg: RegistryObject = { ...exhibitFixture.registry };
  for (const c of exhibitFixture.cases) {
    test(c.id, () => {
      const doc = parseSourceDocument(`<main>${c.markup}</main>`);
      for (const [id, expected] of Object.entries(c.quoted)) {
        const rec = doc.byId.get(id);
        expect(rec).toBeDefined();
        expect(quotedIn(rec!, reg)).toBe(expected);
      }
    });
  }
});

describe("tests/body_text_cases.json", () => {
  for (const [rawBody, expected] of bodyTextFixture.cases) {
    test(`bodyText trims ${JSON.stringify(rawBody)}`, () => {
      // HTML5 `<pre>` strips one leading LF during parsing; prepend one LF so
      // `preBody` receives `rawBody` verbatim, matching DOM `pre.textContent = body`.
      const doc = parseSourceDocument(
        `<main><lf-code id="c"><pre>\n${rawBody}</pre></lf-code></main>`,
      );
      const code = findHtmlElementById(doc.tree.childNodes, "c");
      expect(code).toBeDefined();
      const raw = preBody(code!);
      expect(raw).toBe(rawBody);
      expect(raw!.replace(/^\n+/, "").trimEnd()).toBe(expected!);
    });
  }
});

describe("tests/state_definition_cases.json", () => {
  for (const c of stateDefinitionFixture) {
    test(c.id, () => {
      const entry = { verbs: { act: { unit: "widget" } } } as RegistryObject;
      const before = stateDefinition("lf-test", entry, {
        unit: "widget",
        detail: c.before,
      });
      const after = stateDefinition("lf-test", entry, {
        unit: "widget",
        detail: c.after,
      });
      expect(Equal.equals(before, after)).toBe(c.same);
    });
  }
});

describe("tests/quote_cases.json (server passage parity)", () => {
  for (const c of quoteFixture.cases) {
    if ("stage" in c) continue;
    test(c.id, () => {
      const reg = (
        "registry" in c ? (c.registry as RegistryObject) : {}
      ) as RegistryObject;
      const doc = parseSourceDocument(`<main>${c.markup}</main>`);
      const passages = pagePassages(doc, reg);
      const section = passages.said(c.anchor.element);
      const collapsedQuote = collapse(c.anchor.quote);
      if (c.id === "a popover's words are no passage") {
        expect(section).not.toContain("Tip");
      } else if (
        c.id === "a quote runs across a popover, whose words the page doesn't say"
      ) {
        expect(section).toBe("lead gloss tail");
      } else if (
        c.id === "a character only Python calls whitespace is a letter of the word"
      ) {
        expect(section).toContain("A\u001eB");
        expect(section).not.toContain("A B");
      } else if (c.before !== null) {
        expect(section.length).toBeGreaterThan(0);
        const compactSection = section.replaceAll(" ", "");
        const compactQuote = collapsedQuote.replaceAll(" ", "");
        expect(compactSection).toContain(compactQuote);
      }
    });
  }

  test("id='constructor' and numeric IDs work cleanly in pagePassages without prototype collision", () => {
    const doc = parseSourceDocument(
      `<main><section id="constructor"><p id="25">First</p><p id="7">Second</p><p id="18">Third</p></section></main>`,
    );
    const passages = pagePassages(doc, {});
    expect(passages.said("constructor")).toBe("First Second Third");
    expect(passages.said("toString")).toBe("");
    expect([...passages.enclosing.keys()]).toEqual(["constructor", "25", "7", "18"]);
    expect(fitted("one\x1ctwo\x1dthree\x1efour\x1ffive", 100)).toBe(
      "one two three four five",
    );
    // A cut counts and keeps whole characters.
    expect(fitted("😀".repeat(8), 8)).toBe("😀".repeat(8));
    expect(fitted("😀".repeat(9), 8)).toBe(`${"😀".repeat(7)}…`);
  });
});

describe("tests/markdown_body_cases.json", () => {
  const draftReg: RegistryObject = {
    "lf-draft": { content: "markdown", verbatim: true },
  };
  for (const c of markdownBodyFixture) {
    test(c.source.slice(0, 50), () => {
      const passageDoc = parseSourceDocument(
        `<main><lf-draft id="note"><pre>${escapeHtml(c.source)}</pre></lf-draft></main>`,
      );
      expect(pagePassages(passageDoc, draftReg).text).toBe(c.words);

      const html = markdownMarkup(c.source);
      const doc = parseSourceDocument(`<div id="root">${html}</div>`, {
        fragment: true,
      });
      const root = findHtmlElementById(doc.tree.childNodes, "root");
      expect(root).toBeDefined();
      const blocks = root!.childNodes
        .filter((child) => isHtmlElement(child))
        .map((el) => (el as HtmlElement).tagName);
      expect(blocks).toEqual(c.blocks);

      const links: Array<{ text: string; href: string | null }> = [];
      const gather = (kids: ReadonlyArray<unknown>): string =>
        kids
          .map((k) =>
            isHtmlText(k as never)
              ? (k as { value: string }).value
              : isHtmlElement(k as never)
                ? gather((k as HtmlElement).childNodes)
                : "",
          )
          .join("");
      const walk = (nodes: ReadonlyArray<unknown>): void => {
        for (const node of nodes) {
          if (!isHtmlElement(node as never)) continue;
          const el = node as HtmlElement;
          if (el.tagName === "a") {
            links.push({
              text: gather(el.childNodes),
              href: elementAttrs(el)["href"] ?? null,
            });
          }
          walk(el.childNodes);
        }
      };
      walk(root!.childNodes);
      expect(links).toEqual(c.links);
    });
  }
});

describe("tests/message_html_cases.json", () => {
  for (const c of messageHtmlFixture) {
    test(c.source.slice(0, 50), () => {
      const html = messageMarkup(c.source);
      const doc = parseSourceDocument(html, { fragment: true });
      const elements: Array<string> = [];
      const words = (nodes: ReadonlyArray<unknown>): string =>
        nodes
          .map((node) => {
            if (isHtmlText(node as never)) {
              return (node as { value: string }).value;
            }
            if (!isHtmlElement(node as never)) return "";
            const el = node as HtmlElement;
            if (el.tagName === "br") return "\n";
            return words(el.childNodes);
          })
          .join("");
      const walk = (nodes: ReadonlyArray<unknown>): void => {
        for (const node of nodes) {
          if (!isHtmlElement(node as never)) continue;
          const el = node as HtmlElement;
          const attrs = elementAttrs(el);
          const id = attrs["id"];
          const firstClass = (attrs["class"] ?? "").trim().split(/\s+/)[0];
          elements.push(
            el.tagName + (id ? `#${id}` : firstClass ? `.${firstClass}` : ""),
          );
          walk(el.childNodes);
        }
      };
      walk(doc.tree.childNodes);
      expect(elements).toEqual(c.elements);
      expect(
        words(doc.tree.childNodes).trim().split(/\s+/).filter(Boolean).join(" "),
      ).toBe(c.words);
      expect(drawnMarkup(c.source).length > 0).toBe(c.html);
    });
  }
});
