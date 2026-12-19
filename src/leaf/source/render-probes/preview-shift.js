/* Layout shift caused by switching page-local preview or tuning controls.
 *
 * Authored previews (`<form method="dialog">` and authored `button[aria-pressed]` bars)
 * and tuning hosts (registered widgets whose registry entry declares an `unsent: true`
 * verb, such as `lf-playground`) switch between states that can differ in height or
 * width. The render check runs this probe last at the desktop viewport with non-error
 * event posts held pending (`scheme.holding_presses`), re-discovering live eligible actions
 * on each step so control rebuilds (`replaceChildren()`) never drop actions. It holds
 * window scroll constant and compares viewport boxes before and after each switch with
 * `carriedBy` (`runtime/lib/rect.js`), which separates pure growth in place from
 * translation on each axis, plus the pressed control's own size change.
 *
 * Direct rect diffing is used instead of `PerformanceObserver("layout-shift")` because
 * Firefox and WebKit emit no `layout-shift` entries and Chromium marks shifts within
 * 500ms of input as `hadRecentInput: true`. Content below a preview in an ordinary
 * section may move, as `browser/AGENTS.md` ("Controls stay where the user aims") lets a
 * press's growth move what lies past it. Candidate radios beside a preview, and stage
 * blocks and sibling controls inside a tuning host, are held stiller than that rule asks,
 * because the user switches states specifically to compare them. */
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
const NON_SWITCH_BUTTON = ".lf-answer, .lf-commit";
const GROUP_SELECTOR =
  'fieldset, [role="group"]:not([data-lf-reading-role="group"]), [role="radiogroup"], [role="toolbar"]';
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

/** @typedef {{ el: Element, inBar: boolean }} WatchedTarget */
/** @typedef {{ el: Element, id: string | null, inBar: boolean, box: DOMRect }} WatchedSnapshot */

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

/** Nearest registered tuning host ancestor (or `el` itself), if any.
 * @param {Element} el */
function tuningHost(el) {
  if (!tuningTags.size) return null;
  for (let a = /** @type {Element | null} */ (el); a; a = a.parentElement)
    if (tuningTags.has(a.localName)) return a;
  return null;
}

/** @param {Element} el */
function dialogFormOf(el) {
  const form = el.closest('form[method="dialog" i]');
  return form && inLivePage(form) ? form : null;
}

/** @param {Element} el */
function inAuthoredSubmissionForm(el) {
  const form = el.closest("form");
  return Boolean(
    form &&
    authorWrote(form) &&
    form.getAttribute("method")?.toLowerCase() !== "dialog",
  );
}

/** Whether `el` belongs to the page or a non-chrome stage widget inside `host`.
 * @param {Element} el @param {Element | null} host */
const inTargetTree = (el, host) =>
  authorWrote(el) ||
  Boolean(
    host &&
    host.contains(el) &&
    !el.matches("[data-lf-offer]") &&
    !el.closest(".lf-ui, [data-lf-gen]"),
  );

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

/** @param {HTMLInputElement | HTMLSelectElement} el */
const eligibleNative = (el) =>
  !el.disabled && inLivePage(el) && authorWrote(el) && controlVisible(el);

/** Whether `btn` is a switchable toggle button (even if disabled while watched).
 * @param {HTMLButtonElement} btn @param {Element | null} host */
const isSwitchButton = (btn, host) =>
  !btn.matches(NON_SWITCH_BUTTON) &&
  !(btn.form && (btn.type === "submit" || btn.type === "reset")) &&
  inLivePage(btn) &&
  (inTargetTree(btn, host) ||
    Boolean(host && btn.parentElement && authorWrote(btn.parentElement)));

/** @param {HTMLButtonElement} btn @param {Element | null} host */
const eligibleToggleButton = (btn, host) =>
  !btn.disabled &&
  btn.getAttribute("aria-disabled") !== "true" &&
  controlVisible(btn) &&
  isSwitchButton(btn, host);

/** Authored `<aside>` grouping controls inside a tuning host.
 * @param {Element} el @param {Element | null} host */
function tuningAside(el, host) {
  if (!host) return null;
  const aside = el.closest("aside");
  return aside && host.contains(aside) && inLivePage(aside) && authorWrote(aside)
    ? aside
    : null;
}

/** Bar grouping one or more native inputs inside a dialog form or tuning host.
 * @param {Element[]} controls @param {Element | null} host */
function controlsBar(controls, host) {
  const first = controls[0];
  if (!first) return null;
  /** @param {Element} box */
  const holdsAll = (box) => controls.every((el) => box.contains(el));
  const dialogForm = dialogFormOf(first);
  if (dialogForm && holdsAll(dialogForm)) return dialogForm;
  if (!host || !holdsAll(host) || inAuthoredSubmissionForm(first)) return null;
  const aside = tuningAside(first, host);
  if (aside && holdsAll(aside)) return aside;
  const fieldset = first.closest('fieldset, [role="radiogroup"]');
  if (fieldset && host.contains(fieldset) && inLivePage(fieldset) && holdsAll(fieldset))
    return fieldset;
  return host;
}

/** Peer container for a `button[aria-pressed]` (stepping out of a single-button
 *  wrapper inside an enclosing group, such as a preset element in a presets bar).
 * @param {HTMLButtonElement} btn */
function buttonGroupHost(btn) {
  const parent = btn.parentElement;
  if (!parent) return null;
  return parent.querySelectorAll("button[aria-pressed]").length === 1 &&
    parent.parentElement?.closest(GROUP_SELECTOR)
    ? parent.parentElement
    : parent;
}

/** Bar grouping a `button[aria-pressed]`.
 * @param {HTMLButtonElement} btn @param {Element} groupHost @param {Element | null} host */
function buttonBar(btn, groupHost, host) {
  const dialogForm = dialogFormOf(btn);
  if (dialogForm) return dialogForm;
  const aside = tuningAside(btn, host);
  if (aside) return aside;
  const group = groupHost.closest(GROUP_SELECTOR);
  if (group && inLivePage(group) && (!host || host.contains(group))) return group;
  return btn.parentElement;
}

/** Enclosing custom widget host, reading group, or section holding candidate radios.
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

/** Single live pass over eligible preview and tuning actions on the current page.
 * @param {Document | Element} page @returns {{ actions: ShiftAction[], buttonGroups: Map<HTMLButtonElement, HTMLButtonElement[]> }} */
function discoverActions(page) {
  /** @type {ShiftAction[]} */
  const actions = [];
  /** @type {Map<HTMLButtonElement, HTMLButtonElement[]>} */
  const peerGroups = new Map();

  /** @type {Map<string, HTMLInputElement[]>} */
  const radioGroups = new Map();
  for (const node of page.querySelectorAll('input[type="radio"]')) {
    if (!(node instanceof HTMLInputElement) || !node.name || !eligibleNative(node))
      continue;
    const host = tuningHost(node);
    if (!dialogFormOf(node) && (!host || inAuthoredSubmissionForm(node))) continue;
    const ownerKey = node.form ? placeKey(node.form) : "root";
    const groupKey = `${ownerKey}\0${node.name}`;
    const group = radioGroups.get(groupKey) ?? [];
    group.push(node);
    radioGroups.set(groupKey, group);
  }
  for (const group of radioGroups.values()) {
    const first = group[0];
    if (group.length < 2 || !first) continue;
    const bar = controlsBar(group, tuningHost(first));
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
    if (!(node instanceof HTMLSelectElement) || !eligibleNative(node)) continue;
    const bar = controlsBar([node], tuningHost(node));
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
    if (!(node instanceof HTMLInputElement) || !eligibleNative(node)) continue;
    const bar = controlsBar([node], tuningHost(node));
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
    if (!(node instanceof HTMLButtonElement)) continue;
    if (!eligibleToggleButton(node, tuningHost(node))) continue;
    const groupHost = buttonGroupHost(node);
    if (!groupHost) continue;
    const group = buttonGroups.get(groupHost) ?? [];
    group.push(node);
    buttonGroups.set(groupHost, group);
  }
  for (const [groupHost, group] of buttonGroups) {
    const pressedCount = group.filter(
      (btn) => btn.getAttribute("aria-pressed") === "true",
    ).length;
    const exclusive = group.length > 1 && pressedCount === 1;
    for (const btn of group) {
      peerGroups.set(btn, group);
      if (exclusive && btn.getAttribute("aria-pressed") === "true") continue;
      const bar = buttonBar(btn, groupHost, tuningHost(btn));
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

/** @param {Element} bar @param {Element | null} host @returns {WatchedTarget[]} */
function collectTargets(bar, host) {
  /** @type {Map<Element, WatchedTarget>} */
  const targets = new Map();
  /** @param {Element} el @param {boolean} inBar */
  const add = (el, inBar) => {
    if (!targets.has(el)) targets.set(el, { el, inBar });
  };

  const isDialog = bar.matches('form[method="dialog" i]');
  if (isDialog || host) {
    const barSelector =
      bar === host
        ? "label, input, select, button[aria-pressed]"
        : "fieldset, label, button, select, input";
    for (const el of bar.querySelectorAll(barSelector)) {
      if (!inLivePage(el)) continue;
      if (
        isDialog ||
        inTargetTree(el, host) ||
        (el instanceof HTMLButtonElement && isSwitchButton(el, host))
      )
        add(el, true);
    }
  } else {
    for (const el of bar.querySelectorAll("button[aria-pressed]")) {
      if (el instanceof HTMLButtonElement && isSwitchButton(el, null)) add(el, true);
    }
  }

  if (host) {
    if (bar !== host) {
      for (const node of host.querySelectorAll(
        'input[type="radio"], input[type="checkbox"], input[type="range"], select, button[aria-pressed]',
      )) {
        if (bar.contains(node) || !inLivePage(node)) continue;
        if (node instanceof HTMLButtonElement) {
          if (isSwitchButton(node, host)) add(node, false);
        } else if (inTargetTree(node, host)) {
          add(
            node instanceof HTMLInputElement ? (node.labels?.[0] ?? node) : node,
            false,
          );
        }
      }
    }

    /** @param {Element} el */
    const stageTarget = (el) =>
      inTargetTree(el, host) &&
      !el.matches(EXCLUDED) &&
      !el.closest('[aria-hidden="true"]');

    /** @param {Element} parent */
    const walkStage = (parent) => {
      for (const child of parent.children) {
        if (child === bar || child.matches(EXCLUDED) || child.matches(STAGE_SKIP))
          continue;
        if (bar !== host && child.contains(bar)) {
          walkStage(child);
          continue;
        }
        if (!stageTarget(child)) continue;
        add(child, false);
        for (const el of child.querySelectorAll("[id]")) {
          if (stageTarget(el)) add(el, false);
        }
        if (child.localName.includes("-")) walkStage(child);
      }
    };
    walkStage(host);
  } else {
    const scope = hostScope(bar);
    if (scope) {
      for (const node of scope.querySelectorAll('input[type="radio"]')) {
        if (!(node instanceof HTMLInputElement) || bar.contains(node)) continue;
        add(node.labels?.[0] ?? node, false);
      }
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
    out.push({ el, id: el.id || null, inBar, box });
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
    const exclusivePeers =
      action.kind === "button"
        ? (buttonGroups.get(action.element) ?? [])
            .filter(
              (peer) =>
                peer !== action.element && peer.getAttribute("aria-pressed") === "true",
            )
            .map((peer) => ({ el: peer, key: placeKey(peer) }))
        : [];
    const host = tuningHost(action.bar);
    active = {
      bar: action.bar,
      barAt: at(action.bar),
      scope: host ?? hostScope(action.bar),
      action,
      exclusivePeers,
      before: snapshot(collectTargets(action.bar, host)),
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
    worst = { el: afterEl, px, direction, inBar: item.inBar };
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
