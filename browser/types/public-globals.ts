// Public global declarations shared by Leaf's runtime and external package type checks
// (`browser/types/tsconfig.json` and `build/browser/public-types.ts`).
export {};

declare global {
  /** The closed set of control roles, each with one face (read `browser/runtime/shared/control-faces.ts`). */
  type LeafActionRole =
    | "symbol"
    | "word"
    | "commit"
    | "mark"
    | "inline"
    | "row"
    | "answer"
    | "entry"
    | "reaction"
    | "response"
    | "gutter"
    | "picture"
    | "fold"
    | "proxy";

  interface Element {
    /** The authored `SourceElement` this element was drawn from, and for a widget's
     *  `<tag>`, the data its host hands the widget, its module's `standIn` option,
     *  whether it answers `Leaf` `Show` requests (`shows`), and the atom by which a
     *  reader of the page tells the host of its drawing: every element `renderSource`
     *  draws (`readings/authored-tree.js`, `withSource`). The runtime reads it through
     *  `drawnFrom`, `isWidgetTag`, `standInsFor` and `answersShows`, and a package
     *  through `drawnFrom` (`base/ui-marks.js`). */
    lfDrawn?: Readonly<{
      source: import("../runtime/state/page-source.js").SourceElement;
      widget?:
        | Readonly<{
            data: Readonly<Record<string, unknown>>;
            standIn: import("../runtime/state/widget-output.js").StandIn | undefined;
            shows: boolean;
            refusal?:
              | import("effect/reactivity").Atom.Writable<string | null>
              | undefined;
          }>
        | undefined;
    }>;
    /** A visual's parts where its `data-lf-part` marks don't say them, read as each
     * reading of the visual asks (`state/visual-parts.js`). */
    lfParts?: import("../runtime/state/visual-parts.js").Parts | undefined;
    /** The fields of a form a widget records, by the name its verb records each under, with
     * the controls that hold it and the value it starts on. Undo names and goes to the
     * controls an act changed (`records/recorded-settings.js`). */
    lfFields?:
      | (() => ReadonlyMap<
          string,
          {
            readonly controls: readonly (
              | HTMLInputElement
              | HTMLSelectElement
              | HTMLTextAreaElement
            )[];
            readonly start: unknown;
          }
        >)
      | undefined;
  }
}
