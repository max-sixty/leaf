/* What the user does in the floating panel's views (panel-view.js and the lists it
   draws): each press or edit is a message of the view's, which does what presses.js says;
   and what happened outside the view that lands the user in it. */
import { Context, Effect, Layer, PubSub, Schema, UiSchema } from "/vendor/effect-ui.js";
import { getService } from "../base/document-context.js";
import { PANEL_TABS } from "./panel-routes.js";

export const TabId = Schema.Literals(PANEL_TABS);
/** A press or an edit in one of the panel's views, by the control that made it. */
export const PANEL_EVENTS = {
  PressedBack: {},
  PressedClose: {},
  PressedShowOnPage: {},
  // Enter on the open thread.
  EnteredReply: {},
  PressedStepThread: { delta: Schema.Literals([-1, 1]) },
  // The open thread's notice of the news its cards hold back, by its press or key.
  PressedNews: { thread: Schema.String },
  // This opening of the open thread offers Next unread on the head line.
  OfferedUnread: {},
  ToggledExpand: {},
  UpdatedQuery: { value: Schema.String },
  PressedExit: {},
  PressedIcon: {},
  // One of the panel's keys that stand outside its view's own (keys.js).
  PressedKey: { command: Schema.String },
  PressedMinimize: {},
  // A tab pressed on the strip, turned to from a list the user goes on from, or entered
  // by an arrow from the list it follows.
  PressedTab: { tab: TabId },
  TurnedTab: { tab: TabId },
  EnteredTab: { tab: TabId },
  // Threads' search asked for by `/`, and its press, which also closes it.
  AskedFind: {},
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
  PressedAskAgent: { words: Schema.String },
  // A row naming a thread, Reply on one, or a draft; and a fold's band.
  PressedThread: { key: Schema.String },
  PressedReply: { key: Schema.String },
  PressedDraft: { context: Schema.String },
  ToggledGroup: { key: Schema.String },
  // A version to show; the live latest revision, from an older one, as Open latest does;
  // and one to compare with.
  PressedVersion: {
    revision: Schema.Number,
    current: Schema.Boolean,
    active: Schema.Boolean,
  },
  PressedLatest: {},
  PressedCompare: { revision: Schema.Number },
  // An error's press, and one error dismissed, or all of them (`id` null).
  PressedError: { id: Schema.Number },
  DismissedError: { id: Schema.NullOr(Schema.Number) },
  // The work lists' items: a line, whose press opens its card or folds it; and a card's
  // presses, Comment on the element `target`, Show, Undo, and a choice of its question's.
  ToggledItem: { key: Schema.String },
  PressedComment: { key: Schema.String, target: Schema.String },
  PressedQuestion: { key: Schema.String },
  PressedShow: { key: Schema.String },
  PressedUndo: { key: Schema.String },
  PressedChoice: { key: Schema.String, choiceKey: Schema.String },
  // The page's box: its words changed, a send, and its save key; the press at the
  // field's end, one on the peek's passing notice, and Open latest on the peek; and the
  // open thread's reply box: a send, which the panel lands, and ↑ to the user's message
  // `id`.
  PageEdited: { value: Schema.String },
  PageSent: { raw: Schema.String, lands: Schema.Boolean },
  PressedSave: {},
  PressedFieldEnd: {},
  PressedNotice: {},
  PressedReady: {},
  PressedWalkStop: { destination: Schema.String },
  ReplySent: { thread: Schema.String },
  ReplyEditLast: { thread: Schema.String, id: Schema.String },
} as const;
export const PanelEvents = UiSchema.TaggedEnum(PANEL_EVENTS);
export type PanelEvents = (typeof PanelEvents)["Type"];

/** What happened outside the panel's view that lands the user in it, as the panel's
 *  parts tell the view (`tellView`): the page's field asked for, by `g C` or by a send
 *  the server refused (`PageFieldAsked`); a thread put away to the list an entry of
 *  history names, as the user left it (`PutAway`); a work list's open card folded back to
 *  its line (`ItemFolded`); an own task's row opened in Tasks (`TaskShown`); the
 *  question a goal waits on, open in Questions (`QuestionShown`). */
export const PanelAct = UiSchema.TaggedEnum({
  PageFieldAsked: {},
  PutAway: {
    row: Schema.NullOr(Schema.String),
    from: Schema.NullOr(Schema.String),
    rowTop: Schema.NullOr(Schema.Number),
    scroll: Schema.NullOr(Schema.Number),
    coarse: Schema.Boolean,
  },
  ItemFolded: { key: Schema.String },
  QuestionShown: { key: Schema.String },
  TaskShown: { key: Schema.String, press: Schema.Boolean },
});
export type PanelAct = typeof PanelAct.Type;
/** What happened outside the panel's view, published to every view standing then,
 *  which hears it while it stands (panel-view.js, `HearOutside`). */
export class PanelActs extends Context.Service<PanelActs, PubSub.PubSub<PanelAct>>()(
  "leaf/FloatingPanel.acts",
) {}
/** The panel's view's channel for `service`, open for as long as the document's Layer
 *  stands. The application provides it once, to the view that hears it and the owners
 *  that tell it alike (application.js). */
export const viewChannel = <I, A>(service: Context.Key<I, PubSub.PubSub<A>>) =>
  Layer.effect(
    service,
    Effect.acquireRelease(PubSub.unbounded<A>(), (channel) => PubSub.shutdown(channel)),
  );
/** Tells the panel's view `act` (`PanelActs`). */
export const tellView = (act: PanelAct) => {
  PubSub.publishUnsafe(getService(PanelActs), act);
};
