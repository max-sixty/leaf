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
  // such a box isn't `isContentEditable`. A box inside another is part of its words,
  // unless a part of the outer box that isn't editable holds it.
  const editing = '[contenteditable]:not([contenteditable="false" i])';
  const editingHost = (node: Element): node is HTMLElement =>
    node instanceof HTMLElement &&
    node.matches(editing) &&
    !node.parentElement?.closest("[contenteditable]")?.matches(editing);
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
  // twice, around the page's own startup scripts (features/version-continuity.js). An
  // editable box takes its markup whole, which suits a page no root has drawn
  // (prepaint.js); a running page puts a box's words back into the nodes its root drew
  // (records/carry.js).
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
      if (node.innerHTML !== state.markup) node.innerHTML = state.markup;
    }
  };
  // Where the user is inside a control, as plain numbers another document can read back
  // (`Caret`, base/held-place.js). In a text box, or an input whose selection the
  // platform answers for (it answers `null` for any other type), they are offsets into
  // its value. In an editable box, each boundary point counts the characters before it
  // and one more for each element that starts or ends before it, so the end of one
  // paragraph and the start of the next, or the words inside a mention and those just
  // after it, stay apart; another document reads them back where the box holds the same
  // markup.
  const textControl = (
    node: Element,
  ): node is HTMLElement &
    Pick<
      HTMLInputElement,
      "selectionStart" | "selectionEnd" | "selectionDirection" | "setSelectionRange"
    > =>
    node instanceof HTMLElement &&
    "setSelectionRange" in node &&
    (node as HTMLInputElement).selectionStart !== null;
  const pointIn = (box: Node, container: Node, offset: number) => {
    const text = container instanceof Text;
    // The node the point stands just before, or none at the box's end.
    let before: Node | null = text ? container : (container.childNodes[offset] ?? null);
    for (
      let at: Node | null = container;
      !before && at && at !== box;
      at = at.parentNode
    )
      before = at.nextSibling;
    // Each element started before the point counts its start, and its end too unless the
    // point stands inside it.
    let count = 0;
    const walk = box.ownerDocument?.createTreeWalker(box);
    for (let node = walk?.nextNode(); node && node !== before; node = walk?.nextNode())
      count += node instanceof Text ? node.length : node instanceof Element ? 2 : 0;
    for (
      let at = text ? container.parentNode : container;
      at && at !== box;
      at = at.parentNode
    )
      count -= 1;
    return text ? count + offset : count;
  };
  const pointAt = (box: Node, point: number): [Node, number] => {
    let count = 0;
    const inside = (parent: Node): [Node, number] | null => {
      for (const [index, node] of [...parent.childNodes].entries()) {
        if (node instanceof Text) {
          if (count + node.length >= point) return [node, point - count];
          count += node.length;
        } else if (node instanceof Element) {
          if (count === point) return [parent, index];
          count += 1;
          const found = inside(node);
          if (found) return found;
          if (count === point) return [node, node.childNodes.length];
          count += 1;
        }
      }
      return null;
    };
    return inside(box) ?? [box, box.childNodes.length];
  };
  const readCaret: DocumentInputs["readCaret"] = (node) => {
    if (!node) return null;
    if (textControl(node)) {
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
    const backward =
      !range.collapsed &&
      selection?.anchorNode === range.endContainer &&
      selection.anchorOffset === range.endOffset;
    return [
      pointIn(node, range.startContainer, range.startOffset),
      pointIn(node, range.endContainer, range.endOffset),
      backward ? "backward" : "forward",
    ];
  };
  // A box holds focus as its caret goes back, so the page reads the selection as the
  // box's words, never as a passage to comment on (annotations/composing/surface.js).
  const putCaret: DocumentInputs["putCaret"] = (node, [start, end, direction]) => {
    if (textControl(node)) return node.setSelectionRange(start, end, direction);
    if (!editingHost(node)) return;
    const [from, to] = [pointAt(node, start), pointAt(node, end)];
    const [anchor, focus] = direction === "backward" ? [to, from] : [from, to];
    node.ownerDocument.getSelection()?.setBaseAndExtent(...anchor, ...focus);
  };
  // The page's controls under `root`, in document order: each element holding state a
  // reload carries that the author wrote (`wrote`), since in a running page a widget's
  // own controls stand beside them. A reload names one by its id, or else by its place
  // among those like it, its tag and any `name`, whose nearest element the author wrote
  // with an id (`owner`) is its own, so a field keeps its place where controls in other
  // named parts of the page come and go or trade places. A control with an id holds its
  // place too, so a revision that gives a field an id moves no other field's words; one
  // that inserts a control like it before another moves that other's words onto it,
  // since a reload has no earlier source to tell the two apart. `find` takes a key back
  // to the control it names, looking an id up with
  // `byId`, where its tag is the key's. The page is read once, when a key or place is
  // first asked for.
  const controlsIn: DocumentInputs["controlsIn"] = (root, wrote = () => true) => {
    let read: {
      list: Element[];
      groups: Map<Element | null, Map<string, Element[]>>;
      keys: Map<Element, ControlKey>;
    } | null = null;
    const reading = () => {
      if (read) return read;
      const list = [
        ...root.querySelectorAll(`details, select, input, ${textBox}, ${editing}`),
      ].filter((node) => controlState(node) !== null && wrote(node));
      const groups = new Map<Element | null, Map<string, Element[]>>();
      const keys = new Map<Element, ControlKey>();
      for (const node of list) {
        let owner = node.parentElement;
        while (owner && !(owner.id && wrote(owner))) owner = owner.parentElement;
        const name = node.getAttribute("name");
        const like =
          name === null
            ? node.localName
            : `${node.localName}[name="${CSS.escape(name)}"]`;
        const kinds = groups.get(owner) ?? groups.set(owner, new Map()).get(owner)!;
        const peers = kinds.get(like) ?? kinds.set(like, []).get(like)!;
        keys.set(
          node,
          node.id
            ? { id: node.id, name: node.localName }
            : {
                ...(owner && { owner: owner.id }),
                at: [like, peers.length],
                name: node.localName,
              },
        );
        peers.push(node);
      }
      return (read = { list, groups, keys });
    };
    return {
      get list() {
        return reading().list;
      },
      key: (node) => reading().keys.get(node)!,
      find(key, byId) {
        const owner = key.owner === undefined ? null : byId(key.owner);
        const node = key.at
          ? key.owner !== undefined && !owner
            ? null
            : (reading().groups.get(owner)?.get(key.at[0])?.[key.at[1]] ?? null)
          : key.id === undefined
            ? null
            : byId(key.id);
        return node?.localName === key.name ? node : null;
      },
    };
  };
  const edited: DocumentInputs["edited"] = (node) => {
    if (changed.has(node)) return true;
    const group = groupOf(node);
    return Boolean(group && changedGroups.get(group[0])?.has(group[1]));
  };
  // What records carry of the document itself, the state of its controls, which a Back
  // within one document keeps too, without where the user was in it, focus, caret and
  // scroll offsets, which belong to the entry the records were read on
  // (features/version-continuity.js, `installArrival`).
  const documentState: DocumentInputs["documentState"] = (records) =>
    (records ?? []).map(({ id, owner, at, name, state }) => ({
      ...(id !== undefined && { id }),
      ...(owner !== undefined && { owner }),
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
    controlsIn,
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
