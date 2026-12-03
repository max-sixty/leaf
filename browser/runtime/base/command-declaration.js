/* Compiled from command-declaration.ts by build/typescript.mjs; edit that file. */ /* What a scope of keys and each of its commands declare, as a module hands them to
   the keyboard (dom/keyboard/bindings.js's header says what each field does): a
   command's fields, a scope's, the options and rows an element declares as its
   `lfCommands`, and the capability a declared scope gives. A module below the keyboard,
   such as the contribution normalizer, is handed these, so they stand here. The
   keyboard's own `Command` and `Scope` extend them with the routes a command offers and
   the scope it opens, which name the keyboard's register.
*/




// A field that may follow the page: a value, or a function of the page read through the
// `get` it is given, so whatever reads the field reads it again as what it read moves.

/** Fields a widget command row may declare (`effect-widget.ts`, `DrawnRow`). Chrome-only
 *  fields stay on `CommandFields` below rather than leaking into the widget contract. */







































































export {};
