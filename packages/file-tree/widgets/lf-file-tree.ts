/* lf-file-tree: a navigator over a declared file list, supplied by a source or by
 * another widget's `files` output. Its only cross-widget operation is Leaf's declared
 * datum reveal (`Navigate`, effect-widget.js); nothing the reader does in the
 * tree enters Leaf's event log.
 *
 * An Effect UI component (runtime/effect-widget.js) draws the empty state and one
 * container. Pierre Trees draws there, virtualized, and owns paths, sorting, search,
 * folder expansion, focus and selection. One stream mount (`DrawTrees`) owns the Trees
 * instance: it applies each new file list, `current` file and label from its args
 * against the args before them, and sends back as messages a file the reader opens, how
 * many rows Trees shows, which is all the empty state reads, and the folds of the
 * folders Trees shows. What the reader types in Trees' search lives in Trees' model,
 * which the mount keeps across redraws.
 *
 * Trees draws into a shadow root on the container, staged as Leaf's (`shadowStage`) so
 * Leaf's focus and arrival observers see its controls; Leaf's sheets go back on it
 * after Trees adopts its own. One model survives updates while the element stands.
 * Identical paths leave it untouched; changed paths retain the surviving focus,
 * selection, active search and the folders the reader closed, closed folders inside
 * another closed one included; every other folder, a new one included, opens. A folder
 * a list brings while search is open is closed when the search ends, as Trees puts back
 * the folds it held when the search began.
 *
 * Which folders the reader closed is how they look at the files in this tab, so the
 * Model holds them and the tab keeps them (`Kept`, extending-leaf.md, "Where a widget
 * keeps its state"), and the mount closes them again in each Trees model it builds or
 * resets: a tree that mounts again, as one in a thread view the user closes and opens
 * again does, or after a reload, folds as they left it. Trees reports only that its
 * model changed, so where the number of rows it shows changed, which a reader's fold
 * always does, the mount asks Trees the fold of each folder of the file list it holds,
 * and `update` merges them into the Model's. A folder a later file list leaves out
 * stays as the reader left it. The mount
 * reads no folds while search is open, whose matches open folders of their own.
 *
 * A route to the navigator, such as a link to its id, lands focus on `<lf-file-tree>`,
 * and the reader goes on to Trees' search, or to its first row where the list is all in
 * view and shows no search: the root's focus asks `update`, which runs `FocusSearch` on
 * the container Trees stages both in.
 *
 * Search is Trees' own: it stays open while the reader activates rows, and closes on
 * Escape or as the field loses focus. Enter in search selects the focused match and
 * opens it when it is a file, keeping the field's text and focus. Each row is a native
 * button, so Enter or Space on a row presses it as a click does: Trees folds a folder
 * or selects a file, and the mount opens the file Trees selected. The widget's keys
 * name those presses and Trees' arrow keys, and run nothing themselves: the browser and
 * Trees answer them. They stand on Trees' tree, which the mount gives the widget's
 * `keys.field`, so Leaf's key reference lists them for their keys alone and the tree
 * says them while the user is on one of its rows. */
import {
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
  UiSchema,
} from "/vendor/effect-ui.js";
import type { FileTreeDirectoryHandle } from "@pierre/trees";
// Seat loads this module only where a page holds the widget, so Trees comes with it.
import { FileTree as Trees } from "/vendor/pierre-trees.esm.js";
import {
  focusDestination,
  onCurrentLocation,
  scrollIntoView,
  shadowStage,
} from "/runtime/widget-api.js";
import { PRESS, plainPress } from "/runtime/lib/keys.js";
import { keeps, keepsAttributes } from "/runtime/lib/keeps.js";
import {
  defineWidget,
  type DrawnKeys,
  drawRoot,
  InputReading,
  Kept,
  Navigate,
  widgetProps,
  withKeys,
} from "/runtime/effect-widget.js";

const Status = Schema.Literals(["added", "modified", "deleted", "renamed"]);
const Files = Schema.Array(
  Schema.Struct({
    path: Schema.String,
    key: Schema.optional(Schema.String),
    status: Schema.optional(Status),
    additions: Schema.optional(Schema.Number),
    deletions: Schema.optional(Schema.Number),
  }),
);
type File = (typeof Files.Type)[number];

const FileList = Schema.Struct({
  files: Files,
  current: Schema.optional(Schema.String),
});
const FileTreeProps = Schema.Struct({
  ...widgetProps,
  // The reading of the file list Leaf sets from the bound source or widget, its value
  // null while it has none.
  value: Schema.optional(InputReading<typeof FileList.Type>()),
});
const Folders = Schema.Array(Schema.String);
// `rows` is how many rows Trees shows outside a search, which gives the tree its height,
// `found` whether it shows any, and `closed` the folders the reader has closed, which the
// tab keeps.
const FileTreeModel = Schema.Struct({
  rows: Schema.Number,
  found: Schema.Boolean,
  closed: Folders,
});
export const FileTreeMessage = UiSchema.TaggedEnum({
  OpenedFile: { path: Schema.String },
  CountedRows: { rows: Schema.Number, searching: Schema.Boolean },
  // The folders of the file list Trees holds, and those of them closed.
  ChangedFolds: { listed: Folders, closed: Folders },
  ReachedNavigator: {},
});
type FileTreeMessage = typeof FileTreeMessage.Type;
const decodeFolders = Schema.decodeUnknownOption(Folders);
// The folders the tab kept closed as the root started, which Trees starts from.
const keptClosed = ({ kept }: typeof FileTreeProps.Type) =>
  Option.getOrElse(decodeFolders(kept?.closed), () => []);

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
const directory = (tree: Trees, path: string): FileTreeDirectoryHandle | null => {
  const item = tree.getItem(path);
  return item?.isDirectory() ? (item as FileTreeDirectoryHandle) : null;
};
const selectOnly = (tree: Trees, path: string) => {
  for (const selected of tree.getSelectedPaths())
    if (selected !== path) tree.getItem(selected)?.deselect();
  tree.getItem(path)?.select();
};
// What happened to a file, said where its counts leave it open.
const SAID = {
  added: "new",
  modified: "changed",
  deleted: "deleted",
  renamed: "renamed",
};
const changeOf = ({ status, additions, deletions }: File) => {
  const parts = [
    {
      text:
        status && !(status === "modified" && (additions || deletions))
          ? SAID[status]
          : "",
      color: "var(--lf-muted)",
    },
    { text: additions ? `+${additions}` : "", color: "var(--lf-ok-ink)" },
    { text: deletions ? `−${deletions}` : "", color: "var(--lf-danger-ink)" },
  ].filter(({ text }) => text);
  return { text: parts.map(({ text }) => text).join(" "), parts };
};
// A row's height, which holds a long name's two lines, or a finger.
const ROW = matchMedia("(pointer: coarse)").matches ? 44 : 32;
// How far past its room a list may run and still show whole: cutting one there would hide
// a file or two to make room for the search.
const OVER = 1.25;
const isRow = (target: EventTarget | null | undefined): target is Element =>
  target instanceof Element && target.getAttribute("role") === "treeitem";

const DrawTreesArgs = Schema.Struct({
  files: Files,
  current: Schema.optional(Schema.String),
  label: Schema.String,
  closed: Folders,
  // The attributes of the widget's keys, which Trees' tree carries (`withKeys`' `field`).
  keys: Schema.Record(Schema.String, Schema.String),
});
// The container Trees draws in, whose shadow stage holds Trees' search.
const TreeBox = Html.ref("FileTree.box", "div");

// Puts the reader in Trees' search or on its first row, as a route to the navigator does.
const FocusSearch = Command.make("FocusFileTreeSearch", {}, () =>
  Effect.gen(function* () {
    const refs = yield* Renderer.Refs;
    const box = Option.getOrNull(yield* refs.lookup(TreeBox));
    const search = box?.shadowRoot?.querySelector("input");
    const at = search?.checkVisibility()
      ? search
      : box?.shadowRoot?.querySelector('[role="treeitem"][tabindex="0"]');
    if (at) focusDestination(at, "return");
    return Component.noop;
  }),
);

// Trees on the container: the args feed it, and what the reader does in its rows
// comes back as messages.
const DrawTrees = Mount.makeStream(
  "DrawTrees",
  { args: DrawTreesArgs },
  (node: HTMLElement, args, changes) =>
    Stream.callback<FileTreeMessage>((queue) =>
      Effect.gen(function* () {
        const send = (message: FileTreeMessage) => Queue.offerUnsafe(queue, message);
        const stage = shadowStage(node, []);
        let listed = new Map<string, File>();
        // How many rows Trees shows with every folder open.
        let unfolded = 0;
        const tree = yield* Effect.acquireRelease(
          Effect.sync(() => {
            const made = new Trees({
              paths: args.files.map((file) => file.path),
              initialExpansion: "open",
              search: true,
              renderRowDecoration: ({ item }) => {
                const file = listed.get(item.path);
                return file ? changeOf(file) : null;
              },
              itemHeight: ROW,
            });
            unfolded = made.getVisibleCount();
            for (const folder of args.closed) directory(made, folder)?.collapse();
            return made;
          }),
          (made) => Effect.sync(() => made.cleanUp()),
        );
        // Trees draws only while there are files: the container is hidden without
        // them, and Trees measures its scrollbar gutter as it draws. Trees has then
        // adopted its sheet, so restaging puts Leaf's back beside it and keeps Trees'
        // nodes, which are Leaf's UI rather than the page's words.
        const draw = () => {
          tree.render({ fileTreeContainer: node });
          const nodes = [...stage.childNodes].filter(
            (child) =>
              !(child instanceof Element && child.matches("style[data-lf-gen]")),
          );
          for (const child of nodes)
            if (child instanceof Element) child.classList.toggle("lf-ui", true);
          shadowStage(node, nodes);
        };
        const apply = (
          last: typeof DrawTreesArgs.Type | undefined,
          next: typeof DrawTreesArgs.Type,
        ) => {
          // The folders the reader closed reach Trees as they fold it, so a change of
          // `closed` alone asks nothing of it.
          if (
            last?.files === next.files &&
            last.current === next.current &&
            last.label === next.label
          )
            return;
          const paths = next.files.map((file) => file.path);
          listed = new Map(next.files.map((file) => [file.path, file]));
          if (!paths.length) {
            if (tree.getFileTreeContainer()) {
              tree.unmount();
              shadowStage(node, []);
              node.removeAttribute("data-lf-all-in-view");
            }
            return;
          }
          const first = !tree.getFileTreeContainer();
          if (first) draw();
          if (
            last &&
            (last.files.length !== paths.length ||
              last.files.some((file, index) => file.path !== paths[index]))
          ) {
            // A new model opens every folder (`initialExpansion`). A folder the old one
            // holds closes again as it stands there, since the reader's latest fold may
            // not have reached the Model yet, and one it lacks as the Model holds it.
            const held = new Set(next.closed);
            const closing = folders(paths).filter((folder) => {
              const standing = directory(tree, folder);
              return standing ? !standing.isExpanded() : held.has(folder);
            });
            tree.resetPaths(paths);
            unfolded = tree.getVisibleCount();
            for (const folder of closing) directory(tree, folder)?.collapse();
          }
          // Whether the list shows whole, and so needs no search, is settled as it is
          // first drawn, so no later news moves the rows by bringing the field.
          if (first)
            node.toggleAttribute(
              "data-lf-all-in-view",
              unfolded * ROW <= OVER * node.clientHeight,
            );
          // Trees draws its rows again, whose counts and words this list changes.
          tree.setIcons({ set: "none" });
          if (next.current) selectOnly(tree, next.current);
          const search = stage.querySelector("input");
          keeps(
            search,
            "aria-label",
            next.label ? `Search ${next.label}` : "Search files",
          );
          keeps(search, "name", "files");
        };
        // Trees' tree takes its name, and the widget's keys stand on it, saying those
        // that run there now.
        const show = (
          last: typeof DrawTreesArgs.Type | undefined,
          next: typeof DrawTreesArgs.Type,
        ) => {
          apply(last, next);
          const named = stage.querySelector('[role="tree"]');
          keeps(named, "aria-label", next.label || "Files");
          // Firefox makes a box that scrolls a Tab stop, ahead of the row it holds.
          keeps(named, "tabindex", "-1");
          keepsAttributes(named, last?.keys ?? {}, next.keys);
        };
        // Trees starts from the args the mount started with, and `changes` starts with
        // the latest args, which may be newer.
        show(undefined, args);
        yield* changes.pipe(
          Stream.zipWithPrevious,
          Stream.runForEach(([last, next]) =>
            Effect.sync(() =>
              show(
                Option.getOrElse(last, () => args),
                next,
              ),
            ),
          ),
          Effect.forkScoped,
        );

        // Each change to Trees' model, such as a key that moves focus or a letter typed
        // in search, reads only how many rows Trees shows, so what it costs doesn't grow
        // with the tree; a change of that number reads the fold of each folder of the
        // list, derived as the list arrives.
        const modelChanges = Stream.callback<void>((changed) =>
          Effect.acquireRelease(
            Effect.sync(() => {
              const stop = tree.subscribe(() => Queue.offerUnsafe(changed, undefined));
              Queue.offerUnsafe(changed, undefined);
              return stop;
            }),
            (stop) => Effect.sync(stop),
          ),
        );
        const listedFolders = changes.pipe(
          Stream.map((next) => next.files),
          Stream.changesWith((a, b) => a === b),
          Stream.map((files) => folders(files.map((file) => file.path))),
        );
        yield* modelChanges.pipe(
          Stream.map(() => tree.getVisibleCount()),
          Stream.changes,
          Stream.zipLatest(listedFolders),
          Stream.runForEach(([rows, listed]) =>
            Effect.sync(() => {
              const searching = tree.isSearchOpen();
              send(FileTreeMessage.CountedRows({ rows, searching }));
              if (searching) return;
              const held = listed.filter((folder) => directory(tree, folder));
              send(
                FileTreeMessage.ChangedFolds({
                  listed: held,
                  closed: held.filter(
                    (folder) => !directory(tree, folder)?.isExpanded(),
                  ),
                }),
              );
            }),
          ),
          Effect.forkScoped,
        );

        const signal = yield* Effect.abortSignal;
        const openFocused = () => {
          const item = tree.getFocusedItem();
          if (item && !item.isDirectory())
            send(FileTreeMessage.OpenedFile({ path: item.getPath() }));
        };
        node.addEventListener(
          "click",
          (event) => {
            // A modified click keeps its usual meaning, and a folder's press only
            // folds it.
            if (plainPress(event) && event.composedPath().some(isRow)) openFocused();
          },
          { signal },
        );
        // While search is open, Trees selects the focused match on Enter and stops
        // propagation without clicking the row button, so observe Enter in capture.
        node.addEventListener(
          "keydown",
          (event) => {
            if (
              !event.defaultPrevented &&
              !event.isComposing &&
              !event.repeat &&
              event.key === "Enter" &&
              !event.altKey &&
              !event.ctrlKey &&
              !event.metaKey &&
              !event.shiftKey &&
              tree.isSearchOpen()
            )
              openFocused();
          },
          { capture: true, signal },
        );
        // Trees scrolls its virtualized list and focuses with preventScroll. The row
        // can still lie outside Leaf's outer reading viewport, so that reveal goes to
        // the scrolling owner every widget uses. A row the user pressed is where they
        // aimed, so it stays there: focus arrives on the press's mousedown, and a reveal
        // there would move the row from under the pointer before the mouseup, which
        // would fall on another row and open neither.
        yield* Effect.acquireRelease(
          Effect.sync(() =>
            onCurrentLocation((place, cause) => {
              if (isRow(place) && stage.contains(place) && cause !== "press")
                scrollIntoView(place, { block: "nearest" });
            }),
          ),
          (stop) => Effect.sync(stop),
        );
      }),
    ),
);

const sameFolders = Schema.toEquivalence(Folders);

// The presses a row answers and Trees' arrows over its rows, which the browser and Trees
// run.
const FILE_KEYS: DrawnKeys<never> = {
  title: "In files",
  rows: [
    {
      id: "files.open",
      title: "Open file or toggle folder",
      keys: PRESS,
    },
    {
      id: "files.walk",
      title: "Move among files and folders",
      keys: ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"],
    },
  ],
};

export const FileTree = Html.component({
  name: "FileTree",
  props: FileTreeProps,
  model: FileTreeModel,
  message: FileTreeMessage,
}).make({
  init: ({ props }) => ({ rows: -1, found: true, closed: keptClosed(props) }),
  update: {
    ReachedNavigator: ($) => $.run(FocusSearch.make()),
    CountedRows: ($, { rows, searching }) =>
      $.evolve({ found: rows > 0, ...(searching ? {} : { rows }) }),
    // The folds of the listed folders replace the Model's for them, and the Model keeps
    // its own for every folder the list leaves out.
    ChangedFolds: ($, { listed, closed }) => {
      const reported = new Set(listed);
      const next = [
        ...$.model.closed.filter((folder) => !reported.has(folder)),
        ...closed,
      ].sort();
      if (sameFolders(next, [...$.model.closed].sort())) return $.model;
      const step = $.evolve({ closed: next });
      return $.props.id
        ? step.run(
            Kept.set(
              {
                id: $.props.id,
                name: "closed",
                scope: $.props.scope,
              },
              next,
            ),
          )
        : step;
    },
    OpenedFile: ($, { path }) => {
      const linked = Object.hasOwn($.props.attrs ?? {}, "for");
      const key = $.props.value?.value?.files.find((file) => file.path === path)?.key;
      return linked && key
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
    const { attrs } = h.props;
    const value = h.props.value?.value ?? null;
    const label = attrs?.label ?? "";
    const files = value?.files ?? [];
    const empty = !value
      ? "No files yet."
      : !files.length
        ? "No files."
        : !model.found
          ? "Nothing matches."
          : null;
    return drawRoot(h, (root) =>
      root.on("focus", FileTreeMessage.ReachedNavigator()).children(
        withKeys(h, FILE_KEYS, (keys) =>
          h.div
            .class("lf-file-tree lf-ui")
            .style({
              "--lf-file-tree-over": `${OVER}`,
              "--lf-file-tree-list": `${(model.rows < 0 ? files.length : model.rows) * ROW}px`,
            })
            .children(
              h.div
                .ref(TreeBox)
                .class("lf-file-tree-rows")
                .attr("hidden", files.length ? undefined : "")
                .onMount(
                  DrawTrees({
                    files,
                    ...(value?.current ? { current: value.current } : {}),
                    label,
                    closed: model.closed,
                    keys: keys.field,
                  }),
                ),
              // The tree's box is chrome, but its message that it holds no files is the
              // page's words, so a comment can point at it.
              empty
                ? h.p.class("lf-rows-empty").attr("data-lf-said", "").children(empty)
                : null,
            ),
        ),
      ),
    );
  },
});

export default defineWidget("lf-file-tree", FileTree, {
  kept: ["closed"],
});
