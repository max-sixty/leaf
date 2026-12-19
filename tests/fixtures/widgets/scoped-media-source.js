/* Compiled from scoped-media-source.ts by build/typescript.mjs; edit that file. */ /* A page's own script that points the `#from-api` video at a recording through the
 * widget API's address for page media (`scopedMediaUrl`), as an author's code sets a
 * player's source. */
import { scopedMediaUrl } from "/runtime/widget-api.js";

const video = document.querySelector("#from-api");
if (!(video instanceof HTMLVideoElement))
  throw new Error("the page has no #from-api video");
video.src = scopedMediaUrl("/media/2930ad3df7819c50.mp4?ignored=1");
