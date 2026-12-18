/* The shipped package reader's presentation, put where a test's scripts reach it
   (`package_workspace` with `control_reader`, tests/render_cases_interaction.py). */
import { getService, provideDocumentLayer, ThreadActions } from "/runtime/check-api.js";
import { Layer } from "/vendor/effect-ui.js";

/** Hand each presentation a reader registers on this document to the window as
 *  `packageReader`: its spec, whose `parts`, `held` and `reveal` the presentation
 *  calls through the reader, so a test that replaces one on the reader steers it, and
 *  the presentation Leaf returned, as `presentation`. The reader's module calls this
 *  before it defines its widget. */
export function exposeReader(): void {
  const previous = getService(ThreadActions);
  type Spec = Parameters<typeof previous.registerThreadPresentation>[1];
  type Presentation = ReturnType<typeof previous.registerThreadPresentation>;
  provideDocumentLayer(
    document,
    Layer.succeed(ThreadActions, {
      ...previous,
      registerThreadPresentation: (owner, spec) => {
        const reader: Spec & { presentation: Presentation | null } = {
          ...spec,
          presentation: null,
        };
        Object.assign(window, { packageReader: reader });
        const presentation = previous.registerThreadPresentation(owner, {
          ...spec,
          parts: (get) => reader.parts(get),
          held: (collection) => reader.held?.(collection),
          reveal: (...args) => reader.reveal(...args),
        });
        reader.presentation = presentation;
        return presentation;
      },
    }),
  );
}
