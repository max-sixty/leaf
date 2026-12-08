/* The module face of the input clock that delivery starts before first paint. */
export const inputs = Reflect.get(window, Symbol.for("leaf.inputs")) as DocumentInputs;
