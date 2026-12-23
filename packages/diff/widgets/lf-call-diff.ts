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
 * keeps the rows a capture makes, read once as the capture arrives, and the roots the
 * reader closed (`closed`), persisted for the tab via `Kept`. Each root's `<details>`
 * binds `.open(...)` and `.on("toggle", ...)`, so a capture that keeps a root keeps its
 * node and its fold, and a root that arrives again after a reload, a thread view's reopen,
 * or a capture that took it away first paints folded as the reader left it.
 * Rows are keyed by call within their root, so a row the next capture keeps under the
 * same root keeps its nodes, and the selection or focus on it. A row a capture moves
 * under another root moves its bound child node there (`Component.childMany`); when the
 * moved row holds focus, `Captured` checks `:focus-within` on closed destination roots
 * and opens the one holding it, since the user's place outweighs a fold made before the
 * row arrived. A row moved without focus leaves its destination's fold as it was.
 * Each row draws its datum marks with the digest of its tree (`datumMarks`). */
import {
  Command,
  Component,
  Effect,
  Html,
  Option,
  Renderer,
  Schema,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  Announce,
  asReadingRegion,
  datumMarks,
  defineWidget,
  drawRoot,
  InputReading,
  Kept,
  Navigate,
  widgetProps,
} from "/runtime/effect-widget.js";
import { actionPress } from "/runtime/lib/controls.js";
import { valueDigest } from "/runtime/lib/digest.js";
import { strictRef } from "/runtime/lib/effect-helpers.js";
import { codePieces } from "/runtime/lib/syntax-tokens.js";
import { counted } from "/runtime/lib/words.js";
import type {
  DataCalldiff,
  DataCalldiffNode,
  DataUnifiedDiff,
} from "../../../browser/types/contract.js";

import { diffLocationKey } from "./diff-coordinates.js";
import { patchHolds } from "./lf-diff.js";

type Patch = InputReading<DataUnifiedDiff>;
type Status = "unchanged" | "added" | "removed";
type CallRecord = {
  rail: string;
  label: string;
  title: string | null;
  key: string;
  location: { text: string; key: string | null } | null;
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

const FULL_SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/i;
const shortRef = (ref: string) => (FULL_SHA.test(ref) ? ref.slice(0, 7) : ref);

function captureOf(document: DataCalldiff, patch: Patch | undefined): Capture {
  const message = !document.trees.length ? document.message : null;
  const fullBody = message || `Call diff: ${document.from} → ${document.to}`;
  const label =
    message || `Call diff: ${shortRef(document.from)} → ${shortRef(document.to)}`;
  const meta: CallRecord = {
    rail: "",
    label,
    title: label === fullBody ? null : `${document.from} → ${document.to}`,
    key: "meta",
    location: null,
    root: false,
    meta: true,
    status: "unchanged",
    value: valueDigest(fullBody),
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
      const place =
        node.file && node.line != null
          ? diffLocationKey(node.file, status === "removed" ? "old" : "new", node.line)
          : null;
      const location =
        place !== null
          ? {
              text: `${node.file}:${node.line}${node.endLine != null && node.endLine !== node.line ? `-${node.endLine}` : ""}`,
              key: patch?.value && !patchHolds(patch, place) ? null : place,
            }
          : null;
      // Occurrences distinguish repeated native keys without tying a row to its parent.
      const keyParts = [entry, node.key, status, node.file, node.line];
      const occurrenceKey = JSON.stringify(keyParts);
      const occurrence = occurrences.get(occurrenceKey) ?? 0;
      occurrences.set(occurrenceKey, occurrence + 1);
      const record: CallRecord = {
        rail: root ? "" : `${indent}${last ? "└─ " : "├─ "}`,
        label: node.label,
        title: null,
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

function groupStat<Msg>(h: Html.H<Msg>, records: CallRecord[]) {
  const added = countByStatus(records, "added");
  const removed = countByStatus(records, "removed");
  const unchanged = records.length - added - removed;
  return h.span
    .class("lf-call-group-count")
    .attr("data-lf-gen", "1")
    .children(
      added || removed
        ? [
            added ? h.span.class("lf-diff-additions").children(`+${added}`) : null,
            added && removed ? " " : null,
            removed ? h.span.class("lf-diff-deletions").children(`−${removed}`) : null,
          ]
        : `${unchanged} unchanged`,
    );
}

function labelOf(record: CallRecord) {
  if (record.meta) return record.title ? `Call diff: ${record.title}` : record.label;
  const location = record.location ? ` at ${record.location.text}` : "";
  return `${record.status} call ${record.label}${location}`;
}

// A drawn row's marks make it a datum on a Leaf page (`extending-leaf.md`, "Verbs,
// `state`, questions, and bound data"), from `source`, the page source the capture came
// from.
const marks = (record: CallRecord, source: string | null) => ({
  "data-lf-status": record.status,
  ...(record.root && { "data-lf-root": "" }),
  ...(record.meta && { "data-lf-meta": "" }),
  ...datumMarks(record.key, source === null ? null : { source, value: record.value }, {
    label: labelOf(record),
  }),
});

const MARKER_AND_COUNTS = 8;

const breakable = <Msg>(h: Html.H<Msg>, text: string, rail = "") =>
  codePieces([{ text }], rail.length + MARKER_AND_COUNTS).flatMap((piece, n) => [
    n > 0 && h.wbr,
    ...piece.map((part) => part.text),
  ]);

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
  const { key, text } = location;
  if (key === null)
    return h.span.class("lf-call-location").children(breakable(h, text, record.rail));
  return h.a
    .class("lf-call-location")
    .attr("href", href)
    .on(
      "click",
      (press) =>
        press.button === 0 && !press.alt && !press.ctrl && !press.meta && !press.shift
          ? clicked({ key, text })
          : undefined,
      { preventDefault: true },
    )
    .children(breakable(h, text, record.rail));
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
  update: ($, message) => $.emit(message),
  view: (h) => {
    const { record, href, source } = h.props;
    return h.div
      .class("lf-call-line")
      .style({ "--lf-call-rail": `${record.rail.length}ch` })
      .attrs(marks(record, source))
      .children(
        h.span
          .class("lf-call-marker")
          .attr("aria-hidden", "true")
          .children(
            record.status === "added" ? "+" : record.status === "removed" ? "−" : " ",
          ),
        h.span
          .class("lf-call-content")
          .children(
            h.span
              .class("lf-call-body")
              .children([
                h.span.class("lf-call-rail").children(record.rail),
                ...breakable(h, record.label, record.rail),
              ]),
            locationLink(h, href, record, CallRowMessage.ClickedLocation),
          ),
      );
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
  patch: Schema.optional(InputReading<DataUnifiedDiff>()),
});

type CallDiffProps = typeof CallDiffProps.Type;

const captured = ({ value, patch }: CallDiffProps) =>
  value?.value ? captureOf(value.value, patch) : null;

const Keys = Schema.Array(Schema.String);
const decodeKeys = Schema.decodeUnknownOption(Keys);
const keptClosed = ({ kept }: CallDiffProps) =>
  Option.getOrElse(decodeKeys(kept?.closed), () => []);
const keepClosed = (props: CallDiffProps, closed: readonly string[]) => {
  const id = props.id ?? props.attrs?.id ?? "";
  return id ? Kept.set({ id, name: "closed", scope: props.scope }, closed) : null;
};

const CallDiffModel = Schema.Struct({
  // The rows of the capture the props hold, null while there is none.
  capture: CaptureRef,
  // The root keys the reader closed; persisted in the tab via `Kept`.
  closed: Keys,
});

export const CallDiffMessage = UiSchema.TaggedEnum({
  Captured: {},
  AppliedCapture: { focused: Schema.NullOr(Schema.String) },
  ClickedToggleAll: {},
  ToggledGroup: { key: Schema.String, open: Schema.Boolean },
  ClickedLocation: { key: Schema.String, text: Schema.String },
});
type CallDiffMessage = typeof CallDiffMessage.Type;

const HostRef = Renderer.ref<HTMLElement>("CallDiff.host");

// Reads which call row currently holds focus before a new capture commits, so a closed
// destination root can open in the same render as the bound row moves into it. A root
// folded from its own summary holds focus outside `.lf-call-group-body`, so it stays
// folded.
const ReadFocusedRow = Command.make("ReadFocusedCallRow", { mode: "switch" }, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const host = Option.getOrNull(yield* refs.lookup(HostRef));
    const focused =
      host
        ?.querySelector(".lf-call-group-body .lf-call-line:focus-within")
        ?.getAttribute("data-lf-datum") ?? null;
    return CallDiffMessage.AppliedCapture({ focused });
  }),
);

const sourceOf = ({ value }: CallDiffProps) => value?.origin?.source ?? null;
const hrefOf = ({ attrs }: CallDiffProps) => `#${attrs?.for ?? ""}`;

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
          ClickedLocation: (location): CallDiffMessage =>
            CallDiffMessage.ClickedLocation(location),
        },
      }),
    };
  },
}).make({
  init: ({ props }) => ({
    capture: captured(props),
    closed: keptClosed(props),
  }),
  onPropsChange: (props, previous) =>
    props.value === previous.value && props.patch === previous.patch
      ? undefined
      : CallDiffMessage.Captured(),
  update: {
    Captured: ($) =>
      $.model.capture === null
        ? $.evolve({ capture: () => captured($.props) })
        : $.run(ReadFocusedRow.make()),
    AppliedCapture: ($, { focused }) => {
      const capture = captured($.props);
      let closed = $.model.closed;
      if (capture && focused !== null) {
        const owner = capture.groups.find(
          ({ root, children }) =>
            closed.includes(root.key) &&
            children.some((record) => record.key === focused),
        );
        if (owner) closed = closed.filter((key) => key !== owner.root.key);
      }
      const next = $.evolve({ capture: () => capture, closed });
      const write = closed !== $.model.closed ? keepClosed($.props, closed) : null;
      return write ? next.run(write) : next;
    },
    ClickedToggleAll: ($) => {
      const roots = $.model.capture?.groups.map(({ root }) => root.key) ?? [];
      const open = roots.some((key) => $.model.closed.includes(key));
      const rootSet = new Set(roots);
      const closed = open
        ? $.model.closed.filter((key) => !rootSet.has(key))
        : [...new Set([...$.model.closed, ...roots])];
      const next = $.evolve({ closed }).run(
        Announce.make({
          words: `${open ? "Expanded" : "Collapsed"} all call trees`,
        }),
      );
      const write = keepClosed($.props, closed);
      return write ? next.run(write) : next;
    },
    ToggledGroup: ($, { key, open }) => {
      const isClosed = $.model.closed.includes(key);
      if (open === !isClosed) return $;
      const closed = open
        ? $.model.closed.filter((item) => item !== key)
        : [...$.model.closed, key];
      const next = $.evolve({ closed });
      const write = keepClosed($.props, closed);
      return write ? next.run(write) : next;
    },
    ClickedLocation: ($, { key, text }) =>
      $.run(
        Navigate.make({
          to: {
            reference: "for",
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
    if (!capture)
      return drawRoot(h, (root) =>
        root.children(
          h.div
            .class("lf-call-line lf-call-missing")
            .attrs(
              datumMarks("unavailable", null, { label: "Call-diff data unavailable" }),
            )
            .children("Waiting for call-diff data."),
        ),
      );

    const href = hrefOf(h.props);
    const source = sourceOf(h.props);
    const { meta, groups } = capture;
    const rows = groups.flatMap(({ root, children }) => [root, ...children]);
    const roots = groups.length;
    const closedSet = new Set(model.closed);
    const expand = groups.some(({ root }) => closedSet.has(root.key));
    return drawRoot(h, (root) =>
      root.ref(HostRef).children(
        h.div
          .key("tools")
          .class("lf-call-tools")
          .children(
            // The counts are an account of the tree, not words the page holds, so
            // `data-lf-gen` takes them out of the version diff and makes each its own
            // passage cell, as `lf-diff` marks its own injected stat.
            h.p
              .class("lf-call-summary")
              .attr("data-lf-gen", "1")
              .children(
                `${counted(roots, "call tree")} · ${countByStatus(rows, "added")} added · ${countByStatus(rows, "removed")} removed · ${counted(rows.length, "item")}`,
              ),
            roots > 0
              ? actionPress(
                  h,
                  "symbol",
                  "lf-call-toggle",
                  roots === 1
                    ? `${expand ? "Expand" : "Collapse"} call tree`
                    : `${expand ? "Expand" : "Collapse"} all ${roots} call trees`,
                  {
                    key: "fold-all",
                    action: expand ? "expand-all" : "collapse-all",
                  },
                  (press) => press.on("click", CallDiffMessage.ClickedToggleAll()),
                )
              : null,
          ),
        h.div
          .key("meta")
          .class("lf-call-line")
          .attrs(marks(meta, source))
          .children(
            h.span
              .class("lf-call-body")
              .attr("title", meta.title ?? undefined)
              .children(meta.label),
          ),
        groups.flatMap(({ root, children }) => [
          // Source navigation and disclosure are separate controls: a link nested in
          // summary disappears from some accessibility readings. The summary stays the
          // tight root datum, and its source control stands beside it rather than
          // around the whole call tree.
          root.location
            ? h.div
                .key(`location:${root.key}`)
                .class("lf-call-root-location")
                .attr("data-lf-status", root.status)
                .children(locationLink(h, href, root, CallDiffMessage.ClickedLocation))
            : null,
          h.details
            .key(`group:${root.key}`)
            .class("lf-call-group")
            .open(!closedSet.has(root.key))
            .on("toggle", ({ open }) =>
              CallDiffMessage.ToggledGroup({ key: root.key, open }),
            )
            .children(
              h.summary
                .class("lf-call-line lf-call-group-summary lf-disclosure-marker")
                .attrs(marks(root, source))
                .children(
                  h.span.class("lf-call-body").children(breakable(h, root.label)),
                  groupStat(h, [root, ...children]),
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

export default defineWidget("lf-call-diff", CallDiff, { kept: ["closed"] });
