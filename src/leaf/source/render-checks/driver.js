/* Playwright's document-side driver for Leaf's browser probes.
 *
 * The driver is an init script rather than page-authored code. It starts the probe
 * module without awaiting it, exposes bounded polling facts to Playwright, and keeps
 * every probe invocation synchronous so a stopped page cannot strand Python inside
 * `evaluate`. Rendering waits hold on every document the driver runs in and
 * require no probe module load. */
(() => {
  if (globalThis.__leafRenderDriver) return;

  /** @type {{route: string, probes: Record<string, (...args: unknown[]) => unknown> | null, error: {reason: unknown} | null} | null} */
  let loading = null;

  // The block size each element whose tag declares `height` first shows before its
  // module marks it drawn (`lf-rendered`), read as the page arrives without holding it.
  // Delivery paints `height` as `data-lf-height` on each such element, empty where
  // the page states no height, so every one arrives with the parse. A ResizeObserver
  // delivers a box after the layout of the frame that paints it. An element first shown
  // already drawn gets no reading, since it never showed a box before drawing.
  /** @type {Map<Element, number>} */
  const undrawn = new Map();
  const shownUndrawn = new ResizeObserver((entries) => {
    for (const { target, borderBoxSize } of entries) {
      if (!target.classList.contains("lf-rendered")) {
        if (!target.checkVisibility()) continue;
        undrawn.set(target, borderBoxSize[0]?.blockSize ?? 0);
      }
      shownUndrawn.unobserve(target);
    }
  });
  /** @param {MutationRecord[]} records */
  const arrived = (records) => {
    for (const { addedNodes } of records)
      for (const node of addedNodes)
        if (node instanceof Element)
          for (const element of [node, ...node.querySelectorAll("[data-lf-height]")])
            if (element.hasAttribute("data-lf-height")) shownUndrawn.observe(element);
  };
  // Arrivals are read until the heights are, since Leaf's root draws the body again
  // in place of the parsed one once its widget modules load (records/leaf-root.js),
  // and the elements it draws are the ones that draw. A driver evaluated into a page
  // already drawn (`_ensure_driver`) sees no arrival.
  const arrivals = new MutationObserver(arrived);
  arrivals.observe(document, { childList: true, subtree: true });
  const undrawnHeights = () => {
    arrived(arrivals.takeRecords());
    arrivals.disconnect();
    shownUndrawn.disconnect();
    return undrawn;
  };

  // The probe module is served beside the page's Leaf entry, so a page served under a
  // revision path loads that revision's probes.
  const resolve = (/** @type {string} */ route) => {
    const entry = /** @type {HTMLScriptElement | null} */ (
      document.querySelector("script[data-lf-entry]")
    )?.dataset.lfEntry;
    return entry ? new URL(route.slice(1), new URL(entry, location.href)).href : route;
  };

  // Start this document's probe load if it has not begun, and say whether the module
  // has arrived. A failed load throws its error from here.
  const load = (/** @type {string} */ route) => {
    const href = resolve(route);
    if (loading?.route !== href) {
      /** @type {NonNullable<typeof loading>} */
      const current = { route: href, probes: null, error: null };
      loading = current;
      import(href).then(
        (probes) => {
          if (loading === current) current.probes = probes;
        },
        (error) => {
          if (loading === current) current.error = { reason: error };
        },
      );
    }
    // No runtime formatter can load when the probe module itself failed. Preserve
    // the native import exception, whose stack names the actual failing module.
    if (loading.error) throw loading.error.reason;
    return loading.probes !== null;
  };

  /** @type {import("../../../../browser/types/render-checks.js").RenderDriver["call"]} */
  const call = (request) => {
    const probe = loading?.probes?.[request.name];
    if (typeof probe !== "function")
      throw new TypeError(`unknown Leaf browser probe ${request.name}`);
    const result = probe(...request.args);
    if (
      result &&
      (typeof result === "object" || typeof result === "function") &&
      "then" in result &&
      typeof result.then === "function"
    )
      throw new TypeError(
        `Leaf browser probe ${request.name} must be synchronous; ` +
          "publish a synchronous reading or readiness fact instead",
      );
    return result;
  };

  let requestedFrame = 0;
  let presentedFrame = 0;

  // Ask the compositor for a rendering turn without handing page.evaluate a Promise
  // whose settlement depends on that turn. Playwright polls the synchronous fact
  // below, so its own deadline still runs when a stopped compositor never calls us
  // back. The turn counts as presented in a task queued from an IntersectionObserver
  // the animation-frame callback starts, so it is the whole update: its layout, the
  // ResizeObserver deliveries and loop notice that follow the callbacks, and the
  // update's IntersectionObserver deliveries, which Chrome and Firefox run in a task of
  // their own after a task queued from the animation frame itself. Observed from the
  // animation frame, the new observer's first notice is computed in that same update
  // and delivered with every other observer's.
  const requestFrame = () => {
    const requested = ++requestedFrame;
    requestAnimationFrame(() => {
      const delivered = new IntersectionObserver(() => {
        delivered.disconnect();
        setTimeout(() => {
          presentedFrame = Math.max(presentedFrame, requested);
        });
      });
      delivered.observe(document.documentElement);
    });
    return requested;
  };
  const framePresented = (/** @type {number} */ requested) =>
    presentedFrame >= requested;

  // The runtime's rendering facts for chrome and geometry (runtime/base/rendering.js).
  // Readers select quiet updates or require every preparation to have landed too.
  const renderingState = () => {
    const read = /** @type {HTMLScriptElement | null} */ (
      document.querySelector("script[data-lf-entry]")
    )?.lfRenderingState;
    if (!read) throw new Error("this document has no Leaf rendering reading");
    return read();
  };

  // Widget-quality comparison holds the entry while these authored boxes are laid
  // out. Leaf's root then draws the body again from the document as it stood
  // (records/leaf-root.js), so each captured element carries its place in the capture
  // as an attribute, which the root draws onto the element standing for it, and the
  // final reading compares that element.
  const FIRST_BOX = "data-render-first-box";
  /** @type {{ at: string, element: HTMLElement, width: number, height: number }[]} */
  let captured = [];
  const captureFirstBoxes = () => {
    /** @type {NodeListOf<HTMLElement>} */
    const elements = document.querySelectorAll("body *");
    captured = [...elements]
      .filter(
        (element) =>
          element.localName.startsWith("lf-") &&
          !element.closest(".lf-chrome, [data-lf-runtime]"),
      )
      .map((element, place) => {
        const at = String(place);
        element.setAttribute(FIRST_BOX, at);
        const { width, height } = element.getBoundingClientRect();
        return { at, element, width, height };
      });
  };
  /** @returns {import("../../../../browser/types/render-checks.js").FirstBox[]} */
  const firstBoxes = () =>
    captured.map(({ at, element, width, height }) => ({
      element:
        /** @type {HTMLElement | null} */ (
          document.querySelector(`[${FIRST_BOX}="${at}"]`)
        ) ?? element,
      width,
      height,
    }));

  globalThis.__leafRenderDriver = Object.freeze({
    load,
    call,
    requestFrame,
    framePresented,
    renderingState,
    undrawnHeights,
    captureFirstBoxes,
    firstBoxes,
  });
})();
