/* Compiled from sample-protocol.ts by build/typescript.mjs; edit that file. */ /* Values carried by the private sample port. The host and the child own both ends;
   authored navigation retires the port rather than changing its protocol. */



/** An image of a part of the page, as `pageImage` makes it (host/page-image.js) and the
 * port's `image` answers with it. */


/** Root attributes and CSS custom properties supplied by the embedding widget. */









/** The port a sample's handshake connected and the settings its host offered with it
 *  (bootstrap.js). */


/** A block's height, or `null` while its document has no width to lay out at. */










































































// What a sample shows: a declared template or a whole document, as a block or a window.































/** A live sample's spent reading step, handed on to the containing page
 *  (`host/sample.ts` -> `panel/reading-steps.ts`) without eagerly importing the sample
 *  host. */





const stepListeners = new Set                            ();
export const emitSampleStep = (step            ) => {
  for (const listener of [...stepListeners]) listener(step);
};
export const onSampleStep = (listener                            ) => {
  stepListeners.add(listener);
  return () => {
    stepListeners.delete(listener);
  };
};
