/* CallDiff owns the call hierarchy, status and source coordinates in its native JSON.
 * This widget draws trees[].tree as commentable evidence, retaining unchanged nodes
 * and deriving only the visible tree rails. Its optional locations are used directly,
 * including paths with whitespace; terminal output is never read back as data.
 * Each root keeps its disclosure separate from its source link. Every root opens as it
 * arrives, the maintainer's choice, so the whole capture reads at once; the toolbar's
 * Collapse all folds a long one.
 * Ordinary activation travels to the exact line (`Navigate`, effect-widget.js);
 * modified activation keeps the native link's separate-tab, separate-window and
 * context-menu routes. CallDiff locations name the after tree for added and unchanged
 * rows, and the before tree for removed rows (calldiff's diffNode/pickLoc contract).
 * Source navigation keeps that side even when the same number names a different line
 * on the other side.
 * Callee keys do not identify persistent invocation instances, so a comment on a row
 * holds while the row's whole call tree reads as it did, whatever else a later capture
 * changes (`valueDigest`).
 *
 * An Effect UI component (runtime/effect-widget.js) draws the document Leaf sets as
 * `value` in defineWidget's box, since the element holds no authored content. Its Model
 * keeps the rows a capture makes, read once as the capture arrives. Each
 * root's fold is the browser's, as root AGENTS.md has open disclosures, and no copy of
 * each root's `open` stands in the Model: the view opens a root as it arrives and writes
 * its `open` no more, while the toolbar button reads `expand` (whether any root is
 * currently closed) and toggles all roots through `Renderer.Refs`. A capture that keeps
 * a root keeps its node, and its fold. Leaf keeps
 * each root's fold for the tab under the root's key (`data-lf-open-key`, extending-leaf.md, "Where a widget keeps its state"), so a root that
 * arrives again, after a reload, a thread view's reopen or a capture that took it
 * away, first paints folded as the reader left it.
 * Rows are keyed by call within their root, so a row the next capture keeps under the
 * same root keeps its nodes, and the selection or focus on it. A row a capture moves
 * under another root is a new node there, in that root's fold, since Effect UI keys
 * children within one parent. A user on the row lands on the new row by its datum key,
 * the row itself rather than its location link (effect-widget.js), and a folded
 * destination opens to show it, since the user's place outweighs a fold made before
 * the row arrived. A row moved without focus leaves its destination's fold as it was.
 * Each row draws its datum marks with the digest of its tree (`datumMarks`). */
import {
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Option,
  Queue,
  Renderer,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  Announce,
  datumMarks,
  defineWidget,
  InputReading,
  Navigate,
  asReadingRegion,
  widgetProps,
} from "/runtime/effect-widget.js";
import { onCurrentLocation } from "/runtime/widget-api.js";
import { actionPress } from "/runtime/lib/controls.js";
import { valueDigest } from "/runtime/lib/digest.js";
import { strictRef } from "/runtime/lib/effect-helpers.js";
import { counted } from "/runtime/lib/words.js";
import type {
  DataCalldiff,
  DataCalldiffNode,
} from "../../../browser/types/contract.js";

import { diffLocationKey } from "./diff-coordinates.js";

type Status = "unchanged" | "added" | "removed";
type CallRecord = {
  body: string;
  label: string;
  key: string;
  location: { text: string; path: string; line: number } | null;
  root: boolean;
  meta: boolean;
  status: Status;
  // The digest of the call tree the row stands in, or of the capture's own words.
  value: string;
};

/** A capture's rows: the line that names it, then each call tree's. */
type Capture = {
  readonly meta: CallRecord;
  readonly groups: readonly { root: CallRecord; children: CallRecord[] }[];
};

function captureOf(document: DataCalldiff): Capture {
  const body =
    (!document.trees.length && document.message) ||
    `Call diff: ${document.from} → ${document.to}`;
  const meta: CallRecord = {
    body,
    label: "",
    key: "meta",
    location: null,
    root: false,
    meta: true,
    status: "unchanged",
    value: valueDigest(body),
  };
  const occurrences = new Map<string, number>();
  const groups = document.trees.map(({ entry, tree }) => {
    const value = valueDigest(tree);
    const walk = (
      node: DataCalldiffNode,
      indent: string,
      last: boolean,
      root: boolean,
    ): CallRecord[] => {
      const status = node.status === "same" ? "unchanged" : node.status;
      const location =
        node.file && node.line != null
          ? {
              text: `${node.file}:${node.line}${node.endLine != null && node.endLine !== node.line ? `-${node.endLine}` : ""}`,
              path: node.file,
              line: node.line,
            }
          : null;
      // Occurrences distinguish repeated native keys without tying a row to its parent.
      const keyParts = [entry, node.key, status, node.file, node.line];
      const occurrenceKey = JSON.stringify(keyParts);
      const occurrence = occurrences.get(occurrenceKey) ?? 0;
      occurrences.set(occurrenceKey, occurrence + 1);
      const record: CallRecord = {
        body: `${indent}${root ? "" : last ? "└─ " : "├─ "}${node.label}`,
        label: node.label,
        value,
        key: JSON.stringify([...keyParts, occurrence]),
        location,
        root,
        meta: false,
        status,
      };
      const rail = node.kind === "branch" || last || root ? "   " : "│  ";
      const childIndent = root ? "" : `${indent}${rail}`;
      return [
        record,
        ...node.children.flatMap((child, index) =>
          walk(child, childIndent, index === node.children.length - 1, false),
        ),
      ];
    };
    const [root, ...children] = walk(tree, "", true, true);
    return { root: root!, children };
  });
  return { meta, groups };
}

const countByStatus = (records: CallRecord[], status: Status) =>
  records.filter((record) => record.status === status).length;

function groupLabel(records: CallRecord[]) {
  const added = countByStatus(records, "added");
  const removed = countByStatus(records, "removed");
  const context = records.length - added - removed;
  return [
    added ? `${added} added` : "",
    removed ? `${removed} removed` : "",
    context ? `${context} context` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

function labelOf(record: CallRecord) {
  if (record.meta) return record.body;
  const location = record.location ? ` at ${record.location.text}` : "";
  return `${record.status} call ${record.label}${location}`;
}

// A drawn row's marks make it a datum on a Leaf page (`extending-leaf.md`, "Verbs,
// `state`, obligations, and bound data"), from `source`, the page source the capture came
// from.
const marks = (record: CallRecord, source: string | null) => ({
  "data-lf-status": record.status,
  ...(record.root && { "data-lf-root": "" }),
  ...(record.meta && { "data-lf-meta": "" }),
  ...datumMarks(record.key, source === null ? null : { source, value: record.value }, {
    label: labelOf(record),
  }),
});

// The link to the call's place in the exact patch at `href`, whose plain press is
// `clicked`. A modified click keeps the link's own meaning, such as opening a new tab.
function locationLink<Msg>(
  h: Html.H<Msg>,
  href: string,
  record: CallRecord,
  clicked: (location: { key: string; text: string }) => Msg,
) {
  const location = record.location;
  if (!location) return null;
  const key = diffLocationKey(
    location.path,
    record.status === "removed" ? "old" : "new",
    location.line,
  );
  return h.a
    .class("lf-call-location")
    .attr("href", href)
    .on(
      "click",
      (press) =>
        press.button === 0 && !press.alt && !press.ctrl && !press.meta && !press.shift
          ? clicked({ key, text: location.text })
          : undefined,
      { preventDefault: true },
    )
    .children(location.text);
}

// A row's words: its status, its call and, but for a root, whose location stands beside
// its group, the link to its place.
function words<Msg>(
  h: Html.H<Msg>,
  href: string,
  record: CallRecord,
  clicked: (location: { key: string; text: string }) => Msg,
  count: string | null = null,
) {
  return [
    h.span
      .class("lf-call-marker")
      .attr("aria-hidden", "true")
      .children(
        record.status === "added" ? "+" : record.status === "removed" ? "−" : " ",
      ),
    h.span.class("lf-call-body").children(record.body),
    record.root ? null : locationLink(h, href, record, clicked),
    count === null
      ? null
      : h.span.class("lf-call-group-count").attr("data-lf-gen", "1").children(count),
  ];
}

const RecordRef = strictRef(
  (value: unknown): value is CallRecord => typeof value === "object" && value !== null,
);

const CallRowMessage = UiSchema.TaggedEnum({
  ClickedLocation: { key: Schema.String, text: Schema.String },
});

// A call under a root, bound to the diff by its key (`CallDiff`'s `children`), so a
// capture that moves the call under another root moves its node, and the user on it.
const CallRow = Html.component({
  name: "CallRow",
  props: Schema.Struct({
    record: RecordRef,
    href: Schema.String,
    source: Schema.NullOr(Schema.String),
  }),
  model: Schema.Null,
  message: CallRowMessage,
  events: CallRowMessage,
}).make({
  init: () => null,
  update: {
    ClickedLocation: ($, location) => $.emit(CallRowMessage.ClickedLocation(location)),
  },
  view: (h) => {
    const { record, href, source } = h.props;
    return h.div
      .class("lf-call-line")
      .attrs(marks(record, source))
      .children(words(h, href, record, CallRowMessage.ClickedLocation));
  },
});

// A capture's rows, compared as themselves.
const CaptureRef = Schema.NullOr(
  strictRef(
    (value: unknown): value is Capture => typeof value === "object" && value !== null,
  ),
);

const CallDiffProps = Schema.Struct({
  ...widgetProps,
  value: Schema.optional(InputReading<DataCalldiff>()),
});

type CallDiffProps = typeof CallDiffProps.Type;

const captured = ({ value }: CallDiffProps) =>
  value?.value ? captureOf(value.value) : null;

const CallDiffModel = Schema.Struct({
  // The rows of the capture the props hold, null while there is none.
  capture: CaptureRef,
  // Whether any root is currently closed, so the toolbar offers Expand all vs Collapse all.
  expand: Schema.Boolean,
});

export const CallDiffMessage = UiSchema.TaggedEnum({
  Captured: {},
  ClickedToggleAll: {},
  ToggledGroup: {},
  SyncedExpand: { expand: Schema.Boolean },
  Folded: { open: Schema.Boolean },
  ClickedLocation: { key: Schema.String, text: Schema.String },
});

const GroupRef = Html.ref("CallDiff.group", "details");

const groupKeys = (capture: Capture | null) =>
  capture?.groups.map(({ root }) => root.key) ?? [];

const lookupGroups = (keys: readonly string[]) =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const groups: HTMLDetailsElement[] = [];
    for (const key of keys) {
      const group = Option.getOrNull(yield* refs.lookup(GroupRef.at(key)));
      if (group) groups.push(group);
    }
    return groups;
  });

const ToggleAllGroups = Command.make(
  "ToggleAllCallGroups",
  { args: { keys: Schema.Array(Schema.String) } },
  ({ keys }) =>
    Effect.gen(function* () {
      const all = yield* lookupGroups(keys);
      const open = all.some((root) => !root.open);
      for (const root of all) if (root.open !== open) root.open = open;
      return CallDiffMessage.Folded({ open });
    }),
);

const ReadExpand = Command.make(
  "ReadCallGroupExpand",
  { args: { keys: Schema.Array(Schema.String) } },
  ({ keys }) =>
    Effect.gen(function* () {
      const all = yield* lookupGroups(keys);
      return CallDiffMessage.SyncedExpand({
        expand: all.some((root) => !root.open),
      });
    }),
);

// Keeps the toolbar's Expand/Collapse face in sync with restored or updated root folds,
// and opens the destination root when a new capture moves the user's focused row into a
// folded root. The mount keeps the datum key of the row the user is on as they move, not
// the row's node: Effect UI may give it a capture's args after the patch has already
// replaced that node, and the key still names the row in the new capture.
const FollowFolds = Mount.makeStream(
  "FollowFolds",
  { args: { capture: CaptureRef } },
  (tools: HTMLElement, _args, changes) =>
    Stream.callback<boolean, never, Renderer.Refs>((queue) =>
      Effect.gen(function* () {
        const box = tools.parentElement;
        if (!box) return;
        const refs = yield* Renderer.Refs;
        let held: string | null = null;
        const stop = onCurrentLocation((at, cause) => {
          if (cause === "drop") return;
          held =
            at && box.contains(at)
              ? (at.closest("[data-lf-datum]")?.getAttribute("data-lf-datum") ?? null)
              : null;
        });
        yield* Effect.addFinalizer(() => Effect.sync(stop));
        yield* Effect.forkScoped(
          Stream.runForEach(changes, ({ capture }) =>
            Effect.gen(function* () {
              const group = capture?.groups.find(({ children }) =>
                children.some((record) => record.key === held),
              );
              if (group) {
                const root = Option.getOrNull(
                  yield* refs.lookup(GroupRef.at(group.root.key)),
                );
                if (root && !root.open) root.open = true;
              }
              const all = yield* lookupGroups(groupKeys(capture));
              Queue.offerUnsafe(
                queue,
                all.some((root) => !root.open),
              );
            }),
          ),
        );
      }),
    ),
);

const sourceOf = ({ value }: CallDiffProps) => value?.origin?.source ?? null;
const hrefOf = ({ attrs }: CallDiffProps) => `#${attrs?.diff ?? ""}`;

export const CallDiff = Html.component({
  name: "CallDiff",
  props: CallDiffProps,
  model: CallDiffModel,
  message: CallDiffMessage,
  children: ({ model, props }) => {
    const calls = new Map(
      model.capture?.groups.flatMap(({ children }) =>
        children.map((record) => [record.key, record] as const),
      ),
    );
    return {
      calls: Component.childMany(CallRow, {
        keys: [...calls.keys()],
        props: (key) => ({
          record: calls.get(key)!,
          href: hrefOf(props),
          source: sourceOf(props),
        }),
        onEmit: {
          ClickedLocation: (location) => CallDiffMessage.ClickedLocation(location),
        },
      }),
    };
  },
}).make({
  init: ({ props }) => ({ capture: captured(props), expand: false }),
  onPropsChange: (props, previous) =>
    props.value === previous.value ? undefined : CallDiffMessage.Captured(),
  update: {
    Captured: ($) => $.evolve({ capture: () => captured($.props) }),
    ClickedToggleAll: ($) =>
      $.run(ToggleAllGroups.make({ keys: groupKeys($.model.capture) })),
    ToggledGroup: ($) => $.run(ReadExpand.make({ keys: groupKeys($.model.capture) })),
    SyncedExpand: ($, { expand }) =>
      $.model.expand === expand ? $ : $.evolve({ expand }),
    Folded: ($, { open }) =>
      $.evolve({ expand: !open }).run(
        Announce.make({
          words: `${open ? "Expanded" : "Collapsed"} all call trees`,
        }),
      ),
    ClickedLocation: ($, { key, text }) =>
      $.run(
        Navigate.make({
          to: {
            reference: "diff",
            datum: key,
            success: `Opened ${text} in the exact patch`,
            missing: `${text} is not present in the exact patch`,
            focus: true,
          },
        }),
      ),
  },
  view: (h, model) => {
    const { capture } = model;
    const frame = h.div.attr("data-lf-gen", "1").style({ display: "contents" });
    if (!capture)
      return frame.children(
        h.div
          .class("lf-call-line lf-call-missing")
          .attrs(
            datumMarks("unavailable", null, { label: "Call-diff data unavailable" }),
          )
          .children("Waiting for call-diff data."),
      );

    const href = hrefOf(h.props);
    const source = sourceOf(h.props);
    const { meta, groups } = capture;
    const rows = groups.flatMap(({ root, children }) => [root, ...children]);
    const roots = groups.length;
    return frame.children(
      h.div.style({ display: "contents" }).children(
        h.div
          .key("tools")
          .class("lf-call-tools")
          .onMount(
            FollowFolds({ capture }).pipe(
              Mount.map((expand) => CallDiffMessage.SyncedExpand({ expand })),
            ),
          )
          .children(
            // The counts are an account of the tree, not words the page holds, so
            // `data-lf-gen` takes them out of the version diff and makes each its own
            // passage cell, as `lf-diff` marks its own injected stat.
            h.p
              .class("lf-call-summary")
              .attr("data-lf-gen", "1")
              .children(
                `${counted(roots, "changed root")} · ${countByStatus(rows, "added")} added · ${countByStatus(rows, "removed")} removed · ${counted(rows.length, "item")}`,
              ),
            actionPress(
              h,
              "symbol",
              "lf-call-toggle",
              roots === 1
                ? `${model.expand ? "Expand" : "Collapse"} call tree`
                : `${model.expand ? "Expand" : "Collapse"} all ${roots} call trees`,
              { key: "fold-all", action: model.expand ? "expand-all" : "collapse-all" },
              (press) => press.on("click", CallDiffMessage.ClickedToggleAll()),
            ),
          ),
        h.div
          .key("meta")
          .class("lf-call-line")
          .attrs(marks(meta, source))
          .children(words(h, href, meta, CallDiffMessage.ClickedLocation)),
        groups.flatMap(({ root, children }) => [
          // Source navigation and disclosure are separate controls: a link nested in
          // summary disappears from some accessibility readings. The summary stays the
          // tight root datum, and its source control stands beside it rather than
          // around the whole call tree.
          h.div
            .key(`location:${root.key}`)
            .class("lf-call-root-location")
            .attr("data-lf-status", root.status)
            .children(locationLink(h, href, root, CallDiffMessage.ClickedLocation)),
          h.details
            .key(`group:${root.key}`)
            .ref(GroupRef.at(root.key))
            .class("lf-call-group")
            .attr("data-lf-open-key", root.key)
            // Every root opens as it arrives, and Leaf restores the fold the tab
            // kept before it paints; no draw writes `open` again.
            .attr("open", "")
            .on("toggle", CallDiffMessage.ToggledGroup())
            .children(
              h.summary
                .class("lf-call-line lf-call-group-summary lf-disclosure-marker")
                .attrs(marks(root, source))
                .children(
                  words(
                    h,
                    href,
                    root,
                    CallDiffMessage.ClickedLocation,
                    groupLabel([root, ...children]),
                  ),
                ),
              h.div
                .class("lf-call-group-body lf-text-scroller")
                .pipe(asReadingRegion({ name: "" }))
                .children(children.map((record) => h.children.calls(record.key))),
            ),
        ]),
      ),
    );
  },
});

export default defineWidget("lf-call-diff", CallDiff);
