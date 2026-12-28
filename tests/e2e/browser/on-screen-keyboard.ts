/** A keyboard drawn over the window, as Safari draws one: once a page starts with this,
 *  `__cover(height, panned)` raises it that far, with the window moved up behind it by
 *  `panned` to show what is typed in, and `__pinch(scale)` zooms in. While it is up, a
 *  tap's click comes with no `pointerup` before it where `__releaseLate` is set, as Safari
 *  on iOS 27 can send it. */
export const OVERLAID_KEYBOARD = `(() => {
  const { get } = Object.getOwnPropertyDescriptor(VisualViewport.prototype, "height");
  const pan = Object.getOwnPropertyDescriptor(VisualViewport.prototype, "offsetTop").get;
  const page = Object.getOwnPropertyDescriptor(VisualViewport.prototype, "pageTop").get;
  const wide = Object.getOwnPropertyDescriptor(VisualViewport.prototype, "width").get;
  let covered = 0;
  let moved = 0;
  let zoomed = 1;
  Object.defineProperty(VisualViewport.prototype, "height", {
    get() { return (get.call(this) - covered) / zoomed; },
  });
  Object.defineProperty(VisualViewport.prototype, "width", {
    get() { return wide.call(this) / zoomed; },
  });
  Object.defineProperty(VisualViewport.prototype, "offsetTop", {
    get() { return pan.call(this) + moved; },
  });
  Object.defineProperty(VisualViewport.prototype, "pageTop", {
    get() { return page.call(this) + moved; },
  });
  window.__cover = (height, panned = 0) => {
    covered = height;
    moved = panned;
    visualViewport.dispatchEvent(new Event("resize"));
  };
  window.__pinch = (scale) => {
    zoomed = scale;
    visualViewport.dispatchEvent(new Event("resize"));
  };
  addEventListener(
    "pointerup",
    (event) => window.__releaseLate && event.stopImmediatePropagation(),
    true,
  );
})()`;
