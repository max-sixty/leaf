/* The renderer of the page's annotations, which the document's entry loads ahead of boot
   for a page Leaf annotates (`entryModule` in server/serving/delivery.ts). Boot reads it
   here rather than importing it: a browser that holds the old page on screen through a
   reload paints at the first wait after the entry runs, and an import is a wait. */
import type * as AnnotationOverlay from "../annotations/annotation-overlay/index.js";

let renderer: typeof AnnotationOverlay | null = null;

export const provideAnnotationRenderer = (overlay: typeof AnnotationOverlay) => {
  renderer = overlay;
};

/** Null on a page that presents its own annotations, whose entry loads none. */
export const annotationRenderer = () => renderer;
