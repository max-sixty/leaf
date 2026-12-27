// Health sensors observe native paint and input delivery. A controlled product clock
// may advance Date, timers, animation callbacks and Event.timeStamp, but Chrome's
// Layout Instability records stay on its native performance clock. Save the matching
// platform once for all sensors, including when Playwright installed its clock before
// this document opened. Page work continues to use its own controlled scheduling,
// except on a page opened with native frames (`nativeFrames`).
(() => {
  if (window.lfWatchPlatform) return;
  const platform = window.__pwClock?.builtins ?? window;
  // Native document replacement keeps this realm and its observers, but clears
  // Window and Document listeners. Restore only the sensors' listeners before
  // the replacement parses; application listeners retain their native lifetime.
  const listeners = new WeakMap();
  const listen = (target, type, callback, options) => {
    const add = target.addEventListener;
    const install = () => add.call(target, type, callback, options);
    install();
    if (target === window || target === document)
      listeners.getOrInsertComputed(target, () => []).push(install);
  };
  const open = Document.prototype.open;
  Document.prototype.open = function (...args) {
    const result = open.apply(this, args);
    if (this === document && result === document)
      for (const target of [window, document])
        for (const install of listeners.get(target) ?? []) install();
    return result;
  };
  // Firefox can keep a frame's initial window when replacing about:blank.
  // Playwright installs scripts once per window. At the new document's first
  // ready state change, attach its observers before deferred modules run.
  const setups = [];
  let current = document;
  const onDocument = (install) => {
    install(document);
    setups.push(install);
  };
  listen(
    window,
    "readystatechange",
    () => {
      if (current === document) return;
      current = document;
      for (const install of setups) install(document);
    },
    true,
  );
  // Stop listening to parents as soon as the frame goes away. A restored page
  // resumes in the same document, without another ready state change.
  const whileShown = (start) => {
    let stop;
    const connect = () => {
      stop = start();
    };
    onDocument(connect);
    listen(window, "pagehide", () => stop());
    listen(window, "pageshow", (event) => {
      if (event.persisted) connect();
    });
  };
  window.lfWatchPlatform = {
    listen,
    onDocument,
    whileShown,
    performance: platform.performance,
    frame: platform.requestAnimationFrame.bind(window),
    later: platform.setTimeout.bind(window),
    microtask: window.queueMicrotask.bind(window),
    // The browser's own, before the shift watch wraps the page's to tell which input a
    // delivery answers. A sensor's readings are no delivery of the page's, so a sensor
    // observes through this one.
    IntersectionObserver: window.IntersectionObserver,
    // Give the page the browser's own animation frames back under Playwright's clock,
    // which keeps timers and Date. The shift watch closes an input's rendering on
    // native frames, so a widget measuring in a clock frame lands its correction after
    // that close, a move a real browser paints before the frame. `watch_sources`
    // calls this before the input watch wraps the page's scheduling.
    nativeFrames() {
      for (const name of ["requestAnimationFrame", "cancelAnimationFrame"])
        window[name] = platform[name].bind(window);
    },
  };
})();
