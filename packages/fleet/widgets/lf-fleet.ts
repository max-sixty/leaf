/* `<lf-fleet>`: experimental live-pages rail and framed viewer.
 *
 * Reads this machine's other live pages reactively from `readLivePages` (zero extra
 * polling). Layout adapts between a docked 276px sidebar and an overlay drawer via CSS
 * container queries alone (`defaults.css`, `@container (width < 48rem)`), and fills a
 * definite-height container via `@container style(--lf-full-height: 1)`.
 *
 * State boundaries:
 * - Parked pages (page_key -> park signature) record through the `unsent: true` `park`
 *   verb so snoozes survive tab closes, sync across browsers reaching this machine's
 *   Fleet server, undo with ⌘Z, and never create agent attention when a session claims
 *   the page.
 * - Rail fold/group/section-open toggles live in `Kept` (tab-local across reloads).
 * - The agent's order arrives as the `order` input (`fleet-order` data), so every tab
 *   of the page draws the same one.
 * - Selection, search filter, overlay drawer, popover target, rail order, and what the
 *   reader saw on entering the sidebar (`held`, `model.ts` "Rail order") live in
 *   component `Model`.
 * - A launch the user is writing in the New session dialog is Leaf's draft for the
 *   `launch` verb, the prompt as its words and the other fields in its payload, so
 *   Escape, closing the dialog, a reload and a revision all keep it. Sending records
 *   the `launch` action as that draft's generation, which empties the dialog once the
 *   log takes it and gives the words back if it refuses them. The verb asks for the
 *   agent's attention: Fleet's agent starts the session and answers in a thread on
 *   the page (`instructions/author.md`). */
import {
  Atom,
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
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import {
  asReadingRegion,
  defineWidget,
  type DrawnKeys,
  drawRoot,
  drawSource,
  InputReading,
  Kept,
  RecordAction,
  widgetProps,
  type WidgetState,
  withKeys,
} from "/runtime/effect-widget.js";
import {
  actionPress,
  offerAttributes,
  pressAttributes,
  radioGroup,
  searchFieldMarks,
  searchFieldView,
} from "/runtime/lib/controls.js";
import { iconSvg } from "/runtime/lib/icon-paths.js";
import { tooltip } from "/runtime/lib/tooltip.js";
import {
  asSearchField,
  draft,
  focusDestination,
  readLivePages,
  scrollIntoView,
  WidgetField,
} from "/runtime/widget-api.js";
import {
  agentOrder,
  agentReason,
  buildRailSections,
  dedupedUnreadThreads,
  type FleetPage,
  isParked,
  isTerminalBlocked,
  normalizePages,
  pageMetaParts,
  type ParkedMap,
  priorityCounter,
  type RailGroup,
  type RailSection,
  rowSubtitle,
  rowTooltipDetail,
  syncRailOrder,
  toggleParked,
  visiblePagesInSections,
} from "./model.js";
import type { DataFleetOrder } from "../../../browser/types/contract.js";
import { type FocusSurface, makeStageMount } from "./stage.js";

const LivePages = UiAtom.share(
  Atom.make((get) =>
    normalizePages(readLivePages(get), {
      protocol: location.protocol,
      hostname: location.hostname,
    }),
  ),
  { name: "Fleet.livePages" },
);

const RailGroupSchema = Schema.Literals(["attention", "repo"]);
const RailBandSchema = Schema.Literals([
  "needs_attention",
  "working",
  "stranded",
  "quiet",
]);
const RailSlotSchema = Schema.Struct({
  band: RailBandSchema,
  idle: Schema.Boolean,
  seq: Schema.Number,
});
const WaitingSchema = Schema.Struct({
  on_user: Schema.Array(Schema.String),
  unread: Schema.Array(Schema.String),
});
const AgentPlaceSchema = Schema.Struct({
  rank: Schema.Number,
  why: Schema.String,
  waiting: WaitingSchema,
});
const FocusSurfaceSchema = Schema.Literals(["hub", "page"]);
const CollapsibleSectionSchema = Schema.Literals(["quiet", "stranded", "parked"]);

const FleetModel = Schema.Struct({
  selectedKey: Schema.NullOr(Schema.String),
  target: Schema.NullOr(Schema.String),
  thread: Schema.NullOr(Schema.String),
  focusSeq: Schema.Number,
  focusSurface: FocusSurfaceSchema,
  search: Schema.String,
  railGroup: RailGroupSchema,
  railHidden: Schema.Boolean,
  railOverlayOpen: Schema.Boolean,
  quietOpen: Schema.Boolean,
  strandedOpen: Schema.Boolean,
  parkedOpen: Schema.Boolean,
  popoverKey: Schema.NullOr(Schema.String),
  popoverSection: Schema.NullOr(Schema.String),
  railOrder: Schema.Record(Schema.String, RailSlotSchema),
  railSeq: Schema.Number,
  pointerInRail: Schema.Boolean,
  focusInRail: Schema.Boolean,
  // While the reader's pointer or focus is in the sidebar: the agent's order and what
  // waited on the user in each row as they stood when the reader entered it.
  held: Schema.NullOr(
    Schema.Struct({
      order: Schema.Record(Schema.String, AgentPlaceSchema),
      waiting: Schema.Record(Schema.String, WaitingSchema),
    }),
  ),
  composerOpen: Schema.Boolean,
  // Whether the dialog has sent a launch since it opened.
  launchSent: Schema.Boolean,
});

type FleetModel = typeof FleetModel.Type;

const FleetProps = Schema.Struct({
  ...widgetProps,
  order: Schema.optional(InputReading<DataFleetOrder>()),
});

type FleetProps = typeof FleetProps.Type;

const FleetMessage = UiSchema.TaggedEnum({
  PagesChanged: {},
  SelectPage: {
    pageKey: Schema.String,
    target: Schema.NullOr(Schema.String),
    thread: Schema.NullOr(Schema.String),
    focusIfSelected: Schema.Boolean,
  },
  StepPage: { delta: Schema.Number },
  SetGroup: { group: RailGroupSchema },
  SetSearch: { query: Schema.String },
  ToggleRailHidden: {},
  ToggleRailOverlay: { open: Schema.NullOr(Schema.Boolean) },
  ToggleSection: { section: CollapsibleSectionSchema },
  PopoverToggled: { pageKey: Schema.String, open: Schema.Boolean },
  TogglePark: { pageKey: Schema.String },
  FocusPage: {},
  FocusHub: {},
  FocusSearch: {},
  OpenOverlayForSearch: {},
  FocusChanged: { surface: FocusSurfaceSchema },
  PointerInRail: { inside: Schema.Boolean },
  FocusInRail: { inside: Schema.Boolean },
  ReturnedFromPage: {},
  DismissOverlayOrSearch: {},
  OpenComposer: {},
  CloseComposer: {},
  PromptEdited: { value: Schema.String },
  SendLaunch: {},
  LaunchAnswered: { sent: Schema.Boolean },
  PromptWanted: {},
});

type FleetMessage = typeof FleetMessage.Type;

const HostRef = Html.ref("Fleet.host", "div");
const SearchRef = Html.ref("Fleet.search", "input");
const RowRef = Html.ref("Fleet.row", "button");

const FocusHostCmd = Command.make(
  "Fleet.focusHost",
  { args: { cause: Schema.Literals(["move", "return", "press"]) } },
  ({ cause }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const host = Option.getOrNull(yield* refs.lookup(HostRef));
      if (host) focusDestination(host, cause);
      return Component.noop;
    }),
);

const FocusRowCmd = Command.make(
  "Fleet.focusRow",
  { args: { pageKey: Schema.String } },
  ({ pageKey }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const row = Option.getOrNull(yield* refs.lookup(RowRef.at(pageKey)));
      if (row?.checkVisibility()) {
        focusDestination(row, "step");
        scrollIntoView(row, { block: "nearest" });
      }
      return Component.noop;
    }),
);

const FocusSearchCmd = Command.make(
  "Fleet.focusSearch",
  { args: { openIfHidden: Schema.Boolean } },
  ({ openIfHidden }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const input = Option.getOrNull(yield* refs.lookup(SearchRef));
      if (input?.checkVisibility()) {
        focusDestination(input, "move");
        return Component.noop;
      }
      return openIfHidden ? FleetMessage.OpenOverlayForSearch() : Component.noop;
    }),
);

const SearchFieldMount = Mount.make(
  "Fleet.SearchField",
  {},
  (field: HTMLInputElement) =>
    Effect.sync(() => {
      asSearchField(field);
      return Component.noop;
    }),
);

/* The New session dialog's fields beside its prompt, each standing for one key of the
 * `launch` draft's payload. They hold what the user types as they type it, writing it to
 * the draft in the same task, and take the draft's reading wherever it differs from
 * theirs, as when a send empties the draft or a refusal gives it back, so the echo of
 * their own typing writes nothing. Resume writing reaches the draft's words with the
 * dialog shut, so it opens the dialog and lands in the prompt. */
const LAUNCH_FIELDS = ["repo", "harness", "branch", "model"] as const;
type LaunchFields = Partial<Record<(typeof LAUNCH_FIELDS)[number], string>>;

const HARNESS_ITEMS: readonly { readonly id: string; readonly label: string }[] = [
  { id: "", label: "Fleet’s agent picks" },
  { id: "claude-code", label: "Claude Code" },
  { id: "codex", label: "Codex" },
  { id: "antigravity", label: "Antigravity" },
];

const launchFields = (payload: unknown): LaunchFields =>
  payload && typeof payload === "object" ? (payload as LaunchFields) : {};

const LaunchFieldsMount = Mount.makeStream(
  "Fleet.LaunchFields",
  { args: { widget: Schema.String } },
  (fields: HTMLElement, { widget }: { readonly widget: string }) =>
    Stream.callback<FleetMessage>((queue) =>
      Effect.gen(function* () {
        const kept = draft(widget, "launch");
        const dialog = fields.closest("dialog");
        const controls = () =>
          fields.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[name]");
        const show = (payload: unknown) => {
          const values = launchFields(payload);
          for (const control of controls()) {
            const value = values[control.name as keyof LaunchFields] ?? "";
            if (control.value !== value) control.value = value;
          }
        };
        const write = (event: Event) => {
          const control = event.target as HTMLInputElement | HTMLSelectElement;
          if (!control.name) return;
          const current = kept.read();
          kept.save(current?.text ?? "", {
            ...launchFields(current?.payload),
            [control.name]: control.value,
          });
        };
        show(kept.read()?.payload);
        const stop = kept.watch((_text, payload) => show(payload), {
          resume: () =>
            dialog && {
              where: dialog.open ? dialog : (fields.closest("lf-fleet") ?? dialog),
              input: () =>
                dialog.querySelector<HTMLElement & { value: string }>(
                  '[name="prompt"]',
                ),
              open: () => {
                Queue.offerUnsafe(queue, FleetMessage.OpenComposer());
              },
              present: () =>
                dialog.open ||
                new Promise<void>((shown) =>
                  dialog.addEventListener("toggle", () => shown(), { once: true }),
                ),
            },
        });
        fields.addEventListener("input", write);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            stop();
            fields.removeEventListener("input", write);
          }),
        );
      }),
    ),
);

const SaveLaunchPrompt = Command.make(
  "Fleet.saveLaunchPrompt",
  { args: { widget: Schema.String, text: Schema.String } },
  ({ widget, text }) =>
    Effect.sync(() => {
      const kept = draft(widget, "launch");
      const current = kept.read();
      if (text || current) kept.save(text, current?.payload);
      return Component.noop;
    }),
);

/* Sends the launch the draft holds as its generation, so a resend after a reload is
 * the same action, which the log takes once. Empty fields are left to the agent. A
 * send from the fields with no prompt written takes the user to the prompt. */
class SendLaunch extends Command.Service<SendLaunch>()("Fleet.sendLaunch", {
  args: { widget: Schema.String },
  success: FleetMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const record = yield* RecordAction;
      return ({ widget }) =>
        Effect.gen(function* () {
          const generation = draft(widget, "launch").read();
          const prompt = generation?.text.trim();
          if (!generation || !prompt) return FleetMessage.PromptWanted();
          const values = launchFields(generation.payload);
          const fields = LAUNCH_FIELDS.flatMap((name) => {
            const value = values[name]?.trim();
            return value ? [[name, value]] : [];
          });
          const outcome = yield* record({
            verb: "launch",
            detail: { prompt, ...Object.fromEntries(fields) },
            says: "Asked for a new session",
            attempt: generation.attempt,
          });
          return FleetMessage.LaunchAnswered({ sent: outcome === "admitted" });
        });
    }),
  );
}

const ComposerRef = Html.ref("Fleet.composer", "dialog");

const FocusPromptCmd = Command.make("Fleet.focusPrompt", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const dialog = Option.getOrNull(yield* refs.lookup(ComposerRef));
    const prompt = dialog?.querySelector<HTMLElement>('[name="prompt"]');
    if (prompt) focusDestination(prompt, "move");
    return Component.noop;
  }),
);

const StageMount = makeStageMount<FleetMessage>({
  onReturn: () => FleetMessage.ReturnedFromPage(),
  onFocus: (surface: FocusSurface) => FleetMessage.FocusChanged({ surface }),
});

const SEARCH_MARKS = searchFieldMarks("lf-fleet-search", {
  name: "fleet-filter",
  label: "Filter pages",
  placeholder: "Filter pages, repos, questions…",
});

const GROUP_ITEMS: readonly { readonly id: RailGroup; readonly label: string }[] = [
  { id: "attention", label: "Attention" },
  { id: "repo", label: "Repo" },
];

const KEPT_KEYS = [
  "railHidden",
  "railGroup",
  "quietOpen",
  "strandedOpen",
  "parkedOpen",
] as const;

function readParked(state: WidgetState | undefined): ParkedMap {
  const reading = state?.park;
  return reading && "action" in reading && reading.action
    ? (reading.detail.parked as ParkedMap)
    : {};
}

function keepValue(
  props: { readonly id?: string | undefined; readonly scope?: string | undefined },
  name: (typeof KEPT_KEYS)[number],
  value: unknown,
) {
  return props.id
    ? Kept.set({ id: props.id, name, scope: props.scope }, value)
    : undefined;
}

function resolveSelected(
  pages: readonly FleetPage[],
  visible: readonly FleetPage[],
  selectedKey: string | null,
): FleetPage | null {
  if (selectedKey !== null) {
    const found = pages.find((page) => page.page_key === selectedKey);
    if (found) return found;
  }
  return visible[0] ?? pages[0] ?? null;
}

/** The rail as the reader sees it: each unparked row's slot (`syncRailOrder`, held
 *  while the reader is in the sidebar), the agent's order it draws (the one held as
 *  they entered the sidebar, or else the latest), and the sections, visible rows and
 *  selected page those make. */
function railOf(
  pages: readonly FleetPage[],
  props: FleetProps,
  model: FleetModel,
  parked: ParkedMap = readParked(props.state),
) {
  const synced = syncRailOrder(
    pages,
    parked,
    model.railOrder,
    model.railSeq,
    model.held !== null,
  );
  const ranks = model.held?.order ?? agentOrder(props.order?.value);
  const sections = buildRailSections(pages, {
    group: model.railGroup,
    search: model.search,
    parked,
    railOrder: synced.order,
    agentOrder: ranks,
    quietOpen: model.quietOpen,
    strandedOpen: model.strandedOpen,
    parkedOpen: model.parkedOpen,
  });
  const visible = visiblePagesInSections(sections);
  return {
    ...synced,
    ranks,
    sections,
    visible,
    selected: resolveSelected(pages, visible, model.selectedKey),
  };
}

/** The reader's pointer or focus entering or leaving the sidebar: entering holds the
 *  agent's order and what waits on the user in each row as they stand, and every row's
 *  slot (`syncRailOrder`); leaving lets go of all three. */
function railPresence(
  pages: readonly FleetPage[],
  props: FleetProps,
  model: FleetModel,
  inside: boolean,
): Pick<FleetModel, "held" | "railOrder" | "railSeq"> {
  if (inside) {
    const held = model.held ?? {
      order: agentOrder(props.order?.value),
      waiting: Object.fromEntries(pages.map((page) => [page.page_key, page.waiting])),
    };
    return { held, railOrder: model.railOrder, railSeq: model.railSeq };
  }
  const { order, seq } = railOf(pages, props, { ...model, held: null });
  return { held: null, railOrder: order, railSeq: seq };
}

function openSectionOf(
  sections: readonly RailSection[],
  pageKey: string | null,
): string | null {
  if (pageKey === null) return null;
  return (
    sections.find(
      (section) =>
        section.open && section.pages.some((page) => page.page_key === pageKey),
    )?.id ?? null
  );
}

function renderRow(
  h: Html.H<FleetMessage>,
  page: FleetPage,
  options: {
    readonly active: boolean;
    readonly focusSurface: FocusSurface;
    readonly group: RailGroup;
    readonly popoverOpen: boolean;
    readonly parked: boolean;
    readonly showInlineUnpark: boolean;
    readonly exhibit: boolean;
    readonly reason: string | null;
  },
) {
  const {
    active,
    focusSurface,
    group,
    popoverOpen,
    parked,
    showInlineUnpark,
    exhibit,
    reason,
  } = options;
  const detached = page.activity.presence === "gone";
  const counter = priorityCounter(page);
  const subtitle = rowSubtitle(page, group, reason);
  const popId = h.id("pop", page.page_key);

  const selectBtn = tooltip(
    h,
    h.button
      .ref(RowRef.at(page.page_key))
      .attrs(pressAttributes("row", "lf-fleet-row"))
      .attr("data-lf-pill", "")
      .attr("data-lf-soft", active && focusSurface === "page" ? "" : undefined)
      .attr("aria-current", active ? "page" : undefined)
      .attr("data-lf-detached", detached ? "1" : undefined)
      .attr("disabled", exhibit ? "" : undefined)
      .on(
        "click",
        FleetMessage.SelectPage({
          pageKey: page.page_key,
          target: null,
          thread: null,
          focusIfSelected: true,
        }),
      )
      .children(
        h.div
          .class("lf-fleet-row-main")
          .children(
            h.span
              .class("lf-fleet-mark")
              .attr("data-lf-mark-kind", page.standing.mark)
              .attr("aria-hidden", "true"),
            h.span.class("lf-fleet-row-title").children(page.title),
            page.threads.unread > 0
              ? h.span
                  .class("lf-fleet-unread")
                  .attr("aria-label", `${page.threads.unread} unread`)
              : null,
            counter
              ? h.span
                  .class("lf-fleet-count")
                  .attr("data-lf-count-kind", counter.kind)
                  .attr("aria-label", counter.title)
                  .children(counter.text)
              : null,
          ),
        h.div.class("lf-fleet-row-sub").children(
          h.span
            .class("lf-fleet-sub-text")
            .attr("data-lf-reason", subtitle.reason ? "" : undefined)
            .attr(
              "data-lf-voice",
              subtitle.voice === "interface" ? undefined : subtitle.voice,
            )
            .attr(
              "data-lf-tone",
              subtitle.tone === "default" ? undefined : subtitle.tone,
            )
            .children(subtitle.text),
          page.activity.ts
            ? h
                .el("lf-age")
                .attr("class", "lf-fleet-sub-age")
                .attr("datetime", page.activity.ts)
            : null,
        ),
      ),
    {
      key: `row:${page.page_key}`,
      name: page.title,
      detail: rowTooltipDetail(page),
      disabled: exhibit || popoverOpen,
    },
  );

  const moreSlot = h.span.class("lf-fleet-more-slot").children(
    actionPress(
      h,
      "symbol",
      "lf-fleet-more-btn",
      `Details and actions for ${page.title}`,
      {
        action: "more",
        key: `more:${page.page_key}`,
        disabled: exhibit || popoverOpen,
      },
      (press) =>
        press
          .attr("popovertarget", popId)
          .attr("aria-haspopup", "dialog")
          // `dom/layer-stack.js` updates `aria-expanded` on `popovertarget` triggers.
          .attr("aria-expanded", "false")
          .attr("disabled", exhibit ? "" : undefined),
    ),
  );

  const popover = h.div
    .key(popId)
    .attr("id", popId)
    .class("lf-popover lf-fleet-popover")
    .attr("popover", "auto")
    .attr("role", "dialog")
    .attr("aria-label", `Details and actions for ${page.title}`)
    .on("toggle", ({ open }) =>
      FleetMessage.PopoverToggled({ pageKey: page.page_key, open }),
    )
    .children(renderPopoverContent(h, page, popId, parked, exhibit));

  const shell = h.div
    .key(page.page_key)
    .class("lf-fleet-row-shell")
    .attr("data-lf-active", active ? "1" : "0")
    .attr("data-lf-has-unpark", showInlineUnpark ? "1" : "0")
    .attr("data-lf-popover-open", popoverOpen ? "1" : "0");

  if (showInlineUnpark) {
    return shell.children(
      h.div.class("lf-fleet-parked-bar").children(
        selectBtn,
        h.button
          .attrs(pressAttributes("inline", "lf-fleet-unpark-btn"))
          .attr("disabled", exhibit ? "" : undefined)
          .on("click", FleetMessage.TogglePark({ pageKey: page.page_key }))
          .children("Unpark"),
      ),
      moreSlot,
      popover,
    );
  }
  return shell.children(selectBtn, moreSlot, popover);
}

function renderPopoverContent(
  h: Html.H<FleetMessage>,
  page: FleetPage,
  popId: string,
  parked: boolean,
  exhibit: boolean,
) {
  const waitsTerminal = isTerminalBlocked(page);
  const unread = dedupedUnreadThreads(page);
  const meta = pageMetaParts(page);
  const hasItems = waitsTerminal || page.on_user_items.length > 0 || unread.length > 0;
  const emptyText =
    page.activity.detail ||
    page.standing.text ||
    "No open On Me items or unread threads.";

  const onMeTotal = page.on_user_items.length + (waitsTerminal ? 1 : 0);

  return [
    h.div
      .class("lf-fleet-pop-head")
      .children(
        h.div.class("lf-fleet-pop-title").children(page.title),
        meta.length > 0
          ? h.div.class("lf-fleet-pop-meta").children(meta.join(" · "))
          : null,
      ),
    h.div.class("lf-fleet-pop-body").children(
      onMeTotal > 0
        ? h.div.class("lf-fleet-pop-section").children(
            h.div
              .class("lf-fleet-pop-label")
              .attr("data-lf-tone", "ok")
              .children(h.span.children("On Me"), h.span.children(String(onMeTotal))),
            waitsTerminal
              ? h.button
                  .key("terminal")
                  .attrs(pressAttributes("row", "lf-fleet-pop-item"))
                  .attrs({ popovertarget: popId, popovertargetaction: "hide" })
                  .attr("disabled", exhibit ? "" : undefined)
                  .on(
                    "click",
                    FleetMessage.SelectPage({
                      pageKey: page.page_key,
                      target: null,
                      thread: null,
                      focusIfSelected: true,
                    }),
                  )
                  .children(
                    h.span
                      .class("lf-fleet-pop-glyph")
                      .attr("aria-hidden", "true")
                      .children(">_"),
                    h.span
                      .class("lf-fleet-pop-text")
                      .children(
                        page.activity.observed || "Question waiting in the terminal",
                      ),
                    h.span.class("lf-fleet-pop-kind").children("Terminal"),
                  )
              : null,
            page.on_user_items.map((item) => {
              const kind =
                item.kind === "message"
                  ? "Reply"
                  : item.kind === "update"
                    ? "Update"
                    : "Question";
              return h.button
                .key(`onme:${item.id}`)
                .attrs(pressAttributes("row", "lf-fleet-pop-item"))
                .attrs({ popovertarget: popId, popovertargetaction: "hide" })
                .attr("disabled", exhibit ? "" : undefined)
                .on(
                  "click",
                  FleetMessage.SelectPage({
                    pageKey: page.page_key,
                    target: item.target,
                    thread: item.thread,
                    focusIfSelected: false,
                  }),
                )
                .children(
                  h.span
                    .class("lf-fleet-pop-glyph")
                    .attr("aria-hidden", "true")
                    .children("↳"),
                  h.span
                    .class("lf-fleet-pop-text")
                    .children(item.title || "Untitled question"),
                  h.span.class("lf-fleet-pop-kind").children(kind),
                );
            }),
          )
        : null,
      unread.length > 0
        ? h.div.class("lf-fleet-pop-section").children(
            h.div
              .class("lf-fleet-pop-label")
              .attr("data-lf-tone", "accent")
              .children(
                h.span.children("Unread threads"),
                h.span.children(String(unread.length)),
              ),
            unread.map((thread) =>
              h.button
                .key(`thread:${thread.id}`)
                .attrs(pressAttributes("row", "lf-fleet-pop-item"))
                .attrs({ popovertarget: popId, popovertargetaction: "hide" })
                .attr("disabled", exhibit ? "" : undefined)
                .on(
                  "click",
                  FleetMessage.SelectPage({
                    pageKey: page.page_key,
                    target: null,
                    thread: thread.id,
                    focusIfSelected: false,
                  }),
                )
                .children(
                  h.span
                    .class("lf-fleet-pop-glyph")
                    .attr("aria-hidden", "true")
                    .children("•"),
                  h.span.class("lf-fleet-pop-text").children(thread.title || thread.id),
                  h.span.class("lf-fleet-pop-kind").children("Thread"),
                ),
            ),
          )
        : null,
      hasItems ? null : h.div.class("lf-fleet-pop-empty").children(emptyText),
    ),
    h.div.class("lf-fleet-pop-foot").children(
      h.button
        .attrs(pressAttributes("inline", "lf-fleet-pop-act"))
        .attrs({ popovertarget: popId, popovertargetaction: "hide" })
        .attr("disabled", exhibit ? "" : undefined)
        .on("click", FleetMessage.TogglePark({ pageKey: page.page_key }))
        .children(parked ? "Unpark" : "Park"),
      page.url
        ? h.a
            .class("lf-fleet-pop-link")
            .attr("href", page.url)
            .attr("target", "_blank")
            .attr("rel", "noopener")
            .children("Open tab")
        : null,
    ),
  ];
}

/* The New session dialog: the prompt in Leaf's comment field on the `launch` draft, whose
 * Send records the launch, and the optional fields under it. */
function renderComposer(h: Html.H<FleetMessage>, model: FleetModel, widget: string) {
  // Return in a field sends, as it does in a form. Each field is its own key scope,
  // since a text box keeps Return from the scopes around it.
  const sends = (label: string) => ({
    title: `In ${label}`,
    rows: [
      {
        id: "fleet.composer.send",
        title: "Start session",
        keys: ["Enter"],
        when: model.composerOpen,
        message: FleetMessage.SendLaunch(),
      },
    ],
  });
  const field = (name: string, label: string, placeholder: string) =>
    h.label.class("lf-fleet-composer-field").children(
      h.span.children(label),
      withKeys(h, sends(label), (keys) =>
        keys
          .scope(h.input)
          .attrs(offerAttributes("input", "", { type: "text" }))
          .attr("type", "text")
          .attr("name", name)
          .attr("placeholder", placeholder)
          .attr("autocomplete", "off")
          .attr("spellcheck", "false")
          .attr("data-lf-voice", "leaf"),
      ),
    );
  return withKeys(
    h,
    {
      title: "In New session",
      rows: [
        {
          id: "fleet.composer.close",
          title: "Close",
          keys: ["Escape"],
          when: model.composerOpen,
          message: FleetMessage.CloseComposer(),
        },
      ],
    },
    (keys) =>
      keys
        .scope(h.dialog)
        .ref(ComposerRef)
        .class("lf-ui lf-fleet-composer")
        .attr("aria-labelledby", h.id("composer-title"))
        .modal(model.composerOpen)
        .on("cancel", FleetMessage.CloseComposer(), { preventDefault: "always" })
        .on("close", FleetMessage.CloseComposer())
        .children(
          h.h2
            .class("lf-fleet-composer-title")
            .attr("id", h.id("composer-title"))
            .attr("data-lf-said", "")
            .children("New session"),
          WidgetField(h, {
            key: "prompt",
            props: {
              widget,
              verb: "launch",
              name: "prompt",
              label: "Prompt",
              hint: "What should the session do…",
              sends: "start session",
              // The session reads its prompt in a directory of its own, where the
              // page's media path leads nowhere.
              refusesMedia: "Images can be added to comments, not to a new session",
              busy: h.isRunning(SendLaunch),
            },
            onEmit: {
              Edited: ({ value }) => FleetMessage.PromptEdited({ value }),
              RequestedSend: () => FleetMessage.SendLaunch(),
            },
          }),
          h.div
            .class("lf-fleet-composer-fields")
            .onMount(LaunchFieldsMount({ widget }))
            .children(
              field("repo", "Repository", "From the prompt"),
              field("branch", "Branch", "None: work in the repository"),
              h.label.class("lf-fleet-composer-field").children(
                h.span.children("Harness"),
                h.select
                  .attrs(offerAttributes("select"))
                  .attr("name", "harness")
                  .children(
                    HARNESS_ITEMS.map((item) =>
                      h.option.attr("value", item.id).children(item.label),
                    ),
                  ),
              ),
              field("model", "Model", "Harness default"),
            ),
          h.p
            .class("lf-fleet-composer-status")
            .attr("data-lf-said", "")
            .attr("role", "status")
            .attr("data-lf-voice", "leaf")
            .children(
              model.launchSent
                ? "Asked for a new session. The answer arrives in Threads."
                : "",
            ),
          // Last, so opening the dialog lands the user in the prompt, its first stop;
          // the sheet draws it in its top corner.
          actionPress(
            h,
            "symbol",
            "lf-fleet-composer-close",
            "Close",
            { action: "close", key: "composer-close" },
            (press) => press.on("click", FleetMessage.CloseComposer()),
          ),
        ),
  );
}

const Fleet = Html.component({
  name: "lf-fleet",
  props: FleetProps,
  model: FleetModel,
  message: FleetMessage,
  reads: {
    pages: {
      provider: LivePages,
      onChange: () => FleetMessage.PagesChanged(),
    },
  },
}).make({
  init: ({ props }): FleetModel => ({
    selectedKey: null,
    target: null,
    thread: null,
    focusSeq: 0,
    focusSurface: "hub",
    search: "",
    railGroup: props.kept?.railGroup === "repo" ? "repo" : "attention",
    railHidden: props.kept?.railHidden === true,
    railOverlayOpen: false,
    quietOpen: props.kept?.quietOpen === true,
    strandedOpen: props.kept?.strandedOpen === true,
    parkedOpen: props.kept?.parkedOpen === true,
    popoverKey: null,
    popoverSection: null,
    railOrder: {},
    railSeq: 0,
    pointerInRail: false,
    focusInRail: false,
    held: null,
    composerOpen: false,
    launchSent: false,
  }),
  update: {
    PagesChanged: ($) => {
      const rail = railOf($.reads.pages, $.props, $.model);
      // Clear popover tracking if the row moved sections or left the tree, since
      // detached popover elements do not fire `toggle(open: false)`.
      const nextPopoverSection = openSectionOf(rail.sections, $.model.popoverKey);
      const keepPopover =
        nextPopoverSection !== null && nextPopoverSection === $.model.popoverSection;
      return $.evolve({
        railOrder: rail.order,
        railSeq: rail.seq,
        popoverKey: keepPopover ? $.model.popoverKey : null,
        popoverSection: keepPopover ? $.model.popoverSection : null,
        selectedKey: rail.selected ? rail.selected.page_key : null,
      });
    },
    SelectPage: ($, { pageKey, target, thread, focusIfSelected }) => {
      const pages = $.reads.pages;
      if (!pages.some((entry) => entry.page_key === pageKey)) return $.model;
      const rail = railOf(pages, $.props, $.model);
      const currentKey = rail.selected ? rail.selected.page_key : null;
      const samePage = currentKey === pageKey && target === null && thread === null;
      const shouldFocus =
        (focusIfSelected && samePage) || target !== null || thread !== null;
      return $.evolve({
        selectedKey: pageKey,
        target,
        thread,
        focusSeq: shouldFocus ? $.model.focusSeq + 1 : $.model.focusSeq,
        railOverlayOpen: false,
        popoverKey: null,
        popoverSection: null,
        railOrder: rail.order,
        railSeq: rail.seq,
      });
    },
    StepPage: ($, { delta }) => {
      const rail = railOf($.reads.pages, $.props, $.model);
      const { visible, selected } = rail;
      if (visible.length === 0) return $.model;
      const idx = selected
        ? visible.findIndex((page) => page.page_key === selected.page_key)
        : -1;
      const nextIdx =
        idx < 0
          ? delta >= 0
            ? 0
            : visible.length - 1
          : (idx + delta + visible.length) % visible.length;
      const next = visible[nextIdx];
      if (!next) return $.model;
      return $.evolve({
        selectedKey: next.page_key,
        target: null,
        thread: null,
        railOverlayOpen: false,
        popoverKey: null,
        popoverSection: null,
        railOrder: rail.order,
        railSeq: rail.seq,
      }).run(FocusRowCmd.make({ pageKey: next.page_key }));
    },
    SetGroup: ($, { group }) => {
      const step = $.evolve({
        railGroup: group,
        popoverKey: null,
        popoverSection: null,
      });
      const write = keepValue($.props, "railGroup", group);
      return write ? step.run(write) : step;
    },
    SetSearch: ($, { query }) =>
      $.evolve({ search: query, popoverKey: null, popoverSection: null }),
    ToggleRailHidden: ($) => {
      const railHidden = !$.model.railHidden;
      const step = $.evolve({
        railHidden,
        railOverlayOpen: false,
        popoverKey: null,
        popoverSection: null,
      });
      const write = keepValue($.props, "railHidden", railHidden);
      return write ? step.run(write) : step;
    },
    ToggleRailOverlay: ($, { open }) =>
      $.evolve({
        railOverlayOpen: open === null ? !$.model.railOverlayOpen : open,
        popoverKey: null,
        popoverSection: null,
      }),
    ToggleSection: ($, { section }) => {
      if (section === "quiet") {
        const quietOpen = !$.model.quietOpen;
        const step = $.evolve({ quietOpen, popoverKey: null, popoverSection: null });
        const write = keepValue($.props, "quietOpen", quietOpen);
        return write ? step.run(write) : step;
      }
      if (section === "parked") {
        const parkedOpen = !$.model.parkedOpen;
        const step = $.evolve({ parkedOpen, popoverKey: null, popoverSection: null });
        const write = keepValue($.props, "parkedOpen", parkedOpen);
        return write ? step.run(write) : step;
      }
      const strandedOpen = !$.model.strandedOpen;
      const step = $.evolve({ strandedOpen, popoverKey: null, popoverSection: null });
      const write = keepValue($.props, "strandedOpen", strandedOpen);
      return write ? step.run(write) : step;
    },
    PopoverToggled: ($, { pageKey, open }) => {
      if (!open) {
        return $.model.popoverKey === pageKey
          ? $.evolve({ popoverKey: null, popoverSection: null })
          : $.model;
      }
      const { sections } = railOf($.reads.pages, $.props, $.model);
      const sectionId = openSectionOf(sections, pageKey);
      return $.evolve({
        popoverKey: sectionId !== null ? pageKey : null,
        popoverSection: sectionId,
      });
    },
    TogglePark: ($, { pageKey }) => {
      const pages = $.reads.pages;
      const page = pages.find((entry) => entry.page_key === pageKey);
      if (!page) return $.model;
      const { parked: nextParked, nowParked } = toggleParked(
        pages,
        readParked($.props.state),
        page,
      );
      const rail = railOf(pages, $.props, $.model, nextParked);
      return $.evolve({
        popoverKey: null,
        popoverSection: null,
        railOrder: rail.order,
        railSeq: rail.seq,
      }).run(
        RecordAction.make({
          verb: "park",
          detail: { parked: nextParked },
          says: nowParked ? `Parked ${page.title}` : `Unparked ${page.title}`,
        }).pipe(Command.asNoop),
      );
    },
    FocusPage: ($) => {
      const { selected } = railOf($.reads.pages, $.props, $.model);
      if (!selected) return $.model;
      return $.evolve({
        selectedKey: selected.page_key,
        target: null,
        thread: null,
        focusSeq: $.model.focusSeq + 1,
        railOverlayOpen: false,
        popoverKey: null,
        popoverSection: null,
      });
    },
    FocusHub: ($) =>
      $.evolve({ focusSurface: "hub", target: null, thread: null }).run(
        FocusHostCmd.make({ cause: "press" }),
      ),
    FocusSearch: ($) => $.evolve({}).run(FocusSearchCmd.make({ openIfHidden: true })),
    OpenOverlayForSearch: ($) =>
      $.evolve({ railOverlayOpen: true }).run(
        FocusSearchCmd.make({ openIfHidden: false }),
      ),
    FocusChanged: ($, { surface }) => {
      if (surface === $.model.focusSurface) return $.model;
      // Focus on the framed page is outside the sidebar, which also lets go of a hold
      // whose focused row was removed without a `focusout`.
      if (surface === "page" && $.model.focusInRail) {
        const { pages } = $.reads;
        return $.evolve({
          focusSurface: surface,
          focusInRail: false,
          ...railPresence(pages, $.props, $.model, $.model.pointerInRail),
        });
      }
      return $.evolve({ focusSurface: surface });
    },
    PointerInRail: ($, { inside }) =>
      $.evolve({
        pointerInRail: inside,
        ...railPresence($.reads.pages, $.props, $.model, inside || $.model.focusInRail),
      }),
    FocusInRail: ($, { inside }) =>
      $.evolve({
        focusInRail: inside,
        ...railPresence(
          $.reads.pages,
          $.props,
          $.model,
          inside || $.model.pointerInRail,
        ),
      }),
    ReturnedFromPage: ($) =>
      $.evolve({ focusSurface: "hub", target: null, thread: null }).run(
        FocusHostCmd.make({ cause: "return" }),
      ),
    // The drawer stays open behind the dialog, so closing it returns the user to New.
    OpenComposer: ($) =>
      $.evolve({
        composerOpen: true,
        launchSent: false,
        popoverKey: null,
        popoverSection: null,
      }),
    // Closing keeps what the dialog holds, which is the draft's.
    CloseComposer: ($) => $.evolve({ composerOpen: false, launchSent: false }),
    PromptEdited: ($, { value }) =>
      $.props.id
        ? $.evolve({ launchSent: false }).run(
            SaveLaunchPrompt.make({ widget: $.props.id, text: value }),
          )
        : $.model,
    SendLaunch: ($) =>
      $.props.id ? $.run(SendLaunch.make({ widget: $.props.id })) : $.model,
    LaunchAnswered: ($, { sent }) => $.evolve({ launchSent: sent }),
    PromptWanted: ($) => $.run(FocusPromptCmd.make({})),
    DismissOverlayOrSearch: ($) => {
      if ($.model.search) return $.evolve({ search: "" });
      if ($.model.railOverlayOpen) {
        return $.evolve({ railOverlayOpen: false }).run(
          FocusHostCmd.make({ cause: "press" }),
        );
      }
      return $.model;
    },
  },
  view: (h, model) => {
    const exhibit = Boolean(h.props.exhibit);
    const pages = h.reads.pages;
    const parked = readParked(h.props.state);
    const { sections, visible, selected, ranks } = railOf(
      pages,
      h.props,
      model,
      parked,
    );
    const activePopoverKey =
      model.popoverKey !== null &&
      model.popoverSection !== null &&
      openSectionOf(sections, model.popoverKey) === model.popoverSection
        ? model.popoverKey
        : null;
    const popoverOpen = activePopoverKey !== null;

    const fleetKeys: DrawnKeys<FleetMessage> = {
      title: "In Fleet",
      rows: [
        {
          id: "fleet.next",
          title: "Next page",
          keys: ["j", "ArrowDown"],
          repeat: true,
          travels: true,
          when: visible.length > 0 && !popoverOpen,
          message: FleetMessage.StepPage({ delta: 1 }),
        },
        {
          id: "fleet.previous",
          title: "Previous page",
          keys: ["k", "ArrowUp"],
          repeat: true,
          travels: true,
          when: visible.length > 0 && !popoverOpen,
          message: FleetMessage.StepPage({ delta: -1 }),
        },
        {
          id: "fleet.sidebar",
          title: model.railHidden ? "Show sidebar" : "Hide sidebar",
          keys: ["f"],
          when: true,
          message: FleetMessage.ToggleRailHidden(),
        },
        {
          id: "fleet.filter",
          title: "Filter pages",
          keys: ["/"],
          when: true,
          message: FleetMessage.FocusSearch(),
        },
        {
          id: "fleet.focus-page",
          title: "Focus framed page",
          keys: ["Enter"],
          itself: true,
          when: selected !== null && model.focusSurface === "hub" && !popoverOpen,
          message: FleetMessage.FocusPage(),
        },
        {
          id: "fleet.dismiss",
          title: "Clear filter or close sidebar overlay",
          keys: ["Escape"],
          when: !popoverOpen && (model.railOverlayOpen || model.search.length > 0),
          message: FleetMessage.DismissOverlayOrSearch(),
        },
      ],
    };

    const iconNodes = exhibit
      ? []
      : (h.props.children ?? []).filter(
          (child) => typeof child !== "string" && child.tag === "lf-leaf-icon",
        );
    const hasSeat = iconNodes.length > 0;

    return withKeys(h, fleetKeys, (keys) =>
      drawRoot(h, (root) =>
        root
          .attr("data-lf-focus-surface", model.focusSurface)
          .attr("data-lf-has-seat", hasSeat ? "1" : undefined)
          .attr("data-lf-rail-hidden", model.railHidden ? "1" : "0")
          .attr("data-lf-rail-overlay", model.railOverlayOpen ? "1" : "0")
          .children(
            keys
              .scope(h.div)
              .ref(HostRef)
              .class("lf-fleet-shell")
              .attr("data-lf-gen", "1")
              .attr("tabindex", "-1")
              .children(
                hasSeat
                  ? h.div
                      .class("lf-fleet-seat")
                      .attr("data-lf-authored", "")
                      .children(drawSource(h, iconNodes))
                  : null,
                h.div
                  .class("lf-fleet-backdrop")
                  .attr("aria-hidden", "true")
                  .on("click", FleetMessage.ToggleRailOverlay({ open: false })),
                h.aside
                  .class("lf-fleet-rail")
                  .attr("aria-label", "Fleet pages")
                  .on("pointerenter", ({ pointerType }) =>
                    pointerType === "touch"
                      ? undefined
                      : FleetMessage.PointerInRail({ inside: true }),
                  )
                  .on("pointerleave", ({ pointerType }) =>
                    pointerType === "touch"
                      ? undefined
                      : FleetMessage.PointerInRail({ inside: false }),
                  )
                  .on("focusin", ({ within }) =>
                    within ? undefined : FleetMessage.FocusInRail({ inside: true }),
                  )
                  .on("focusout", ({ within }) =>
                    within ? undefined : FleetMessage.FocusInRail({ inside: false }),
                  )
                  .children(
                    h.div.class("lf-fleet-rail-head").children(
                      actionPress(
                        h,
                        "symbol",
                        "lf-fleet-rail-close",
                        "Close sidebar",
                        { action: "close", key: "rail-close", disabled: exhibit },
                        (press) =>
                          press
                            .attr("disabled", exhibit ? "" : undefined)
                            .on(
                              "click",
                              FleetMessage.ToggleRailOverlay({ open: false }),
                            ),
                      ),
                      actionPress(
                        h,
                        "symbol",
                        "lf-fleet-rail-toggle",
                        "Hide sidebar",
                        {
                          action: "sidebar",
                          key: "rail-hide",
                          disabled: exhibit,
                        },
                        (press) =>
                          keys
                            .control(press, "fleet.sidebar")
                            .attr("disabled", exhibit ? "" : undefined)
                            .on("click", FleetMessage.ToggleRailHidden()),
                      ),
                      hasSeat ? null : h.span.class("lf-fleet-brand").children("Fleet"),
                      h.span.class("lf-fleet-total").children(String(pages.length)),
                      radioGroup(h, {
                        className: "lf-fleet-group",
                        label: "Group pages",
                        items: GROUP_ITEMS,
                        optionClass: "lf-fleet-group-btn",
                        value: (item) => item.id,
                        checked: (item) => item.id === model.railGroup,
                        disabled: exhibit,
                        onPick: (item) => FleetMessage.SetGroup({ group: item.id }),
                        render: (button, item) => button.children(item.label),
                      }),
                    ),
                    // The filter and the New session button share the row under the
                    // head, which the seat and the grouping fill.
                    h.div.class("lf-fleet-tools").children(
                      withKeys(
                        h,
                        {
                          title: "In Fleet filter",
                          rows: [
                            {
                              id: "fleet.filter.escape",
                              title: model.search
                                ? "Clear filter"
                                : model.railOverlayOpen
                                  ? "Close sidebar overlay"
                                  : "Leave filter",
                              keys: ["Escape"],
                              when: true,
                              message: model.search
                                ? FleetMessage.SetSearch({ query: "" })
                                : model.railOverlayOpen
                                  ? FleetMessage.DismissOverlayOrSearch()
                                  : FleetMessage.FocusHub(),
                            },
                          ],
                        },
                        (filterKeys) =>
                          filterKeys
                            .scope(h.div)
                            .class("lf-fleet-search-wrap")
                            .children(
                              searchFieldView(h, SEARCH_MARKS, {
                                value: model.search,
                                input: (input) =>
                                  keys
                                    .control(input, "fleet.filter")
                                    .ref(SearchRef)
                                    .onMount(SearchFieldMount())
                                    .value(model.search)
                                    .attr("disabled", exhibit ? "" : undefined)
                                    .on("input", ({ value }) =>
                                      FleetMessage.SetSearch({ query: value }),
                                    ),
                                onClear: FleetMessage.SetSearch({ query: "" }),
                              }),
                            ),
                      ),
                      h.button
                        .attrs(pressAttributes("word", "lf-fleet-new"))
                        .attr("aria-haspopup", "dialog")
                        .attr("aria-label", "New session")
                        .attr("disabled", exhibit ? "" : undefined)
                        .on("click", FleetMessage.OpenComposer())
                        .children(iconSvg(h, "add", "lf-action-icon"), "New"),
                    ),
                    h.div
                      .class("lf-fleet-list")
                      .pipe(asReadingRegion({ name: "fleet-pages" }))
                      .children(
                        sections.length === 0
                          ? h.div
                              .class("lf-fleet-list-empty")
                              .attr("data-lf-voice", "leaf")
                              .children(
                                pages.length === 0
                                  ? "No other live pages"
                                  : "No matching pages",
                              )
                          : sections.map((section) =>
                              h.div
                                .key(section.id)
                                .class("lf-fleet-band")
                                .children(
                                  section.toggleId !== null
                                    ? h.button
                                        .attrs(
                                          pressAttributes(
                                            "fold",
                                            "lf-fleet-band-toggle",
                                          ),
                                        )
                                        .attr(
                                          "aria-expanded",
                                          section.open ? "true" : "false",
                                        )
                                        .attr("disabled", exhibit ? "" : undefined)
                                        .on(
                                          "click",
                                          FleetMessage.ToggleSection({
                                            section: section.toggleId,
                                          }),
                                        )
                                        .children(
                                          h.span
                                            .class("lf-fleet-band-caret")
                                            .attr("aria-hidden", "true")
                                            .children(section.open ? "▾" : "▸"),
                                          h.span
                                            .class("lf-fleet-band-label")
                                            .children(section.label),
                                          h.span
                                            .class("lf-fleet-band-count")
                                            .children(String(section.count)),
                                        )
                                    : h.div
                                        .class("lf-fleet-band-head")
                                        .children(
                                          h.span
                                            .class("lf-fleet-band-label")
                                            .children(section.label),
                                          h.span
                                            .class("lf-fleet-band-count")
                                            .children(String(section.count)),
                                        ),
                                  section.open
                                    ? h.div.class("lf-fleet-band-rows").children(
                                        section.pages.map((page) =>
                                          renderRow(h, page, {
                                            active:
                                              selected !== null &&
                                              page.page_key === selected.page_key,
                                            focusSurface: model.focusSurface,
                                            group: model.railGroup,
                                            popoverOpen:
                                              activePopoverKey === page.page_key,
                                            parked: isParked(page, parked),
                                            showInlineUnpark: section.showInlineUnpark,
                                            exhibit,
                                            reason:
                                              section.id === "needs_attention"
                                                ? agentReason(
                                                    page.page_key,
                                                    ranks,
                                                    model.held?.waiting[
                                                      page.page_key
                                                    ] ?? page.waiting,
                                                  )
                                                : null,
                                          }),
                                        ),
                                      )
                                    : null,
                                ),
                            ),
                      ),
                  ),
                exhibit || !h.props.id ? null : renderComposer(h, model, h.props.id),
                h.div.class("lf-fleet-stage-col").children(
                  h.div.class("lf-fleet-ribbon").children(
                    actionPress(
                      h,
                      "symbol",
                      "lf-fleet-show-rail",
                      "Show sidebar",
                      {
                        action: "sidebar",
                        key: "rail-show",
                        disabled: exhibit,
                      },
                      (press) =>
                        keys
                          .control(press, "fleet.sidebar")
                          .attr("disabled", exhibit ? "" : undefined)
                          .on("click", FleetMessage.ToggleRailHidden()),
                    ),
                    h.button
                      .attrs(pressAttributes("word", "lf-fleet-ribbon-trigger"))
                      .attr("aria-expanded", model.railOverlayOpen ? "true" : "false")
                      .attr("disabled", exhibit ? "" : undefined)
                      .on("click", FleetMessage.ToggleRailOverlay({ open: null }))
                      .children(
                        h.span
                          .class("lf-fleet-ribbon-name")
                          .children(
                            selected ? selected.title : `Fleet (${pages.length})`,
                          ),
                        h.span.attr("aria-hidden", "true").children(" ▾"),
                      ),
                    visible.length > 1
                      ? h.div.class("lf-fleet-nav-pair").children(
                          actionPress(
                            h,
                            "symbol",
                            "lf-fleet-step-btn",
                            "Previous page",
                            {
                              action: "previous",
                              key: "step-prev",
                              disabled: exhibit,
                            },
                            (press) =>
                              press
                                .attr("disabled", exhibit ? "" : undefined)
                                .on("click", FleetMessage.StepPage({ delta: -1 })),
                          ),
                          actionPress(
                            h,
                            "symbol",
                            "lf-fleet-step-btn",
                            "Next page",
                            { action: "next", key: "step-next", disabled: exhibit },
                            (press) =>
                              press
                                .attr("disabled", exhibit ? "" : undefined)
                                .on("click", FleetMessage.StepPage({ delta: 1 })),
                          ),
                        )
                      : null,
                  ),
                  h.div.class("lf-fleet-stage-wrap").children(
                    exhibit
                      ? null
                      : h.div.class("lf-fleet-stage").onMount(
                          StageMount({
                            pageKey: selected ? selected.page_key : null,
                            title: selected ? selected.title : "",
                            url: selected ? selected.url : "",
                            target: model.target,
                            thread: model.thread,
                            isGone: selected
                              ? selected.activity.presence === "gone"
                              : false,
                            focusSeq: model.focusSeq,
                          }),
                        ),
                    selected === null
                      ? h.div
                          .class("lf-fleet-stage-empty")
                          .children(
                            h.p
                              .class("lf-fleet-stage-empty-title")
                              .children("No other live pages"),
                            h.p
                              .class("lf-fleet-stage-empty-body")
                              .attr("data-lf-voice", "leaf")
                              .children(
                                "Start a Leaf page server on this machine and it will appear here.",
                              ),
                          )
                      : null,
                  ),
                ),
              ),
          ),
      ),
    );
  },
});

export default defineWidget(
  "lf-fleet",
  Fleet.pipe(Component.provide(SendLaunch.layer)),
  {
    kept: [...KEPT_KEYS],
  },
);
