/* Compiled from presses.ts by build/typescript.mjs; edit that file. */ /* What each press or edit in the floating panel's views does: the Command its message
   runs (panel-view.js, `update`). A press that acts on what the page's modules hold
   calls them here; one that acts on what the panel's parts were made with is a Command
   service, which the panel provides from those parts (panel.js, `commands`). */
import { Atom, Command, Component, Effect, Schema } from "/vendor/effect-ui.js";
import { getService } from "../base/document-context.js";
import { pageControls } from "../base/page-controls.js";
import { readAtom } from "../base/state-atom.js";
import { pressComparison, showLatest, showVersion } from "../features/version.js";
import { PAGE_DRAFT, saveDraft } from "../records/drafts.js";
import { choicesOf, pressAnswer } from "../records/questions/offered.js";
import { openWalkedRewrite } from "../records/thread/message-edit.js";
import { messageWithId } from "../records/thread/selectors.js";
import { walkPosition } from "../records/walk-position.js";
import { readWork } from "../records/work/place.js";
import { Errors, errorsAtom } from "../transport/errors.js";
import { fitView } from "./box-motion.js";
import { fieldWalk, pressReading } from "./field.js";
import { drawnPanelLeaf } from "./leaf-icon.js";
import { chooseGrouping, layOutAgentList } from "./question-groups.js";
import { openCommandReference } from "./page-keys/command-reference.js";
import { placeBefore } from "./page-place.js";
import { TabId } from "./panel-events.js";
import {
  closePanel,
  closeThreadSearch,
  fieldExit,
  goBack,
  openPanel,
  putAwayThen,
} from "./panel-nav.js";
import { panelNodes, threadView } from "./panel-nodes.js";
import { FOLD, GROUPS } from "./panel-routes.js";
import {
  clearFieldExpanded,
  dropErrors,
  offerUnread,
  openThreadsSearch,
  panelNow,
  panelShows,
  setOpenItem,
  setQuery,
  toggleExpand,
  toggleOpenItem,
} from "./panel-state.js";

// A Command's body that does `act` and tells the view nothing.
const runs =
     (act                      ) =>
  (args   ) =>
    Effect.sync(() => {
      act(args);
      return Component.noop;
    });

// ---------- the panel's own presses ----------
export const GoBack = Command.make(
  "FloatingPanel.back",
  {},
  runs(() => goBack()),
);
export const ClosePanel = Command.make("FloatingPanel.close", {}, runs(closePanel));
// Expand widens a thread's view, or More room the page's box.
export const ToggleExpand = Command.make(
  "FloatingPanel.expand",
  {},
  runs(() => {
    if (panelShows("thread")) fitView();
    toggleExpand();
  }),
);
// The words of the menu's or Threads' search.
export const SetQuery = Command.make(
  "FloatingPanel.query",
  { args: { value: Schema.String } },
  runs(({ value }) => setQuery(value)),
);
// The ✕ between the field and the Leaf icon (panel-nav.js, `fieldExit`).
export const PressExit = Command.make(
  "FloatingPanel.exit",
  {},
  runs(() => fieldExit(readAtom)?.press()),
);
// The corner mark folds the panel as the fold command's row does, so its press is
// announced and logged as the key's.
export const Fold = Command.make(
  "FloatingPanel.minimize",
  {},
  runs(() =>
    pageControls()
      .find((entry) => entry.key === `command:${FOLD}`)
      ?.press?.(null),
  ),
);
// `/` in Threads finds a thread; Menu's search stands already (panel-view.js, `Found`).
export const FindThreads = Command.make(
  "FloatingPanel.findThreads",
  {},
  runs(() => {
    if (panelShows("threads")) openThreadsSearch();
  }),
);
// Threads' search press opens its search, or closes the one standing.
export const ToggleFind = Command.make(
  "FloatingPanel.toggleFind",
  {},
  runs(() => (panelNow().searching ? closeThreadSearch() : openThreadsSearch())),
);
/** A turn to one of the tabbed view's tabs, which settles Threads' list as it goes
 *  (threads.js, `settle`). An arrow from the list enters the list turned to, as a key
 *  opening it does (`enters`, panel-view.js, `entered`); a press, or an arrow on the
 *  strip, stays on the strip, where the view focuses the tab itself. */
export class TurnTab extends Command.Service         ()("FloatingPanel.turnTab", {
  args: { tab: TabId, enters: Schema.Boolean },
}) {}
/** The Leaf icon's press (leaf-press.js). */
export class PressLeaf extends Command.Service           ()("FloatingPanel.leaf") {}
/** One of the panel's keys that stand outside its view's own (keys.js). */
export class PressPanelKey extends Command.Service               ()(
  "FloatingPanel.key",
  { args: { command: Schema.String } },
) {}

// ---------- the menu and the lists it leads to ----------
// A press of a row puts the panel away and then acts, but where the row leads to a
// list, which opens over the menu.
export const OpenErrors = Command.make(
  "FloatingPanel.errors",
  {},
  runs(() => {
    openPanel({ view: "errors", errors: readAtom(errorsAtom) });
    getService(Errors).seeErrors();
  }),
);
export const OpenGroup = Command.make(
  "FloatingPanel.group",
  { args: { name: Schema.String } },
  runs(({ name }) => {
    const group = GROUPS.find((candidate) => candidate.name === name);
    if (group) openPanel({ view: "group", group });
  }),
);
export const PressControl = Command.make(
  "FloatingPanel.control",
  { args: { key: Schema.String, binding: Schema.NullOr(Schema.String) } },
  runs(({ key, binding }) => {
    if (key === "versions") return openPanel({ view: "versions" });
    const entry = pageControls().find((candidate) => candidate.key === key);
    if (entry) putAwayThen(() => entry.press?.(placeBefore(), binding));
  }),
);
// A copy row copied, which puts the panel away; or the clipboard refused it, after which
// About this page offers the words to copy by hand.
export const CopyDone = Command.make(
  "FloatingPanel.copied",
  {},
  runs(() => putAwayThen(() => {})),
);
export const RefuseCopy = Command.make(
  "FloatingPanel.copyRefused",
  {},
  runs(() => {
    putAwayThen(() => {
      const inspection = pageControls().find((entry) => entry.key === "inspection");
      if (!inspection?.press) throw new Error("Copy recovery requires page inspection");
      inspection.press(null);
    });
  }),
);
export const FindCommands = Command.make(
  "FloatingPanel.findCommands",
  { args: { query: Schema.String } },
  runs(({ query }) =>
    putAwayThen(() =>
      openCommandReference({
        held: placeBefore(),
        returnTo: drawnPanelLeaf() ?? panelNodes()?.host ?? null,
        query,
      }),
    ),
  ),
);
export class AskAgent extends Command.Service          ()("FloatingPanel.askAgent", {
  args: { words: Schema.String },
}) {}
// A version's row and its digit show it pinned; `l` opens the live latest revision
// from an older one, as Open latest does; Compare and `v` compare with it.
export const ShowVersion = Command.make(
  "FloatingPanel.version",
  {
    args: {
      revision: Schema.Number,
      current: Schema.Boolean,
      active: Schema.Boolean,
    },
  },
  runs((version) => putAwayThen(() => showVersion(version))),
);
export const ShowLatest = Command.make(
  "FloatingPanel.latest",
  {},
  runs(() => putAwayThen(showLatest)),
);
export const CompareVersion = Command.make(
  "FloatingPanel.compare",
  { args: { revision: Schema.Number } },
  runs(({ revision }) => putAwayThen(() => pressComparison(revision))),
);
export const PressError = Command.make(
  "FloatingPanel.error",
  { args: { id: Schema.Number } },
  runs(({ id }) => {
    const press = readAtom(errorsAtom).find((error) => error.id === id)?.press;
    if (press) putAwayThen(() => pressReading(press).run());
  }),
);
// A dismissed error the list stands without from then on; all of them where `id` is
// null.
export const DismissError = Command.make(
  "FloatingPanel.dismissError",
  { args: { id: Schema.NullOr(Schema.Number) } },
  runs(({ id }) => {
    dropErrors(id);
    if (id === null) getService(Errors).dismissErrors();
    else getService(Errors).dismissError(id);
  }),
);

// ---------- threads ----------
/** A row naming a thread, in Threads, Questions or the menu's search (thread.js,
 *  `openRow`). */
export class OpenThreadRow extends Command.Service               ()(
  "FloatingPanel.thread",
  { args: { key: Schema.String, reply: Schema.Boolean } },
) {}
/** Next unread on the open thread's head line. */
export class NextUnread extends Command.Service            ()(
  "FloatingPanel.nextUnread",
  { args: { thread: Schema.String } },
) {}
/** The open thread's notice of the news its cards hold back (thread.js, `showNews`). */
export class ShowNews extends Command.Service          ()("FloatingPanel.news", {
  args: { thread: Schema.String },
}) {}
/** The open thread's Show on page, or Show in message (thread.ts, `showOpenOnPage`). */
export class ShowThreadOnPage extends Command.Service                  ()(
  "FloatingPanel.showOnPage",
) {}
/** Previous or Next on the open thread's head line (thread.ts, `stepThread`). */
export class StepThread extends Command.Service            ()(
  "FloatingPanel.stepThread",
  { args: { delta: Schema.Literals([-1, 1]) } },
) {}
/** The open thread's reply sent, whose turn the view lands at (thread.js,
 *  `replySent`). */
export class LandOnReply extends Command.Service             ()(
  "FloatingPanel.replySent",
  { args: { thread: Schema.String } },
) {}
/** A draft's row in Threads, which writes on in it (threads.js). */
export class ResumeDraft extends Command.Service             ()(
  "FloatingPanel.resumeDraft",
  { args: { context: Schema.String } },
) {}
// The opening of the open thread offers Next unread (records/thread/card.js,
// `OfferedUnread`).
export const OfferUnread = Command.make(
  "FloatingPanel.offerUnread",
  {},
  runs(offerUnread),
);
// ↑ in the reply rewrites the user's last message in the view.
export const EditLastReply = Command.make(
  "FloatingPanel.editLast",
  { args: { id: Schema.String } },
  runs(({ id }) =>
    openWalkedRewrite(threadView()?.querySelector(messageWithId(id)) ?? null),
  ),
);

// ---------- On ----------
// A press on a line opens its card, or folds it; the view keeps its height where the
// list allows (work-lists.js, `fitter`).
export const ToggleItem = Command.make(
  "FloatingPanel.item",
  { args: { key: Schema.String } },
  runs(({ key }) => toggleOpenItem(key)),
);
// The list's arrangement: Questions' grouping, or Tasks' layout, which draws the list
// afresh from its top (panel.js, `viewKey`). A Summary has no card to stand open.
export const Arrange = Command.make(
  "FloatingPanel.arrange",
  { args: { value: Schema.String } },
  runs(({ value }) => {
    Atom.batch(() => {
      if (panelNow().workListTab === "user") chooseGrouping(value);
      else layOutAgentList(value);
      if (value === "summary") setOpenItem(null);
    });
  }),
);
// A choice of a card's question answers it, as the widget's own control would.
export const Choose = Command.make(
  "FloatingPanel.choose",
  { args: { key: Schema.String, choiceKey: Schema.String } },
  runs(({ key, choiceKey }) => {
    const record = readWork(readAtom).byId.get(key);
    const choice =
      record && choicesOf(readAtom, record)?.find(({ key: at }) => at === choiceKey);
    if (choice) pressAnswer(choice.to);
  }),
);
/** A fold's band (work-lists.js, `toggleGroup`). */
export class ToggleGroup extends Command.Service             ()(
  "FloatingPanel.foldGroup",
  {
    args: { key: Schema.String },
  },
) {}
/** A card's Comment, on the element `target` (work-lists.js, `comment`). */
export class CommentOnItem extends Command.Service               ()(
  "FloatingPanel.comment",
  { args: { key: Schema.String, target: Schema.String } },
) {}
/** A card's Show (work-lists.js, `show`). */
export class ShowItem extends Command.Service          ()("FloatingPanel.show", {
  args: { key: Schema.String },
}) {}
/** A card's Undo of its answer (work-lists.js, `undo`). */
export class UndoAnswer extends Command.Service            ()("FloatingPanel.undo", {
  args: { key: Schema.String },
}) {}

// ---------- the field ----------
// The page's words, saved as they change; an empty field folds the room a long draft
// took back.
export const SavePageWords = Command.make(
  "FloatingPanel.pageWords",
  { args: { value: Schema.String } },
  runs(({ value }) => {
    saveDraft(PAGE_DRAFT, value);
    if (!value) clearFieldExpanded();
  }),
);
// A pip at the field's end jumps to its stop; the list may have moved since the frame
// that drew the pip.
export const JumpToStop = Command.make(
  "FloatingPanel.stop",
  { args: { destination: Schema.String } },
  runs(({ destination }) => {
    const walk = fieldWalk(readAtom, walkPosition);
    const index = walk?.destinations?.indexOf(destination) ?? -1;
    if (index >= 0) walk?.jump?.(index);
  }),
);
/** The page's box sent (field.js, `sendPage`). */
export class SendPage extends Command.Service          ()("FloatingPanel.send", {
  args: { raw: Schema.String, lands: Schema.Boolean },
}) {}
/** Mod+Shift+s on the page's box (field.js, `savePage`). */
export class SavePage extends Command.Service          ()("FloatingPanel.save") {}
/** Open latest on the line over the row (panel-view.js, `readyLine`), which leaves the
 *  view standing in the panel and the words in its field as they are. */
export const TakeLatest = Command.make(
  "FloatingPanel.takeLatest",
  {},
  runs(showLatest),
);
/** A press on the folded Leaf icon's peek, which opens what its notice names. */
export class OpenNotice extends Command.Service            ()(
  "FloatingPanel.openNotice",
) {}
/** The press at the field's end (field.js, `pressEnd`). */
export class PressFieldEnd extends Command.Service               ()(
  "FloatingPanel.fieldEnd",
) {}
