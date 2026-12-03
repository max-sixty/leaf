/* Atlas projects live counts and a held list into the authored overview, which
 * stands outside the plan. Leaf supplies the work reading, and the browser owns
 * the stopped-work disclosure. Show latest releases the plan's reading and asks
 * each worker and worktree to release its own. */
import {
  Command,
  Component,
  Effect,
  Html,
  Mount,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import { defineWidget, HoldReading, ShowHeld } from "/runtime/effect-widget.js";
import { elementById, readWork } from "/runtime/widget-api.js";
import { SameNode } from "/runtime/lib/effect-helpers.js";
import { keeps, keepsText } from "/runtime/lib/keeps.js";

const Counts = Schema.Struct({
  progress: Schema.String,
  running: Schema.Number,
  workers: Schema.Number,
  quiet: Schema.Number,
  stopped: Schema.Number,
});
const Stopped = Schema.Array(Schema.Tuple([Schema.String, Schema.String]));
const sameStopped = Schema.toEquivalence(Stopped);
const Overview = Schema.NullOr(
  Schema.Struct({
    region: SameNode,
    list: SameNode,
    button: SameNode,
    counts: Counts,
    stopped: Stopped,
  }),
);
const Props = Schema.Struct({
  host: SameNode,
  label: Schema.String,
  overview: Overview,
});

const Message = UiSchema.TaggedEnum({
  PressedLatest: {},
  HeldStopped: { stopped: Stopped, pending: Schema.Boolean },
});

export const ShowAtlasChildren = Command.make(
  "ShowAtlasChildren",
  { args: { host: SameNode } },
  ({ host }) =>
    Effect.sync(() => {
      for (const child of host.querySelectorAll("lf-atlas-worker, lf-atlas-tree"))
        child.dispatchEvent(new Event("atlas-show-latest"));
      return Component.noop;
    }),
);

// The list sits inside the authored disclosure, which needs a portal from this
// component's view. Retain links by destination so they keep focus on reorder.
/** @param {typeof Props.Type} reading @param {typeof Stopped.Type} rows */
function writeOverview({ host, label, overview }, rows) {
  keeps(host, "role", "group");
  keeps(host, "aria-label", label);
  if (!overview) return;
  const { region, list, counts } = overview;
  for (const [name, value] of Object.entries(counts)) {
    const count = region.querySelector(`[data-atlas-count="${name}"]`);
    keeps(count, "data-lf-gen", "1");
    count?.toggleAttribute("data-lf-said", true);
    keepsText(count, value);
  }
  keeps(list, "data-lf-gen", "1");
  list.toggleAttribute("data-lf-echo", true);
  /** @type {Map<string, {row: Element, link: Element}>} */
  const existing = new Map();
  for (const row of list.children) {
    const link = row.querySelector("a[href]");
    const href = link?.getAttribute("href");
    if (link && href) existing.set(href, { row, link });
  }
  const nextRows = rows.map(([id, title]) => {
    const href = `#${id}`;
    const row = existing.get(href);
    if (row) {
      keepsText(row.link, title);
      return row.row;
    }
    const li = list.ownerDocument.createElement("li");
    const link = list.ownerDocument.createElement("a");
    link.setAttribute("href", href);
    link.textContent = title;
    li.append(link);
    return li;
  });
  /** @type {Set<Node>} */
  const keep = new Set(nextRows);
  for (const child of [...list.childNodes]) if (!keep.has(child)) child.remove();
  let cursor = list.firstChild;
  for (const row of nextRows) {
    if (row === cursor) cursor = cursor.nextSibling;
    else list.insertBefore(row, cursor);
  }
}

const HoldOverview = HoldReading(
  { overview: Overview },
  {
    current: ({ overview }) => overview?.stopped ?? [],
    regions: (_mount, { overview }) => {
      const disclosure = overview?.list.parentElement;
      return disclosure ? [disclosure] : [];
    },
    moves: (shown, current) => !sameStopped(shown, current),
  },
);

const WatchOverview = Mount.makeStream(
  "WatchAtlasOverview",
  {
    args: {
      ...Props.fields,
      shown: Stopped,
      pending: Schema.Boolean,
    },
  },
  (_marker, { host }, changes) => {
    const writes = Stream.zipLatestWith(
      changes.pipe(
        Stream.tap((next) => Effect.sync(() => writeOverview(next, next.shown))),
      ),
      Stream.fromEventListener(host, "atlas-reading").pipe(Stream.prepend([undefined])),
      ({ overview, pending }) =>
        overview?.button.toggleAttribute(
          "disabled",
          !pending && !host.querySelector("[data-atlas-pending]"),
        ),
    ).pipe(Stream.drain);
    const presses = changes.pipe(
      Stream.map(({ overview }) => overview?.button),
      Stream.changesWith((a, b) => a === b),
      Stream.switchMap((button) =>
        button
          ? Stream.fromEventListener(button, "click").pipe(
              Stream.as(Message.PressedLatest()),
            )
          : Stream.empty,
      ),
    );
    return Stream.merge(writes, presses);
  },
);

export const AtlasPlan = Html.component({
  name: "AtlasPlan",
  props: Props,
  model: Schema.Struct({ shown: Stopped, pending: Schema.Boolean }),
  message: Message,
}).make({
  init: ({ props }) => ({
    shown: props.overview?.stopped ?? [],
    pending: false,
  }),
  update: {
    PressedLatest: ($) =>
      $.run(ShowHeld.make()).run(ShowAtlasChildren.make({ host: $.props.host })),
    HeldStopped: ($, { stopped, pending }) =>
      $.model.pending === pending && sameStopped($.model.shown, stopped)
        ? $
        : $.evolve({ shown: stopped, pending }),
  },
  view: (h, { shown, pending }) =>
    h.div
      .style({ display: "contents" })
      .children(
        h.span
          .attr("hidden", "")
          .onMount(
            HoldOverview({ overview: h.props.overview }).pipe(
              Mount.map(({ shown: stopped, pending: nextPending }) =>
                Message.HeldStopped({ stopped, pending: nextPending }),
              ),
            ),
          ),
        h.span
          .attr("hidden", "")
          .onMount(WatchOverview({ ...h.props, shown, pending })),
      ),
});

defineWidget("lf-atlas-plan", AtlasPlan, {
  inputs: (host, { get }) => {
    const region = elementById(get, host.getAttribute("overview"), host);
    const list = region?.querySelector(".atlas-stopped > ul");
    const button = region?.querySelector(".atlas-refresh");
    const label = host.getAttribute("label") ?? "Plan";
    if (
      !(region instanceof HTMLElement) ||
      !(list instanceof HTMLElement) ||
      !(button instanceof HTMLElement)
    )
      return { host, label, overview: null };
    const { done, leaves, liveWorkers, running, quiet, stopped } = readWork(host);
    const counts = {
      progress: `${done} / ${leaves.length} complete`,
      running: running.length,
      workers: liveWorkers.length,
      quiet: quiet.length,
      stopped: stopped.length,
    };
    return {
      host,
      label,
      overview: {
        region,
        list,
        button,
        counts,
        stopped: stopped.map(({ element, title }) => [element.id, title]),
      },
    };
  },
});
