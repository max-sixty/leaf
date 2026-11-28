// Compiled from command-declaration.ts by build/typescript.mjs; edit that file.
/* What a scope of keys and each of its commands declare, as a module hands them to
   the keyboard (dom/keyboard/bindings.js's header says what each field does): a
   command's fields, a scope's, the options and rows an element declares as its
   `lfCommands`, and the capability a declared scope gives. A module below the keyboard,
   such as the contribution normalizer, is handed these, so they stand here. The
   keyboard's own `Command` and `Scope` extend them with the routes a command offers and
   the scope it opens, which name the keyboard's register. A row a widget's view writes
   is bound to a node before the keyboard reads it (`writtenRows`).
*/

/** The row a widget wrote, by each row Leaf binds from it to a node (effect-widget.js,
 *  `Keys`), so a question asked of the written row, such as whether a press would run
 *  it (dom/keyboard/dispatch.js, `pressRuns`), is answered for the bound one. */
export const writtenRows = new WeakMap();
