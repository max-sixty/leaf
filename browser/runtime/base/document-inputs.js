/* Compiled from document-inputs.ts by build/typescript.mjs; edit that file. */ /* Document-local input vocabulary and intent clock, shared by early delivery and
   the runtime. Delivery inlines this source before prepaint, and modules read the
   clock it leaves on the window (base/inputs.js). */
(() => {
  const key = Symbol.for("leaf.inputs");
  // A set of elements that lists its members and keeps none the page has let go.
  const listedWeakly = ()                            => {
    const references                                     = new WeakMap();
    const members                        = new Set();
    return {
      has: (node) => references.has(node),
      add(node) {
        if (references.has(node)) return;
        const reference = new WeakRef(node);
        references.set(node, reference);
        members.add(reference);
      },
      delete(node) {
        const reference = references.get(node);
        if (reference) members.delete(reference);
        references.delete(node);
      },
      *[Symbol.iterator]() {
        for (const reference of members) {
          const node = reference.deref();
          if (node) yield node;
          else members.delete(reference);
        }
      },
    };
  };
  // The user's inputs on the page, counted from the moment the page shows anything
  // (`showsPage`), even while the module graph is still loading. Delayed arrival work
  // must not take focus or scroll back from someone already using the page. An input
  // before the page shows, such as a key pressed while a reload is still blank, acts on
  // nothing, and delayed work doesn't yield to it. dom/focus-targets.js exposes this
  // same counter and subscription after startup; no later listener starts over.
  let inputs = 0;
  // The inputs among them that take the user away from the entry they are on rather
  // than acting in it (`away`): a step Back or Forward, which moves them to another
  // entry, and leaving the window, as for another application, after which they come
  // back to the same place. Either supersedes a gesture under way (dom/user-intent.js), but
  // a return to an entry's record yields only to the user's acts within the entry
  // (records/history.js). A search with find-in-page leaves the window too, so a return still
  // under way can move the page from the match the search reached; the user leaving
  // for another application while a slow reload arrives is the commoner case, and
  // counting it would lose their place for good.
  let away = 0;
  // The user's inputs, `away` aside, as they last stepped Back or Forward, or none
  // before any step (`entered`). The arrival counts their acts within the entry it
  // arrives at from there (records/history.js, `beginArrival`), so what they did at the entry
  // they left doesn't keep them from the record of the one they reached, though the
  // step came before Leaf handled steps. The count itself only grows, so a return an
  // act of theirs superseded stays superseded.
  let entered = 0;
  const inputReaders                              = new Set();
  // The controls the user has changed in this document (`edited`), whose state a
  // reload's arrival leaves as they left it (features/version-continuity.js, `installArrival`), and
  // whose words a reload or a revision carries (records/carry.js, `captureTyped`): a field
  // or box a trusted `beforeinput` or `input` came from, seen as it starts, whatever the
  // page's own handlers do with it, and a disclosure whose summary took a trusted
  // `click`, which the browser fires for a press, a tap or a key that activates it, and
  // for no right-click or cancelled press. A control in an exclusive group counts as
  // changed where the user changed any member, since HTML keeps the group to one
  // choice and restoring one member would undo theirs: radios of one name in one form,
  // or in one tree where they have none, and disclosures of one name in one tree. A
  // page's own script makes no trusted input, so a disclosure find-in-page opens reads
  // as the page's. Two more readings stand by what they cost: a click on a control
  // inside a summary marks its disclosure, and its group, though nothing toggled, which
  // needs such a control and a press during a start; and a form's native Reset is no
  // change, so the arrival puts back words in the fields the user didn't touch, where
  // they see them come back. A carry lets a control go once its words have gone
  // elsewhere, and adopts one that holds them now (records/carry.js, `keepTyped`). Each
  // draw of the page reads the set whole (records/typed-words.js).
  const changed = listedWeakly();
  // The fields that have held a password, which keep the words typed in them out of
  // everything Leaf carries or records, though a show-password control has made them
  // text fields since (`secret`; transport/interaction-log.js).
  const secrets                   = new WeakSet();
  const secret                           = (node) => {
    if (node instanceof HTMLInputElement && node.type === "password") secrets.add(node);
    return node instanceof Element && secrets.has(node);
  };
  const changedGroups                             = new WeakMap();
  // The exclusive group `node` stands in, as its scope and its kind and name.
  const groupOf = (node         )                        => {
    if (node instanceof HTMLInputElement && node.type === "radio" && node.name)
      return [node.form ?? node.getRootNode(), `radio ${node.name}`];
    const name = node instanceof HTMLDetailsElement && node.getAttribute("name");
    return name ? [node.getRootNode(), `details ${name}`] : null;
  };
  const noteChange = (node         ) => {
    changed.add(node);
    const group = groupOf(node);
    if (!group) return;
    const [scope, name] = group;
    changedGroups.set(scope, (changedGroups.get(scope) ?? new Set()).add(name));
  };
  const change = (event       ) => {
    if (!(event instanceof Event) || !event.isTrusted) return;
    const path = event.composedPath();
    if (event.type !== "click") {
      if (path[0] instanceof Element) noteChange(path[0]);
      return;
    }
    const summary = path.find(
      (node) => node instanceof HTMLElement && node.localName === "summary",
    );
    const details = summary instanceof HTMLElement ? summary.parentElement : null;
    if (details instanceof HTMLDetailsElement) noteChange(details);
  };
  const textField = "leaf-text";
  const textBox = `textarea, ${textField}`;
  // The state a reload carries for a control (prepaint.js, `handingOn`; records/carry.js),
  // each where the control holds it: whether a disclosure is open; the tick of a
  // checkbox or radio; the values of the options chosen in a select, several where it
  // takes `multiple`; and the words in a text box or in an input other than a file input,
  // whose value only the browser sets.
  const holdsTick = (node         )                           =>
    node instanceof HTMLInputElement &&
    (node.type === "checkbox" || node.type === "radio");
  const holdsValue = (node         )                                          =>
    node instanceof HTMLElement &&
    (node.matches(textBox) ||
      (node instanceof HTMLInputElement &&
        node.type !== "file" &&
        !secret(node) &&
        !holdsTick(node)));
  const controlState                                 = (node) => {
    if (node instanceof HTMLDetailsElement) return { open: node.open };
    if (node instanceof HTMLSelectElement)
      return { chosen: [...node.selectedOptions].map((option) => option.value) };
    if (holdsTick(node)) return { checked: node.checked };
    if (holdsValue(node)) return { value: node.value };
    return null;
  };
  // Delivery sends the body inside the source template (`#lf-source`), which shows
  // nothing. The page shows once it has parsed and either Leaf's root has drawn it,
  // removing the template (document-root.js, `mountDocument`), or a startup fault, which
  // names itself on the root, has shown a copy of the source (prepaint.js,
  // `revealSource`). Elements a browser extension adds to the body show neither.
  // Subscribers hear every input all the same, so a key on a blank page still tells
  // prepaint the user stayed.
  const showsPage = () =>
    document.readyState !== "loading" &&
    (!document.getElementById("lf-source") ||
      document.documentElement.hasAttribute("data-lf-startup-error"));
  const state                 = {
    textField,
    textBox,
    holdsTick,
    holdsValue,
    controlState,
    get count() {
      return inputs;
    },
    get away() {
      return away;
    },
    get entered() {
      return entered;
    },
    changed,
    secret,
    // The words records carry, each after the label of the control they were typed in.
    wordsOf: (records) =>
      records
        .flatMap(({ words, label }) =>
          words?.trim() ? [label ? `${label}: ${words}` : words] : [],
        )
        .join("\n\n"),
    edited(node) {
      if (changed.has(node)) return true;
      const group = groupOf(node);
      return Boolean(group && changedGroups.get(group[0])?.has(group[1]));
    },
    observe(read) {
      inputReaders.add(read);
      return () => inputReaders.delete(read);
    },
  };
  const input = (event       ) => {
    // Firefox can send an inaccessible foreign wheel object to an arriving
    // sandboxed window. It is not this realm's Event and reaches no document.
    // Reject it before reading fields or handing it to the input subscribers.
    if (!(event instanceof Event)) return;
    // Entering a child frame blurs this Window while its document still holds
    // input through that child. Only leaving the document supersedes its gesture.
    if (event.type === "blur" && (event.target !== window || document.hasFocus()))
      return;
    if (showsPage()) {
      inputs++;
      if (event.type === "blur") away++;
    }
    secret(event.target);
    for (const read of inputReaders) read(event);
  };
  for (const type of ["pointerdown", "keydown", "input", "wheel", "touchstart", "blur"])
    window.addEventListener(type, input, { capture: true, passive: true });
  for (const type of ["beforeinput", "input", "click"])
    window.addEventListener(type, change, { capture: true, passive: true });
  // Going Back or Forward is the user's word too, though the browser's own buttons send
  // the page no input. Where the Navigation API runs, the step counts as it begins,
  // before Leaf's own handler for it (records/history.js) retains its intent; elsewhere Leaf has
  // no such handler, and the `popstate` that follows the step counts. An opaque frame,
  // as a live sample is, has the API with no entries and fires only `popstate`. Every
  // step moves the clock and the arrival's baseline (`entered`).
  const step = () => {
    inputs++;
    away++;
    entered = inputs - away;
  };
  if (window.navigation?.currentEntry)
    window.navigation.addEventListener("navigate", (event) => {
      if (event.navigationType === "traverse") step();
    });
  else window.addEventListener("popstate", () => step());

  Reflect.set(window, key, state);
})();
