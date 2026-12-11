/* Document-local input vocabulary and intent clock, shared by early delivery and
   the runtime, with what a control holds of the user's edits and how another document
   finds it and puts it back, which a document whose runtime never started hands on
   too (prepaint.js). Delivery inlines this source before prepaint, and modules read
   the clock it leaves on the window (base/inputs.js). */
(() => {
  const key = Symbol.for("leaf.inputs");
  // Inputs belong to this document from its first script, even while the module
  // graph is still loading. Delayed arrival work must not take focus or scroll
  // back from someone already using the authored page. dom/focus-targets.js exposes this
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
  const inputReaders: Set<(event: Event) => void> = new Set();
  // The controls the user has changed in this document (`edited`), whose state a
  // reload's arrival leaves as they left it (features/version-continuity.js, `installArrival`): a field or
  // box a trusted `input` came from, and a disclosure whose summary took a trusted
  // `click`, which the browser fires for a press, a tap or a key that activates it, and
  // for no right-click or cancelled press. A control in an exclusive group counts as
  // changed where the user changed any member, since HTML keeps the group to one
  // choice and restoring one member would undo theirs: radios of one name in one form,
  // or in one tree where they have none, and disclosures of one name in one tree. A
  // page's own script makes no trusted input, so a value it writes reads as its own,
  // even one written in answer to the user, as a script that takes their paste and
  // writes it itself does, and so does a disclosure find-in-page opens. Two more
  // readings stand by what they cost: a click on a control inside a summary marks its
  // disclosure, and its group, though nothing toggled, which needs such a control and a
  // press during a start; and a form's native Reset is no change, so the arrival puts
  // back words in the fields the user didn't touch, where they see them come back.
  const changed: WeakSet<Element> = new WeakSet();
  const changedGroups: WeakMap<Node, Set<string>> = new WeakMap();
  // The exclusive group `node` stands in, as its scope and its kind and name.
  const groupOf = (node: Element): [Node, string] | null => {
    if (node instanceof HTMLInputElement && node.type === "radio" && node.name)
      return [node.form ?? node.getRootNode(), `radio ${node.name}`];
    const name = node instanceof HTMLDetailsElement && node.getAttribute("name");
    return name ? [node.getRootNode(), `details ${name}`] : null;
  };
  const noteChange = (node: Element) => {
    changed.add(node);
    const group = groupOf(node);
    if (!group) return;
    const [scope, name] = group;
    changedGroups.set(scope, (changedGroups.get(scope) ?? new Set()).add(name));
  };
  const change = (event: Event) => {
    if (!(event instanceof Event) || !event.isTrusted) return;
    const path = event.composedPath();
    if (event.type === "input") {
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
  // A box the page made editable, read from its markup so that a box in a tree nobody
  // renders, as the authored source is, answers as it does on the page: WebKit says
  // such a box isn't `isContentEditable`. A box inside another is part of its words.
  const editing = '[contenteditable]:not([contenteditable="false" i])';
  const editingHost = (node: Element): node is HTMLElement =>
    node instanceof HTMLElement &&
    node.matches(editing) &&
    !node.parentElement?.closest(editing);
  // The state a reload carries for a control (prepaint.js, `handingOn`; records/carry.js),
  // each where the control holds it: whether a disclosure is open; the tick of a
  // checkbox or radio; the values of the options chosen in a select, several where it
  // takes `multiple`; the words in a text box or in an input other than a file input,
  // whose value only the browser sets; and the markup of an editable box.
  const holdsTick = (node: Element): node is HTMLInputElement =>
    node instanceof HTMLInputElement &&
    (node.type === "checkbox" || node.type === "radio");
  const holdsValue = (node: Element): node is HTMLElement & { value: string } =>
    node instanceof HTMLElement &&
    (node.matches(textBox) ||
      (node instanceof HTMLInputElement &&
        node.type !== "file" &&
        node.type !== "password" &&
        !holdsTick(node)));
  const controlState: DocumentInputs["controlState"] = (node) => {
    if (node instanceof HTMLDetailsElement) return { open: node.open };
    if (node instanceof HTMLSelectElement)
      return { chosen: [...node.selectedOptions].map((option) => option.value) };
    if (holdsTick(node)) return { checked: node.checked };
    if (holdsValue(node)) return { value: node.value };
    if (editingHost(node)) return { markup: node.innerHTML };
    return null;
  };
  // A select takes back the chosen options it still has. Where it has none of them, as
  // after a revision that took the chosen option away, it keeps what it shows. A control
  // already holding the state is left unwritten, since a reload puts the state back
  // twice, around the page's own startup scripts (features/version-continuity.js).
  const putControlState: DocumentInputs["putControlState"] = (node, state) => {
    if (node instanceof HTMLDetailsElement && "open" in state) {
      if (node.open !== state.open) node.open = state.open;
    } else if (node instanceof HTMLSelectElement && "chosen" in state) {
      const chosen = new Set(state.chosen);
      const options = [...node.options];
      if (chosen.size && !options.some((option) => chosen.has(option.value))) return;
      for (const option of options)
        if (option.selected !== chosen.has(option.value))
          option.selected = chosen.has(option.value);
    } else if (holdsTick(node) && "checked" in state) {
      if (node.checked !== state.checked) node.checked = state.checked;
    } else if (holdsValue(node) && "value" in state) {
      if (node.value !== state.value) node.value = state.value;
    } else if (editingHost(node) && "markup" in state) {
      if (node.innerHTML === state.markup) return;
      const saved = node.ownerDocument.createElement("template");
      saved.innerHTML = state.markup;
      keepNodes(node, saved.content);
    }
  };
  // Puts the nodes of `saved` into `live` as typing does, keeping each node of `live`
  // that stands where `saved` has one of the same name, so a box keeps the nodes Leaf's
  // root drew in it: the root patches those as revisions arrive, and fails on nodes a
  // replacement took away (document-root.js).
  const keepNodes = (live: Node, saved: Node) => {
    const had = [...live.childNodes];
    [...saved.childNodes].forEach((node, index) => {
      const kept = had[index];
      if (kept?.nodeName !== node.nodeName) {
        const arrived = live.ownerDocument?.importNode(node, true) ?? node;
        if (kept) live.replaceChild(arrived, kept);
        else live.appendChild(arrived);
      } else if (kept.nodeType === Node.ELEMENT_NODE) keepNodes(kept, node);
      else if (kept.nodeValue !== node.nodeValue) kept.nodeValue = node.nodeValue;
    });
    for (const extra of had.slice(saved.childNodes.length)) extra.remove();
  };
  // Where the user is inside a control, as plain numbers another document can read back
  // (`Caret`, base/held-place.js): offsets into the words of a text box or of an input
  // whose selection the platform answers for, which throws for any other type, or of
  // an editable box, counted over its text as its selection's range reads it.
  const CARETED = new Set(["text", "search", "url", "tel", "password"]);
  const fieldCaret = (
    node: Element,
  ): node is HTMLElement &
    Pick<
      HTMLInputElement,
      "selectionStart" | "selectionEnd" | "selectionDirection" | "setSelectionRange"
    > =>
    node instanceof HTMLElement &&
    (node.matches(textBox) ||
      (node instanceof HTMLInputElement && CARETED.has(node.type)));
  const readCaret: DocumentInputs["readCaret"] = (node) => {
    if (!node) return null;
    if (fieldCaret(node)) {
      const { selectionStart, selectionEnd, selectionDirection } = node;
      if (
        selectionStart === null ||
        selectionEnd === null ||
        selectionDirection === null
      )
        return null;
      return [selectionStart, selectionEnd, selectionDirection];
    }
    const selection = node.ownerDocument.getSelection();
    const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
    if (!editingHost(node) || !range || !node.contains(range.commonAncestorContainer))
      return null;
    const upTo = (container: Node, offset: number) => {
      const words = node.ownerDocument.createRange();
      words.selectNodeContents(node);
      words.setEnd(container, offset);
      return words.toString().length;
    };
    const backward =
      !range.collapsed &&
      selection?.anchorNode === range.endContainer &&
      selection.anchorOffset === range.endOffset;
    return [
      upTo(range.startContainer, range.startOffset),
      upTo(range.endContainer, range.endOffset),
      backward ? "backward" : "forward",
    ];
  };
  const putCaret: DocumentInputs["putCaret"] = (node, [start, end, direction]) => {
    if (fieldCaret(node)) return node.setSelectionRange(start, end, direction);
    if (!editingHost(node)) return;
    // The text node and offset where `offset` characters of the box's words end.
    const at = (offset: number): [Node, number] => {
      const texts = node.ownerDocument.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      let before = 0;
      for (let text = texts.nextNode(); text; text = texts.nextNode()) {
        const length = (text as Text).length;
        if (before + length >= offset) return [text, offset - before];
        before += length;
      }
      return [node, node.childNodes.length];
    };
    const [anchor, focus] =
      direction === "backward" ? [at(end), at(start)] : [at(start), at(end)];
    node.ownerDocument.getSelection()?.setBaseAndExtent(...anchor, ...focus);
  };
  // The page's editables under `root`, in document order: each element holding state a
  // reload carries that the author wrote (`wrote`), since in a running page a widget's
  // own controls stand beside them. A reload names one without an `id` by its place
  // among those like it, its tag and any `name`, so a field the page names keeps its
  // place where fields of other names come and go around it.
  const editables: DocumentInputs["editables"] = (root, wrote = () => true) =>
    [...root.querySelectorAll(`details, select, input, ${textBox}, ${editing}`)].filter(
      (node) => controlState(node) !== null && wrote(node),
    );
  const like = (node: Element) => {
    const name = node.getAttribute("name");
    return name === null
      ? node.localName
      : `${node.localName}[name="${CSS.escape(name)}"]`;
  };
  const atPlace: DocumentInputs["atPlace"] = ([selector, nth], among) =>
    among.filter((node) => node.matches(selector))[nth] ?? null;
  const edited: DocumentInputs["edited"] = (node) => {
    if (changed.has(node)) return true;
    const group = groupOf(node);
    return Boolean(group && changedGroups.get(group[0])?.has(group[1]));
  };
  // How a reload carries `node`, one of `among`: by its id, or else its place, with its
  // state where the user changed it, and where it holds `focus`, the caret.
  const carried: DocumentInputs["carried"] = (node, among, focus) => {
    const held = edited(node) && controlState(node);
    const caret = node === focus && readCaret(node);
    return {
      ...(node.id
        ? { id: node.id }
        : {
            at: [
              like(node),
              among.filter((other) => other.matches(like(node))).indexOf(node),
            ],
          }),
      name: node.localName,
      ...(held && { state: held }),
      ...(node === focus && { focus: true, ...(caret && { caret }) }),
    };
  };
  // What records carry of the document itself, the state of its controls, which a Back
  // within one document keeps too, without where the user was in it, focus, caret and
  // scroll offsets, which belong to the entry the records were read on
  // (features/version-continuity.js, `installArrival`).
  const documentState: DocumentInputs["documentState"] = (records) =>
    (records ?? []).map(({ id, at, name, state }) => ({
      ...(id !== undefined && { id }),
      ...(at && { at }),
      name,
      ...(state && { state }),
    }));
  const state: DocumentInputs = {
    textField,
    textBox,
    holdsTick,
    holdsValue,
    controlState,
    putControlState,
    readCaret,
    putCaret,
    editables,
    atPlace,
    carried,
    documentState,
    get count() {
      return inputs;
    },
    get away() {
      return away;
    },
    get entered() {
      return entered;
    },
    edited,
    observe(read) {
      inputReaders.add(read);
      return () => inputReaders.delete(read);
    },
  };
  const input = (event: Event) => {
    // Firefox can send an inaccessible foreign wheel object to an arriving
    // sandboxed window. It is not this realm's Event and reaches no document.
    // Reject it before reading fields or handing it to the input subscribers.
    if (!(event instanceof Event)) return;
    // Entering a child frame blurs this Window while its document still holds
    // input through that child. Only leaving the document supersedes its gesture.
    if (event.type === "blur" && (event.target !== window || document.hasFocus()))
      return;
    inputs++;
    if (event.type === "blur") away++;
    for (const read of inputReaders) read(event);
  };
  for (const type of ["pointerdown", "keydown", "input", "wheel", "touchstart", "blur"])
    window.addEventListener(type, input, { capture: true, passive: true });
  for (const type of ["input", "click"])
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
