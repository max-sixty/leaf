/* What each press or edit in the floating panel's views does (panel-events.js): the act
   its message runs (panel-view.js, `update`), on the parts the panel was made with, which
   provides it (panel.js, `commands`), and on what the page's modules hold. */
import { Atom, AtomRegistry, Command, Effect } from "/vendor/effect-ui.js";
import { getService } from "../base/document-context.js";
import { pageControls } from "../base/page-controls.js";
import type { AtomRead } from "../base/state-atom.js";
import { pressComparison, showLatest, showVersion } from "../features/version.js";
import { PAGE_DRAFT, saveDraft } from "../records/drafts.js";
import { choicesOf, pressAnswer } from "../records/questions/offered.js";
import { openWalkedRewrite } from "../records/thread/message-edit.js";
import { messageWithId } from "../records/thread/selectors.js";
import { walkPosition } from "../records/walk-position.js";
import { readWork } from "../records/work/place.js";
import { Errors, errorsAtom } from "../transport/errors.js";
import { noticeReadingAtom } from "../transport/notifications.js";
import { fitView } from "./box-motion.js";
import { fieldWalk, pressReading, type createField } from "./field.js";
import { drawnPanelIcon } from "./icon.js";
import type { createIcon } from "./icon-press.js";
import type { createPanelKeys } from "./keys.js";
import { chooseGrouping, layOutAgentList } from "./question-groups.js";
import { openAbout } from "./page-about.js";
import { openCommandReference } from "./page-keys/command-reference.js";
import { placeBefore } from "./page-place.js";
import { PanelEvents } from "./panel-events.js";
import {
  closePanel,
  closeThreadSearch,
  fieldExit,
  goBack,
  openPanel,
  putAwayThen,
  turnPanelTab,
} from "./panel-nav.js";
import { panelNodes, threadView } from "./panel-nodes.js";
import { FOLD, GROUPS, type PanelTabId } from "./panel-routes.js";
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
import type { createPanelThread } from "./thread.js";
import type { createThreads } from "./threads.js";
import type { createWorkLists } from "./work-lists.js";

/** Does what a press or an edit in one of the panel's views asks. */
export class DoPress extends Command.Service<DoPress>()("FloatingPanel.press", {
  args: { press: PanelEvents },
}) {}

type Acts = {
  readonly [Tag in PanelEvents["_tag"]]: (
    press: Extract<PanelEvents, { readonly _tag: Tag }>,
  ) => unknown;
};

const actsOf = (
  {
    field,
    icon,
    keys,
    thread,
    threads,
    workLists,
  }: {
    field: ReturnType<typeof createField>;
    icon: ReturnType<typeof createIcon>;
    keys: ReturnType<typeof createPanelKeys>;
    thread: ReturnType<typeof createPanelThread>;
    threads: ReturnType<typeof createThreads>;
    workLists: ReturnType<typeof createWorkLists>;
  },
  get: AtomRead,
): Acts => {
  // A turn to one of the tabbed view's tabs settles Threads' list as it goes
  // (threads.js, `settle`). An arrow from the list enters the list turned to, as a key
  // opening it does (`enters`, panel-view.js, `entered`); a press, or an arrow on the
  // strip, stays on the strip, where the view focuses the tab itself.
  const turnTab = (tab: PanelTabId, enters: boolean) => {
    threads.settle(false);
    turnPanelTab(tab, { enters });
  };
  return {
    PressedBack: () => goBack(),
    PressedClose: closePanel,
    PressedShowOnPage: thread.showOpenOnPage,
    PressedStepThread: ({ delta }) => thread.stepThread(delta, get),
    PressedNextUnread: ({ thread: key }) => thread.nextUnread(key),
    PressedNews: ({ thread: id }) => thread.showNews(id),
    OfferedUnread: offerUnread,
    // Expand widens a thread's view, or More room the page's box.
    ToggledExpand: () => {
      if (panelShows("thread")) fitView();
      toggleExpand();
    },
    UpdatedQuery: ({ value }) => setQuery(value),
    PressedExit: () => fieldExit(get)?.press(),
    PressedIcon: icon.press,
    PressedKey: ({ command }) => keys.press(command),
    // The corner mark folds the panel as the fold command's row does, so its press is
    // announced and logged as the key's.
    PressedMinimize: () =>
      pageControls()
        .find((entry) => entry.key === `command:${FOLD}`)
        ?.press?.(null),
    PressedTab: ({ tab }) => turnTab(tab, false),
    TurnedTab: ({ tab }) => turnTab(tab, false),
    EnteredTab: ({ tab }) => turnTab(tab, true),
    // The list's arrangement: Questions' grouping, or Tasks' layout, which draws the
    // list afresh from its top (panel.js, `viewKey`). A Summary has no card to stand
    // open.
    SelectedArrangement: ({ value }) =>
      Atom.batch(() => {
        if (panelNow().workListTab === "user") chooseGrouping(value);
        else layOutAgentList(value);
        if (value === "summary") setOpenItem(null);
      }),
    // `/` in Threads finds a thread; Menu's search stands already.
    AskedFind: () => {
      if (panelShows("threads")) openThreadsSearch();
    },
    ToggledFind: () =>
      panelNow().searching ? closeThreadSearch() : openThreadsSearch(),

    // ---------- the menu and the lists it leads to ----------
    // A press of a row puts the panel away and then acts, but where the row leads to a
    // list, which opens over the menu.
    PressedErrors: () => {
      openPanel({ view: "errors", errors: get(errorsAtom) });
      getService(Errors).seeErrors();
    },
    PressedGroup: ({ name }) => {
      const group = GROUPS.find((candidate) => candidate.name === name);
      if (group) openPanel({ view: "group", group });
    },
    PressedControl: ({ key, binding }) => {
      if (key === "versions") return openPanel({ view: "versions" });
      const entry = pageControls().find((candidate) => candidate.key === key);
      if (entry) putAwayThen(() => entry.press?.(placeBefore(), binding));
    },
    // A copy row copied, which puts the panel away; or the clipboard refused it, after
    // which About this page offers the words to copy by hand.
    Copied: () => putAwayThen(() => {}),
    CopyRefused: () => putAwayThen(openAbout),
    PressedFindCommands: ({ query }) =>
      putAwayThen(() =>
        openCommandReference({
          held: placeBefore(),
          returnTo: drawnPanelIcon() ?? panelNodes()?.host ?? null,
          query,
        }),
      ),
    PressedAskAgent: ({ words }) => field.askAgent(words),
    // A version's row and its digit show it pinned; `l` opens the live latest revision
    // from an older one, as Open latest does; Compare and `v` compare with it.
    PressedVersion: (version) => putAwayThen(() => showVersion(version)),
    PressedLatest: () => putAwayThen(showLatest),
    PressedCompare: ({ revision }) => putAwayThen(() => pressComparison(revision)),
    PressedError: ({ id }) => {
      const press = get(errorsAtom).find((error) => error.id === id)?.press;
      if (press) putAwayThen(() => pressReading(press).run());
    },
    // A dismissed error the list stands without from then on; all of them where `id` is
    // null.
    DismissedError: ({ id }) => {
      dropErrors(id);
      if (id === null) getService(Errors).dismissErrors();
      else getService(Errors).dismissError(id);
    },

    // ---------- threads ----------
    PressedThread: ({ key }) => thread.openRow(key, false),
    PressedReply: ({ key }) => thread.openRow(key, true),
    PressedDraft: ({ context }) => threads.resume(context),
    ReplySent: thread.replySent,
    // ↑ in the reply rewrites the user's last message in the view.
    ReplyEditLast: ({ id }) =>
      openWalkedRewrite(threadView()?.querySelector(messageWithId(id)) ?? null),

    // ---------- the work lists ----------
    ToggledGroup: ({ key }) => workLists.toggleGroup(key),
    // A press on a line opens its card, or folds it; the view keeps its height where the
    // list allows (work-lists.js, `fitter`).
    ToggledItem: ({ key }) => toggleOpenItem(key),
    PressedComment: ({ key, target }) => workLists.comment(key, target),
    PressedShow: ({ key }) => workLists.show(key),
    PressedUndo: ({ key }) => workLists.undo(key),
    // A choice of a card's question answers it, as the widget's own control would.
    PressedChoice: ({ key, choiceKey }) => {
      const record = readWork(get).byId.get(key);
      const choice =
        record && choicesOf(get, record)?.find(({ key: at }) => at === choiceKey);
      if (choice) pressAnswer(choice.to);
    },

    // ---------- the field ----------
    // The page's words, saved as they change; an empty field folds the room a long draft
    // took back.
    PageEdited: ({ value }) => {
      saveDraft(PAGE_DRAFT, value);
      if (!value) clearFieldExpanded();
    },
    PageSent: ({ raw, lands }) => field.sendPage(raw, lands),
    PressedSave: field.savePage,
    PressedFieldEnd: field.pressEnd,
    // A press on the folded icon's peek opens what its notice names.
    PressedNotice: () => get(noticeReadingAtom).opens?.(),
    // Open latest on the line over the row (panel-view.js, `readyLine`), which leaves the
    // view standing in the panel and the words in its field as they are.
    PressedReady: showLatest,
    // A pip at the field's end jumps to its stop; the list may have moved since the frame
    // that drew the pip.
    PressedWalkStop: ({ destination }) => {
      const walk = fieldWalk(get, walkPosition);
      const index = walk?.destinations?.indexOf(destination) ?? -1;
      if (index >= 0) walk?.jump?.(index);
    },
  };
};

/** `DoPress` on the panel's parts, for its view and its icon. */
export const pressesOn = (parts: Parameters<typeof actsOf>[0]) =>
  DoPress.toLayer(
    Effect.map(AtomRegistry.AtomRegistry, (registry) => {
      const acts = actsOf(parts, (atom) => registry.get(atom));
      return ({ press }) =>
        Effect.sync(
          () => void (acts[press._tag] as (press: PanelEvents) => unknown)(press),
        );
    }),
  );
