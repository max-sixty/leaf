// Health sensors observe native paint and input delivery. A controlled product clock
// may advance Date, timers, animation callbacks and Event.timeStamp, but Chrome's
// Layout Instability records stay on its native performance clock. Save the matching
// platform once for all sensors, including when Playwright installed its clock before
// this document opened. Page work continues to use its own controlled scheduling,
// except on a page whose test asks for native frames (`nativeFrames`).
(() => {
  if (window.lfWatchPlatform) return;
  const platform = window.__pwClock?.builtins ?? window;
  // Native document replacement keeps this realm and its observers, but clears
  // Window and Document listeners. Restore only the sensors' listeners before
  // the replacement parses; application listeners retain their native lifetime.
  const listeners = [];
  const listen = (target, type, callback, options) => {
    const add = target.addEventListener;
    const install = () => add.call(target, type, callback, options);
    install();
    if (target === window || target === document) listeners.push(install);
  };
  const open = Document.prototype.open;
  Document.prototype.open = function (...args) {
    const result = open.apply(this, args);
    if (this === document && result === document)
      for (const install of listeners) install();
    return result;
  };
  window.lfWatchPlatform = {
    listen,
    performance: platform.performance,
    frame: platform.requestAnimationFrame.bind(window),
    later: platform.setTimeout.bind(window),
    microtask: window.queueMicrotask.bind(window),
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
