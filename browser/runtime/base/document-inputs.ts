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
  // The controls whose state is the user's in this document. One they changed here
  // (`local`, `edited`) keeps its state through a reload's arrival
  // (features/version-continuity.js, `installArrival`): a field or box a trusted
  // `beforeinput` or `input` came from, the first even where the page's script cancels
  // the browser's edit to make its own, as a mask or an editor does, and a disclosure
  // whose summary took a trusted `click`, which the browser
  // fires for a press, a tap or a key that activates it, and for no right-click or
  // cancelled press. A control in an exclusive group counts as changed where the user
  // changed any member, since HTML keeps the group to one choice and restoring one member
  // would undo theirs: radios of one name in one form, or in one tree where they have
  // none, and disclosures of one name in one tree. A page's own script makes no trusted
  // input, and so no change of theirs, even with a value written in answer to the user,
  // as a script that takes their paste and writes it itself does, or a disclosure
  // find-in-page opens; a reload still carries such a value where it differs from what
  // the author wrote (`captureControls`). Two more readings stand by what they cost: a
  // click on a control inside a summary marks its disclosure, and its group, though
  // nothing toggled, which needs such a control and a press during a start; and a form's
  // native Reset is no change, so the arrival puts back words in the fields the user
  // didn't touch, where they see them come back. A control whose state a document before
  // this one handed back to here (`restored`, `putControlState`) holds the user's state
  // too, which a reload hands on again, though a change of theirs outranks it.
  const changed: WeakMap<Element, "local" | "restored"> = new WeakMap();
  const changedGroups: WeakMap<Node, Set<string>> = new WeakMap();
  // The exclusive group `node` stands in, as its scope and its kind and name.
  const groupOf = (node: Element): [Node, string] | null => {
    if (node instanceof HTMLInputElement && node.type === "radio" && node.name)
      return [node.form ?? node.getRootNode(), `radio ${node.name}`];
    const name = node instanceof HTMLDetailsElement && node.getAttribute("name");
    return name ? [node.getRootNode(), `details ${name}`] : null;
  };
  const noteChange = (node: Element) => {
    changed.set(node, "local");
    const group = groupOf(node);
    if (!group) return;
    const [scope, name] = group;
    changedGroups.set(scope, (changedGroups.get(scope) ?? new Set()).add(name));
  };
  const change = (event: Event) => {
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
  const edited: DocumentInputs["edited"] = (node) => {
    if (changed.get(node) === "local") return true;
    const group = groupOf(node);
    return Boolean(group && changedGroups.get(group[0])?.has(group[1]));
  };
  const textField = "leaf-text";
  const textBox = `textarea, ${textField}`;
  // A box the page made editable: an element whose `contenteditable` says true or
  // plaintext-only, read from its markup so that a box in a tree nobody renders, as the
  // authored source is, answers as it does on the page (WebKit says such a box isn't
  // `isContentEditable`). Any other value, `inherit` among them, leaves an element as
  // its parent is. A box inside another is part of its words, unless a part of the
  // outer box that says it isn't editable holds it.
  const editing =
    '[contenteditable=""], [contenteditable="true" i], [contenteditable="plaintext-only" i]';
  const decided = `${editing}, [contenteditable="false" i]`;
  const editingHost = (node: Element): node is HTMLElement =>
    node instanceof HTMLElement &&
    node.matches(editing) &&
    !node.parentElement?.closest(decided)?.matches(editing);
  // What Leaf itself places in a page whose runtime never started, as its failure
  // notice, which no box's words or caret count.
  const own = "[data-lf-runtime]";
  // An editable box's markup, which two documents compare whole, without what Leaf
  // placed in it or any script, which a revealed page drops and a running page draws
  // apart.
  const markupOf = (box: Element) => {
    if (!box.querySelector(`${own}, script`)) return box.innerHTML;
    const copy = box.cloneNode(true) as Element;
    for (const placed of copy.querySelectorAll(`${own}, script`)) placed.remove();
    return copy.innerHTML;
  };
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
  const isControl = (node: Element) =>
    node instanceof HTMLDetailsElement ||
    node instanceof HTMLSelectElement ||
    holdsTick(node) ||
    holdsValue(node) ||
    editingHost(node);
  const controlState = (node: Element): ControlState | null => {
    if (node instanceof HTMLDetailsElement) return { open: node.open };
    if (node instanceof HTMLSelectElement)
      return { chosen: [...node.selectedOptions].map((option) => option.value) };
    if (holdsTick(node)) return { checked: node.checked };
    if (holdsValue(node)) return { value: node.value };
    if (editingHost(node)) return { markup: markupOf(node) };
    return null;
  };
  const sameState = (one: ControlState | null, other: ControlState | null) =>
    JSON.stringify(one) === JSON.stringify(other);
  // Puts `state` into `node` and answers whether the control now holds it: one of
  // another kind, as a checkbox for a field's words, doesn't, and a date input given
  // words that aren't a date keeps what it held. A select takes back the chosen options it still has, and
  // keeps what it shows where it has none of them. A control already holding the state
  // is left unwritten, since a reload puts the state back twice, around the page's own
  // startup scripts (features/version-continuity.js). An editable box takes its markup
  // whole by default, keeping what Leaf placed in it, which suits a page no root has
  // drawn (prepaint.js); a running page puts a box's words back into the nodes its root
  // drew (`putMarkup`, records/carry.js).
  const putWhole = (box: Element, markup: string) => {
    const placed = [...box.querySelectorAll(`:scope > ${own}`)];
    box.innerHTML = markup;
    box.prepend(...placed);
  };
  const putControlState = (
    node: Element,
    state: ControlState,
    putMarkup: (box: Element, markup: string) => void,
  ) => {
    if (node instanceof HTMLDetailsElement && "open" in state) {
      if (node.open !== state.open) node.open = state.open;
    } else if (node instanceof HTMLSelectElement && "chosen" in state) {
      const chosen = new Set(state.chosen);
      const options = [...node.options];
      if (!chosen.size || options.some((option) => chosen.has(option.value)))
        for (const option of options)
          if (option.selected !== chosen.has(option.value))
            option.selected = chosen.has(option.value);
    } else if (holdsTick(node) && "checked" in state) {
      if (node.checked !== state.checked) node.checked = state.checked;
    } else if (holdsValue(node) && "value" in state) {
      const held = node.value;
      if (held !== state.value) node.value = state.value;
      if (node.value !== state.value) node.value = held;
    } else if (editingHost(node) && "markup" in state) {
      if (markupOf(node) !== state.markup) putMarkup(node, state.markup);
    }
    const kept = sameState(controlState(node), state);
    if (kept && !changed.has(node)) changed.set(node, "restored");
    return kept;
  };
  // Where the user is inside a control, as plain numbers another document can read back
  // (`Caret`, base/held-place.js). In a text box, or an input whose selection the
  // platform answers for (it answers `null` for any other type), they are offsets into
  // its value. In an editable box, each boundary point counts the characters before it
  // and one more for each element that starts or ends before it, so the end of one
  // paragraph and the start of the next, or the words inside a mention and those just
  // after it, stay apart; nothing Leaf placed in the box counts, as its markup holds
  // none, and another document reads the point back where the box holds the same markup.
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
    const range = new Range();
    range.setStart(box, 0);
    range.setEnd(container, offset);
    // What stands before the point, with a shell of each element it stands inside.
    const before = range.cloneContents();
    for (const placed of before.querySelectorAll(own)) placed.remove();
    let count = 0;
    const walk = document.createTreeWalker(before);
    for (let node = walk.nextNode(); node; node = walk.nextNode())
      count += node instanceof Text ? node.length : node instanceof Element ? 2 : 0;
    for (
      let at = container instanceof Text ? container.parentNode : container;
      at && at !== box;
      at = at.parentNode
    )
      count -= 1;
    return count;
  };
  const pointAt = (box: Node, point: number): [Node, number] => {
    let count = 0;
    const inside = (parent: Node): [Node, number] | null => {
      for (const [index, node] of [...parent.childNodes].entries()) {
        if (node instanceof Text) {
          if (count + node.length >= point) return [node, point - count];
          count += node.length;
        } else if (node instanceof Element && !node.matches(own)) {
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
  // How another document finds a control again: by what the page declares of it. That is
  // its `id`; or else its `name` (`namedAs`), where no other control there declares the
  // same, one with an id included; or else, for the root itself, its being the root. A
  // control declaring nothing that names it alone has no key.
  // A control's `name`, with its `value` for a checkbox or radio, whose group shares the
  // name, inside its nearest element the author wrote with an id (`owner`).
  const namedAs = (
    node: Element,
    root: ParentNode,
    wrote: (node: Element) => boolean,
  ): ControlKey | null => {
    const field = node.getAttribute("name");
    if (!field || node === root) return null;
    let owner = node.parentElement;
    while (owner && owner !== root && !(owner.id && wrote(owner)))
      owner = owner.parentElement;
    return {
      ...(owner && owner !== root && { owner: owner.id }),
      field,
      ...(holdsTick(node) && { value: node.value }),
      name: node.localName,
    };
  };
  const keyed = ({ id, owner, field, value, name }: Partial<ControlKey>) =>
    JSON.stringify([id, owner, field, value, name]);
  const controls = `details, select, input, ${textBox}, [contenteditable]`;
  // The controls under `root` that the author wrote (`wrote`), the root among them, in
  // document order, each with its key or none, and the element a key names there: an
  // element with its id, found by `byId`, the one control a name names, or the root,
  // where its tag is the key's.
  const controlsIn: DocumentInputs["controlsIn"] = (
    root,
    wrote = () => true,
    byId = (id) =>
      root instanceof Element && root.id === id
        ? root
        : root.querySelector(`[id="${CSS.escape(id)}"]`),
  ) => {
    const keys = new Map<Element, ControlKey | null>();
    const named = new Map<string, Element | null>();
    for (const node of [
      ...(root instanceof Element ? [root] : []),
      ...root.querySelectorAll(controls),
    ]) {
      if (!isControl(node) || !wrote(node)) continue;
      const name = namedAs(node, root, wrote);
      if (name) named.set(keyed(name), named.has(keyed(name)) ? null : node);
      keys.set(
        node,
        node.id
          ? { id: node.id, name: node.localName }
          : node === root
            ? { name: node.localName }
            : name,
      );
    }
    return {
      list: [...keys.keys()],
      key: (node) => {
        const key = keys.get(node) ?? null;
        return key?.field === undefined || named.get(keyed(key)) === node ? key : null;
      },
      find: (key) => {
        const node =
          key.id !== undefined
            ? byId(key.id)
            : key.field !== undefined
              ? named.get(keyed(key))
              : root;
        return node instanceof Element && node.localName === key.name ? node : null;
      },
    };
  };
  // What names a control to the reader, so words it held read as the answer to its
  // question wherever they are kept: its label, else its name for assistive technology,
  // else its `name`.
  const labelOf = (node: Element) =>
    (
      (node as HTMLInputElement).labels?.[0]?.textContent ??
      node.getAttribute("aria-label") ??
      node.getAttribute("name")
    )
      ?.replace(/\s+/g, " ")
      .trim() || null;
  // What a reload carries of the page's `controls`: each whose state is the user's, and
  // the one `focus` is on, with the caret. A field's state is theirs where it differs from
  // what the author wrote in it (`authored`), as where a page's script wrote it as they
  // acted, or where they changed it; an editable box's only where they changed it, since
  // Leaf's drawing marks what the author wrote in a box. A box's record holds what the
  // author wrote in it (`wrote`).
  const captureControls: DocumentInputs["captureControls"] = (
    controls,
    authored,
    focus,
  ) =>
    controls.list.flatMap((node) => {
      const key = controls.key(node);
      const wrote = key && authored.find(key);
      const box = editingHost(node);
      const state =
        (edited(node) ||
          changed.has(node) ||
          (!box && wrote && !sameState(controlState(node), controlState(wrote)))) &&
        controlState(node);
      const focused = Boolean(key) && node === focus;
      if (!state && !focused) return [];
      const label = state && labelOf(node);
      const caret = focused && readCaret(node);
      return [
        [
          node,
          {
            ...key,
            ...(state && { state }),
            ...(label && { label }),
            ...(box && wrote && { wrote: markupOf(wrote) }),
            ...(focused && { focus: true, ...(caret && { caret }) }),
          },
        ],
      ];
    });
  // Puts each record's state back into the page `read()` reads, and answers where each
  // record went (`placed`) and which went nowhere (`unplaced`). A record goes to the node
  // it was read from where the page kept it (`held`), which nothing need write where it
  // still holds the record's state, and else to the control its key names. It goes
  // nowhere where its key names no control, where its control doesn't keep its state, or
  // where it holds an editable box's words or caret and the box's author has since written
  // other words in it (`authored`), which the user's would undo. Records stand in
  // document order, so a box's markup goes back before the controls inside it, which the
  // page is read again to find.
  const putBack: DocumentInputs["putBack"] = (
    records,
    read,
    authored,
    { held, putMarkup = putWhole } = {},
  ) => {
    let controls: PageControls | null = null;
    const write = (box: Element, markup: string) => {
      putMarkup(box, markup);
      controls = null;
    };
    const placed = new Map<(typeof records)[number], Element>();
    const unplaced = records.filter((record) => {
      const kept = held?.get(record);
      const node = kept?.isConnected ? kept : (controls ??= read()).find(record);
      if (!node) return true;
      const holds =
        node === kept && (!record.state || sameState(controlState(node), record.state));
      const wrote = authored.find(record);
      const fits =
        holds ||
        !editingHost(node) ||
        !(record.state || record.caret) ||
        (wrote !== null && markupOf(wrote) === record.wrote);
      if (
        !fits ||
        (!holds && record.state && !putControlState(node, record.state, write))
      )
        return true;
      placed.set(record, node);
      return false;
    });
    return { placed, unplaced };
  };
  // The words an editable box's markup holds, as a reader copying them keeps them apart:
  // a `<br>` ends a line, and so does each element that stands among elements rather
  // than beside words, as a paragraph or a list item does.
  const wordsIn = (markup: string) => {
    const parsed = document.createElement("template");
    parsed.innerHTML = markup;
    const said = (parent: Node): string => {
      const nodes = [...parent.childNodes];
      const amid = nodes.some((node) => node instanceof Text && node.data.trim());
      return nodes
        .map((node) =>
          node instanceof Text
            ? amid
              ? node.data
              : ""
            : !(node instanceof Element)
              ? ""
              : node.localName === "br"
                ? "\n"
                : amid
                  ? said(node)
                  : `\n${said(node)}\n`,
        )
        .join("");
    };
    return said(parsed.content)
      .replace(/\n+/g, "\n")
      .replace(/^\n|\n$/g, "");
  };
  // The words records hold, a field's as they stand and a box's line by line, each after
  // the label of the control it held them in, for records that go back nowhere
  // (`putBack`); none where they hold no words.
  const wordsOf: DocumentInputs["wordsOf"] = (records) =>
    records
      .flatMap(({ state, label }) => {
        const said = !state
          ? ""
          : "value" in state
            ? state.value
            : "markup" in state
              ? wordsIn(state.markup)
              : "";
        return said.trim() ? [label ? `${label}: ${said}` : said] : [];
      })
      .join("\n\n");
  // What records carry of the document itself, the state of its controls, which a Back
  // within one document keeps too, without where the user was in it, focus and caret,
  // which belong to the entry the records were read on (features/version-continuity.js,
  // `installArrival`); a record holding no state goes.
  const documentState: DocumentInputs["documentState"] = (records) =>
    (records ?? []).flatMap(({ focus: _focus, caret: _caret, ...record }) =>
      record.state ? [record] : [],
    );
  const state: DocumentInputs = {
    textField,
    textBox,
    readCaret,
    putCaret,
    controlsIn,
    captureControls,
    putBack,
    wordsOf,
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
