/* lf-file-tree: a navigator over a declared file list, supplied by a source or by
 * another widget's `files` output. Its only cross-widget operation is Leaf's declared
 * datum reveal (`Navigate`, effect-widget.js); nothing the reader does in the
 * tree enters Leaf's event log.
 *
 * An Effect UI component (runtime/effect-widget.js) draws the empty state and one
 * container. Pierre Trees draws there, virtualized, and owns paths, sorting, search,
 * folder expansion, focus and selection. One stream mount (`DrawTrees`) owns the Trees
 * instance: it feeds it each new file list and `current` file from the mount's args,
 * and sends back as messages a file the reader opens, how many rows Trees shows, which
 * is all the empty state reads, and the folders the reader closed. What the reader
 * types in Trees' search lives in Trees' model, which the mount keeps across redraws.
 *
 * Trees draws into a shadow root on the container, staged as Leaf's (`shadowStage`) so
 * Leaf's focus and arrival observers see its controls; Leaf's sheets go back on it
 * after Trees adopts its own. One model survives updates while the element stands.
 * Identical paths leave it untouched; changed paths retain the surviving focus,
 * selection, active search and the folders the reader closed, closed folders inside
 * another closed one included; every other folder, a new one included, opens.
 *
 * Which folders the reader closed is how they look at the files in this tab, so the
 * Model holds them and the tab keeps them (`members`, extending-leaf.md, "Where a widget keeps its state"), and a Trees model the mount builds closes them again: a tree that mounts
 * again, as one in a thread view the user closes and opens again does, or after a
 * reload, folds as they left it. Trees reports only that its model changed, so the
 * mount reads the folders again where the rows it shows changed in number, which a
 * reader's fold always does. It reads none while search is open, whose matches open
 * folders of their own, nor while it folds the model itself for a new file list. A
 * folder a later file list leaves out stays as the reader left it.
 *
 * Search is Trees' own: it stays open while the reader activates rows, and closes on
 * Escape or as the field loses focus. Enter in search selects the focused match and
 * keeps the field's text and focus; Enter on a row opens its file. Upstream reports
 * selection changes rather than activation, and a repeated selection reports nothing,
 * so a row's activation is an ordinary click or the row's declared keys, reading the
 * focused item through Trees' model. Each row is a native button whose own key scope
 * must precede native activation, so the scope stands on the focused row. */
import {
  Effect,
  Html,
  Mount,
  Option,
  Queue,
  Schema,
  Stream,
  UiSchema,
} from "/vendor/effect-ui.js";
import type {
  FileTree as PierreFileTree,
  FileTreeDirectoryHandle,
} from "@pierre/trees";
import {
  focusDestination,
  onCurrentLocation,
  scrollIntoView,
  shadowStage,
} from "/runtime/widget-api.js";
import { PRESS, plainPress } from "/runtime/lib/keys.js";
import { COMMANDS } from "/runtime/lib/widget-events.js";
import { keeps } from "/runtime/lib/keeps.js";
import {
  defineWidget,
  Members,
  Navigate,
  widgetProps,
} from "/runtime/effect-widget.js";

const Status = Schema.Literals(["added", "modified", "deleted", "renamed"]);
const Files = Schema.Array(
  Schema.Struct({
    path: Schema.String,
    key: Schema.optional(Schema.String),
    status: Schema.optional(Status),
  }),
);

const FileTreeProps = Schema.Struct({
  ...widgetProps,
  // The file list Leaf sets from the bound source or widget, null while it has none.
  value: Schema.optional(
    Schema.NullOr(
      Schema.Struct({ files: Files, current: Schema.optional(Schema.String) }),
    ),
  ),
  label: Schema.String,
  linked: Schema.Boolean,
});
const Folders = Schema.Array(Schema.String);
// `rows` is how many rows Trees shows, and `closed` the folders the reader has closed,
// which the tab keeps.
const FileTreeModel = Schema.Struct({ rows: Schema.Number, closed: Folders });
export const FileTreeMessage = UiSchema.TaggedEnum({
  OpenedFile: { path: Schema.String },
  CountedRows: { rows: Schema.Number },
  // The folders the reader has closed, which changed.
  ClosedFolders: { closed: Folders },
});
type FileTreeMessage = typeof FileTreeMessage.Type;
const decodeFolders = Schema.decodeUnknownOption(Folders);
// The folders the tab kept closed as the root started, which Trees starts from.
const keptClosed = ({ kept }: typeof FileTreeProps.Type) =>
  Option.getOrElse(decodeFolders(kept?.closed), () => []);

let library: Promise<typeof import("/vendor/pierre-trees.esm.js")> | undefined;
const loadTrees = () => (library ??= import("/vendor/pierre-trees.esm.js"));

// Every folder the paths stand in, in Trees' canonical form, ending in a slash.
const folders = (paths: readonly string[]) => {
  const found = new Set<string>();
  for (const path of paths) {
    const parts = path.split("/");
    for (let depth = 1; depth < parts.length; depth++)
      found.add(`${parts.slice(0, depth).join("/")}/`);
  }
  return [...found];
};
const directory = (
  tree: PierreFileTree,
  path: string,
): FileTreeDirectoryHandle | null => {
  const item = tree.getItem(path);
  return item?.isDirectory() ? (item as FileTreeDirectoryHandle) : null;
};
const selectOnly = (tree: PierreFileTree, path: string) => {
  for (const selected of tree.getSelectedPaths())
    if (selected !== path) tree.getItem(selected)?.deselect();
  tree.getItem(path)?.select();
};
const commandsChanged = (target: EventTarget) =>
  target.dispatchEvent(new CustomEvent(COMMANDS, { bubbles: true, composed: true }));
// Trees on the container: the args feed it, and what the reader does in its rows
// comes back as messages.
const DrawTrees = Mount.makeStream(
  "DrawTrees",
  {
    args: {
      files: Files,
      current: Schema.optional(Schema.String),
      label: Schema.String,
      keptClosed: Folders,
    },
  },
  (node: HTMLElement, args, changes) =>
    Stream.callback<FileTreeMessage>((queue) =>
      Effect.gen(function* () {
        const { FileTree } = yield* Effect.promise(loadTrees);
        const send = (message: FileTreeMessage) => Queue.offerUnsafe(queue, message);
        const host = node.closest("lf-file-tree");
        const stage = shadowStage(node, []);
        let paths: string[] = args.files.map((file) => file.path);
        let rows = -1;
        const tree = new FileTree({
          paths,
          initialExpansion: "open",
          search: true,
          // The virtualizer and the drawn rows use the same hit-target height.
          itemHeight: matchMedia("(pointer: coarse)").matches ? 44 : 30,
        });
        for (const folder of args.keptClosed) directory(tree, folder)?.collapse();
        // The folders the reader has closed, those a later file list leaves out included,
        // and the folders of the current paths.
        const closed = new Set(args.keptClosed);
        let present = folders(paths);
        // Whether the mount is folding Trees' model itself, as it applies a file list.
        let applying = false;
        // Read the reader's folds into `closed`, and whether they changed it.
        const readFolds = () => {
          let changed = false;
          for (const folder of present) {
            const expanded = directory(tree, folder)?.isExpanded();
            if (expanded === undefined || expanded !== closed.has(folder)) continue;
            changed = true;
            if (expanded) closed.delete(folder);
            else closed.add(folder);
          }
          return changed;
        };
        const onRow = () => stage.activeElement?.getAttribute("role") === "treeitem";
        const activate = (toggleDirectory: boolean) => {
          const item = tree.getFocusedItem();
          if (!item) return;
          if ("toggle" in item) {
            if (toggleDirectory) item.toggle();
            return;
          }
          selectOnly(tree, item.getPath());
          send(FileTreeMessage.OpenedFile({ path: item.getPath() }));
        };
        const fileActions: HTMLElement["lfCommands"] = {
          title: "In files",
          rows: [
            {
              id: "files.open",
              title: "Open file or toggle folder",
              keys: PRESS,
              when: onRow,
              run: () => activate(true),
            },
            {
              id: "files.walk",
              title: "Move among files and folders",
              keys: ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"],
              when: onRow,
            },
          ],
        };
        // Trees draws only while there are files: the container is hidden without
        // them, and Trees measures its scrollbar gutter as it draws.
        let drawn = false;
        const draw = () => {
          tree.render({ fileTreeContainer: node });
          // Trees has adopted its sheet; restaging puts Leaf's back beside it and
          // keeps Trees' nodes.
          const nodes = [...stage.childNodes].filter(
            (child) =>
              !(child instanceof Element && child.matches("style[data-lf-gen]")),
          );
          for (const child of nodes)
            if (child instanceof Element && !child.classList.contains("lf-ui"))
              child.classList.add("lf-ui");
          shadowStage(node, nodes);
          drawn = true;
        };
        const apply = (next: typeof args) => {
          applying = true;
          try {
            applyFiles(next);
          } finally {
            applying = false;
          }
        };
        const applyFiles = (next: typeof args) => {
          if (!next.files.length) {
            if (drawn) {
              tree.unmount();
              shadowStage(node, []);
              drawn = false;
            }
            return;
          }
          if (!drawn) draw();
          const nextPaths = next.files.map((file) => file.path);
          if (
            paths.length !== nextPaths.length ||
            paths.some((path, index) => path !== nextPaths[index])
          ) {
            // A new model opens every folder (`initialExpansion`), so the folders the
            // reader closed are read from the old one and closed again, with those an
            // earlier list left out that this one brings back.
            const folded = present.filter(
              (folder) => !directory(tree, folder)?.isExpanded(),
            );
            tree.resetPaths(nextPaths);
            paths = nextPaths;
            present = folders(paths);
            for (const folder of new Set([...folded, ...closed]))
              directory(tree, folder)?.collapse();
          }
          tree.setGitStatus(
            next.files.flatMap(({ path, status }) =>
              status ? [{ path, status }] : [],
            ),
          );
          if (next.current) selectOnly(tree, next.current);
          keeps(
            stage.querySelector('[role="tree"]'),
            "aria-label",
            next.label || "Files",
          );
          const search = stage.querySelector("input");
          keeps(
            search,
            "aria-label",
            next.label ? `Search ${next.label}` : "Search files",
          );
          keeps(search, "name", "files");
        };
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            apply(args);
            send(
              FileTreeMessage.CountedRows({ rows: (rows = tree.getVisibleCount()) }),
            );
            // A change to the model, such as a key that moves focus or a letter typed
            // in search, reads no rows: what it costs doesn't grow with the tree.
            const stopModel = tree.subscribe(() => {
              const count = tree.getVisibleCount();
              if (count === rows) return;
              send(FileTreeMessage.CountedRows({ rows: (rows = count) }));
              if (applying || tree.isSearchOpen() || !readFolds()) return;
              send(FileTreeMessage.ClosedFolders({ closed: [...closed] }));
            });
            const controller = new AbortController();
            const { signal } = controller;
            node.addEventListener(
              "click",
              (event) => {
                // A modified click keeps its usual meaning.
                if (
                  plainPress(event) &&
                  event
                    .composedPath()
                    .some(
                      (target) =>
                        target instanceof HTMLElement &&
                        target.getAttribute("role") === "treeitem",
                    )
                )
                  activate(false);
              },
              { signal },
            );
            // Trees scrolls its virtualized list and focuses with preventScroll. The
            // row can still lie outside Leaf's outer reading viewport, so that reveal
            // goes to the scrolling owner every widget uses. A row the user pressed is
            // where they aimed, so it stays there: focus arrives on the press's
            // mousedown, and a reveal there would move the row from under the pointer
            // before the mouseup, which would fall on another row and open neither.
            const stopLocation = onCurrentLocation((place, cause, left) => {
              // Only the focused row carries the rows' scope, so a row focus has
              // left names no keys.
              if (left !== place && left?.lfCommands === fileActions) {
                left.lfCommands = null;
                commandsChanged(left);
              }
              // A route to this navigator lands on Trees' search.
              if (host && place === host) {
                const search = stage.querySelector("input");
                if (search) focusDestination(search, "return");
              }
              if (place?.getAttribute("role") === "treeitem" && stage.contains(place)) {
                place.lfCommands = fileActions;
                commandsChanged(place);
                if (cause !== "press") scrollIntoView(place, { block: "nearest" });
              }
            });
            return () => {
              stopLocation();
              controller.abort();
              stopModel();
              if (drawn) tree.unmount();
            };
          }),
          (release) => Effect.sync(release),
        );
        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => apply(next)),
        ).pipe(Effect.forkScoped);
      }),
    ),
);

export const FileTree = Html.component({
  name: "FileTree",
  props: FileTreeProps,
  model: FileTreeModel,
  message: FileTreeMessage,
  // The folders the reader closed, which the tab keeps.
  reads: {
    members: { owner: Members, optional: true, report: ({ closed }) => ({ closed }) },
  },
}).make({
  init: ({ props }) => ({ rows: -1, closed: keptClosed(props) }),
  update: {
    CountedRows: ($, { rows }) => $.evolve({ rows }),
    ClosedFolders: ($, { closed }) => $.evolve({ closed }),
    OpenedFile: ($, { path }) => {
      const key = $.props.value?.files.find((file) => file.path === path)?.key;
      return $.props.linked && key
        ? $.run(
            Navigate.make({
              to: {
                reference: "for",
                datum: key,
                success: `Opened ${path}.`,
                missing: `${path} is no longer available.`,
              },
            }),
          )
        : $.model;
    },
  },
  view: (h, model) => {
    const { value, label } = h.props;
    const files = value?.files ?? [];
    const empty = !value
      ? "No files available."
      : !files.length
        ? "No files."
        : model.rows === 0
          ? "No matching files."
          : null;
    return h.div.class("lf-file-tree lf-ui").children(
      h.div
        .class("lf-file-tree-rows")
        .attr("hidden", files.length ? undefined : "")
        .onMount(
          DrawTrees({
            files,
            ...(value?.current ? { current: value.current } : {}),
            label,
            keptClosed: keptClosed(h.props),
          }),
        ),
      // The tree's box is chrome, but its message that it holds no files is the page's
      // words, so a comment can point at it.
      empty
        ? h.p.class("lf-file-tree-empty").attr("data-lf-said", "").children(empty)
        : null,
    );
  },
});

defineWidget("lf-file-tree", FileTree, {
  properties: ["value"],
  members: { closed: { kept: true } },
  inputs: (element) => ({
    label: element.getAttribute("aria-label") ?? "",
    linked: element.hasAttribute("for"),
  }),
});
