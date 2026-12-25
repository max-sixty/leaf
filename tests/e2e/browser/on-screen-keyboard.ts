/** A keyboard drawn over the window, as Safari draws one: once a page starts with this,
 *  `__cover(height)` raises it that far. While it is up, a tap's click comes with no
 *  `pointerup` before it where `__releaseLate` is set, as Safari on iOS 27 can send it. */
export const OVERLAID_KEYBOARD = `(() => {
  const { get } = Object.getOwnPropertyDescriptor(VisualViewport.prototype, "height");
  let covered = 0;
  Object.defineProperty(VisualViewport.prototype, "height", {
    get() { return get.call(this) - covered; },
  });
  window.__cover = (height) => {
    covered = height;
    visualViewport.dispatchEvent(new Event("resize"));
  };
  addEventListener(
    "pointerup",
    (event) => window.__releaseLate && event.stopImmediatePropagation(),
    true,
  );
})()`;
