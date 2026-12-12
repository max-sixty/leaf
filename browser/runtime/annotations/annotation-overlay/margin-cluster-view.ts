/* The generated child-order owner for overlay annotation controls.
 *
 * The margin projection supplies one frozen descriptor model before any DOM is
 * materialized. This synchronous light-DOM owner seats shared retained native
 * controls across direct and disclosed positions, placing both lists at once
 * (`setChildLists`) so a control moving between them keeps the user in it.
 * The overlay owns selection, keyboard state, and whole-host placement; no other code
 * inserts, moves, or removes a child inside a view.
 */
import { randomId } from "../../base/ids.js";
import { setChildLists } from "../../dom/dom-children.js";
import {
  clearContributionControls,
  materializeContributionControls,
  presentContributionEntry,
  presentContributionReceipts,
} from "../../features/contribution-controls.js";
import { contributionEntry } from "../../base/contribution-model.js";
import { generatedElement } from "../../dom/widget-elements.js";
import { el } from "../../lib/elements.js";
import { offerAction, offerActionElement } from "../../lib/controls.js";
import { keeps, keepsHidden, keepsText } from "../../lib/keeps.js";
import { holdFocus } from "../../dom/focus-holds.js";
import { KEY_SCOPE } from "../../dom/keyboard/key-location.js";

import type {
  ContributionOffer,
  ContributionSource,
} from "../../features/contributions.js";
import type {
  MarginEntry as GenericMarginEntry,
  clusterProjection,
} from "../../features/margin-model.js";

export type MarginEntry = GenericMarginEntry<ContributionOffer>;
type Cluster = ReturnType<typeof clusterProjection<ContributionOffer>>;
type Options = Cluster["options"];
export type Item = Cluster["direct"][number] | Options["items"][number];
type Dependencies = {
  activateContribution: Parameters<typeof materializeContributionControls>[2];
  placeContribution: Parameters<typeof materializeContributionControls>[3];
  materializeReading: (item: Extract<Item, { kind: "reading" }>) => HTMLElement;
  openSpill: (entry: MarginEntry, spill: HTMLElement) => unknown;
};

const PRIMARY = ":scope > [data-lf-margin-entry-primary]";

// Each cluster names itself to the keyboard by a name of its own, so a reading of where
// the user is says which cluster they are in (dom/keyboard/key-location.ts) without
// asking the document; an entry's key can't serve, since it may hold a space.

type MarginClusterElement = HTMLDivElement & {
  readonly marker: HTMLElement;
  readonly more: HTMLButtonElement;
  readonly options: HTMLDivElement;
  readonly primary: Element | null;
  // The name the cluster carries as its key scope.
  readonly keyScope: string;
  present(model: Cluster): Element | null;
  clear(): void;
  lfEntry: MarginEntry;
  lfTarget: Element | null;
};

export function createMarginClusterViews({
  activateContribution,
  placeContribution,
  materializeReading,
  openSpill,
}: Dependencies) {
  const contributionNotices = new WeakMap<ContributionSource, HTMLElement>();
  const spills = new Map<string, HTMLButtonElement>();

  const controlsOf = (offered: ContributionOffer) =>
    materializeContributionControls(
      offered,
      "margin",
      activateContribution,
      placeContribution,
    );

  function materializeOne(item: Item): HTMLElement {
    if (item.kind === "contribution") {
      const node = controlsOf(item.offered)(item.record);
      if (item.cluster) node.lfEntry = item.cluster;
      presentContributionReceipts(node, item.receipt, false);
      return node;
    }
    if (item.kind === "reading") return materializeReading(item);
    let node = contributionNotices.get(item.offered.source());
    if (!node) {
      node = el("span", "lf-margin-receipt");
      contributionNotices.set(item.offered.source(), node);
    }
    keeps(node, "data-lf-margin-receipt", item.notice.tone);
    keepsText(node, item.notice.text);
    return node;
  }

  function materializeOptions(model: Options) {
    const byItem = model.items.map((item) => ({ item, node: materializeOne(item) }));
    const visible = new Set(model.visible);
    for (const { item, node } of byItem) {
      node.removeAttribute("data-lf-margin-entry-primary");
      node.toggleAttribute("data-lf-margin-entry-overflow", !visible.has(item));
    }
    const shown = byItem
      .filter(({ item }) => visible.has(item))
      .map(({ node }) => node);
    if (!model.spill) {
      spills.delete(model.entryKey);
      return shown;
    }
    let spill = spills.get(model.entryKey);
    if (!spill) {
      spill = offerAction("entry", "lf-margin-spill");
      spills.set(model.entryKey, spill);
    }
    presentContributionEntry(
      spill,
      contributionEntry({
        key: "all-options",
        icon: "all",
        label: model.spill.label,
        behavior: "disclosure",
        rank: "overflow",
        state: "idle",
      }),
    );
    keeps(spill, "data-lf-spill-count", model.spill.count);
    keeps(spill, "aria-label", model.spill.label);
    spill.lfFirstSpilledOption = model.spill.first;
    const control = spill;
    spill.onclick = () => openSpill(model.entry, control);
    shown.push(spill);
    return shown;
  }

  return (
    entry: MarginEntry,
    target: Element | null,
    optionsId: string,
  ): MarginClusterElement => {
    const view = document.createElement("div");
    view.className = "lf-ui lf-margin-cluster";
    generatedElement(view);
    view.setAttribute("role", "group");
    const keyScope = `margin-cluster-${randomId()}`;
    view.setAttribute(KEY_SCOPE, keyScope);
    let entryKey: string | null = null;
    const marker = presentContributionEntry(
      offerActionElement(document.createElement("span"), "entry", "lf-margin-marker"),
      contributionEntry({
        key: "reading",
        icon: "dot",
        label: "Open page details",
        behavior: "disclosure",
        rank: "reading",
      }),
      { writesRelation: false, writesSeat: false },
    );
    const more = offerAction("entry", "lf-margin-more");
    more.setAttribute("aria-controls", optionsId);
    const optionsEl = el("div", "lf-margin-options");
    optionsEl.id = optionsId;
    optionsEl.setAttribute("role", "group");
    let toggle: Cluster["toggle"] | null = null;
    let offers: readonly ContributionOffer[] = [];

    const present = (model: Cluster) => {
      const restoreFocus = holdFocus(view);
      view.lfEntry = model.entry;
      keeps(view, "data-lf-margin-for", model.target);
      keeps(view, "aria-label", model.label);
      offers = model.offers;
      for (const offered of offers) controlsOf(offered);
      entryKey = model.options.entryKey;
      const direct = model.direct.map(materializeOne);
      const options = materializeOptions(model.options);
      for (const node of direct)
        node.toggleAttribute(
          "data-lf-margin-entry-primary",
          model.hasPrimary && node === direct[0],
        );
      // Folded, the toggle stays while its options are open, after them: a pin unfolds
      // leftward from its right edge, so the toggle stays under the press that opened it.
      keepsHidden(more, !model.hasOptions || (model.optionsOpen && !model.folded));
      // The toggle's face, More or the kind a folded pin folds, painted when it changes.
      if (toggle !== model.toggle) {
        toggle = model.toggle;
        presentContributionEntry(
          more,
          contributionEntry({
            key: "options",
            action: "action" in model.toggle ? model.toggle.action : null,
            icon: "icon" in model.toggle ? model.toggle.icon : null,
            label: model.toggle.label,
            accessibleLabel: model.moreLabel,
            behavior: "disclosure",
            rank: "overflow",
          }),
          // Whether it is open is written below, from the model.
          { writesRelation: false },
        );
      }
      more.lfEntry = model.entry;
      keeps(more, "aria-label", model.moreLabel);
      keeps(more, "aria-expanded", model.optionsOpen);
      view.toggleAttribute("data-lf-options-open", model.optionsOpen);
      view.toggleAttribute("data-lf-options-expanded", model.optionsExpanded);
      view.toggleAttribute("data-lf-folded", model.folded);
      keeps(view, "data-lf-state", model.state);
      keeps(optionsEl, "aria-label", model.options.label);
      keepsHidden(optionsEl, model.options.hidden);
      optionsEl.lfEntry = model.entry;
      setChildLists([
        [
          view,
          model.folded
            ? [...direct, marker, optionsEl, more]
            : [...direct, marker, more, optionsEl],
        ],
        [optionsEl, options],
      ]);
      restoreFocus?.();
      return view.querySelector(PRIMARY);
    };

    const clear = () => {
      for (const offered of offers)
        clearContributionControls(offered.source(), "margin", new Set());
      if (entryKey) spills.delete(entryKey);
      view.replaceChildren();
    };

    Object.defineProperty(view, "primary", {
      get: () => view.querySelector(PRIMARY),
    });
    return Object.assign(view, {
      marker,
      more,
      options: optionsEl,
      keyScope,
      present,
      clear,
      lfEntry: entry,
      lfTarget: target,
    }) as MarginClusterElement;
  };
}
