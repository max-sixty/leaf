/* Compiled from overlay.ts by build/typescript.mjs; edit that file. */ /* The annotation overlay (annotation-overlay/index.js) as the annotations' other owners
   act through it, or null on a page that draws its own annotations. The overlay loads
   apart from the runtime, so nothing imports it
   (`.config/dependency-cruiser.mjs`, `core-independent-of-overlay`): the application
   stands it here once it has loaded, before any owner acts. */






















export let overlay                 = null;
export const standOverlay = (loaded                ) => {
  overlay = loaded;
};
