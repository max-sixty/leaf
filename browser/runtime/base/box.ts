/* A box by its four edges in one frame's pixels, as a measurement gives it, the
   rectangle arithmetic reads it (lib/rect.js, shared/rect.js) and a message or a preview
   carries it. */

export type Box = { left: number; right: number; top: number; bottom: number };
