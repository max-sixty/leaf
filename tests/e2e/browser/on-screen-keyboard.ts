/** A keyboard drawn over the window, as Safari draws one: once a page starts with this,
 *  `__cover(height, pan)` raises it that far, with the window panned up behind it by
 *  `pan`. While it is up, a tap's click comes with no
 *  `pointerup` before it where `__releaseLate` is set, as Safari on iOS 27 can send it. */
export const OVERLAID_KEYBOARD = `(() => {
  const { get } = Object.getOwnPropertyDescriptor(VisualViewport.prototype, "height");
  let covered = 0;
  let panned = 0;
  Object.defineProperty(VisualViewport.prototype, "height", {
    get() { return get.call(this) - covered; },
  });
  for (const name of ["offsetTop", "pageTop"]) {
    const { get } = Object.getOwnPropertyDescriptor(VisualViewport.prototype, name);
    Object.defineProperty(VisualViewport.prototype, name, {
      get() { return get.call(this) + panned; },
    });
  }
  window.__cover = (height, pan = 0) => {
    covered = height;
    panned = pan;
    visualViewport.dispatchEvent(new Event("resize"));
  };
  addEventListener(
    "pointerup",
    (event) => window.__releaseLate && event.stopImmediatePropagation(),
    true,
  );
})()`;
