/* The page's own code, drawn by the language each `<code>` names
   (syntax-tokens.js, `codeLanguage`): a block colored by its grammar (syntax.js), a
   formula typeset (formulas.js), and every block's lines boxed so their wrapped rows
   hang from each line's indent (code-lines.js). One pass, which whatever places markup
   runs over what it placed: the page's draw (readings/authored-tree.js, `CodeBlock`), a
   message's draw and a widget's own draw (extending-leaf.md, "Connection and Effect
   lifetimes"), such as a draft's repaint of its body. The lines are boxed first, so the
   tokens land in their lines. Syntax highlighting paints only connected blocks
   (syntax.js), so dress markup once it stands in the page. */
import {
  Component,
  Context,
  Effect,
  FiberHandle,
  Layer,
  type Scope,
  Stream,
} from "/vendor/effect-ui.js";
import { withRenderingHold } from "../base/rendering.js";
import { attachApplicationPresentation } from "../state/semantic-state.js";
import { ServerClient } from "../transport/server-client.js";
import { boxLines } from "./code-lines.js";
import { clearHighlights, highlightBlocks } from "./syntax.js";
import { typesetFormulas } from "./formulas.js";

/** Dresses the code and formulas under `root`, and resolves to its release, which takes
 *  off the coloring the dressing painted there: a Mount that dresses its own nodes
 *  releases it as its scope closes, since the coloring outlives the nodes it paints
 *  until released. A page script may leave it unreleased. */
export const highlightCode = (
  root: Document | DocumentFragment | Element,
  reportError?: (err: unknown, context: string) => void,
): Promise<() => void> => {
  boxLines(root);
  return Promise.all([
    highlightBlocks(root, reportError),
    typesetFormulas(root, reportError),
  ]).then(() => () => clearHighlights(root));
};

/** Runs work that finishes what a draw placed, holding the page's presentation and its
 *  rendering until the work ends: the presentation of the widget whose seat stands
 *  nearest in the tree that drew it, or the page's where none does. */
export class FinishDrawing extends Context.Service<
  FinishDrawing,
  <A, E, R>(work: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
>()("leaf/FinishDrawing") {}

/** Finishes what is drawn while holding `region` of the page's presentation. */
export const finishDrawingLayer = (region: string) =>
  Layer.succeed(FinishDrawing, (work) =>
    Effect.acquireUseRelease(
      Effect.sync(() => attachApplicationPresentation(region)),
      () => withRenderingHold(work),
      (release) => Effect.sync(release),
    ),
  );

/** The body of a Mount that dresses `element` each time a draw changes its markup, after
 *  `place` has put the new markup there. A later draw's dressing takes the place of one
 *  still under way. */
export const dressEach = <Args>(
  element: Element,
  changes: Stream.Stream<Args>,
  place: (args: Args) => void = () => {},
): Effect.Effect<Component.Noop, never, FinishDrawing | ServerClient | Scope.Scope> =>
  Effect.gen(function* () {
    const finish = yield* FinishDrawing;
    const serverClient = yield* ServerClient;
    const reportError = (err: unknown, context: string) =>
      serverClient.reportPageError(err, context);
    const dressing = yield* FiberHandle.make();
    yield* Effect.addFinalizer(() => Effect.sync(() => clearHighlights(element)));
    yield* Stream.runForEach(changes, (args) => {
      place(args);
      return FiberHandle.run(
        dressing,
        finish(Effect.promise(() => highlightCode(element, reportError))),
      );
    });
    return Component.noop;
  });
