/* What the floating panel's views say, each event a press or an edit the user made there
   (panel-view.js and the lists it draws), which the panel's acts answer (panel.js). */
import { Schema, UiSchema } from "/vendor/effect-ui.js";

export const TabId = Schema.Literals(["menu", "user", "agent", "threads"]);
export type TabId = typeof TabId.Type;
export const PanelEvents = UiSchema.TaggedEnum({
  PressedBack: {},
  PressedClose: {},
  PressedShowOnPage: {},
  PressedNextUnread: { thread: Schema.String },
  // The open thread's notice of the news its cards hold back, by its press or key.
  PressedNews: { thread: Schema.String },
  // This opening of the open thread offers Next unread on the head line.
  OfferedUnread: {},
  ToggledExpand: {},
  UpdatedQuery: { value: Schema.String },
  PressedExit: {},
  PressedLeaf: {},
  // One of the panel's keys that stand outside its view's own (keys.js).
  PressedKey: { command: Schema.String },
  PressedMinimize: {},
  PressedTab: { tab: TabId },
  // `/` in Menu or Threads: search the menu, or find a thread.
  PressedFind: {},
  TurnedTab: { tab: TabId, fromStrip: Schema.Boolean },
  SelectedArrangement: { value: Schema.String },
  ToggledFind: {},
  // A row that opens a list over the menu, Errors or a group's; and a row of the page's
  // controls, by a click or by the key that pressed it from the menu's search
  // (`binding`).
  PressedErrors: {},
  PressedGroup: { name: Schema.String },
  PressedControl: { key: Schema.String, binding: Schema.NullOr(Schema.String) },
  Copied: {},
  CopyRefused: {},
  PressedFindCommands: { query: Schema.String },
  // A row naming a thread, or a draft; and a fold's band.
  PressedThread: { key: Schema.String },
  PressedDraft: { context: Schema.String },
  ToggledGroup: { key: Schema.String },
  // A version to show; the live latest revision, from an older one, as Open latest does;
  // and one to compare with.
  PressedVersion: {
    version: Schema.NullOr(Schema.Number),
    current: Schema.Boolean,
    active: Schema.Boolean,
  },
  PressedLatest: {},
  PressedCompare: { version: Schema.NullOr(Schema.Number) },
  // An error's press, and one error dismissed, or all of them (`id` null).
  PressedError: { id: Schema.Number },
  DismissedError: { id: Schema.NullOr(Schema.Number) },
  // On's items: a line, whose press opens its card or folds it; and a card's presses,
  // Comment on the element `target`, Show, Undo, and a choice of its question's.
  ToggledItem: { key: Schema.String },
  PressedComment: { key: Schema.String, target: Schema.String },
  PressedShow: { key: Schema.String },
  PressedUndo: { key: Schema.String },
  PressedChoice: { key: Schema.String, choiceKey: Schema.String },
  // The page's box: its words changed, a send, and its save key; the press at the
  // field's end; and the open thread's reply box: a send, which the panel lands, and ↑
  // to the user's message `id`.
  PageEdited: { value: Schema.String },
  PageSent: { raw: Schema.String },
  PressedSave: {},
  PressedFieldEnd: {},
  PressedWalkStop: { destination: Schema.String },
  ReplySent: { thread: Schema.String },
  ReplyEditLast: { id: Schema.String },
});
export type PanelEvents = (typeof PanelEvents)["Type"];
/** What each event does, by its tag. */
export type Acts = {
  readonly [K in PanelEvents["_tag"]]: (
    event: Extract<PanelEvents, { readonly _tag: K }>,
  ) => unknown;
};
/** Runs what `event` does. */
export const hear = (acts: Acts, event: PanelEvents) =>
  (acts[event._tag] as (event: PanelEvents) => unknown)(event);
