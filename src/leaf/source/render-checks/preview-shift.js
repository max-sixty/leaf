/* Layout shift caused by switching page-local preview controls.
 *
 * Authored previews often toggle between states of different heights or widths inside a
 * `<form method="dialog">` or an authored `button[aria-pressed]` bar, moving toolbar
 * controls under the user's aim, resizing the pressed control in place, or jumping
 * candidate radios beside the preview. The render gate steps through each eligible
 * control at the desktop viewport after the width sweep, holding window scroll constant
 * and comparing viewport boxes just before and after each toggle with the same carry
 * rule (`carriedBy` in `runtime/lib/rect.js`) that `tests/shift_watch.js` uses, plus the
 * pressed control's own size change.
 *
 * Direct rect diffing is used instead of `PerformanceObserver("layout-shift")` because
 * Firefox and WebKit emit no `layout-shift` entries and Chromium marks shifts within
 * 500ms of input as `hadRecentInput: true`. Unlike `tests/shift_watch.js`—which credits
 * layout changes during a user click and watches passive moves, typing, and
 * scroll-carried aim across every frame—this probe tests a toggle's own shift on the
 * bar's controls and sibling candidate radios (including a toggle that scrolls a nested
 * pane under its button, while letting browser scroll anchoring hold a toolbar still).
 * Content below the preview may move, as `browser/AGENTS.md` ("Controls stay where the
 * user aims") lets a press's growth move what lies past it. Candidates are held stiller
 * than that rule asks, because the user compares them across states. */
import { authorWrote, inPage, pageDocument, readAtom } from "/runtime/check-api.js";
import { carriedBy } from "/runtime/lib/rect.js";
import { skipped } from "/runtime/lib/shadow-tree.js";
import { says } from "/runtime/widget-api.js";
import { at } from "./locate.js";

const SHIFT_THRESHOLD_PX = 4;
const MAX_ACTIONS_PER_FORM = 12;
const MAX_ACTIONS_TOTAL = 24;
const EXCLUDED = "dialog, .lf-chrome, [data-lf-runtime], [data-lf-exhibit]";

/** @param {Element} el */
const authoredControl = (el) =>
  inPage(el) && !el.closest(EXCLUDED) && authorWrote(el) && !skipped(el);

/** @param {Element} el */
const eligible = (el) => authoredControl(el) && el.checkVisibility();

/** @typedef {{
 *   kind: "radio", element: HTMLInputElement, label: string
 * } | {
 *   kind: "checkbox", element: HTMLInputElement, label: string
 * } | {
 *   kind: "select", element: HTMLSelectElement, index: number, label: string
 * } | {
 *   kind: "button", element: HTMLButtonElement, label: string
 * }} ShiftAction */

/** @typedef {{ el: Element, inBar: boolean }} WatchedTarget */
/** @typedef {{ el: Element, inBar: boolean, box: DOMRect }} WatchedSnapshot */

/** @typedef {{
 *   formAt: string,
 *   actions: ShiftAction[],
 *   targets: WatchedTarget[],
 *   before: WatchedSnapshot[],
 *   scrollX: number,
 *   scrollY: number,
 * }} FormPlan */

/** @type {FormPlan[]} */
let activeForms = [];

/** @param {Element} el */
function controlLabel(el) {
  const label = el instanceof HTMLInputElement ? el.labels?.[0] : null;
  const raw = label
    ? says(readAtom, label)
    : el instanceof HTMLButtonElement
      ? says(readAtom, el)
      : (el.getAttribute("aria-label") ?? "");
  const clean = raw.replace(/\s+/g, " ").trim();
  return clean.length > 48 ? `${clean.slice(0, 47)}…` : clean;
}

/** @param {HTMLInputElement} input */
const inputVisible = (input) =>
  input.checkVisibility() ||
  [...(input.labels ?? [])].some((label) => label.checkVisibility());

/** @param {Element} form @param {number} budget @param {boolean} isForm @returns {ShiftAction[]} */
function collectActions(form, budget, isForm) {
  /** @type {ShiftAction[]} */
  const actions = [];
  const push = (/** @type {ShiftAction} */ action) => {
    if (actions.length < budget) actions.push(action);
  };

  if (isForm) {
    /** @type {Map<string, HTMLInputElement[]>} */
    const radioGroups = new Map();
    for (const node of form.querySelectorAll('input[type="radio"]')) {
      if (
        !(node instanceof HTMLInputElement) ||
        node.disabled ||
        !node.name ||
        !authoredControl(node) ||
        !inputVisible(node)
      )
        continue;
      const group = radioGroups.get(node.name) ?? [];
      group.push(node);
      radioGroups.set(node.name, group);
    }
    for (const group of radioGroups.values()) {
      if (group.length < 2) continue;
      for (const radio of group)
        if (!radio.checked)
          push({ kind: "radio", element: radio, label: controlLabel(radio) });
    }

    for (const node of form.querySelectorAll("select:not([multiple])")) {
      if (!(node instanceof HTMLSelectElement) || node.disabled || !eligible(node))
        continue;
      for (let i = 0; i < node.options.length; i++) {
        const option = node.options[i];
        if (!option || i === node.selectedIndex || option.disabled) continue;
        push({ kind: "select", element: node, index: i, label: option.text.trim() });
      }
    }

    for (const node of form.querySelectorAll('input[type="checkbox"]')) {
      if (
        !(node instanceof HTMLInputElement) ||
        node.disabled ||
        !authoredControl(node) ||
        !inputVisible(node)
      )
        continue;
      push({ kind: "checkbox", element: node, label: controlLabel(node) });
    }
  }

  /** @type {Map<Element | null, HTMLButtonElement[]>} */
  const buttonGroups = new Map();
  for (const node of form.querySelectorAll("button[aria-pressed]")) {
    if (
      !(node instanceof HTMLButtonElement) ||
      node.disabled ||
      node.type === "submit" ||
      node.type === "reset" ||
      (!isForm && node.closest('form[method="dialog" i]')) ||
      !eligible(node)
    )
      continue;
    const group = buttonGroups.get(node.parentElement) ?? [];
    group.push(node);
    buttonGroups.set(node.parentElement, group);
  }
  for (const group of buttonGroups.values()) {
    const pressed = group.filter(
      (btn) => btn.getAttribute("aria-pressed") === "true",
    ).length;
    const exclusive = group.length > 1 && pressed === 1;
    for (const btn of group) {
      if (exclusive && btn.getAttribute("aria-pressed") === "true") continue;
      push({ kind: "button", element: btn, label: controlLabel(btn) });
    }
  }

  return actions;
}

/** @param {Element} el */
function measurableBox(el) {
  if (!el.checkVisibility()) return null;
  const rect = el.getBoundingClientRect();
  return rect.width > 1 && rect.height > 1 ? rect : null;
}

/** Enclosing custom widget host, reading group, or section holding candidate radios.
 * @param {Element} bar */
function hostScope(bar) {
  for (let a = bar.parentElement; a; a = a.parentElement)
    if (
      a.localName.includes("-") ||
      a.matches('[data-lf-reading-role="group"], section')
    )
      return a;
  return bar.parentElement;
}

/** @param {Element} container @param {boolean} isForm @returns {WatchedTarget[]} */
function collectTargets(container, isForm) {
  const bar = isForm ? (container.closest("aside") ?? container) : container;
  /** @type {Map<Element, WatchedTarget>} */
  const targets = new Map();
  /** @param {Element} el @param {boolean} inBar */
  const add = (el, inBar) => {
    if (!targets.has(el)) targets.set(el, { el, inBar });
  };

  // In a dialog form every control in the bar is watched; outside one, watch only
  // authored toggle buttons so plain stage buttons and sibling widgets stay untouched.
  const barSelector = isForm
    ? "fieldset, label, button, select, input"
    : "button[aria-pressed]";
  for (const el of bar.querySelectorAll(barSelector)) {
    if (isForm || eligible(el)) add(el, true);
  }

  const scope = hostScope(bar);
  if (scope) {
    for (const node of scope.querySelectorAll('input[type="radio"]')) {
      if (!(node instanceof HTMLInputElement) || bar.contains(node)) continue;
      add(node.labels?.[0] ?? node, false);
    }
  }
  return [...targets.values()];
}

/** @param {ShiftAction} action */
const pressedBoxElement = (action) =>
  action.element instanceof HTMLInputElement
    ? (action.element.labels?.[0] ?? action.element)
    : action.element;

/** @param {WatchedTarget[]} targets @returns {WatchedSnapshot[]} */
function snapshot(targets) {
  /** @type {WatchedSnapshot[]} */
  const out = [];
  for (const { el, inBar } of targets) {
    if (!el.isConnected) continue;
    const box = measurableBox(el);
    if (!box) continue;
    out.push({ el, inBar, box });
  }
  return out;
}

/** @param {FormPlan} plan */
function keepScroll(plan) {
  if (window.scrollX !== plan.scrollX || window.scrollY !== plan.scrollY) {
    window.scrollTo({
      left: plan.scrollX,
      top: plan.scrollY,
      behavior: "instant",
    });
  }
}

export function previewShiftPlan() {
  activeForms = [];
  const page = pageDocument();
  if (!page) return [];
  let remaining = MAX_ACTIONS_TOTAL;
  /** @type {Set<Element>} */
  const seen = new Set();

  /** @param {Element} container @param {boolean} isForm */
  const planContainer = (container, isForm) => {
    if (remaining <= 0 || seen.has(container)) return;
    seen.add(container);
    if (!eligible(container)) return;
    const actions = collectActions(
      container,
      Math.min(MAX_ACTIONS_PER_FORM, remaining),
      isForm,
    );
    if (!actions.length) return;
    remaining -= actions.length;
    activeForms.push({
      formAt: at(container),
      actions,
      targets: collectTargets(container, isForm),
      before: [],
      scrollX: window.scrollX,
      scrollY: window.scrollY,
    });
  };

  for (const form of page.querySelectorAll('form[method="dialog" i]'))
    planContainer(form, true);

  // Also check authored `button[aria-pressed]` groups outside `<form method="dialog">`
  // (such as a custom preview toolbar), grouped by their nearest enclosing bar or parent.
  for (const btn of page.querySelectorAll("button[aria-pressed]")) {
    if (remaining <= 0) break;
    if (btn.closest('form[method="dialog" i]') || !eligible(btn)) continue;
    const bar =
      btn.closest(
        'form, fieldset, [role="group"]:not([data-lf-reading-role="group"]), [role="toolbar"]',
      ) ?? btn.parentElement;
    if (bar) planContainer(bar, false);
  }

  return activeForms.map((plan) => ({ at: plan.formAt, count: plan.actions.length }));
}

/** @param {number} formIndex @param {number} actionIndex */
export function previewShiftApply(formIndex, actionIndex) {
  const plan = activeForms[formIndex];
  const action = plan?.actions[actionIndex];
  if (!plan || !action) return;
  plan.scrollX = window.scrollX;
  plan.scrollY = window.scrollY;
  plan.before = snapshot(plan.targets);
  if (action.kind === "select") {
    action.element.selectedIndex = action.index;
    action.element.dispatchEvent(new Event("input", { bubbles: true }));
    action.element.dispatchEvent(new Event("change", { bubbles: true }));
  } else {
    action.element.click();
  }
  // Hold window scroll steady so sticky bars and before/after screen positions stay comparable.
  keepScroll(plan);
}

/** @param {number} formIndex @param {number} actionIndex */
export function previewShiftMeasure(formIndex, actionIndex) {
  const plan = activeForms[formIndex];
  const action = plan?.actions[actionIndex];
  if (!plan || !action) return null;
  keepScroll(plan);
  /** @type {{ el: Element, px: number, direction: string, inBar: boolean } | null} */
  let worst = null;
  const pressedEl = pressedBoxElement(action);
  /** @type {DOMRect | null} */
  let pressedBefore = null;
  for (const item of plan.before) {
    if (item.el === pressedEl) pressedBefore = item.box;
    if (!item.el.isConnected) continue;
    const box = measurableBox(item.el);
    if (!box) continue;
    const dx = Math.round(carriedBy(item.box, box, "x"));
    const dy = Math.round(carriedBy(item.box, box, "y"));
    const px = Math.max(Math.abs(dx), Math.abs(dy));
    if (px < SHIFT_THRESHOLD_PX || (worst && px <= worst.px)) continue;
    const direction =
      Math.abs(dy) >= Math.abs(dx)
        ? dy > 0
          ? "down"
          : "up"
        : dx > 0
          ? "right"
          : "left";
    worst = { el: item.el, px, direction, inBar: item.inBar };
  }
  // Check whether the pressed control itself changed size in either direction: a button
  // that narrows or widens in place (e.g. "Play loop" <-> "Pause") pulls away from the
  // pointer or shifts neighbors once the bar wraps, even when carriedBy returns 0 at the
  // bar's edge.
  if (pressedBefore && pressedEl.isConnected) {
    const box = measurableBox(pressedEl);
    if (box) {
      const dw = Math.round(box.width - pressedBefore.width);
      const dh = Math.round(box.height - pressedBefore.height);
      const px = Math.max(Math.abs(dw), Math.abs(dh));
      if (px >= SHIFT_THRESHOLD_PX && (!worst || px > worst.px)) {
        const direction =
          Math.abs(dh) >= Math.abs(dw)
            ? dh > 0
              ? "taller"
              : "shorter"
            : dw > 0
              ? "wider"
              : "narrower";
        worst = { el: pressedEl, px, direction, inBar: true };
      }
    }
  }
  return worst
    ? {
        control: at(action.element),
        label: action.label,
        moved: at(worst.el),
        px: worst.px,
        direction: worst.direction,
        in_bar: worst.inBar,
      }
    : null;
}
