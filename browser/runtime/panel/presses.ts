/* What each press or edit in the floating panel's views does (panel-events.js): the act
   its message runs (panel-view.js, `update`), on the parts the panel was made with, which
   provides it (panel.js, `commands`), and on what the page's modules hold. */
import { AtomRegistry, Command, Effect } from "/vendor/effect-ui.js";
import { pageControls } from "../base/page-controls.js";
import type { AtomRead } from "../base/state-atom.js";
import { Versions, type VersionsService } from "../features/version.js";
import { PAGE_DRAFT, saveDraft } from "../records/drafts.js";
import { PANEL_MESSAGES_SCOPE } from "../records/thread/landing.js";
import { openRewrite } from "../records/thread/message-edit.js";
import { walkPosition } from "../records/walk-position.js";
import { Errors, errorsAtom } from "../transport/errors.js";
import { noticeReadingAtom, peekPress } from "../transport/notifications.js";
import { PanelBox, type PanelBoxService } from "./box-motion.js";
import { fieldWalk, pressReading, type createField } from "./field.js";
import type { createIcon } from "./icon-press.js";
import type { createPanelKeys } from "./keys.js";
import { openAbout } from "./page-about.js";
import { openCommandReference } from "./page-keys/command-reference.js";
import { placeBefore } from "./page-place.js";
import { PanelEvents } from "./panel-events.js";
import { PanelNav, type PanelNavService } from "./panel-nav.js";
import { drawnPanelIcon, panelNodes } from "./panel-nodes.js";
import { FOLD, GROUPS, type PanelTabId } from "./panel-routes.js";
import { PanelStore, type PanelStoreService } from "./panel-state.js";
import type { createPanelThread } from "./thread.js";
import type { createThreads } from "./threads.js";
import type { createWorkLists } from "./work-lists.js";

/** Does what a press or an edit in one of the panel's views asks. */
export class DoPress extends Command.Service<DoPress>()("FloatingPanel.press", {
  args: { press: PanelEvents },
}) {}

type PanelParts = {
  field: Effect.Success<ReturnType<typeof createField>>;
  icon: Effect.Success<ReturnType<typeof createIcon>>;
  keys: Effect.Success<ReturnType<typeof createPanelKeys>>;
  thread: Effect.Success<typeof createPanelThread>;
  threads: Effect.Success<typeof createThreads>;
  workLists: Effect.Success<typeof createWorkLists>;
};

// What each press does; one left out is a type error.
const actsOf = (
  { field, icon, keys, thread, threads, workLists }: PanelParts,
  {
    panel,
    nav,
    box,
    errors,
    versions,
    get,
  }: {
    panel: PanelStoreService;
    nav: PanelNavService;
    box: PanelBoxService;
    errors: {
      seeErrors: () => void;
      dismissErrors: () => void;
      dismissError: (id: number) => void;
    };
    versions: Pick<VersionsService, "showVersion" | "showLatest" | "pressComparison">;
    get: AtomRead;
  },
) => {
  // A turn to one of the tabbed view's tabs settles Threads' list as it goes
  // (threads.js, `settle`). An arrow from the list enters the list turned to, as a key
  // opening it does (`enters`, panel-view.js, `entered`); a press, or an arrow on the
  // strip, stays on the strip, where the view focuses the tab itself.
  const turnTab = (tab: PanelTabId, enters: boolean) => {
    threads.settle(false);
    nav.turnPanelTab(tab, { enters });
  };
  return PanelEvents.match({
    PressedBack: () => nav.goBack(),
    PressedClose: nav.closePanel,
    PressedShowOnPage: thread.showOpenOnPage,
    EnteredReply: thread.enterReply,
    PressedStepThread: ({ delta }) => thread.stepThread(delta, get),
    PressedNews: ({ thread: id }) => thread.showNews(id),
    OfferedUnread: panel.offerUnread,
    // Expand widens a thread's view, or More room the page's box.
    ToggledExpand: () => {
      if (panel.shows("thread")) box.fitView();
      panel.toggleExpand();
    },
    UpdatedQuery: ({ value }) => panel.setQuery(value),
    PressedExit: () => nav.fieldExit(get)?.press(),
    PressedIcon: icon.press,
    PressedKey: ({ command }) => keys.press(command),
    // The corner mark folds the panel as the fold command's row does, so its press is
    // announced and logged as the key's.
    PressedMinimize: () =>
      pageControls()
        .find((entry) => entry.key === `command:${FOLD}`)
        ?.press?.(null),
    PressedTab: ({ tab }) => turnTab(tab, false),
    EnteredTab: ({ tab }) => turnTab(tab, true),
    // `/` in Threads finds a thread; Menu's search stands already.
    AskedFind: () => {
      if (panel.shows("threads")) panel.openThreadsSearch();
    },
    ToggledFind: () =>
      panel.peek().searching ? nav.closeThreadSearch() : panel.openThreadsSearch(),

    // ---------- the menu and the lists it leads to ----------
    // A press of a row puts the panel away and then acts, but where the row leads to a
    // list, which opens over the menu.
    PressedErrors: () => {
      nav.openPanel({ view: "errors", errors: get(errorsAtom) });
      errors.seeErrors();
    },
    PressedGroup: ({ name }) => {
      const group = GROUPS.find((candidate) => candidate.name === name);
      if (group) nav.openPanel({ view: "group", group });
    },
    PressedControl: ({ key, binding }) => {
      if (key === "versions") {
        nav.openPanel({ view: "versions" });
        return;
      }
      const entry = pageControls().find((candidate) => candidate.key === key);
      if (entry) nav.putAwayThen(() => entry.press?.(placeBefore(), binding));
    },
    // A copy row copied, which puts the panel away; or the clipboard refused it, after
    // which About this page offers the words to copy by hand.
    Copied: () => nav.putAwayThen(() => {}),
    CopyRefused: () => nav.putAwayThen(openAbout),
    PressedFindCommands: ({ query }) =>
      nav.putAwayThen(() =>
        openCommandReference({
          held: placeBefore(),
          returnTo: drawnPanelIcon() ?? panelNodes()?.host ?? null,
          query,
        }),
      ),
    PressedAskAgent: ({ words }) => field.askAgent(words),
    // A version's row and its digit show it pinned; `l` opens the live latest revision
    // from an older one, as Open latest does; Compare and `v` compare with it.
    PressedVersion: (version) => nav.putAwayThen(() => versions.showVersion(version)),
    PressedLatest: () => nav.putAwayThen(versions.showLatest),
    PressedCompare: ({ revision }) =>
      nav.putAwayThen(() => versions.pressComparison(revision)),
    PressedError: ({ id }) => {
      const press = get(errorsAtom).find((error) => error.id === id)?.press;
      if (press) nav.putAwayThen(() => pressReading(press, get).run());
    },
    // A dismissed error the list stands without from then on; all of them where `id` is
    // null.
    DismissedError: ({ id }) => {
      panel.dropErrors(id);
      if (id === null) errors.dismissErrors();
      else errors.dismissError(id);
    },

    // ---------- threads ----------
    PressedThread: ({ key }) => thread.openRow(key, false),
    PressedReply: ({ key }) => thread.openRow(key, true),
    PressedDraft: ({ context }) => threads.resume(context),
    ReplySent: thread.replySent,
    // ↑ in the reply rewrites the user's last message in the view.
    ReplyEditLast: ({ thread: key, id }) =>
      openRewrite(id, PANEL_MESSAGES_SCOPE, key, { walked: true }),

    // ---------- the work lists ----------
    ToggledGroup: ({ key }) => panel.toggleUnfolded(key),
    // A press on a line opens its card, or folds it; the view keeps its height where the
    // list allows (work-lists.js, `fitter`).
    ToggledItem: ({ key }) => workLists.toggleItem(key),
    PressedComment: ({ key, target }) => workLists.comment(key, target),
    PressedShow: ({ key }) => workLists.show(key),
    PressedUndo: ({ key }) => workLists.undo(key),

    // ---------- the field ----------
    // The page's words, saved as they change; an empty field folds the room a long draft
    // took back.
    PageEdited: ({ value }) => {
      saveDraft(PAGE_DRAFT, value);
      if (!value) panel.clearFieldExpanded();
    },
    PageSent: ({ raw, lands }) => field.sendPage(raw, lands),
    PressedSave: field.savePage,
    PressedFieldEnd: field.pressEnd,
    // A press on the folded icon's peek opens what its notice names (`peekPress`).
    PressedNotice: () => peekPress(get(noticeReadingAtom))?.(),
    // Open latest on `.lf-fp-peek`, which leaves the view standing in the panel and the
    // words in its field as they are.
    PressedReady: versions.showLatest,
    // A pip at the field's start jumps to its stop; the list may have moved since the frame
    // that drew the pip.
    PressedWalkStop: ({ destination }) => {
      const walk = fieldWalk(get, walkPosition);
      const index = walk?.destinations?.indexOf(destination) ?? -1;
      if (index >= 0) walk?.jump?.(index);
    },
  });
};

/** `DoPress` on the panel's parts, for its view and its icon. */
export const pressesOn = (parts: PanelParts) =>
  DoPress.toLayer(
    Effect.gen(function* () {
      const registry = yield* AtomRegistry.AtomRegistry;
      const panel = yield* PanelStore;
      const nav = yield* PanelNav;
      const box = yield* PanelBox;
      const errors = yield* Errors;
      const versions = yield* Versions;
      const act = actsOf(parts, {
        panel,
        nav,
        box,
        errors,
        versions,
        get: (atom) => registry.get(atom),
      });
      return ({ press }) => Effect.sync(() => void act(press));
    }),
  );
