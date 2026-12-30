/* A page-owned worktree adapter preserves the source record's stable identity
 * and provenance. Native details owns disclosure; Leaf owns item comments. */
import { Html, Schema } from "/vendor/effect-ui.js";
import {
  itemMarks,
  defineWidget,
  renderHost,
  InputReading,
  widgetProps,
} from "/runtime/effect-widget.js";

// A worktree's snapshot; the source's value maps each element's id to one.
/**
 * @typedef {{
 *   readonly branch: string;
 *   readonly base: string;
 *   readonly head: string;
 *   readonly ahead: number;
 *   readonly behind: number;
 *   readonly additions: number;
 *   readonly deletions: number;
 *   readonly commits: number;
 *   readonly tests: string;
 *   readonly observedAt: string;
 *   readonly files?: string;
 *   readonly diff?: string;
 * }} Worktree
 */

const TestTree = Html.component({
  name: "TestTree",
  props: Schema.Struct({
    ...widgetProps,
    value: Schema.optional(
      /** @type {ReturnType<typeof InputReading<Readonly<Record<string, Worktree>>>>} */ (
        InputReading()
      ),
    ),
  }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: {},
  view: (h) => {
    const id = h.props.id ?? "";
    const view = h.props.value?.value ?? null;
    const record = view && id && Object.hasOwn(view, id) ? view[id] : undefined;
    const present = record !== undefined;
    return renderHost(h, (root) =>
      root.children(
        h.details
          .class("atlas-tree")
          .attrs(
            itemMarks(id, h.props.value?.origin ?? null, {
              identity: present ? id : undefined,
            }),
          )
          .children(
            h.summary.children("Worktree evidence"),
            record
              ? [
                  h.dl
                    .class("lf-facts")
                    .children(
                      h.dt.children("Branch"),
                      h.dd.children(record.branch),
                      h.dt.children("Revision"),
                      h.dd.children(`${record.base}…${record.head}`),
                      h.dt.children("Against base"),
                      h.dd.children(
                        `↑${record.ahead} ↓${record.behind} · +${record.additions} −${record.deletions} · ${record.commits} commits`,
                      ),
                      h.dt.children("Tests"),
                      h.dd.children(record.tests),
                      h.dt.children("Observed"),
                      h.dd.children(
                        h.time
                          .attr("datetime", record.observedAt)
                          .children(record.observedAt),
                      ),
                    ),
                  h.h4.children("Files"),
                  h.pre.children(record.files ?? "No files recorded."),
                  h.h4.children("Diff"),
                  h.pre.children(record.diff ?? "No diff recorded."),
                ]
              : h.p.children("No worktree snapshot."),
          ),
      ),
    );
  },
});

export default defineWidget("lf-test-tree", TestTree);
