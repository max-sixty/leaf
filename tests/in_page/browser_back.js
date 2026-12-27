/* Compiled from browser_back.ts by build/typescript.mjs; edit that file. */ /* The browser's own back, for tests/e2e/browser/navigation/key-scopes.spec.ts: a close
   watcher standing before any of the page's, counting each close request in which
   Leaf took no step, which the test installs as an init script so that it stands
   before the page makes a watcher of its own. Chromium puts a watcher made with no
   user interaction since the last close request into the group before it, as Leaf's
   can be after a back gesture, and closes a whole group at once, so this one can close
   in the same request as Leaf's, which goes nowhere in the browser. A step Leaf takes
   ends with its command's run (dom/keyboard/key-scopes.ts, `sayRan`).

   The gesture's request comes as an Escape keydown (`backGestureWithBrowserBack`,
   key-scopes.spec.ts).
   A gesture presses no key, so the first listener on the window keeps that one from the
   page's own, which take a key as the user's hands on the keyboard.

   It imports only types, so it compiles to a script a page runs before any module;
   `navigation_key_scopes.browserBacks` reads its count. */


(() => {
  // Held to the runtime's name, which a script that imports only types can't import.
  const RAN                         = "lf-command-invoked";
  const back = { taken: 0, gesture: false };
  let stepped = false;
  document.addEventListener(RAN, () => {
    stepped = true;
    setTimeout(() => (stepped = false));
  });
  const watch = () => {
    new CloseWatcher().addEventListener("close", () => {
      if (!stepped) back.taken += 1;
      watch();
    });
  };
  watch();
  addEventListener(
    "keydown",
    (event) => {
      if (back.gesture) event.stopImmediatePropagation();
      back.gesture = false;
    },
    true,
  );
  Object.assign(window, { lfBrowserBack: back });
})();
