/* Compiled from stylesheets.ts by build/typescript.mjs; edit that file. */ /* The layer's constructed stylesheets: shared chrome and marks, with actual annotation
   sheets only when delivery selected the overlay renderer. The document adopts the
   chrome; the document and every shadow stage adopt the marks.

   Every delivery carries their text in the document (`deliverySheets` in
   server/serving/delivery.ts), and this module constructs them once as it evaluates,
   with no request and no await. */
const loadSheets = () => {
  const delivery = document.querySelector(
    'script[type="application/json"][data-lf-runtime][data-lf-sheets]',
  );
  if (!delivery) throw new Error("The document has no runtime stylesheets");
  const text                                                          = JSON.parse(
    delivery.textContent,
  );
  const constructed = (rules        ) => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(rules);
    return sheet;
  };
  return {
    chrome: constructed(text.chrome),
    marks: constructed(text.marks),
    annotations: text.annotations ? [constructed(text.annotations)] : [],
  };
};

const sheets = loadSheets();

export const chromeSheet = sheets.chrome;

// The chrome sheet's shared vocabulary: every class a rule outside its `:where(.lf-chrome)`
// block names, and so every class with which that sheet reaches an element in the page,
// apart from the guard's pattern for a control wearing any class of Leaf's
// (chrome-guard.css).
// Every other class it names is private to the chrome (chrome.css's header), so a name a
// widget or page coins cannot meet a private rule. Writing a rule outside the block
// widens the widget contract; this list is where that is decided, and the render suite
// (test_a_coined_class_cannot_reach_the_chromes_rules) holds the sheet to it both ways.
export const chromeSharedClasses = Object.freeze(["lf-ui"]);
export const marksSheet = sheets.marks;
export const annotationSheets = sheets.annotations;
