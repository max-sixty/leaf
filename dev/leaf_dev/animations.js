/* Records finite Web Animations, CSS transitions and animations (including inside
 * shadow roots), and multi-frame smooth scrolls started after `lfAnimations.begin()`
 * until `lfAnimations.end()`, with no polling or artificial waits: `leaf-dev probe
 * --animations`.
 *
 * Each entry carries `{step, inputs, at, kind, target, properties, touches_active}`,
 * plus `pseudo` when targeting a pseudo-element and `duration`, `delay`, `easing` for
 * animations and transitions. `inputs` counts user input events the page has seen
 * (as `leaf_dev/frames.js` does), so async animations started on a later frame or
 * server reading still correlate with the input that triggered them.
 */
(() => {
  /** @type {{step: (label: string) => void, end: () => object[]} | null} */
  let active = null;

  window.lfAnimations = {
    begin() {
      if (active) active.end();
      const start = performance.now();
      /** @type {object[]} */
      const entries = [];
      const watched = new WeakSet();
      const scrollRuns = new WeakMap();
      const controller = new AbortController();
      const { signal } = controller;
      let currentStep = "load";
      let inputs = 0;

      for (const type of [
        "keydown",
        "keyup",
        "beforeinput",
        "input",
        "pointerdown",
        "pointerup",
      ])
        addEventListener(type, () => inputs++, {
          capture: true,
          passive: true,
          signal,
        });

      const describe = (el) => {
        if (!el || !(el instanceof Element)) return String(el);
        const parts = [];
        let node = el;
        while (node) {
          const cls = [...node.classList]
            .slice(0, 3)
            .map((c) => "." + c)
            .join("");
          parts.unshift(node.localName + (node.id ? "#" + node.id : "") + cls);
          const root = node.getRootNode();
          node = root instanceof ShadowRoot ? root.host : null;
        }
        return parts.join(" >> ");
      };

      const deepActive = () => {
        let at = document.activeElement;
        while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
        return at;
      };

      const containsDeep = (outer, inner) => {
        for (let node = inner; node;) {
          if (node === outer) return true;
          node = node.parentNode ?? (node instanceof ShadowRoot ? node.host : null);
        }
        return false;
      };

      const touchesActive = (target) => {
        const focused = deepActive();
        return Boolean(
          target &&
          focused &&
          (containsDeep(target, focused) || containsDeep(focused, target)),
        );
      };

      const record = (kind, target, pseudo, properties, timing) => {
        const duration = typeof timing?.duration === "number" ? timing.duration : 0;
        const delay = typeof timing?.delay === "number" ? timing.delay : 0;
        if (timing?.iterations === Infinity) return;
        if (!(duration > 0 || delay > 0)) return;
        entries.push({
          step: currentStep,
          inputs,
          at: Math.round(performance.now() - start),
          kind,
          target: describe(target),
          ...(pseudo ? { pseudo } : {}),
          properties,
          duration: Math.round(duration),
          ...(delay ? { delay: Math.round(delay) } : {}),
          easing: timing?.easing ?? "linear",
          touches_active: touchesActive(target),
        });
      };

      const onScroll = (event) => {
        const raw =
          event.target === document ? document.scrollingElement : event.target;
        if (!(raw instanceof Element)) return;
        const now = performance.now();
        let run = scrollRuns.get(raw);
        if (!run || run.inputs !== inputs || now - run.last > 120) {
          run = { inputs, first: now, last: now, count: 1, logged: false };
          scrollRuns.set(raw, run);
        } else {
          run.last = now;
          run.count += 1;
          if (!run.logged && run.count >= 3 && now - run.first >= 50) {
            run.logged = true;
            entries.push({
              step: currentStep,
              inputs,
              at: Math.round(run.first - start),
              kind: "scroll",
              target: describe(raw),
              properties: ["scroll"],
              touches_active: touchesActive(raw),
            });
          }
        }
      };

      const watchRoot = (root) => {
        if (!root || watched.has(root)) return;
        watched.add(root);
        root.addEventListener("scroll", onScroll, {
          capture: true,
          passive: true,
          signal,
        });
        root.addEventListener(
          "transitionrun",
          (event) => {
            const target = event.target;
            const pseudo = event.pseudoElement || "";
            const match = (root.getAnimations?.() ?? []).find(
              (a) =>
                a.effect?.target === target &&
                a.transitionProperty === event.propertyName &&
                (a.effect?.pseudoElement || "") === pseudo,
            );
            record(
              "transition",
              target,
              pseudo || null,
              [event.propertyName],
              match?.effect?.getTiming?.(),
            );
          },
          { capture: true, signal },
        );
        root.addEventListener(
          "animationstart",
          (event) => {
            const target = event.target;
            const pseudo = event.pseudoElement || "";
            const match = (root.getAnimations?.() ?? []).find(
              (a) =>
                a.effect?.target === target &&
                a.animationName === event.animationName &&
                (a.effect?.pseudoElement || "") === pseudo,
            );
            record(
              "animation",
              target,
              pseudo || null,
              [event.animationName],
              match?.effect?.getTiming?.(),
            );
          },
          { capture: true, signal },
        );
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (node.shadowRoot) watchRoot(node.shadowRoot);
        }
      };

      watchRoot(document);

      const ownAttach = Element.prototype.attachShadow;
      Element.prototype.attachShadow = function (init) {
        const shadow = ownAttach.call(this, init);
        watchRoot(shadow);
        return shadow;
      };

      const ownAnimate = Element.prototype.animate;
      Element.prototype.animate = function (...args) {
        const played = ownAnimate.apply(this, args);
        const timing = played?.effect?.getTiming?.();
        const props = new Set();
        for (const kf of played?.effect?.getKeyframes?.() ?? []) {
          for (const key of Object.keys(kf)) {
            if (!["offset", "computedOffset", "easing", "composite"].includes(key))
              props.add(key);
          }
        }
        record(
          "web",
          this,
          played?.effect?.pseudoElement || null,
          [...props].sort(),
          timing,
        );
        return played;
      };

      active = {
        step(label) {
          currentStep = label;
        },
        end() {
          controller.abort();
          Element.prototype.attachShadow = ownAttach;
          Element.prototype.animate = ownAnimate;
          active = null;
          return entries;
        },
      };
    },
    step(label) {
      active?.step(label);
    },
    end() {
      return active ? active.end() : [];
    },
  };
})();
