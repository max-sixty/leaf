// Watches every DOM write a page makes, in its document and in each shadow root, and
// every scroll write (at the end). The browser fixture installs it before parsing
// (`buildWatchScript` in tests/e2e/harness/watches.ts). In a frame reusing its initial window it starts at
// the first ready state change, before deferred modules but after inline scripts.
//
// A write that changes nothing is reported as an `unchanged-write` record through the
// fixture's `__leafWatchFinding` binding, a browser problem that fails the test like any
// other. "Nothing" is judged per script, up to the microtask
// checkpoint that ends it (an event listener, a frame callback, a task), which is when
// the observer delivers: the writes one script makes to one place (an attribute, a text
// node's data) change nothing when the place ends the script holding the value it
// started with, whether the script invalidated it or took it away and put it back, and a
// child-list write changes nothing when it puts back rendered nodes equal to the ones
// it took out. Only elements and non-empty text draw content, so restoring only other
// nodes is not judged: renderers replace a comment marker or an empty text node while
// updating real content, as Effect UI does where a component that draws nothing comes
// and goes, and Firefox's `document.open()` takes the doctype out in a record of its
// own, which the written source then puts back.
// Such a rendered write still costs a style pass and a repaint, of the whole document while
// a CSS highlight holds a range, so code writes only what changed
// (browser/runtime/lib/dom-diff.js).
//
// Each finding is reported once per document: a writer that fires every frame would
// otherwise bury the report under its own repetitions.
//
// Fix what it reports rather than consuming it. Fix a DOM writer with
// `runtime/lib/dom-diff.js`. The runtime's scroll writes go through `setScroll`
// (`runtime/dom/arrivals.js`), which never writes one that moves nothing, and a stop
// goes through `stopWhereItStands`; a package's `scrollTo` that may name the position
// its box holds asks `scrollMoves` first (`runtime/lib/scroll-range.js`). A write that
// must restate, as a vendored component's does, joins `EXPECTED` or `EXPECTED_SCROLLS`
// below with its reason; a test that reads the page by changing it and putting it back
// does so inside `lfUnwatched`.
//
// While `window.lfWrites` is an array, every write is also appended to it, numbered by
// `window.lfWriteStep`, for a test that reads what a gesture wrote (scroll_writes).
(() => {
  // Where a node stands, as the steps a reader finds it by, innermost first: an element
  // by its tag, id and classes (`div#id.class`), any other node by its name (`#text`).
  // A step with neither id nor class is followed by its parent, and the last step in a
  // shadow tree by `#shadow-root` and the tree's host, so `div.cm-line` in a
  // `leaf-text#field` is `["div.cm-line", "#shadow-root", "leaf-text#field"]`.
  // Findings carry the steps.
  const place = (node) => {
    const element = node.nodeType === 1;
    const step = element
      ? `${node.localName}${node.id ? "#" + node.id : ""}` +
        `${node.classList.length ? "." + [...node.classList].join(".") : ""}`
      : node.nodeName;
    if ((!element || (!node.id && !node.classList.length)) && node.parentElement)
      return [step, ...place(node.parentElement)];
    const root = node.getRootNode();
    return root instanceof ShadowRoot
      ? [step, "#shadow-root", ...place(root.host)]
      : [step];
  };
  // Naming is shared with the shift sensor, including in opaque child frames.
  window.lfPlace = place;

  // Server-allocated samples run Leaf and share its DOM-write contract. Other
  // opaque previews may disable scripts, which refuses observer callbacks with
  // console errors; their containing page remains watched.
  const leafSample = /\/api\/samples\/[a-f0-9]{32}(?:\/|$)/.test(location.pathname);
  if (window !== window.top && globalThis.origin === "null" && !leafSample) return;

  // Read one script's child-list changes together: remove() followed by append()
  // delivers two records, unlike replaceChildren(), but can restate the same list.
  // Nodes in native records stay live. Read only the compared subtree at a record
  // boundary, undoing its later native changes rather than treating today's node as
  // its earlier value. Attribute order does not affect equality. A list re-rendered
  // row by row is read once per record, so each subtree nothing wrote into is read
  // once per batch: reading every subtree at every record made a 76-row table's
  // re-render take a second.
  const batchReadings = (records) => {
    const changes = new Map();
    const positions = new Map();
    const shadows = new Map(
      [...liveTrees()]
        .filter((tree) => tree instanceof ShadowRoot)
        .map((root) => [root.host, root]),
    );
    records.forEach((record, position) => {
      positions.set(record, position);
      if (!changes.has(record.target)) changes.set(record.target, []);
      changes.get(record.target).push({ record, position });
    });
    // Each node whose subtree, shadow trees included, holds a written node now. A
    // subtree the batch wrote into at any point holds one still: a node a write took
    // out of it was taken out by a write to a node within it. So any other subtree
    // holds the same at every boundary.
    const written = new Set();
    for (const target of changes.keys())
      for (
        let node = target;
        node && !written.has(node);
        node = node instanceof ShadowRoot ? node.host : node.parentNode
      )
        written.add(node);
    // A node's value at a boundary, its shadow tree included, as a string, which is
    // the same string at every boundary for a subtree nothing wrote into.
    const unwritten = new Map();
    const valueAt = (node, boundary) => {
      if (written.has(node)) return readAt(node, boundary);
      if (!unwritten.has(node)) unwritten.set(node, readAt(node, boundary));
      return unwritten.get(node);
    };
    const readAt = (node, boundary) => {
      const children = [...node.childNodes];
      const attributes = new Map(
        [
          ...(node instanceof Element
            ? Reflect.get(Element.prototype, "attributes", node)
            : []),
        ].map((attribute) => [
          JSON.stringify([attribute.namespaceURI, attribute.localName]),
          attribute.value,
        ]),
      );
      let text = node.nodeValue;
      for (const { record, position } of [...(changes.get(node) ?? [])].reverse()) {
        if (position < boundary) break;
        if (record.type === "childList") {
          for (const added of record.addedNodes)
            children.splice(children.indexOf(added), 1);
          const at = record.nextSibling
            ? children.indexOf(record.nextSibling)
            : children.length;
          children.splice(at, 0, ...record.removedNodes);
        } else if (record.type === "attributes") {
          const key = JSON.stringify([record.attributeNamespace, record.attributeName]);
          if (record.oldValue === null) attributes.delete(key);
          else attributes.set(key, record.oldValue);
        } else text = record.oldValue;
      }
      const own = JSON.stringify([
        node.nodeType,
        node.namespaceURI,
        node.nodeName,
        text,
        [...attributes].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
      ]);
      const inner = children.map((child) => valueAt(child, boundary)).join(",");
      const shadow = shadows.has(node) ? valueAt(shadows.get(node), boundary) : null;
      return `[${own},[${inner}],${shadow}]`;
    };
    return {
      position: (record) => positions.get(record),
      read: (nodes, boundary) =>
        `[${nodes.map((node) => valueAt(node, boundary)).join(",")}]`,
    };
  };
  // Detaching an iframe retires its browsing context even if the same element is
  // reinserted before observer delivery; DOM equality cannot see that change.
  const hasFrame = (node) =>
    node instanceof HTMLIFrameElement ||
    [...node.childNodes].some(hasFrame) ||
    [...liveTrees()].some(
      (tree) => tree instanceof ShadowRoot && tree.host === node && hasFrame(tree),
    );
  const renderedChildren = (nodes) =>
    [...nodes].filter(
      (node) =>
        node.nodeType === Node.ELEMENT_NODE ||
        (node.nodeType === Node.TEXT_NODE && node.data !== ""),
    );
  const restored = (target, records, readings) => {
    const frameRecords = new Set(
      records.filter((record) =>
        [...record.removedNodes, ...record.addedNodes].some(hasFrame),
      ),
    );
    const ordinary = records.filter((record) => !frameRecords.has(record));
    if (!ordinary.some((record) => renderedChildren(record.removedNodes).length))
      return false;
    // Preserve the atomic check even when unrelated changes share its delivery.
    if (
      ordinary.some((record) => {
        const removed = renderedChildren(record.removedNodes);
        const position = readings.position(record);
        return (
          removed.length &&
          readings.read(removed, position) ===
            readings.read(renderedChildren(record.addedNodes), position + 1)
        );
      })
    )
      return true;
    // Undo the native records once, then replay their actual sequence. A restored
    // interval is still redundant when a later record adds meaningful content.
    const current = [...target.childNodes];
    for (const record of [...records].reverse()) {
      for (const node of record.addedNodes) current.splice(current.indexOf(node), 1);
      const at = record.nextSibling
        ? current.indexOf(record.nextSibling)
        : current.length;
      current.splice(at, 0, ...record.removedNodes);
    }
    // A freshly introduced measuring node can come and go without rewriting a
    // resident. Snapshots live only in this callback and compare equal lengths.
    const residents = new Set(renderedChildren(current));
    const pending = new Map();
    for (const record of records) {
      if (
        !frameRecords.has(record) &&
        [...record.removedNodes].some((node) => residents.has(node))
      ) {
        const before = renderedChildren(current);
        if (!pending.has(before.length)) pending.set(before.length, []);
        pending
          .get(before.length)
          .push(readings.read(before, readings.position(record)));
      }
      for (const node of record.removedNodes) current.splice(current.indexOf(node), 1);
      const at = record.nextSibling
        ? current.indexOf(record.nextSibling)
        : current.length;
      current.splice(at, 0, ...record.addedNodes);
      const after = renderedChildren(current);
      if (
        !frameRecords.has(record) &&
        pending.has(after.length) &&
        pending
          .get(after.length)
          .includes(readings.read(after, readings.position(record) + 1))
      )
        return true;
    }
    return false;
  };
  let count = 0;
  const numbered = new WeakMap();
  const number = (node) => {
    if (!numbered.has(node)) numbered.set(node, ++count);
    return numbered.get(node);
  };
  // Writes that restate a value for a reason of their own, each a test of what was
  // written (an attribute, `text`, or `children`) and the live node it was written on.
  const is = (node, selector) => node.nodeType === 1 && node.matches(selector);
  // The hosts of the shadow trees holding a node, innermost first.
  const hosts = (node) => {
    const found = [];
    for (let root = node.getRootNode(); root instanceof ShadowRoot;) {
      found.push(root.host);
      root = root.host.getRootNode();
    }
    return found;
  };
  // A node of either CodeMirror host: a text field's shadow tree, or a file editor,
  // which draws in the page's own tree.
  const inEditor = (node) =>
    hosts(node).length > 0 || Boolean(node.closest("lf-file-editor"));
  // Whether an input method's composition is running, through the task that ends it.
  // Composition events are composed, so they reach this window from any shadow tree.
  let composition = 0;
  let composing = false;
  addEventListener("compositionstart", () => ((composing = true), ++composition), true);
  addEventListener(
    "compositionend",
    () => {
      const ended = composition;
      setTimeout(() => composition === ended && (composing = false));
    },
    true,
  );
  // Whether Shift+Up or Shift+Down is being handled.
  let selectingLines = false;
  addEventListener(
    "keydown",
    ({ key, shiftKey }) => {
      if (!shiftKey || (key !== "ArrowUp" && key !== "ArrowDown")) return;
      selectingLines = true;
      setTimeout(() => (selectingLines = false));
    },
    true,
  );
  const EXPECTED = [
    // Leaf's root draws the page's body from its source once, as the page boots, in
    // place of the nodes the document parsed, which are equal where no script changed
    // them: an Effect UI tree draws only nodes it made (runtime/records/leaf-root.js).
    // Only that first draw: a later write of equal nodes to the body would lose what
    // the user was doing in them.
    (() => {
      let booted = false;
      return (what, node) =>
        !booted && what === "children" && node === document.body && (booted = true);
    })(),
    // On a plain host page (without Leaf's `#lf-source` body mount), each portable
    // `lf-*` custom element performs the same one-time Effect UI mount directly into
    // `<tag>`, replacing parsed children with Effect UI's own nodes (leaf.ts).
    (() => {
      const upgraded = new WeakSet();
      return (what, node) => {
        if (
          what !== "children" ||
          !node.localName?.startsWith("lf-") ||
          node.ownerDocument.getElementById("lf-source") !== null ||
          upgraded.has(node)
        )
          return false;
        upgraded.add(node);
        return true;
      };
    })(),
    // A widget that paints its Markdown body itself, as a draft paints the words it saved,
    // has brought the body to what a revision that takes those words into the page's
    // source then has Leaf's root draw there: Effect UI sets the body's markup where its
    // last drawing of the body differs, and the module's painting is no part of that
    // drawing (runtime/records/leaf-root.js, `markdownBody`).
    (what, node) => what === "children" && is(node, "div.lf-markdown-body"),
    // The live region draws each announcement in a node of its own, so assistive
    // technology hears a fresh arrival even when the words match the previous
    // announcement (runtime/transport/notifications.js, `LiveRegion`).
    (what, node) => what === "children" && is(node, "div.lf-ui.lf-live"),
    // A page's script may work out a hidden field as the page loads. The playground then
    // puts back what the log holds there and tells the script what the user set, whose
    // answer, often the same words again, stands (lf-playground.js, `ran`).
    (what, node) => what === "value" && node.matches('lf-playground [type="hidden"]'),
    // A visual-action press is keyed by the target it stands for, so it keeps focus
    // while that target's label changes. A plan that swaps a target for another with
    // the same label, as a trace's playhead does on reaching another call of the same
    // method, draws a new press that looks like the one it replaces.
    (what, node) => what === "children" && is(node, "div.lf-visual-actions"),
    // Shift+Up or Shift+Down onto a row of a draft's table shows the row's source, finds the
    // character there under the caret's column, and draws the row again where the selection
    // then holds all of it (field-editor-motion.ts, `lineStep`).
    (what, node) =>
      what === "text" && selectingLines && node.parentElement?.closest(".lf-md-table"),
    // CodeMirror writes every attribute of its content element when it mounts a view,
    // the tab-size style that element already holds among them.
    (what, node) => what === "style" && is(node, "div.cm-content"),
    // Chromium's commit of a composition in a CodeMirror line writes the composed text
    // node again with the words it already holds, between the commit's `beforeinput`
    // and `input`; no script makes that write, and a real input method's commit makes
    // it too.
    (what, node) => what === "text" && composing && inEditor(node.parentElement),
    // CodeMirror also restates a line's decoration class when it reconciles an
    // editor update, even when the preview gives that line the same face.
    (what, node) =>
      what === "class" &&
      is(node, "div.cm-line") &&
      hosts(node)[0]?.localName === "leaf-text",
    // CodeMirror's Tile.sync writes a line's style whenever any of the line's attributes
    // change, as its class does when the caret arrives or a write from elsewhere marks
    // it, and its style is the same: a code line states its indent there (marks.css,
    // `[data-lf-pre-line]`).
    (what, node) => what === "style" && is(node, "div.cm-line") && inEditor(node),
    // It writes the style of a box around lines (`BlockWrapper`) again too, whenever an
    // edit redraws the lines in the box, as a numbered item's or a table's.
    (what, node) => what === "style" && is(node, "[data-lf-level]") && inEditor(node),
    // CodeMirror's CompositeTile.sync replaces the children of a line, or of a mark in a
    // line, with equal nodes it reuses from elsewhere in the same update, in either
    // editor host. A line can get another line's break, and as the caret moves between
    // two quoted lines, one line's marker element moves to the other and takes its `>`.
    (what, node) =>
      what === "children" && is(node, "div.cm-line, div.cm-line *") && inEditor(node),
    // CodeMirror measures its type on a line of its own, put in and taken out at once,
    // where no line in view is short plain text, as where a draft opens on a quote.
    (what, node) => what === "children" && is(node, "div.cm-content") && inEditor(node),
    // CodeMirror's GutterElement.setMarkers restates its class as marker sets
    // change, including when the resulting gutter class remains the same.
    (what, node) => what === "class" && is(node, "div.cm-gutterElement"),
    // Where a file opens scrolled, CodeMirror places line numbers and the caret by the
    // heights it guesses, then by those it measures, which can agree, in one task.
    (what, node) => what === "style" && is(node, "div.cm-gutterElement, div.cm-cursor"),
    // CodeMirror's syncGutters reinserts the gutter beside unchanged content when
    // its editor view updates.
    (what, node) => what === "children" && is(node, "lf-file-editor div.cm-scroller"),
    // rrweb's replayer sizes its frame again, and marks each press on its pointer, by the
    // value they may already hold (build/entries/rrweb/player.ts).
    (_what, node) =>
      is(node, ".replayer-wrapper > iframe, .replayer-wrapper > .replayer-mouse"),
    // Trees restores native row focus after closing search, restating the focus
    // marker its row renderer already painted.
    (what, node) =>
      what === "data-item-focused" &&
      is(node, 'button[role="treeitem"]') &&
      hosts(node)[0]?.localName === "lf-file-tree",
    // Trees' resetPaths restates data-file-tree-engine on its stage host even when
    // the active engine did not change.
    (what, node) =>
      what === "data-file-tree-engine" &&
      is(node, "lf-file-tree div.lf-file-tree-rows"),
    // The contents map decides which face it needs, roomy or compact, by measuring its
    // labels in each; a label's height is where it wraps in that face.
    (what, node) => what === "data-lf-compact" && is(node, "div.lf-toc-rows"),
    // PhotoSwipe reasserts its root's zoom and pointer classes while handling
    // gestures and viewport changes, including when those classes already stand.
    (what, node) => what === "class" && is(node, "div.pswp"),
  ];
  const reported = new Set();
  // `what` is the attribute written, `text`, or `children`, and `node` the node written.
  const report = (what, node) => {
    if (EXPECTED.some((expected) => expected(what, node))) return;
    const finding = { code: "unchanged-write", what, node: place(node) };
    const key = JSON.stringify(finding);
    if (reported.has(key)) return;
    reported.add(key);
    window.__leafWatchFinding(finding);
  };
  const valueOf = (record) =>
    record.type === "attributes"
      ? record.target.getAttributeNS(record.attributeNamespace, record.attributeName)
      : record.target.data;
  // Writes that take a value away and put it back for a reason of their own, by the
  // values they passed through. An arrival lends an element a tab stop to move where the
  // next Tab starts, and gives it back on the blur (dom/focus.js, `lendStop`), at once where
  // the element will not take the focus. And the margin shows a withheld row for the
  // moment it takes to measure where the row would stand, which a row withheld as
  // `display: none` cannot answer, and withholds it again where that is outside what
  // its pane shows (margin-layout.js, `layoutMarginRows`). And a group of responses names
  // the first picture that bears its id, which changes as the page finds the pictures of a
  // draft its editor gives way to (annotations/visual-actions.ts, `seatElements`).
  const tokens = (value) => new Set([...(value ?? "").split(" "), "lf-withheld"]);
  const sameTokens = (a, b) => a.size === b.size && [...a].every((t) => b.has(t));
  // Native layer posture and focus eligibility are browser state, not reflected
  // attributes. close→showModal changes a nonmodal dialog to modal while `open`
  // returns to the same value. A temporary inert layer suppresses opening focus;
  // inerting the document and its modal roots suppresses native return focus on
  // close. Modals escape ancestor inertness, including inside closed shadow roots.
  // Credit only roots inhibited during an actual native transition and only inert
  // roundtrips that changed eligibility; unrelated restatements remain failures.
  // Enumeration must not keep a discarded component's shadow tree alive. Detached
  // trees still retained by the page remain observable, including closed roots.
  const trees = new Set();
  function* liveTrees() {
    for (const reference of trees) {
      const tree = reference.deref();
      if (tree) yield tree;
      else trees.delete(reference);
    }
  }
  let dialogTransitions = new WeakSet();
  let focusGuards = new WeakSet();
  const posture = (dialog) =>
    dialog.matches(":modal") ? "modal" : dialog.open ? "nonmodal" : "closed";
  const watchNativeTransitions = (prototype, methods, read) => {
    for (const method of methods) {
      const native = prototype[method];
      prototype[method] = function (...args) {
        const before = read(this);
        const inhibited = (
          before === "closed"
            ? [this]
            : [
                document.documentElement,
                ...[...liveTrees()].flatMap((tree) => [
                  ...tree.querySelectorAll("dialog:modal"),
                ]),
              ]
        ).filter((node) => node.isConnected && node.inert);
        const result = native.apply(this, args);
        if (read(this) !== before) {
          if (prototype === HTMLDialogElement.prototype) dialogTransitions.add(this);
          for (const node of inhibited) focusGuards.add(node);
        }
        return result;
      };
    }
  };
  watchNativeTransitions(
    HTMLDialogElement.prototype,
    ["show", "showModal", "close"],
    posture,
  );
  watchNativeTransitions(
    HTMLElement.prototype,
    ["showPopover", "hidePopover", "togglePopover"],
    (popover) => (popover.matches(":popover-open") ? "popover" : "closed"),
  );
  const nativeTransition = (record) =>
    record.attributeName === "open" && dialogTransitions.has(record.target);
  // Resetting a form also resets each `<output>` in it, and Firefox and WebKit write its
  // words again where they already are its default.
  const resetting = new Set();
  const { listen, later } = window.lfWatchPlatform;
  listen(
    window,
    "reset",
    ({ target }) => {
      resetting.add(target);
      later(() => resetting.delete(target));
    },
    true,
  );
  const nativeReset = ({ target }) => {
    const element = target instanceof Element ? target : target.parentElement;
    return resetting.has(element?.closest("output")?.form);
  };
  const nativeFocusGuard = ({ record, through }) =>
    record.attributeName === "inert" &&
    record.oldValue === null &&
    through.some((value) => value !== null) &&
    focusGuards.has(record.target);
  // Margin layout verifies that authored CSS actually supplies a requested grid shift.
  // An ignored request is withdrawn in the same reading; every other style member
  // must remain unchanged. A settled failed placement must not probe again (the
  // authored-track browser test separately asserts zero subsequent mutations).
  const columnProbe = ({ record, through }) => {
    if (record.attributeName !== "style" || record.target !== document.body)
      return false;
    const withoutShift = (value) => {
      const style = document.createElement("div").style;
      style.cssText = value ?? "";
      style.removeProperty("--lf-column-shift");
      return style.cssText;
    };
    const before = withoutShift(record.oldValue);
    return (
      through.some((value) => value !== record.oldValue) &&
      through.every((value) => withoutShift(value) === before)
    );
  };
  const putBack = ({ record, through }) =>
    (record.oldValue === null &&
      ((record.attributeName === "tabindex" &&
        through.every((value) => value === "0")) ||
        (["data-lf-lent-reach-stop", "aria-details"].includes(record.attributeName) &&
          through.every((value) => value === "")))) ||
    (record.attributeName === "class" &&
      record.target.matches(".lf-margin-cluster") &&
      through.every((value) => sameTokens(tokens(value), tokens(record.oldValue)))) ||
    columnProbe({ record, through }) ||
    nativeFocusGuard({ record, through });
  // An element reference set through reflection (`ariaDetailsElements`, and the rest of
  // the aria-*Elements family) writes an empty attribute whatever the elements are, so
  // an empty value that stays empty says nothing about whether the relation changed.
  const reflected = (record) =>
    record.attributeName?.startsWith("aria-") && record.oldValue === "";
  // The first write to each place in this script, with each value the place passed
  // through after it.
  const started = new Map();
  const judge = () => {
    for (const write of started.values()) {
      const { record, through } = write;
      if (
        valueOf(record) === record.oldValue &&
        !reflected(record) &&
        !nativeTransition(record) &&
        !(record.type === "characterData" && nativeReset(record)) &&
        !(through.length && putBack(write))
      )
        report(record.attributeName ?? "text", record.target);
    }
    started.clear();
    dialogTransitions = new WeakSet();
    focusGuards = new WeakSet();
  };
  const watch = (records) => {
    const children = new Map();
    for (const record of records) {
      const key = JSON.stringify([
        number(record.target),
        record.type,
        record.attributeNamespace,
        record.attributeName,
      ]);
      if (record.type === "childList") {
        if (!children.has(record.target)) children.set(record.target, []);
        children.get(record.target).push(record);
      } else if (started.has(key)) started.get(key).through.push(record.oldValue);
      else {
        started.set(key, { record, through: [] });
      }
      if (Array.isArray(window.lfWrites))
        window.lfWrites.push({
          step: window.lfWriteStep ?? null,
          key,
          type: record.type,
          attribute: record.attributeName,
          target: place(record.target),
          ...(record.type === "childList"
            ? {
                nodes: [...record.removedNodes, ...record.addedNodes].map(number),
              }
            : {}),
        });
    }
    if (children.size) {
      const readings = batchReadings(records);
      for (const [target, changed] of children)
        if (restored(target, changed, readings) && !nativeReset({ target }))
          report("children", target);
    }
    judge();
  };
  const observer = new MutationObserver(watch);
  const options = {
    subtree: true,
    attributes: true,
    childList: true,
    characterData: true,
    attributeOldValue: true,
    characterDataOldValue: true,
  };
  const watchTree = (tree) => {
    trees.add(new WeakRef(tree));
    observer.observe(tree, options);
  };
  window.lfWatchPlatform.onDocument(watchTree);
  // An instrument reads a page by changing it and putting it back: the render check
  // resolves a paint through a custom property set on the element and renders a widget
  // at its authored baseline before restoring it, and a test lifts a state off a control
  // to read what it would wear without it. Those are the instrument's writes, not the
  // page's, so what a synchronous reading inside `lfUnwatched` writes is dropped: it is
  // all still pending when the reading returns. The gate's probes are synchronous
  // (render-probes/driver.ts), so each probe call is one such reading.
  const unwatched = (read) => {
    watch(observer.takeRecords());
    try {
      return read();
    } finally {
      observer.takeRecords();
    }
  };
  window.lfUnwatched = unwatched;
  const probing = (driver) =>
    driver &&
    Object.freeze({
      ...driver,
      call: (request) => unwatched(() => driver.call(request)),
    });
  // The driver may be installed before this script or after it.
  let driver = probing(globalThis.__leafRenderDriver);
  Object.defineProperty(globalThis, "__leafRenderDriver", {
    configurable: true,
    get: () => driver,
    set: (installed) => {
      driver = probing(installed);
    },
  });
  // A scroll write that moves nothing is reported as an `unmoved-scroll` record, as a
  // DOM write that changes nothing is: its writer didn't read where the box stood. It
  // also stops the scroll the browser is driving, and in Firefox cancels the rubber band
  // of a flick into an edge, as a margin card did that put its transcript back at its
  // end at every scroll's end. A write is the page's when a frame of the page's own
  // scripts made it; one the test makes through Playwright's evaluate, or through an
  // in-page module (frames under `/__lf_in_page/`, dev/in_page/AGENTS.md),
  // is the test's setup, while a runtime function the module calls is still judged by
  // its own frames. A smooth write moves the box later, so only an instant one is judged.
  const pageFrames = () =>
    new Error().stack
      .split("\n")
      .filter(
        (line) =>
          /\b(?:https?|file|blob):\/\/|\bdata:/.test(line) &&
          !line.includes("/__lf_in_page/"),
      )
      .slice(0, 4)
      .map((line) =>
        line
          .trim()
          .replace(/^at /, "")
          .replace(/https?:\/\/[^/]+\/(?:revisions\/[^/]+\/)?/, ""),
      );
  // Scroll writes that move nothing on purpose, as `EXPECTED` lists DOM writes:
  // CodeMirror's measure puts back the scroll its height map anchors, which the browser
  // clamps at the editor's end; and Effect UI's own internal writes (`keepingScroll`,
  // controlled input selection restore) run inside `vendor/effect-ui.js` (Leaf's
  // `HtmlCommand` scrolls go through `dom/scrolling.js`, whose frame sits on the stack).
  const EXPECTED_SCROLLS = [
    (by) => /vendor\/(?:codemirror|file-editor)\./.test(by[0]),
    (by) => /vendor\/effect-ui\.js:/.test(by[0]),
  ];
  // A landing or a step stops a scroll the browser drives, which this watch can't see, by
  // a smooth write and an instant one to where the box stands (dom/arrivals.js,
  // `stopWhereItStands`), so the scroll write that directly follows a smooth one, to the
  // same box in the same task, may move nothing. Any write between ends the pair. The
  // runtime's frames carry no names to know it by, since it's served minified.
  let stopping = null;
  // Run one scroll write to `box`, `options` saying how it moves.
  const scrollWrite = (box, how, options, write) => {
    const by = box ? pageFrames() : [];
    const stops = box !== null && box === stopping;
    stopping = by.length && options.behavior === "smooth" ? box : null;
    if (stopping) {
      queueMicrotask(() => (stopping = null));
      return write();
    }
    if (
      !by.length ||
      ((options.behavior ?? "auto") === "auto" &&
        getComputedStyle(box).scrollBehavior === "smooth")
    )
      return write();
    const { scrollLeft, scrollTop } = box;
    const result = write();
    if (
      box.scrollLeft === scrollLeft &&
      box.scrollTop === scrollTop &&
      !stops &&
      !EXPECTED_SCROLLS.some((expected) => expected(by))
    ) {
      const finding = { code: "unmoved-scroll", node: place(box), how, by };
      const key = JSON.stringify(finding);
      if (!reported.has(key)) {
        reported.add(key);
        window.__leafWatchFinding(finding);
      }
    }
    return result;
  };
  const optionsOf = (args) =>
    typeof args[0] === "object" && args[0] !== null ? args[0] : {};
  for (const method of ["scrollTo", "scroll", "scrollBy"]) {
    const native = Element.prototype[method];
    Element.prototype[method] = function (...args) {
      return scrollWrite(this, method, optionsOf(args), () => native.apply(this, args));
    };
    const own = window[method];
    window[method] = function (...args) {
      return scrollWrite(document.scrollingElement, method, optionsOf(args), () =>
        own.apply(this, args),
      );
    };
  }
  for (const property of ["scrollTop", "scrollLeft"]) {
    const native = Object.getOwnPropertyDescriptor(Element.prototype, property);
    Object.defineProperty(Element.prototype, property, {
      ...native,
      set(value) {
        scrollWrite(this, property, {}, () => native.set.call(this, value));
      },
    });
  }
  const attachShadow = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (init) {
    const root = attachShadow.call(this, init);
    watchTree(root);
    return root;
  };
})();
