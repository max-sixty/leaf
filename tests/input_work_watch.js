// Carries a trusted input through the asynchronous callbacks it schedules. The health
// watches read a callback's source when its work finishes, rather than guessing how
// recently the user pressed. A timer created before that input stays passive even if
// it runs while an input's other work is waiting. Native await continuations do not
// call Promise.prototype.then, so code that commits a visible effect after an `await`
// loses its input: its owner captures the callback that commits the effect before
// awaiting (`lfInputWork.capture`), and invokes it afterwards. Leaf draft sends put
// words away synchronously before awaiting delivery (records/drafts.js). The blur and
// focus a press or key dispatches as its native default belong to that gesture.
// Native edit starts identify their field through DOM capture or EditContext's
// attachment; a watch confirms the value that field's input commits.
// Explicitly enrolled document ports carry the exact scheduling source between
// instrumented browser realms, including opaque frames. A private channel between
// documents, such as a live sample's `MessagePort`, is enrolled where each end sets
// it as `lfDocumentPort` on its bootstrap script element before the first message
// (`bootstrap.js`, `host/sample.js`). The port's private field is removed before
// application listeners run. Unclassified ports retain native traffic.
// The watch's own scheduling uses the saved platform methods and is never counted.
(() => {
  "use strict";
  const { later: task, microtask, listen, performance: clock } = window.lfWatchPlatform;
  const finishing = new Set();
  const nativeDefaults = new Map();
  const finished = new Set();
  const subscribers = new Set();
  const editSubscribers = new Set();
  const sources = new WeakMap();
  // Native input creation order is comparable across document realms. Delivery
  // can be delayed beyond a newer edit, so arrival must never mint a newer input.
  const inputOrder = () => clock.timeOrigin + clock.now();
  const then = Promise.prototype.then;
  const parents = [];
  const { whileShown: connectParent } = window.lfWatchPlatform;
  let callbackSource = null;
  let callbackDepth = 0;
  const localSource = (source) => {
    let local = sources.get(source.event);
    if (!local) {
      local = {
        event: source.event,
        node: source.node,
        order: source.order,
        carried: source.carried,
      };
      sources.set(source.event, local);
    }
    return source.nativeDefault
      ? { ...local, nativeDefault: source.nativeDefault }
      : local;
  };
  const current = () => {
    if (callbackDepth) return callbackSource;
    // A parent's captured callback can synchronously call into its child. Work
    // that child schedules belongs to that same executing callback, not the last
    // input either document happened to receive.
    const source = parents[0]?.current();
    return source ? localSource(source) : null;
  };
  const closed = (owner) =>
    owner.localName === "details"
      ? !owner.open
      : !owner.matches(":popover-open, dialog:modal");
  const checkpoint = (source, completedEdit = false) => {
    // The first reader after activation owns the native default, even when a
    // toggle listener runs before the dispatch-completion task.
    for (const [activation, owners] of nativeDefaults) {
      if (activation.event.defaultPrevented) continue;
      for (const owner of owners) {
        if (!closed(owner)) continue;
        owners.delete(owner);
        for (const subscriber of subscribers)
          subscriber({ ...activation, nativeDefault: owner }, true);
      }
      if (!owners.size) nativeDefaults.delete(activation);
    }
    for (const subscriber of subscribers) subscriber(source, completedEdit);
  };
  const enter = (source) => {
    // A nested focus or synthetic event can run after its caller changed the DOM.
    // Read those writes under that caller before the nested callback starts.
    checkpoint(current());
    const previous = callbackSource;
    callbackSource = source;
    callbackDepth++;
    return () => {
      try {
        checkpoint(source);
      } finally {
        callbackDepth--;
        callbackSource = previous;
      }
    };
  };
  const wrap = (callback, source) =>
    function (...args) {
      const leave = enter(source);
      try {
        return callback.apply(this, args);
      } finally {
        leave();
      }
    };

  // Browser edit commands can be handled by a closed editor without native
  // beforeinput or input, and so can an input method's start, as CodeMirror takes
  // away a selection across lines when a composition begins over it. Their trusted
  // dispatch remains the edit's source.
  const editorCommands = Object.freeze(["cut", "paste", "drop", "compositionstart"]);
  const inputTypes = [
    "pointerdown",
    "mousedown",
    "touchstart",
    "pointerup",
    "mouseup",
    "touchend",
    "click",
    "contextmenu",
    "keydown",
    "beforeinput",
    "input",
    ...editorCommands,
  ];
  // Native summary activation belongs to the nearest interactive content, not an
  // enclosing summary around a button or link (HTML's interactive-content category).
  const nativeActivation =
    "summary,a[href],audio[controls],button,details,embed,iframe," +
    'img[usemap],img[controls],input:not([type="hidden" i]),label,select,textarea,video[controls]';

  // A details toggle is queued by the platform after summary activation, outside
  // the click dispatch. Retain that exact activation until its toggle is delivered.
  // Scripted changes replace it with their own callback source, including null:
  // passive work must not borrow an earlier click on this same disclosure. The
  // actual activation can be a synthetic click inside a prevented key or pointer
  // handler; only cancellation of that activation cancels its native default.
  const detailsToggles = new WeakMap();
  const observedDetails = new WeakSet();
  const observeDetailsToggle = (owner) => {
    if (observedDetails.has(owner)) return;
    observedDetails.add(owner);
    // Retirement belongs to platform delivery even when the page has no listener.
    // Cache that delivery's source before its property or registered handlers run.
    nativeAdd.call(owner, "toggle", captureDispatch, true);
  };
  const activatedDetails = (node) => {
    const summary = node?.closest?.(nativeActivation);
    const details = summary?.parentElement;
    return details?.localName === "details" &&
      summary.localName === "summary" &&
      details.querySelector(":scope > summary") === summary
      ? details
      : null;
  };
  const pendingDetailsToggle = (owner) => {
    let pending = detailsToggles.get(owner);
    while (pending?.activation?.defaultPrevented) pending = pending.previous;
    return pending;
  };
  const retainDetailsActivation = (owner, source, activation) => {
    observeDetailsToggle(owner);
    detailsToggles.set(owner, {
      source,
      activation,
      previous: pendingDetailsToggle(owner),
    });
  };
  const recordDetailsChange = (owner, before, source) => {
    if (owner.open !== before) {
      observeDetailsToggle(owner);
      detailsToggles.set(owner, { source, activation: null });
    }
  };
  const detailsOpen = Object.getOwnPropertyDescriptor(
    HTMLDetailsElement.prototype,
    "open",
  );
  Object.defineProperty(HTMLDetailsElement.prototype, "open", {
    ...detailsOpen,
    set(value) {
      const before = this.open;
      const source = current();
      detailsOpen.set.call(this, value);
      recordDetailsChange(this, before, source);
    },
  });
  for (const name of [
    "setAttribute",
    "removeAttribute",
    "toggleAttribute",
    "setAttributeNS",
    "removeAttributeNS",
  ]) {
    const mutate = Element.prototype[name];
    Element.prototype[name] = function (...args) {
      if (!(this instanceof HTMLDetailsElement)) return mutate.apply(this, args);
      const before = this.open;
      const source = current();
      const result = mutate.apply(this, args);
      recordDetailsChange(this, before, source);
      return result;
    };
  }

  const handlerOriginals = new WeakMap();
  const handlerWrappers = new WeakMap();
  const handler = (callback) => {
    if (handlerOriginals.has(callback)) return callback;
    let wrapped = handlerWrappers.get(callback);
    if (!wrapped) {
      wrapped = function (event) {
        return wrap(callback, eventSource(event)).call(this, event);
      };
      handlerWrappers.set(callback, wrapped);
      handlerOriginals.set(wrapped, callback);
    }
    return wrapped;
  };
  const captureDispatch = (event) => {
    // Reusing an Event starts another dispatch. Platform events become untrusted
    // when redispatched too, so only this dispatch's executing caller can own it.
    if (!event.isTrusted) {
      sources.delete(event);
      if (event.type === "click") {
        submitClicks.delete(submitButtonAt(event.composedPath()[0]));
        commandClicks.delete(commandButtonAt(event.composedPath()[0]));
      }
    }
    sources.set(event, eventSource(event));
    // Parser-created handler attributes bypass the property setter. Adopt them
    // at dispatch, before target callbacks, under the same source as listeners.
    const name = `on${event.type}`;
    for (const node of event.composedPath())
      if (typeof node?.[name] === "function") Reflect.set(node, name, node[name]);
  };
  for (const prototype of [
    HTMLElement.prototype,
    SVGElement.prototype,
    Document.prototype,
    Window.prototype,
  ]) {
    for (const type of [...inputTypes, "toggle"]) {
      const name = `on${type}`;
      const property = Object.getOwnPropertyDescriptor(prototype, name);
      if (!property?.set) continue;
      Object.defineProperty(prototype, name, {
        ...property,
        get() {
          const callback = property.get.call(this);
          return handlerOriginals.get(callback) ?? callback;
        },
        set(callback) {
          property.set.call(
            this,
            typeof callback === "function" ? handler(callback) : callback,
          );
        },
      });
    }
  }

  // A press is one gesture from pointerdown through its click; a key is its keydown.
  const PRESS = new Set(["pointerdown", "mousedown", "pointerup", "mouseup"]);
  const GESTURES = new Set(["pointerdown", "keydown"]);
  const FOCUS_MOVES = new Set(["blur", "focusout", "focus", "focusin"]);
  // A form's native submit follows the activating click's callbacks, even for
  // implicit submission through its default button. The submit is non-composed,
  // so the form's listener finds that exact press when it runs in a shadow tree.
  const submitClicks = new WeakMap();
  const submitButtonAt = (node) => {
    const button = node?.closest?.("button, input");
    return button?.form && (button.type === "submit" || button.type === "image")
      ? button
      : undefined;
  };
  // HTML Invoker Commands (`<button commandfor=...>`) dispatch a trusted `command`
  // event on their target as native activation behavior after click listeners return.
  const commandClicks = new WeakMap();
  const commandButtonAt = (node) => {
    const button = node?.closest?.("button[commandfor]");
    return button?.commandForElement ? button : undefined;
  };
  // requestSubmit also fires a trusted submit. It keeps its caller's source and
  // must never borrow a native activation that has yet to finish.
  const requestSubmit = HTMLFormElement.prototype.requestSubmit;
  let requestingSubmit = 0;
  HTMLFormElement.prototype.requestSubmit = function (...args) {
    requestingSubmit++;
    try {
      return requestSubmit.apply(this, args);
    } finally {
      requestingSubmit--;
    }
  };
  // `navigation.traverseTo` queues a trusted `navigate` event outside the activating
  // callback, just as a form's `submit` follows its button click. Retain the caller's
  // source for that destination key until its `navigate` fires or settles, and carry a
  // traversal's source across the `currententrychange` that commits it before `intercept`'s
  // handler runs.
  const pendingTraversals = new Map();
  let committingTraversal = null;
  if (window.Navigation?.prototype?.traverseTo) {
    const traverseTo = window.Navigation.prototype.traverseTo;
    window.Navigation.prototype.traverseTo = function (key, ...args) {
      const source = current();
      if (typeof key === "string") pendingTraversals.set(key, source);
      let result;
      try {
        result = traverseTo.call(this, key, ...args);
      } catch (error) {
        if (typeof key === "string" && pendingTraversals.get(key) === source)
          pendingTraversals.delete(key);
        throw error;
      }
      if (typeof key === "string") {
        const drop = () => {
          if (pendingTraversals.get(key) === source) pendingTraversals.delete(key);
        };
        if (result?.finished) then.call(result.finished, drop, drop);
      }
      return result;
    };
  }
  if (window.NavigateEvent?.prototype?.intercept) {
    const intercept = window.NavigateEvent.prototype.intercept;
    window.NavigateEvent.prototype.intercept = function (options, ...args) {
      if (typeof options?.handler === "function")
        options = { ...options, handler: wrap(options.handler, current()) };
      return intercept.call(this, options, ...args);
    };
  }
  const endDispatch = (source) => {
    finishing.add(source);
    const submitButton = source.event.type === "click" && submitButtonAt(source.node);
    if (submitButton) submitClicks.set(submitButton, source);
    const commandButton = source.event.type === "click" && commandButtonAt(source.node);
    if (commandButton) commandClicks.set(commandButton, source);
    // A summary's native activation runs after the click listeners and their
    // microtasks, and so do the closes the browser makes of native layers open when
    // a gesture starts: a press's light dismissal, a popovertarget invoker's toggle, and
    // Escape. Retain those browser-owned closes until the gesture's dispatch completes,
    // without assigning unrelated native-await work to the input. A press's light
    // dismissal falls between its own events, outside every dispatch, so the closes a
    // pointerdown retains stand until its click has dispatched.
    // A press inside a layer never light-dismisses it. A dialog's backdrop retargets
    // the press to the dialog, so its box and closedBy policy decide dismissal.
    const path = source.event.composedPath();
    // A key closes a popover natively by Escape, or as the invoker it is pressed on
    // toggles it; any other key leaves it open, as a tooltip over a focused control is.
    const invoker = source.node?.closest?.("button, input");
    const closes = new Set(
      GESTURES.has(source.event.type)
        ? [...document.querySelectorAll(":popover-open, dialog:modal")].filter(
            (layer) => {
              if (!layer.matches("dialog:modal"))
                return source.event.type === "keydown"
                  ? source.event.key === "Escape" ||
                      invoker?.popoverTargetElement === layer ||
                      invoker?.commandForElement === layer
                  : !path.includes(layer);
              if (source.event.type === "keydown")
                return source.event.key === "Escape" && layer.closedBy !== "none";
              if (layer.closedBy !== "any") return false;
              const rect = layer.getBoundingClientRect();
              return (
                source.event.clientX < rect.left ||
                source.event.clientX > rect.right ||
                source.event.clientY < rect.top ||
                source.event.clientY > rect.bottom
              );
            },
          )
        : [],
    );
    const details =
      source.event.type === "click" ? activatedDetails(source.node) : null;
    if (details) {
      retainDetailsActivation(details, source, source.event);
      if (details.open) closes.add(details);
    }
    if (closes.size) nativeDefaults.set(source, closes);
    task(() => {
      // The dispatch is over. A native await continuation since dispatch is not owned by
      // this event unless its committing callback was explicitly captured.
      checkpoint(null, true);
      for (const activation of nativeDefaults.keys())
        if (
          activation === source
            ? !PRESS.has(source.event.type)
            : source.event.type === "click" && PRESS.has(activation.event.type)
        )
          nativeDefaults.delete(activation);
      if (submitButton && submitClicks.get(submitButton) === source)
        submitClicks.delete(submitButton);
      if (commandButton && commandClicks.get(commandButton) === source)
        commandClicks.delete(commandButton);
      finishing.delete(source);
      if (!finishing.size) {
        for (const resolve of finished) resolve();
        finished.clear();
      }
    });
  };
  const beginSource = (event, node, edit = false) => {
    // An earlier passive loss cannot be answered by the input that follows it.
    checkpoint(null, event.type !== "input");
    // A new gesture ends what an earlier one retained.
    if (GESTURES.has(event.type)) nativeDefaults.clear();
    const source = { event, node, order: inputOrder() };
    sources.set(event, source);
    if (edit) for (const subscriber of editSubscribers) subscriber(source);
    microtask(() => checkpoint(source));
    endDispatch(source);
    return source;
  };
  const eventSource = (event) => {
    if (sources.has(event)) return sources.get(event);
    if (
      event.isTrusted &&
      event.type === "toggle" &&
      detailsToggles.has(event.target)
    ) {
      const pending = pendingDetailsToggle(event.target);
      detailsToggles.delete(event.target);
      // A held preview's release already activated its synthetic click before the
      // browser's following click is swallowed. A cancelled later activation
      // cannot erase that earlier default from the coalesced toggle.
      const source = pending?.source ?? null;
      sources.set(event, source);
      return source;
    }
    // EditContext's trusted textupdate does not travel through a DOM capture path.
    // Its attached element owns rendering. Expose the field a composed DOM event
    // would expose outside its closed shadow roots, without consulting the runtime.
    if (
      event.isTrusted &&
      event.type === "textupdate" &&
      window.EditContext &&
      event.target instanceof window.EditContext
    ) {
      let node = event.target.attachedElements()[0];
      if (node?.editContext === event.target) {
        for (let inner = node; inner.getRootNode().host;) {
          const root = inner.getRootNode();
          inner = root.host;
          if (root.mode === "closed") node = inner;
        }
        return beginSource(event, node, true);
      }
    }
    // A close request, such as Android's back gesture, reaches the page only as a
    // close watcher's trusted `close`, which is the user's gesture itself.
    if (
      event.isTrusted &&
      event.type === "close" &&
      window.CloseWatcher &&
      event.target instanceof window.CloseWatcher
    )
      return beginSource(event, null);
    // A same-document history traversal, such as Android's or the browser's Back, reaches
    // the page as navigation's trusted `navigate` event followed by `currententrychange`
    // as the entry commits: one requested by `traverseTo` carries its caller's source, and
    // a browser-initiated one is the user's gesture itself.
    if (
      event.isTrusted &&
      event.target === window.navigation &&
      event.navigationType === "traverse"
    ) {
      if (event.type === "navigate") {
        const key = event.destination?.key;
        let source;
        if (typeof key === "string" && pendingTraversals.has(key)) {
          source = pendingTraversals.get(key);
          pendingTraversals.delete(key);
          sources.set(event, source);
        } else if (event.userInitiated) {
          source = beginSource(event, null);
        }
        if (source !== undefined) {
          const commit = { key, source };
          committingTraversal = commit;
          task(() => {
            if (committingTraversal === commit) committingTraversal = null;
          });
          return source;
        }
      } else if (
        event.type === "currententrychange" &&
        committingTraversal &&
        window.navigation.currentEntry?.key === committingTraversal.key
      ) {
        const { source } = committingTraversal;
        committingTraversal = null;
        sources.set(event, source);
        return source;
      }
    }
    if (
      event.isTrusted &&
      event.type === "submit" &&
      !callbackDepth &&
      !requestingSubmit
    ) {
      const button = event.submitter;
      const press = submitClicks.get(button);
      if (press && !press.event.defaultPrevented && button.form === event.target) {
        submitClicks.delete(button);
        sources.set(event, press);
        return press;
      }
    }
    if (event.isTrusted && event.type === "command" && !callbackDepth) {
      const button = event.source;
      const press = button && commandClicks.get(button);
      if (
        press &&
        !press.event.defaultPrevented &&
        button.commandForElement === event.target
      ) {
        commandClicks.delete(button);
        sources.set(event, press);
        return press;
      }
    }
    // A press or key moves focus as its native default, after its own listeners
    // return and before its dispatch completes, so the blur and focus that move
    // dispatches are that gesture's work: a box that closes on blur, as a file tree's
    // search does, closes for the press elsewhere. Script focus inside a callback
    // keeps that callback's source; a script focus() run outside one before the
    // gesture's task ends, as from a continuation the watch doesn't capture, is
    // credited to the gesture too. A press on a reset button fires its form's `reset` the
    // same way.
    if (
      event.isTrusted &&
      (FOCUS_MOVES.has(event.type) || event.type === "reset") &&
      !callbackDepth
    ) {
      const gesture = [...finishing].findLast((s) => s.event.type !== "storage");
      if (gesture) {
        sources.set(event, gesture);
        return gesture;
      }
    }
    const source = current();
    // A keyboard command activates a native summary with click(), whose synthetic
    // event still starts the platform's default. Its source is the calling key;
    // a passive click() has null as its source and replaces any earlier activation.
    if (event.type === "click") {
      const details = activatedDetails(event.composedPath()[0]);
      if (details) {
        retainDetailsActivation(details, source, event);
        sources.set(event, source);
      }
    }
    return source;
  };

  // DOM nodes and Events cannot be cloned across an opaque frame boundary. Retain
  // their identity and creation order at the sending realm. A round trip recovers
  // the original node and Event. A source that arrives from another realm is
  // `carried`: this document never heard its input.
  // The table holds each source only as long as its Event lives, so a page that posts
  // on every gesture doesn't keep every gesture's Event and the nodes it reached. A
  // source of this realm whose Event is gone comes back as this document's own, since
  // nothing left can tell it from the original.
  const realm = crypto.getRandomValues(new Uint32Array(4)).join(":");
  const sourceIds = new WeakMap();
  const messageSources = new Map();
  const released = new FinalizationRegistry((id) => {
    if (!messageSources.get(id)?.deref()) messageSources.delete(id);
  });
  const keep = (id, source) => {
    messageSources.set(id, new WeakRef(source));
    released.register(source, id);
  };
  let nextSource = 0;
  const packSource = (source) => {
    if (!source) return null;
    let id = sourceIds.get(source.event);
    if (!id) {
      id = `${realm}:${++nextSource}`;
      sourceIds.set(source.event, id);
      keep(id, source);
    }
    const { type, key, code, defaultPrevented } = source.event;
    return { id, order: source.order, event: { type, key, code, defaultPrevented } };
  };
  const unpackSource = (packed) => {
    if (!packed) return null;
    let source = messageSources.get(packed.id)?.deref();
    if (!source) {
      const carried = !packed.id.startsWith(`${realm}:`);
      source = { event: packed.event, node: null, order: packed.order, carried };
      keep(packed.id, source);
      sourceIds.set(source.event, packed.id);
    }
    return source;
  };
  const nativeAdd = EventTarget.prototype.addEventListener;
  const post = MessagePort.prototype.postMessage;
  const onmessage = Object.getOwnPropertyDescriptor(MessagePort.prototype, "onmessage");
  // Leaf's ports send plain objects, and the source rides on each as one extra field,
  // which a peer this watch is not installed in reads past, where a message wrapped
  // whole would mean nothing.
  const CARRIED = "lfInputWorkSource";
  const adoptedPorts = new WeakSet();
  const adoptPort = (port) => {
    if (adoptedPorts.has(port)) return;
    adoptedPorts.add(port);
    nativeAdd.call(port, "message", (event) => {
      const { data } = event;
      if (!Object.hasOwn(Object(data), CARRIED)) return;
      const { [CARRIED]: packed, ...value } = data;
      Object.defineProperty(event, "data", { value });
      sources.set(event, unpackSource(packed));
    });
    Object.defineProperty(port, "postMessage", {
      configurable: true,
      writable: true,
      value(value, ...args) {
        const carried =
          value?.constructor === Object
            ? { ...value, [CARRIED]: packSource(current()) }
            : value;
        return post.call(this, carried, ...args);
      },
    });
    Object.defineProperty(port, "onmessage", {
      ...onmessage,
      get() {
        const callback = onmessage.get.call(this);
        return handlerOriginals.get(callback) ?? callback;
      },
      set(callback) {
        onmessage.set.call(
          this,
          typeof callback === "function" ? handler(callback) : callback,
        );
      },
    });
  };
  for (let view = window; ; view = view.parent) {
    try {
      void view.document;
    } catch {
      break;
    }
    if (view !== window && view.lfInputWork) {
      const parent = view.lfInputWork;
      parents.push(parent);
      connectParent(() => {
        const stopEdits = parent.subscribeEdits((source) => {
          for (const subscriber of editSubscribers) subscriber(localSource(source));
        });
        const stop = parent.subscribe((source, completedEdit) => {
          if (!source) return checkpoint(source, completedEdit);
          checkpoint(localSource(source), completedEdit);
        });
        return () => {
          stopEdits();
          stop();
        };
      });
      if (view === view.parent) break;
      continue;
    }
    const callbacks = [];
    for (const type of inputTypes) {
      const callback = (event) => {
        if (event.isTrusted) {
          beginSource(
            event,
            event.composedPath()[0],
            event.type === "beforeinput" || editorCommands.includes(event.type),
          );
        } else if (event.type !== "click") return;
        // Synthetic clicks can still activate a native disclosure. Capture their
        // caller even when the page has no click listener to enter that source.
        captureDispatch(event);
      };
      callbacks.push([type, callback]);
    }
    const connect = () => {
      for (const [type, callback] of callbacks)
        view.addEventListener(type, callback, true);
      return () => {
        for (const [type, callback] of callbacks)
          view.removeEventListener(type, callback, true);
      };
    };
    if (view === window)
      for (const [type, callback] of callbacks) listen(view, type, callback, true);
    else connectParent(connect);
    if (view === view.parent) break;
  }
  listen(window, "storage", (event) => {
    if (!event.isTrusted) return;
    checkpoint(null);
    const source = { event, node: null, order: inputOrder() };
    sources.set(event, source);
    microtask(() => checkpoint(source));
    endDispatch(source);
  });

  // Event dispatch runs a microtask checkpoint between listeners. Capture alone
  // cannot read what a later listener writes, so page listeners checkpoint their own
  // work. Keep one wrapper per callback, preserving native duplicate/remove identity.
  const listeners = new WeakMap();
  const add = EventTarget.prototype.addEventListener;
  const remove = EventTarget.prototype.removeEventListener;
  EventTarget.prototype.addEventListener = function (type, callback, options) {
    if (!callback) return add.call(this, type, callback, options);
    let listener = listeners.get(callback);
    if (!listener) {
      listener = function (event) {
        const source = eventSource(event);
        const call = typeof callback === "function" ? callback : callback.handleEvent;
        return wrap(call, source).call(
          typeof callback === "function" ? this : callback,
          event,
        );
      };
      listeners.set(callback, listener);
    }
    return add.call(this, type, listener, options);
  };
  EventTarget.prototype.removeEventListener = function (type, callback, options) {
    return remove.call(this, type, listeners.get(callback) ?? callback, options);
  };

  for (const name of [
    "setTimeout",
    "setInterval",
    "requestAnimationFrame",
    "queueMicrotask",
  ]) {
    const schedule = window[name];
    window[name] = function (callback, ...args) {
      return schedule.call(
        this,
        typeof callback === "function" ? wrap(callback, current()) : callback,
        ...args,
      );
    };
  }
  Promise.prototype.then = function (fulfilled, rejected) {
    const source = current();
    return then.call(
      this,
      typeof fulfilled === "function" ? wrap(fulfilled, source) : fulfilled,
      typeof rejected === "function" ? wrap(rejected, source) : rejected,
    );
  };
  window.lfInputWork = {
    current,
    observeDocumentPort: adoptPort,
    capture: (callback) => wrap(callback, current()),
    // A generic scheduler can observe enqueue/run/finish without replacing its
    // callbacks. Capture at enqueue, enter at run, and checkpoint before release.
    captureScope() {
      const source = current();
      return () => enter(source);
    },
    dispatching: () =>
      finishing.size > 0 || parents.some((parent) => parent.dispatching()),
    dispatched: () =>
      Promise.all([
        finishing.size
          ? new Promise((resolve) => finished.add(resolve))
          : Promise.resolve(),
        ...parents.map((parent) => parent.dispatched()),
      ]),
    subscribe(callback) {
      subscribers.add(callback);
      return () => subscribers.delete(callback);
    },
    subscribeEdits(callback) {
      editSubscribers.add(callback);
      return () => editSubscribers.delete(callback);
    },
  };
})();
