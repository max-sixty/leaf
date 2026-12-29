/* Compiled from margin-map-model.ts by build/typescript.mjs; edit that file. */ /* Immutable Page Map groups derived from the same target and contribution readings
 * that supply margin clusters. DOM placement, retained controls, activation, search
 * input and focus stay in the dialog adapter. */

import {
  contributionItemKey,
  spokenSubject,
  visibleContributionEntryLabel,
} from "../base/contribution-model.js";
import { annotationItems, entryControls } from "./margin-model.js";
import { wordsText } from "../base/voice.js";
import { inlineText } from "../lib/inline.js";


































const dialogItemKey = (entry                 , item      ) =>
  JSON.stringify(["item", entry.key, contributionItemKey(item)]);

function dialogControlKey(
  entry                 ,
  offered                 ,
  record             ,
) {
  return JSON.stringify(["control", entry.key, offered.key, record.key]);
}

const dialogControlId = (
  entry                 ,
  offered                 ,
  record             ,
) =>
  `lf-page-map-entry-${encodeURIComponent(dialogControlKey(entry, offered, record))}`;

const mapActionLabel = (item      , visibleLabel        , entryTitle        ) => {
  if (item.kind === "comment") return `Open thread: ${spokenSubject(visibleLabel)}`;
  if (item.kind === "draft") return `Open draft: ${spokenSubject(visibleLabel)}`;
  if (item.kind === "change") return `Show change: ${spokenSubject(visibleLabel)}`;
  if (item.kind === "question")
    return `Waiting on me: ${spokenSubject(item.label || entryTitle)}`;
  return `Show ${spokenSubject(visibleLabel)}`;
};

/** @param saidOf An item's words as the map opens, where the inventory's copy would
 *   be stale, as a draft's is. */
export function marginMapGroups                 (
  entries                         ,
  faceFor                          ,
  searchTextByKey                             ,
  saidOf                                = () => null,
) {
  return Object.freeze(
    entries.map((entry) => {
      const entryTitle = inlineText(entry.title);
      const controls = entryControls(entry);
      const items = [...annotationItems(entry)].sort(
        (left, right) =>
          Number(Boolean(right.userAttention || right.kind === "question")) -
          Number(Boolean(left.userAttention || left.kind === "question")),
      );
      const actions                                       = [
        ...items.map((item)                => {
          const face = faceFor(item);
          const visibleLabel = saidOf(item) || item.text || entryTitle;
          return {
            kind: "item",
            key: dialogItemKey(entry, item),
            entry,
            item,
            symbol: face.symbol,
            label: mapActionLabel(item, visibleLabel, entryTitle),
            visibleLabel,
            // The name as the row draws it, where someone says part of it (base/voice.js).
            visibleWords: item.words ?? visibleLabel,
            // Producers add context only when it carries another fact. Version
            // comparisons do: their pair is provenance, separate from the account.
            context: item.mapContext,
            receipt: item.workflowReceipt,
            awaitsUser: Boolean(item.userAttention),
          };
        }),
        ...controls.map(({ offered, record, receipt })                   => ({
          kind: "control",
          key: dialogControlKey(entry, offered, record),
          id: dialogControlId(entry, offered, record),
          entry,
          offered,
          record,
          symbol: record.symbol,
          glyph: record.glyph,
          label: record.accessibleLabel,
          visibleLabel: visibleContributionEntryLabel(record),
          context: record.context,
          receipt,
          awaitsUser: false,
        })),
      ];
      const search = [
        entryTitle,
        // A thread is found by its margin's line, whose unread count its row says by a dot.
        ...actions.flatMap(({ visibleLabel, context, item }) => [
          visibleLabel,
          wordsText((item?.thread ? item.context : context) ?? ""),
        ]),
        searchTextByKey.get(entry.key),
      ]
        .filter(Boolean)
        .join(" ")
        .toLocaleLowerCase();
      return Object.freeze({
        key: entry.key,
        entry,
        controls: Object.freeze(controls),
        actions: Object.freeze(actions.map((action) => Object.freeze(action))),
        search,
      });
    }),
  );
}
