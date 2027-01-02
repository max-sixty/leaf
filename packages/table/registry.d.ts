/* Generated from registry.json by `leaf package types` — do not edit by hand. */
export type DataValues = { [key: string]: string | number | boolean | null | ReadonlyArray<string>; };
export type LfTable = { "mark": { kind: "unit"; detail: { "row": string; "answer": string | null; "recommended"?: string; }; action: { "row": string; "answer": string | null; "recommended"?: string; }; }; "done": { kind: "widget"; detail: Partial<{ "answered": { [key: string]: string; }; "changed": ReadonlyArray<string>; "left": { [key: string]: string | null; }; }> | { "value": null; }; action: { "answered": { [key: string]: string; }; "changed": ReadonlyArray<string>; "left": { [key: string]: string | null; }; } | { "value": null; }; }; };
export {};
