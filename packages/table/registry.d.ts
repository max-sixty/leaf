/* Generated from registry.json by `leaf package types` — do not edit by hand. */
export type LfTable = { "mark": { kind: "unit"; detail: { "row": string; "answer": string | null; }; action: { "row": string; "answer": string | null; }; }; "done": { kind: "widget"; detail: Partial<{ "answered": { [key: string]: string; }; "changed": ReadonlyArray<string>; "left": { [key: string]: string | null; }; }> | { "value": null; }; action: { "answered": { [key: string]: string; }; "changed": ReadonlyArray<string>; "left": { [key: string]: string | null; }; } | { "value": null; }; }; };
export {};
