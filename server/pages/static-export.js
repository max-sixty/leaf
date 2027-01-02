/* The page an export's document draws, as one HTML file that runs no script
   (`exporting.ts`). Playwright adds this before the page's own
   scripts, so it hears each shadow root the page attaches, closed ones included. Each
   step below runs once the page says it is ready, and the page is ready again before
   the next: `unfold`, until it finds no fold left, then `refold`, then `document`,
   which writes the file.

   A fold is a closed <details>, which the file's reader can still open by its summary.
   So the file holds what each fold draws once open, such as a collapsed diff file's
   lines.
   Refolding puts each fold back as it was, gives the page the file's layout, and lets the
   page answer, so a control that shows whether folds are open, such as a diff's
   expand-all, says what it said.

   A view an author wrote that isn't shown, such as an unopened tab or a deck's later
   card, is plain `hidden`, and only a script opens it. What a widget folds until it is
   found, such as the files a diff leaves to its navigator, opens to the browser's
   find-in-page, but nothing in the file says it is there. So `unfold` finds each of
   those in turn, and the file shows both, and
   reads as a page the runtime can't run in does (`fault`, prepaint.ts): the root isn't
   marked interactive, and each sheet lays its widget out as it does there, the views one
   after another under their names and a gloss's explanation beside its phrase. What
   would have opened a view is left out. A view a widget made for itself, such as a text
   document's Source, holds the same words as the one shown, so it stays shut.

   The file keeps what the runtime drew and leaves out what only a script can work:
   Leaf's chrome, every script and inline handler, the key shortcuts elements name, and
   noscript fallbacks, which would draw beside the page with scripts off. The widgets
   that record what the user does have left out what asks for it (`WidgetHost`). Any
   other button or field that only a script would answer stays, shut and saying why
   (`shared/copied-controls.ts`). Every recording gets the browser's controls, since no
   script is left to play it, and a canvas becomes an image of the pixels a script drew
   on it. Each embedded body's URL, and each object URL a script made, becomes a data
   URL of its bytes, so images, fonts and recordings show wherever the markup and its
   CSS name them. No browser lets a link open a data URL, so a link to one of the page's
   own files saves that file instead.

   Some of what the page shows lives outside its markup, and goes into the markup
   first. Serializing writes attributes, not the properties a script set, so a
   control's checked state, value and selection become attributes. A root's adopted
   sheets become style elements at its end, where adoption ranks them; a browser keeps
   no source text for them, so they are written as it parsed them, less any `@scope`
   whose root the file doesn't hold, such as the chrome's. A custom highlight's ranges
   become spans (`markHighlights`).

   An age (`lf-age`, browser/runtime/age.js) can't tick in a file that runs no script,
   so the file says when instead: the time its author wrote in it, else its clock time,
   which names its zone. A date says nothing more, since its author writes it in the age
   or beside it. The age the element drew is left out.

   `:state()` holds only for a custom element a script defined (such as `leaf-text`), and
   none runs in the file. So each element matching any `:state()` named in the file's CSS
   carries `data-lf-defined` listing those custom states, and the file's CSS reads them
   from there, as it reads `::highlight()` from the spans. */
(() => {
  /** @type {Map<Element, ShadowRoot>} */
  const attached = new Map();
  const attachShadow = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (/** @type {ShadowRootInit} */ init) {
    const root = attachShadow.call(this, init);
    attached.set(this, root);
    return root;
  };

  // Every tree the page shows: the document and each shadow root under it, those the
  // parser attached from authored declarative markup included.
  function trees() {
    /** @type {(Document | ShadowRoot)[]} */
    const found = [document];
    for (const tree of found)
      for (const element of tree.querySelectorAll("*")) {
        const root = element.shadowRoot ?? attached.get(element);
        if (root) found.push(root);
      }
    return found;
  }

  // A <details> fires `toggle`, and a box takes its size, at the next rendering update,
  // so the page's readiness after it covers the work a step starts.
  const nextRendering = () =>
    new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve)));

  // Each fold as it stood when first seen, which `refold` puts back. A fold is seen
  // once, so a widget that closes one again doesn't send `unfold` round for ever, and
  // the state put back is the page's, wherever opening one fold closed another, as a
  // named <details> group does.
  /** @type {Map<HTMLDetailsElement, boolean>} */
  const folds = new Map();
  // Every view an author wrote and every box folded until found, which `unfold` opens so
  // that it draws what it holds. Each is seen once, as a fold is. The page's scripts run
  // until the file is written, so `serialize` opens each again, whatever shut it.
  /** @type {Set<Element>} */
  const views = new Set();
  /** @param {Element} view */
  function openView(view) {
    view.removeAttribute("hidden");
    view.removeAttribute("inert");
  }
  async function unfold() {
    let opened = 0;
    for (const tree of trees()) {
      for (const view of tree.querySelectorAll("[data-lf-view]")) {
        if (views.has(view)) continue;
        if (view.closest("[data-lf-views]")?.hasAttribute("data-lf-gen")) continue;
        views.add(view);
        if (view.hasAttribute("hidden")) opened++;
        openView(view);
      }
      for (const fold of tree.querySelectorAll("details")) {
        if (folds.has(fold)) continue;
        folds.set(fold, fold.open);
        if (!fold.open) opened++;
        fold.open = true;
      }
      for (const found of tree.querySelectorAll('[hidden="until-found"]')) {
        if (views.has(found) || opened) continue;
        views.add(found);
        found.dispatchEvent(new Event("beforematch", { bubbles: true }));
        openView(found);
        opened++;
      }
    }
    await nextRendering();
    return opened;
  }
  // What stands in the page and only a script can work: the icon's seat, and what a
  // view switcher draws to open one of its views.
  const IDLE = "lf-icon, [data-lf-views] > [data-lf-offer]";
  async function refold() {
    for (const [fold, open] of folds) fold.open = open;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    // The page takes the file's layout here, so what measures itself, such as a chart or a
    // contents map, settles in it before `document` reads the page. A page that started
    // after reporting an error keeps `data-lf-startup-error`, which without the mark would
    // say it couldn't start (prepaint.ts), so that goes too.
    for (const idle of document.querySelectorAll(IDLE)) idle.setAttribute("hidden", "");
    for (const mark of ["data-lf-interactive", "data-lf-startup-error"])
      document.documentElement.removeAttribute(mark);
    await nextRendering();
  }

  // `DRAWING_EMBEDDED` (exporting.ts), or an object URL.
  const EMBEDDED_URL = /(?:blob:|http:\/\/leaf\.localhost\/embedded\/)[^\s"'()<>,#]+/g;
  const STATE = /:state\(\s*([\w-]+)\s*\)/g;
  /** @param {string} css */
  const withoutScript = (css) =>
    css
      .replace(STATE, '[data-lf-defined~="$1"]')
      .replace(/::highlight\(\s*([\w-]+)\s*\)/g, ' [data-lf-highlight~="$1"]');
  /** @param {string} value */
  const quoted = (value) =>
    `"${value.replaceAll("&", "&amp;").replaceAll('"', "&quot;")}"`;

  // A custom highlight paints ranges no markup holds, such as a suggestion's changed
  // words (lf-suggestion.js) or a text document's syntax color. Each range's text goes
  // into a span the file's CSS selects in place of `::highlight()`; a span is phrasing
  // content, so a suggestion's slot keeps its inline form (base.css).
  function markHighlights() {
    /** @type {Map<Text, {start: number, end: number, name: string}[]>} */
    const marks = new Map();
    for (const [name, highlight] of CSS.highlights)
      for (const painted of highlight) {
        const range = document.createRange();
        range.setStart(painted.startContainer, painted.startOffset);
        range.setEnd(painted.endContainer, painted.endOffset);
        const walker = document.createTreeWalker(
          range.commonAncestorContainer,
          NodeFilter.SHOW_TEXT,
        );
        /** @type {Node | null} */
        let node = walker.currentNode;
        for (; node; node = walker.nextNode()) {
          if (!(node instanceof Text) || !range.intersectsNode(node)) continue;
          const start = node === range.startContainer ? range.startOffset : 0;
          const end = node === range.endContainer ? range.endOffset : node.length;
          if (start < end)
            marks.set(node, [...(marks.get(node) ?? []), { start, end, name }]);
        }
      }
    for (const [text, held] of marks) {
      // Cut from the end, so each offset still counts from the node's start.
      const cuts = [...new Set(held.flatMap(({ start, end }) => [start, end]))]
        .filter((cut) => cut > 0 && cut < text.length)
        .sort((a, b) => b - a);
      /** @type {[number, Text][]} */
      const pieces = cuts.map((cut) => [cut, text.splitText(cut)]);
      pieces.push([0, text]);
      for (const [start, piece] of pieces) {
        const end = start + piece.length;
        const names = held
          .filter((mark) => mark.start <= start && end <= mark.end)
          .map(({ name }) => name);
        if (!names.length) continue;
        const span = document.createElement("span");
        span.dataset.lfHighlight = [...new Set(names)].join(" ");
        piece.replaceWith(span);
        span.append(piece);
      }
    }
  }

  // A canvas shows only what a script drew on it, so the file holds an image of those
  // pixels, its fallback content as the image's text. One holding another origin's
  // pixels can't be read, and stays a canvas showing its fallback content.
  /** @param {HTMLCanvasElement} canvas */
  function pictureCanvas(canvas) {
    let pixels;
    try {
      pixels = canvas.toDataURL();
    } catch {
      return;
    }
    const image = document.createElement("img");
    for (const { name, value } of canvas.attributes) image.setAttribute(name, value);
    image.alt = canvas.textContent.trim();
    image.src = pixels;
    canvas.replaceWith(image);
  }

  /** @param {Document | ShadowRoot} tree @param {CSSStyleSheet} sheet */
  function adoptedStyle(tree, sheet) {
    const style = document.createElement("style");
    if (sheet.media.mediaText) style.media = sheet.media.mediaText;
    style.textContent = Array.from(sheet.cssRules)
      .filter(
        (rule) =>
          !(
            rule instanceof CSSScopeRule &&
            rule.start &&
            !tree.querySelector(rule.start)
          ),
      )
      .map((rule) => rule.cssText)
      .join("\n");
    return style;
  }

  async function staticDocument() {
    // The page's runtime modules, by the names the export's import map gives them.
    const { clockTime, isCalendarDate } =
      await import("leaf:/runtime/shared/clock-time.js");
    const { shutControls } = await import("leaf:/runtime/shared/copied-controls.js");
    const { grounds, growing, unmarkedScrollers } =
      await import("leaf:/runtime/dom/paper-marks.js");
    // The name of the page file behind each embedded URL, from the document's own table,
    // which leaves out scripts and stylesheets.
    const bundled = document.querySelector("script[data-lf-offline]");
    if (!bundled) throw new Error("The export carries no resource table");
    /** @type {[string, string][]} */
    const files = Object.entries(JSON.parse(bundled.textContent).resources);
    const names = new Map(
      files.map(([path, url]) => [url, path.slice(path.lastIndexOf("/") + 1)]),
    );
    for (const node of document.querySelectorAll(
      `.lf-chrome, body [data-lf-runtime], ${IDLE}`,
    ))
      node.remove();
    const scrollers = unmarkedScrollers();
    for (const box of growing(scrollers))
      box.setAttribute("data-lf-grows-on-paper", "");
    for (const box of scrollers) box.setAttribute("data-lf-opens-on-paper", "");
    for (const [el, ink] of grounds()) el.setAttribute("data-lf-ground-on-paper", ink);
    // The grounds were read in the light scheme, which a page that asks for its reader's
    // preference leaves for a dark one.
    const saving = document.createElement("style");
    saving.textContent =
      "@media print and (prefers-color-scheme: dark) { body { print-color-adjust: economy } }";
    document.body.append(saving);
    markHighlights();
    const shown = trees().filter(
      (tree) => !(tree instanceof ShadowRoot && tree.host.localName === "lf-age"),
    );
    for (const tree of shown) {
      for (const age of tree.querySelectorAll("lf-age")) {
        const when = age.getAttribute("datetime");
        if (!age.textContent.trim() && !isCalendarDate(when))
          age.textContent = clockTime(when);
      }
      for (const node of tree.querySelectorAll(
        "script, noscript, link[rel~=modulepreload]",
      ))
        node.remove();
      for (const media of tree.querySelectorAll("video, audio"))
        media.setAttribute("controls", "");
      for (const canvas of tree.querySelectorAll("canvas")) pictureCanvas(canvas);
      for (const link of tree.querySelectorAll("a[href], area[href]")) {
        const [url = ""] = (link.getAttribute("href") ?? "").split("#");
        if (url.search(EMBEDDED_URL) === 0 && !link.getAttribute("download"))
          link.setAttribute("download", names.get(url) ?? "");
      }
      for (const input of tree.querySelectorAll("input"))
        if (input.type === "checkbox" || input.type === "radio")
          input.toggleAttribute("checked", input.checked);
        else if (input.type !== "file") input.setAttribute("value", input.value);
      for (const area of tree.querySelectorAll("textarea")) {
        area.textContent = area.value;
        // The field's stylesheet reads whether a hint is showing, which its script did.
        if (area.ariaPlaceholder) area.placeholder = area.ariaPlaceholder;
      }
      for (const option of tree.querySelectorAll("option"))
        option.toggleAttribute("selected", option.selected);
      shutControls(tree);
      const end = tree === document ? document.body : tree;
      for (const sheet of tree.adoptedStyleSheets)
        end.append(adoptedStyle(tree, sheet));
    }
    const html = document.documentElement;
    const roots = shown.filter((tree) => tree instanceof ShadowRoot);
    const serialize = () => {
      views.forEach(openView);
      return `<!doctype html><html${Array.from(
        html.attributes,
        ({ name, value }) => ` ${name}=${quoted(value)}`,
      ).join("")}>${html.getHTML({ shadowRoots: roots })}</html>`;
    };

    /** @type {Map<string, Promise<Blob>>} */
    const bodies = new Map();
    /** @param {string} url */
    const body = (url) => {
      let read = bodies.get(url);
      if (!read)
        bodies.set(url, (read = window.fetch(url).then((answer) => answer.blob())));
      return read;
    };
    // The stylesheets embedded URLs hold, which the markup or another of them imports.
    /** @type {Map<string, string>} */
    const sheets = new Map();
    /** @type {(text: string) => Promise<unknown>} */
    const findSheets = (text) =>
      Promise.all(
        [...new Set(text.match(EMBEDDED_URL))].map(async (url) => {
          if (sheets.has(url)) return;
          const blob = await body(url);
          if (blob.type !== "text/css" || sheets.has(url)) return;
          const css = await blob.text();
          sheets.set(url, css);
          await findSheets(css);
        }),
      );
    await findSheets(serialize());

    const styles = shown.flatMap((tree) => [...tree.querySelectorAll("style")]);
    const states = new Set(
      [...styles.map((style) => style.textContent), ...sheets.values()].flatMap((css) =>
        Array.from(css.matchAll(STATE), ([, name]) => name),
      ),
    );
    for (const tree of shown)
      for (const element of tree.querySelectorAll("*")) {
        // Only a script answers an inline handler or a shortcut.
        for (const name of element.getAttributeNames())
          if (
            (name.startsWith("on") && name in element) ||
            name === "aria-keyshortcuts" ||
            name === "autofocus"
          )
            element.removeAttribute(name);
        if (
          states.size > 0 &&
          (element.localName.includes("-") || element.hasAttribute("is"))
        ) {
          const matched = [...states].filter((name) =>
            element.matches(`:state(${name})`),
          );
          if (matched.length > 0)
            element.setAttribute("data-lf-defined", matched.join(" "));
        }
      }
    for (const style of styles) style.textContent = withoutScript(style.textContent);
    for (const [url, css] of sheets) sheets.set(url, withoutScript(css));

    /** @type {Map<string, Promise<string>>} */
    const dataUrls = new Map();
    /** @param {string} url */
    const dataUrl = (url) => {
      let written = dataUrls.get(url);
      if (!written)
        dataUrls.set(
          url,
          (written = (async () => {
            const blob = await body(url);
            const css = sheets.get(url);
            const bytes =
              css === undefined
                ? new Uint8Array(await blob.arrayBuffer())
                : new window.TextEncoder().encode(await inline(css));
            return `data:${blob.type};base64,${bytes.toBase64()}`;
          })()),
        );
      return written;
    };
    /** @param {string} text @returns {Promise<string>} */
    const inline = async (text) => {
      const urls = [...new Set(text.match(EMBEDDED_URL))];
      const written = new Map(
        await Promise.all(
          urls.map(async (url) => /** @type {const} */ ([url, await dataUrl(url)])),
        ),
      );
      return text.replace(EMBEDDED_URL, (url) => written.get(url) ?? url);
    };
    const written = await inline(serialize());
    // A bundle of Leaf's travels with its licenses, such as the maths font's.
    const table = new Map(files);
    const notices = await Promise.all(
      files
        .filter(([path, url]) => path.startsWith("/vendor/") && dataUrls.has(url))
        .map(([path]) => table.get(path.replace(/\.\w+$/, ".LICENSES.txt")))
        .filter((url) => url !== undefined)
        .map(async (url) => `<!--\n${await (await body(url)).text()}-->`),
    );
    return written + notices.join("");
  }
  Object.defineProperty(globalThis, "__leafStaticExport", {
    value: { unfold, refold, document: staticDocument },
  });
})();
