/* The page's recording, and the view that plays it, mounted in a dialog of this module's
   own until About this page has one. */
import { Effect, Exit, Scope } from "/vendor/effect-ui.js";
import {
  documentContextFor,
  mountRoot,
  PlaybackView,
  recorderAtom,
  until,
} from "/runtime/check-api.js";

/** Settles once the page records. */
export const recording = () => until((get) => get(recorderAtom)).then(() => true);
/** Everything the last half minute's recording says, its strip included. */
export const takenText = async () =>
  JSON.stringify((await until((get) => get(recorderAtom))).take());

/** Takes the last half minute and opens it. Returns the step that closes it. */
export async function openPlayback() {
  const recorder = await until((get) => get(recorderAtom));
  const dialog = document.createElement("dialog");
  Object.assign(dialog.style, { width: "90vw", height: "90vh", maxWidth: "none" });
  const box = document.createElement("div");
  box.style.height = "100%";
  dialog.append(box);
  const taken = recorder.take()!;
  document.querySelector(".lf-chrome")!.append(dialog);
  const scope = Scope.makeUnsafe();
  await Effect.runPromise(
    mountRoot(PlaybackView, { recording: taken }, box, { key: "playback" }).pipe(
      Effect.provideContext(documentContextFor(document)),
      Effect.provideService(Scope.Scope, scope),
    ) as Effect.Effect<unknown>,
  );
  dialog.showModal();
  dialog.addEventListener("close", () => {
    Effect.runFork(Scope.close(scope, Exit.void));
    dialog.remove();
  });
}
