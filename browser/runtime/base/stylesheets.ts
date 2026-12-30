/* The layer's constructed stylesheets: shared chrome and marks, with actual annotation
   sheets only when delivery selected the overlay renderer. The document adopts the
   chrome; the document and every shadow stage adopt the marks.

   Delivery preloads each non-empty sheet as an immutable asset (or blob URL in an
   offline export) via `link[data-lf-runtime][data-lf-sheet]` (`deliverySheetLinks` in
   server/serving/delivery.ts). The sheet objects exist synchronously so shadow stages
   and text fields can adopt `marksSheet`; `loadSheets()` fills them before boot adopts
   them on the document. */
export const chromeSheet = new CSSStyleSheet();

// The chrome sheet's shared vocabulary: every class a rule outside its `:where(.lf-chrome)`
// block names, and so every class with which that sheet reaches an element in the page,
// apart from the guard's pattern for a control wearing any class of Leaf's
// (chrome-guard.css).
// Every other class it names is private to the chrome (chrome.css's header), so a name a
// widget or page coins cannot meet a private rule. Writing a rule outside the block
// widens the widget contract; this list is where that is decided, and the render suite
// (test_a_coined_class_cannot_reach_the_chromes_rules) holds the sheet to it both ways.
export const chromeSharedClasses = Object.freeze(["lf-ui"]);
export const marksSheet = new CSSStyleSheet();
export const annotationSheets: readonly CSSStyleSheet[] =
  document.body?.getAttribute("data-annotations") === "page"
    ? []
    : [new CSSStyleSheet()];

export async function loadSheets(): Promise<void> {
  const links = [
    ...document.querySelectorAll<HTMLLinkElement>(
      "link[data-lf-runtime][data-lf-sheet][href]",
    ),
  ];
  if (links.length === 0) {
    throw new Error("The document has no runtime stylesheets");
  }
  const texts = await Promise.all(
    links.map(async (link) => {
      const response = await window.fetch(link.href);
      if (!response.ok) {
        throw new Error(
          `leaf: ${link.dataset.lfSheet} stylesheet failed to load (${response.status})`,
        );
      }
      return {
        sheet: link.dataset.lfSheet,
        text: await response.text(),
      };
    }),
  );
  const join = (name: string) =>
    texts
      .filter((item) => item.sheet === name)
      .map((item) => item.text)
      .join("");
  chromeSheet.replaceSync(join("chrome"));
  marksSheet.replaceSync(join("marks"));
  if (annotationSheets[0]) annotationSheets[0].replaceSync(join("annotations"));
}
