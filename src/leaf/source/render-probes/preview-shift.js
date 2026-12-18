/* Layout shift caused by switching page-local preview or comparison controls.
 *
 * Authored previews, playgrounds, and stage widgets switch between states using native
 * inputs (radios, checkboxes, selects outside authored submission forms) or toggle
 * buttons (`button[aria-pressed]`, including authored buttons, toggle buttons wrapping
 * authored elements such as playground presets, and page-widget toggles inside tuning
 * hosts). When states have different heights or widths, switching can move controls under
 * the user's aim, resize the pressed control in place, or shift sibling controls and
 * stage blocks being compared.
 *
 * The render check runs this probe last at the desktop viewport with non-error event
 * posts held pending (`scheme.hold_presses`), re-discovering live eligible actions on
 * each step so control rebuilds (`replaceChildren()`) never truncate the sweep. It holds
 * window scroll constant and compares viewport boxes before and after each switch with
 * `carriedBy` (`runtime/lib/rect.js`), which separates pure growth in place from
 * translation on each axis, plus the pressed control's own size change. */
import { authorWrote, inPage, pageDocument, readAtom } from "/runtime/check-api.js";
import { carriedBy } from "/runtime/lib/rect.js";
import { skipped } from "/runtime/lib/shadow-tree.js";
import { says } from "/runtime/widget-api.js";
import { at, place } from "./locate.js";

const SHIFT_THRESHOLD_PX = 1;
const MAX_ACTIONS_PER_BAR = 10;
const MAX_ACTIONS_TOTAL = 40;
const EXCLUDED = "dialog, .lf-chrome, [data-lf-runtime], [data-lf-exhibit]";
const STAGE_SKIP = 'form[method="dialog" i], aside, script, style, template';
const NON_SWITCH_BUTTON = ".lf-answer, .lf-commit, [data-lf-playground-choose]";
const BAR_SELECTOR =
  'header, [role="toolbar"], [role="group"]:not([data-lf-reading-role="group"]), [role="radiogroup"], fieldset';
const VIS = { opacityProperty: true, visibilityProperty: true };

/** @typedef {{
 *   kind: "radio", element: HTMLInputElement, label: string, bar: Element, key: string
 * } | {
 *   kind: "checkbox", element: HTMLInputElement, label: string, bar: Element, key: string
 * } | {
 *   kind: "select", element: HTMLSelectElement, index: number, label: string, bar: Element, key: string
 * } | {
 *   kind: "button", element: HTMLButtonElement, label: string, bar: Element, key: string
 * }} ShiftAction */

/** @typedef {"bar" | "candidate" | "stage"} TargetKind */
/** @typedef {{ el: Element, kind: TargetKind }} WatchedTarget */
/** @typedef {{ el: Element, id: string | null, kind: TargetKind, box: DOMRect }} WatchedSnapshot */

/** @typedef {{
 *   bar: Element,
 *   barAt: string,
 *   scope: Element | null,
 *   action: ShiftAction,
 *   exclusivePeers: { el: HTMLButtonElement, key: string }[],
 *   before: WatchedSnapshot[],
 *   scrollX: number,
 *   scrollY: number,
 * }} ActiveStep */

/** @type {Set<string>} */
let tuningTags = new Set();
/** @type {Set<string>} */
let doneKeys = new Set();
/** @type {Map<string, number>} */
let barCounts = new Map();
let totalCount = 0;
/** @type {ActiveStep | null} */
let active = null;

/** @param {Element} el */
const inLivePage = (el) => inPage(el) && !el.closest(EXCLUDED) && !skipped(el);

/** @param {Element} el */
const inAuthoredSubmissionForm = (el) => {
  const form = el.closest("form");
  return Boolean(
    form &&
    authorWrote(form) &&
    form.getAttribute("method")?.toLowerCase() !== "dialog",
  );
};

/** @param {Element} el */
const inTuningHost = (el) => {
  if (!tuningTags.size) return false;
  for (let a = el.parentElement; a; a = a.parentElement)
    if (tuningTags.has(a.localName)) return true;
  return false;
};

/** Whether `el` belongs to the page or a page-rendered stage widget inside a tuning host,
 *  rather than Leaf's own generated chrome.
 * @param {Element} el */
const inTargetTree = (el) =>
  authorWrote(el) ||
  (inTuningHost(el) &&
    !el.matches(".lf-ui, [data-lf-gen], [data-lf-offer]") &&
    !el.closest(".lf-ui, [data-lf-gen]"));

/** @param {Element} el */
const controlVisible = (el) =>
  el instanceof HTMLInputElement
    ? el.checkVisibility(VIS) ||
      [...(el.labels ?? [])].some((label) => label.checkVisibility(VIS))
    : el.checkVisibility(VIS);

/** @param {Element} el */
function measurableBox(el) {
  if (!el.checkVisibility(VIS)) return null;
  const rect = el.getBoundingClientRect();
  return rect.width > 1 && rect.height > 1 ? rect : null;
}

/** @param {Element} el */
const placeKey = (el) => JSON.stringify(place(el));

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

/** @param {HTMLButtonElement} btn */
const eligibleToggleButton = (btn) =>
  !btn.disabled &&
  btn.getAttribute("aria-disabled") !== "true" &&
  !btn.matches(NON_SWITCH_BUTTON) &&
  !(btn.form && (btn.type === "submit" || btn.type === "reset")) &&
  inLivePage(btn) &&
  !inAuthoredSubmissionForm(btn) &&
  controlVisible(btn) &&
  (inTargetTree(btn) || Boolean(btn.parentElement && authorWrote(btn.parentElement)));

/** @param {Element[]} nodes */
function lowestCommonAncestor(nodes) {
  let lca = nodes[0]?.parentElement ?? null;
  for (let i = 1; i < nodes.length && lca; i++) {
    const node = nodes[i];
    if (!node) continue;
    while (lca && !lca.contains(node)) lca = lca.parentElement;
  }
  return lca;
}

/** Nearest controls container grouping a single control.
 * @param {Element} control */
function controlBar(control) {
  const dialogForm = control.closest('form[method="dialog" i]');
  if (dialogForm && inLivePage(dialogForm)) return dialogForm;
  const aside = control.closest("aside");
  if (aside && inLivePage(aside) && authorWrote(aside)) return aside;
  let candidate = control.parentElement;
  while (candidate) {
    if (candidate.matches(BAR_SELECTOR)) {
      const singleButtonWrapper =
        control instanceof HTMLButtonElement &&
        candidate === control.parentElement &&
        candidate.querySelectorAll("button[aria-pressed]").length === 1 &&
        Boolean(candidate.parentElement?.closest(BAR_SELECTOR));
      if (!singleButtonWrapper) return candidate;
    }
    if (candidate.localName.includes("-") && candidate !== control.parentElement) break;
    candidate = candidate.parentElement;
  }
  const parent = control.parentElement;
  return parent?.localName === "label" ? (parent.parentElement ?? parent) : parent;
}

/** Shared controls container for a radio group (even when radios stand in separate cards).
 * @param {HTMLInputElement[]} group */
function radioGroupBar(group) {
  const first = group[0];
  if (!first) return null;
  const dialogForm = first.closest('form[method="dialog" i]');
  if (dialogForm && group.every((r) => dialogForm.contains(r))) return dialogForm;
  const aside = first.closest("aside");
  if (aside && authorWrote(aside) && group.every((r) => aside.contains(r)))
    return aside;
  const lca = lowestCommonAncestor(group);
  if (!lca) return controlBar(first);
  if (lca.matches(BAR_SELECTOR)) return lca;
  const enclosing = lca.closest(BAR_SELECTOR);
  if (enclosing && inLivePage(enclosing)) return enclosing;
  return lca;
}

/** Enclosing custom widget host, reading group, or section holding the preview stage.
 * @param {Element} bar */
function hostScope(bar) {
  for (let a = /** @type {Element | null} */ (bar); a; a = a.parentElement)
    if (
      a.localName.includes("-") ||
      a.matches('[data-lf-reading-role="group"], section')
    )
      return a;
  return bar.parentElement;
}

/** Single live pass over eligible preview/comparison actions on the current page.
 * @param {Document | Element} page @returns {{ actions: ShiftAction[], buttonGroups: Map<HTMLButtonElement, HTMLButtonElement[]> }} */
function discoverActions(page) {
  /** @type {ShiftAction[]} */
  const actions = [];
  /** @type {Map<HTMLButtonElement, HTMLButtonElement[]>} */
  const peerGroups = new Map();

  /** @type {Map<string, HTMLInputElement[]>} */
  const radioGroups = new Map();
  for (const node of page.querySelectorAll('input[type="radio"]')) {
    if (
      !(node instanceof HTMLInputElement) ||
      node.disabled ||
      !node.name ||
      !inLivePage(node) ||
      !authorWrote(node) ||
      inAuthoredSubmissionForm(node) ||
      !controlVisible(node)
    )
      continue;
    const ownerKey = node.form ? placeKey(node.form) : "root";
    const groupKey = `${ownerKey}\0${node.name}`;
    const group = radioGroups.get(groupKey) ?? [];
    group.push(node);
    radioGroups.set(groupKey, group);
  }
  for (const group of radioGroups.values()) {
    if (group.length < 2) continue;
    const bar = radioGroupBar(group);
    if (!bar) continue;
    for (const radio of group) {
      const key = placeKey(radio);
      if (radio.checked) {
        doneKeys.add(key);
        continue;
      }
      actions.push({
        kind: "radio",
        element: radio,
        label: controlLabel(radio),
        bar,
        key,
      });
    }
  }

  for (const node of page.querySelectorAll("select:not([multiple])")) {
    if (
      !(node instanceof HTMLSelectElement) ||
      node.disabled ||
      !inLivePage(node) ||
      !authorWrote(node) ||
      inAuthoredSubmissionForm(node) ||
      !controlVisible(node)
    )
      continue;
    const bar = controlBar(node);
    if (!bar) continue;
    const selectKey = placeKey(node);
    for (let i = 0; i < node.options.length; i++) {
      const option = node.options[i];
      if (!option || option.disabled) continue;
      const key = `${selectKey}:${i}`;
      if (i === node.selectedIndex) {
        doneKeys.add(key);
        continue;
      }
      actions.push({
        kind: "select",
        element: node,
        index: i,
        label: option.text.trim(),
        bar,
        key,
      });
    }
  }

  for (const node of page.querySelectorAll('input[type="checkbox"]')) {
    if (
      !(node instanceof HTMLInputElement) ||
      node.disabled ||
      !inLivePage(node) ||
      !authorWrote(node) ||
      inAuthoredSubmissionForm(node) ||
      !controlVisible(node)
    )
      continue;
    const bar = controlBar(node);
    if (!bar) continue;
    actions.push({
      kind: "checkbox",
      element: node,
      label: controlLabel(node),
      bar,
      key: placeKey(node),
    });
  }

  /** @type {Map<Element, HTMLButtonElement[]>} */
  const buttonGroups = new Map();
  for (const node of page.querySelectorAll("button[aria-pressed]")) {
    if (!(node instanceof HTMLButtonElement) || !eligibleToggleButton(node)) continue;
    const parent = node.parentElement;
    if (!parent) continue;
    const groupHost =
      parent.querySelectorAll("button[aria-pressed]").length === 1 &&
      parent.parentElement
        ? parent.parentElement
        : parent;
    const group = buttonGroups.get(groupHost) ?? [];
    group.push(node);
    buttonGroups.set(groupHost, group);
  }
  for (const group of buttonGroups.values()) {
    const pressedCount = group.filter(
      (btn) => btn.getAttribute("aria-pressed") === "true",
    ).length;
    const exclusive = group.length > 1 && pressedCount === 1;
    for (const btn of group) {
      peerGroups.set(btn, group);
      if (exclusive && btn.getAttribute("aria-pressed") === "true") continue;
      const bar = controlBar(btn);
      if (!bar) continue;
      actions.push({
        kind: "button",
        element: btn,
        label: controlLabel(btn),
        bar,
        key: placeKey(btn),
      });
    }
  }

  return { actions, buttonGroups: peerGroups };
}

/** @param {Element} bar @param {Element | null} scope @returns {WatchedTarget[]} */
function collectTargets(bar, scope) {
  /** @type {Map<Element, WatchedTarget>} */
  const targets = new Map();
  /** @param {Element} el @param {TargetKind} kind */
  const add = (el, kind) => {
    if (!targets.has(el)) targets.set(el, { el, kind });
  };

  const barSelector =
    bar === scope
      ? "label, input, select, button[aria-pressed]"
      : "fieldset, label, button, select, input";
  for (const el of bar.querySelectorAll(barSelector)) {
    if (el.matches(EXCLUDED)) continue;
    if (
      inTargetTree(el) ||
      (el instanceof HTMLButtonElement && eligibleToggleButton(el))
    )
      add(el, "bar");
  }

  if (scope) {
    for (const node of scope.querySelectorAll(
      'input[type="radio"], input[type="checkbox"], input[type="range"], select, button[aria-pressed]',
    )) {
      if (bar !== scope && bar.contains(node)) continue;
      if (node.matches(EXCLUDED) || !inLivePage(node)) continue;
      if (node instanceof HTMLButtonElement) {
        if (eligibleToggleButton(node)) add(node, "candidate");
      } else if (inTargetTree(node)) {
        add(
          node instanceof HTMLInputElement ? (node.labels?.[0] ?? node) : node,
          "candidate",
        );
      }
    }

    /** @param {Element} parent */
    const walkStage = (parent) => {
      for (const child of parent.children) {
        if (child === bar || child.matches(EXCLUDED) || child.matches(STAGE_SKIP))
          continue;
        if (bar !== scope && child.contains(bar)) {
          walkStage(child);
          continue;
        }
        if (!inTargetTree(child) || child.closest('[aria-hidden="true"]')) continue;
        add(child, "stage");
        for (const el of child.querySelectorAll("[id]")) {
          if (
            !inTargetTree(el) ||
            el.matches(EXCLUDED) ||
            el.closest('[aria-hidden="true"]')
          )
            continue;
          add(el, "stage");
        }
        if (
          child.localName.includes("-") &&
          (inTuningHost(child) || tuningTags.has(scope.localName))
        )
          walkStage(child);
      }
    };
    walkStage(scope);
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
  for (const { el, kind } of targets) {
    if (!el.isConnected) continue;
    const box = measurableBox(el);
    if (!box) continue;
    out.push({ el, id: el.id || null, kind, box });
  }
  return out;
}

/** @param {ActiveStep} step */
function keepScroll(step) {
  if (window.scrollX !== step.scrollX || window.scrollY !== step.scrollY) {
    window.scrollTo({
      left: step.scrollX,
      top: step.scrollY,
      behavior: "instant",
    });
  }
}

/** @param {string[]} [tags] */
export function previewShiftStart(tags = []) {
  tuningTags = new Set(tags);
  doneKeys = new Set();
  barCounts = new Map();
  totalCount = 0;
  active = null;
}

export function previewShiftNext() {
  active = null;
  if (totalCount >= MAX_ACTIONS_TOTAL) return false;
  const page = pageDocument();
  if (!page) return false;
  const { actions: candidates, buttonGroups } = discoverActions(page);
  for (const action of candidates) {
    if (doneKeys.has(action.key)) continue;
    const barKey = placeKey(action.bar);
    const used = barCounts.get(barKey) ?? 0;
    if (used >= MAX_ACTIONS_PER_BAR) continue;
    doneKeys.add(action.key);
    barCounts.set(barKey, used + 1);
    totalCount += 1;
    const scope = hostScope(action.bar);
    const exclusivePeers =
      action.kind === "button"
        ? (buttonGroups.get(action.element) ?? [])
            .filter(
              (peer) =>
                peer !== action.element && peer.getAttribute("aria-pressed") === "true",
            )
            .map((peer) => ({ el: peer, key: placeKey(peer) }))
        : [];
    active = {
      bar: action.bar,
      barAt: at(action.bar),
      scope,
      action,
      exclusivePeers,
      before: snapshot(collectTargets(action.bar, scope)),
      scrollX: window.scrollX,
      scrollY: window.scrollY,
    };
    if (action.kind === "select") {
      action.element.selectedIndex = action.index;
      action.element.dispatchEvent(new Event("input", { bubbles: true }));
      action.element.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      action.element.click();
    }
    keepScroll(active);
    return true;
  }
  return false;
}

export function previewShiftMeasure() {
  const step = active;
  if (!step) return null;
  for (const peer of step.exclusivePeers) {
    if (peer.el.isConnected && peer.el.getAttribute("aria-pressed") === "false")
      doneKeys.add(peer.key);
  }
  keepScroll(step);
  /** @type {{ el: Element, px: number, direction: string, inBar: boolean } | null} */
  let worst = null;
  const pressedEl = pressedBoxElement(step.action);
  /** @type {DOMRect | null} */
  let pressedBefore = null;
  const doc = step.bar.ownerDocument;
  for (const item of step.before) {
    if (item.el === pressedEl) pressedBefore = item.box;
    let afterEl = item.el;
    if (!afterEl.isConnected) {
      if (!item.id) continue;
      const replacement = doc.getElementById(item.id);
      if (!replacement || (step.scope && !step.scope.contains(replacement))) continue;
      afterEl = replacement;
    }
    const box = measurableBox(afterEl);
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
    worst = { el: afterEl, px, direction, inBar: item.kind === "bar" };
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
  if (!worst) return null;
  return {
    at: step.barAt,
    shift: {
      control: at(step.action.element),
      label: step.action.label,
      moved: at(worst.el),
      px: worst.px,
      direction: worst.direction,
      in_bar: worst.inBar,
    },
  };
}
