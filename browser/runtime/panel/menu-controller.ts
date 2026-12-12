/* Menu, group, Versions, and Errors view controllers for the floating panel
   (`floating-panel.js`): builds declarative props for `menu-view.ts`,
   `versions-list.ts`, and `errors-list.ts`, and handles their emitted events. */
import { Atom } from "/vendor/effect-ui.js";
import { pageControls, readPageControls } from "../base/page-controls.js";
import { type AtomRead, readAtom } from "../base/state-atom.js";
import { coarsePointer } from "../base/pointer.js";
import { documentHoldsKeysAtom } from "../dom/focus-targets.js";
import { advertisesKeys } from "../dom/keyboard/bindings.js";
import { shortcutOf } from "./page-keys/touch-controls.js";
import {
  versionPicker,
  versionsAtom,
  type VersionsReading,
} from "../features/version-picker.js";
import { actionName } from "../lib/icon-paths.js";
import type { readPlace } from "../records/history.js";
import { threadName } from "../records/thread/messages.js";
import { threadStateAtom } from "../records/thread/state.js";
import { canCopy } from "../transport/copy-control.js";
import { getService } from "../base/document-context.js";
import { Errors, errorsAtom } from "../transport/errors.js";
import type { NoticePress } from "../transport/notifications.js";
import type { ErrorsListEvents, ErrorsListProps } from "./errors-list.js";
import type { MenuRowItem, MenuViewEvents, MenuViewProps } from "./menu-view.js";
import { openCommandReference } from "./page-keys/command-reference.js";
import { statusEntryAtom } from "./page-status.js";
import type { ObserveFeedbackFn, StatusWord } from "./panel-helpers.js";
import {
  FOLD,
  GROUPS,
  HELD_ELSEWHERE,
  type PanelRoute,
  type RouteFor,
} from "./panel-routes.js";
import type { PanelUiState } from "./panel-state.js";
import { isLatestVersionOffered } from "./panel-keyboard-controller.js";
import type { VersionsListEvents, VersionsListProps } from "./versions-list.js";

type PageControlEntry = ReturnType<typeof pageControls>[number];
type VersionRowEntry = VersionsReading["rows"][number];
type VersionActivation = Parameters<typeof versionPicker.activate>[0];

export interface MenuStatusModel {
  summaryParts: readonly StatusWord[];
  adds: string;
  addsParts: readonly StatusWord[];
}

export interface MenuControllerOptions {
  stateAtom: Atom.Atom<PanelUiState>;
  refuseCopy: () => void;
  getStatus: (get?: AtomRead) => MenuStatusModel;
  observeFeedback: ObserveFeedbackFn;
  unseenErrors: (get?: AtomRead) => boolean;
  ownViews: readonly PanelRoute[];
  opensOverMenu: (route: PanelRoute) => boolean;
  open: (route: PanelRoute) => unknown;
  putAwayThen: (run: () => unknown) => void;
  openRow: (key: string) => unknown;
  getHeldCurrentLocation: () => ReturnType<typeof readPlace> | null;
  getLeaf: () => HTMLElement;
  runPress: (press: Omit<NoticePress, "stands">) => void;
  replaceErrorsRoute: (id: number | null) => void;
}

// Each row of Versions is named by the version it is (`rowKey`), so the row the user
// stood on comes back as they left it (records/history.js), whichever versions the list
// has gained since.
const versionKey = (entry: VersionRowEntry): string =>
  `${entry.version === null ? "draft" : "version"}:${entry.revision}`;

// Keyboard conveniences also stand under Navigate where a finger needs them.
const groupOf = (entry: PageControlEntry): string =>
  entry.group === "keys" && coarsePointer.matches ? "navigate" : (entry.group ?? "");

export function createMenuController({
  stateAtom,
  refuseCopy,
  getStatus,
  observeFeedback,
  unseenErrors,
  ownViews,
  opensOverMenu,
  open,
  putAwayThen,
  openRow,
  getHeldCurrentLocation,
  getLeaf,
  runPress,
  replaceErrorsRoute,
}: MenuControllerOptions) {
  const menuOpeningAtom = Atom.make((get) => {
    const state = get(stateAtom);
    return state.trail.at(-1)?.view === "menu" ? state.openingId : null;
  });

  // The menu offers a copy shortcut only where a copy can work
  // (transport/copy-control.js, `canCopy`). A clipboard may still refuse a write, after
  // which the menu drops its copy shortcuts (`copyRefused`).

  // A row the menu or a group lists: neither held elsewhere nor a stance's way out, at
  // the row's end.
  const listed = (entry: PageControlEntry, get: AtomRead = readAtom): boolean =>
    !entry.exit &&
    !HELD_ELSEWHERE.includes(entry.key) &&
    (!entry.copies || (!get(stateAtom).copyRefused && canCopy()));

  // A page control as a menuView row (`panel/menu-view.ts`): a copy shortcut becomes a
  // declarative `CopyMenuRow`; any other control carries its value, its advertised keys
  // and whether pressing it opens a view over the menu.
  function menuControlRow(entry: PageControlEntry): MenuRowItem {
    if (entry.copies)
      return {
        kind: "copy",
        key: entry.key,
        row: entry.key,
        label: entry.label,
        copies: entry.copies,
        disabled: entry.disabled,
        title: entry.title || entry.value || null,
      };
    const route = ownViews.find((candidate) => candidate.view === entry.key) ?? null;
    const steps =
      entry.shortcut.length || !entry.command
        ? entry.shortcut
        : shortcutOf(readAtom, entry.command);
    return {
      kind: "control",
      key: entry.key,
      row: entry.key,
      label: entry.label,
      value: entry.value ?? "",
      shortcut: steps.length && advertisesKeys(readAtom) ? [...steps] : [],
      command: entry.command,
      urgent: Boolean(entry.urgent),
      disabled: entry.disabled,
      opens: Boolean(route && opensOverMenu(route)),
    };
  }

  // A seated row whose item left offer while the menu stayed open stays disabled in its
  // seat (`menuSeats`).
  function disableMenuRow(row: MenuRowItem): MenuRowItem {
    if (row.kind === "errors") return { ...row, unseen: false, disabled: true };
    if (row.kind === "group" || row.kind === "copy") return { ...row, disabled: true };
    if (row.kind === "control")
      return {
        ...row,
        disabled: true,
        shortcut: advertisesKeys(readAtom) ? row.shortcut : [],
      };
    return row;
  }

  const groupValue = (group: string, all: readonly PageControlEntry[]): string =>
    group === "annotate"
      ? all.find((entry) => entry.key === "command:annotations.toggle")?.label ===
        "Show annotations"
        ? "Hidden"
        : ""
      : "";

  function offeredMenuRows(
    all: readonly PageControlEntry[],
    get: AtomRead,
  ): MenuRowItem[] {
    // The panel's own views lead, in the order the user reaches for them; the rest of
    // the page's rows follow in their rank's order.
    const lead: readonly string[] = ownViews.map((route) => route.view);
    const page = all
      .filter((entry) => groupOf(entry) === "page" && listed(entry, get))
      .sort(
        (a, b) =>
          (lead.includes(a.key) ? lead.indexOf(a.key) : lead.length) -
          (lead.includes(b.key) ? lead.indexOf(b.key) : lead.length),
      );
    const keyboard = all.find((entry) => entry.key === "keyboard");
    const fold = all.find((entry) => entry.key === `command:${FOLD}`);
    const groups = GROUPS.filter((group) =>
      all.some((entry) => groupOf(entry) === group.name && listed(entry, get)),
    );
    const errors = get(errorsAtom);
    return [
      ...(errors.length
        ? [
            {
              kind: "errors" as const,
              key: "errors",
              count: errors.length,
              unseen: unseenErrors(get),
              disabled: false,
            },
          ]
        : []),
      ...page.map(menuControlRow),
      ...groups.map((group) => ({
        kind: "group" as const,
        key: `group:${group.name}`,
        name: group.name,
        label: group.label,
        value: groupValue(group.name, all),
        disabled: false,
      })),
      { kind: "rule", key: "rule" },
      ...(keyboard ? [menuControlRow(keyboard)] : []),
      ...(fold ? [menuControlRow(fold)] : []),
    ];
  }

  // Snapshot menu row seats once per menu opening (`menuOpeningAtom`), reading controls
  // with `get.once` so live updates while the menu stands never shift rows.
  const menuSeatsAtom = Atom.make((get): readonly MenuRowItem[] | null => {
    if (get(menuOpeningAtom) === null) return null;
    const readOnce: AtomRead = (atom) => get.once(atom);
    return offeredMenuRows(
      readPageControls(readOnce, { includeGroup: true }),
      readOnce,
    );
  });

  // The menu: the On view's first tab, either its state over seated rows or what its
  // search finds while the field holds words (`panel/menu-view.ts`).
  function menuProps(get: AtomRead = readAtom): MenuViewProps {
    get(documentHoldsKeysAtom);
    const seated = get(menuSeatsAtom);
    const words = get(stateAtom).query.trim();
    const all = readPageControls(get, { includeGroup: true });
    if (words) {
      const holds = (text: unknown) =>
        String(text ?? "")
          .toLocaleLowerCase()
          .includes(words.toLocaleLowerCase());
      const reached = all.filter(
        (entry) =>
          !entry.exit &&
          (listed(entry, get) || HELD_ELSEWHERE.includes(entry.key)) &&
          (groupOf(entry) === "page" ||
            GROUPS.some((group) => group.name === groupOf(entry))) &&
          holds(entry.copies ? `Copy ${entry.label}` : entry.label),
      );
      const lists = GROUPS.filter(
        (group) =>
          holds(group.label) &&
          all.some((entry) => groupOf(entry) === group.name && listed(entry, get)),
      );
      const errors = holds("Errors") ? get(errorsAtom) : [];
      const named = get(threadStateAtom).collection.threads.filter((thread) =>
        holds(threadName(thread)),
      );
      const versions = get(versionsAtom).rows.filter((entry) =>
        holds(`${entry.name} ${entry.note ?? ""}`),
      );
      const found: MenuRowItem[] = [
        ...(errors.length
          ? [
              {
                kind: "errors" as const,
                key: "errors",
                count: errors.length,
                unseen: unseenErrors(get),
                disabled: false,
              },
            ]
          : []),
        ...lists.map((group) => ({
          kind: "group" as const,
          key: `group:${group.name}`,
          name: group.name,
          label: group.label,
          value: "",
          disabled: false,
        })),
        ...reached.map(menuControlRow),
        ...named.map((thread) => ({
          kind: "thread" as const,
          key: `thread:${thread.key}`,
          threadKey: thread.key,
          name: threadName(thread),
        })),
        ...versions.map((entry) => ({
          kind: "version" as const,
          key: versionKey(entry),
          version: entry.version,
          current: entry.current,
          active: entry.active,
          name: entry.name,
          note: entry.note,
        })),
      ];
      return {
        status: null,
        rows: found,
        searchQuery: words,
        observeFeedback,
      };
    }
    const { summaryParts, adds, addsParts } = getStatus(get);
    const offered = offeredMenuRows(all, get);
    // The menu grows upward from the row, so a row news adds or takes away, such as the
    // newer version a revision offers, would carry every row above it up or down under
    // the reader. So while one opening of the menu stands, its rows keep the seats they
    // first took (`menuSeats`): a row news takes off offer stands disabled, and one news
    // offers joins at the next opening. Its head holds its own lines while it is drawn
    // (`MenuStatus`, panel/menu-view.ts).
    const now = new Map(offered.map((row) => [row.key, row]));
    const seats = seated ?? offered;
    return {
      status: {
        summary: summaryParts,
        explain: adds ? addsParts : [],
        ready: Boolean(get(statusEntryAtom)?.model),
      },
      rows: seats.map((seat) => now.get(seat.key) ?? disableMenuRow(seat)),
      searchQuery: null,
      observeFeedback,
    };
  }

  function groupProps(group: string, get: AtomRead = readAtom): MenuViewProps {
    get(documentHoldsKeysAtom);
    return {
      status: null,
      rows: readPageControls(get, { includeGroup: true })
        .filter((entry) => groupOf(entry) === group && listed(entry, get))
        .map(menuControlRow),
      searchQuery: null,
      observeFeedback,
    };
  }

  // A version the user chose, by its row, its number or the menu's search, shows once
  // the panel is put away.
  const showVersion = (entry: VersionActivation) =>
    putAwayThen(() => versionPicker.activate(entry));

  function heardMenu(event: MenuViewEvents) {
    switch (event._tag) {
      case "PressedErrors":
        open({ view: "errors", errors: readAtom(errorsAtom) });
        getService(Errors).seeErrors();
        return;
      case "PressedGroup": {
        const group = GROUPS.find((candidate) => candidate.name === event.name);
        if (group) open({ view: "group", group });
        return;
      }
      case "PressedControl": {
        const route =
          ownViews.find((candidate) => candidate.view === event.key) ?? null;
        if (route) open(route);
        else {
          const entry = pageControls().find((candidate) => candidate.key === event.key);
          if (entry)
            putAwayThen(() => entry.press?.(getHeldCurrentLocation(), event.binding));
        }
        return;
      }
      case "Copied":
        putAwayThen(() => {});
        return;
      case "CopyRefused":
        refuseCopy();
        putAwayThen(() => {
          const inspection = pageControls().find((row) => row.key === "inspection");
          if (!inspection?.press)
            throw new Error("Copy recovery requires page inspection");
          inspection.press(null);
        });
        return;
      case "PressedThread":
        openRow(event.key);
        return;
      case "PressedVersion":
        showVersion(event);
        return;
      case "PressedFindCommands":
        putAwayThen(() =>
          openCommandReference({
            held: getHeldCurrentLocation(),
            returnTo: getLeaf(),
            query: event.query,
          }),
        );
        return;
    }
  }

  // Versions (panel/versions-list.ts) as the picker reads now. It opens at the version
  // it offers to compare with (features/version-picker.js, `selection.offered`), else at the
  // version shown.
  function versionsProps(get: AtomRead = readAtom): VersionsListProps {
    const { rows, picker, selection, latest } = get(versionsAtom);
    return {
      failed: latest.failed
        ? { label: latest.label ?? "", error: latest.error ?? "" }
        : null,
      rows: rows.map((entry) => ({
        key: versionKey(entry),
        version: entry.version,
        active: entry.active,
        name: entry.name,
        note: entry.note,
        current: entry.current,
        at:
          selection.offered === null
            ? entry.current
            : entry.comparable && entry.revision === selection.offered,
        comparable: entry.comparable,
        comparing: selection.on && selection.base === entry.revision,
      })),
      token: picker.token,
      latest: isLatestVersionOffered(get(versionsAtom)),
    };
  }

  // A version's row and its digit show it pinned; `l` opens the live latest version from
  // an older one, as Open latest does; Compare and `v` compare with it. Each puts
  // Versions away first.
  function heardVersions(event: VersionsListEvents) {
    if (event._tag === "RequestedShow") showVersion(event);
    else if (event._tag === "RequestedLatest")
      putAwayThen(() => versionPicker.latest());
    else putAwayThen(() => versionPicker.compare(event.version));
  }

  // The errors the user has met, which the Errors list draws (panel/errors-list.ts) from
  // the errors it opened with, each as it stands now, with what a copy adds after each:
  // what About this page copies to say which page, Leaf and agent session the page runs
  // as (page-about.js).
  function errorsProps(
    { errors }: RouteFor<"errors">,
    get: AtomRead = readAtom,
  ): ErrorsListProps {
    const live = new Set(get(errorsAtom).map((error) => error.id));
    const rows = errors.map((error) => ({
      id: error.id,
      message: error.message,
      at: error.at,
      revision: error.revision,
      stack: error.stack,
      press: error.press ? actionName(error.press.action) : null,
      stands: Boolean(error.press?.stands(get)),
      live: live.has(error.id),
    }));
    const details = canCopy()
      ? readPageControls(get, { includeGroup: true })
          .filter((entry) => entry.copies && entry.group === "about")
          .map((entry) => entry.copies)
          .join("\n\n")
      : null;
    return { rows, details };
  }

  // What the Errors list tells: an error's press, which puts the list away and runs it,
  // and a dismissal, which the list stands without from then on.
  function heardErrors(event: ErrorsListEvents) {
    const route = readAtom(stateAtom).trail.at(-1);
    if (route?.view !== "errors") return;
    if (event._tag === "Pressed") {
      const press = route.errors.find((error) => error.id === event.id)?.press;
      if (press) putAwayThen(() => runPress(press));
      return;
    }
    const { id } = event;
    replaceErrorsRoute(id);
    if (id === null) getService(Errors).dismissErrors();
    else getService(Errors).dismissError(id);
  }

  return {
    menuProps,
    groupProps,
    heardMenu,
    showVersion,
    versionsProps,
    heardVersions,
    errorsProps,
    heardErrors,
  };
}
