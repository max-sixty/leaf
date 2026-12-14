/* Compiled from composition-input.ts by build/typescript.mjs; edit that file. */ /* What a view that draws its own text field asks of the composition input it wires
   (annotations/composing/input.js, `wireInput`): the options it passes and the seam the
   wiring hands back. A thread's reply box and a message's rewrite wire their own fields
   from below the composer, so the contract is named here. */







/** A field that may follow the page: a value, or a function of the page read through the
 *  `get` it is given, so whatever reads the field reads it again as what it read moves. */

/** What a field holds as data another field takes up: its words, with whatever else its
 *  kind keeps, as `<leaf-text>` keeps its caret and undo history
 *  (annotations/composing/text-field.js, `FieldHeld`). */


/** The text field the wiring takes, a `leaf-text` (annotations/composing/text-field.js),
 * by what the wiring reads of it and does to it. */





















/** How a box's owner draws words of its own in the placeholder, as the panel's field
 *  draws a held key's chip, from the words' data: one function for the owner's life,
 *  which draws no handler. */

/** Words of the owner's own, which the placeholder draws with `view` and compares as
 *  `data`, so equal words draw nothing. Made with `hint`, which checks that the two go
 *  together (annotations/composing/field-frame.js). */

/** Words a box's placeholder says: plain words, or the owner's own. */









































/** An image upload a box started whose bytes haven't all reached the server: the paths
 *  the server gives them, the user's word on seeing the image once it lands, and whether
 *  another draft has come to the box since, which leaves the image nowhere to land. The
 *  box holding it shows it busy and lands it; a box that goes hands it to the next
 *  (`handOver`, `takeOver`), and the box that lands it says whether it attached
 *  (`settle`), which `landed` answers. */





























export {};
