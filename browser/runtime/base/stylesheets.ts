/* The layer's constructed stylesheets: shared chrome and marks, with actual annotation
   sheets only when delivery selected the overlay renderer. The document adopts the
   chrome; the document and every shadow stage adopt the marks.

   Delivery lists each non-empty immutable sheet (or blob URL in an offline export) in
   `script[data-lf-runtime][data-lf-preload-urls]` (`deliveryPreloadUrls` in
   server/serving/delivery.ts), and `prepaint.js` starts fetching them at parse time so
   every engine downloads each sheet once without CSSOM round-tripping (WebKit never
   matches `rel="preload" as="fetch"` with `fetch()`). The sheet objects exist
   synchronously so shadow stages and text fields can adopt `marksSheet`;
   `loadSheets()` fills them from `window.lfPreloadReads` before boot adopts them. */
export const chromeSheet = new CSSStyleSheet();

// The chrome sheet's shared vocabulary: every class with which a rule outside its
// `:where(.lf-chrome)` block reaches an element in the page, apart from the guard's
// pattern for a control wearing any class of Leaf's, and not the classes it exempts
// with `:not()` (chrome-guard.css).
// Every other class it names is private to the chrome (chrome.css's header), so a name a
// widget or page coins cannot meet a private rule. Writing a rule outside the block
// widens the widget contract; this list is where that is decided, and the render suite
// (test_a_coined_class_cannot_reach_the_chromes_rules) holds the sheet to it both ways.
export const chromeSharedClasses = Object.freeze(["lf-ui"]);
export const marksSheet = new CSSStyleSheet();
export const annotationSheet = new CSSStyleSheet();

/** Fills the layer's sheets, once the theme the document links has loaded too, so that
 *  no reading of computed style at the first draw goes without the theme. */
export async function loadSheets(): Promise<void> {
  const reads = (window.lfPreloadReads ?? []).filter(([kind]) => kind !== "registry");
  const theme = document.querySelector<HTMLLinkElement>(
    "link[rel=stylesheet][data-lf-runtime]",
  );
  const [texts] = await Promise.all([
    Promise.all(reads.map(([, read]) => read)),
    theme && !theme.sheet ? window.lfThemeSettled : undefined,
  ]);
  const sheets = {
    chrome: chromeSheet,
    marks: marksSheet,
    annotations: annotationSheet,
  };
  for (const [name, sheet] of Object.entries(sheets))
    sheet.replaceSync(texts.filter((_, i) => reads[i]![0] === name).join(""));
}
