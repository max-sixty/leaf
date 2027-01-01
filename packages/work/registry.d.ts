/* Generated from registry.json by `leaf package types` — do not edit by hand. */
export type LfOpenItems = { "dismiss": { kind: "widget"; detail: { "value": ReadonlyArray<string>; }; action: { "value": ReadonlyArray<string>; }; }; "clear": { kind: "widget"; detail: Partial<{ "finished": ReadonlyArray<string>; }>; action: { "finished": ReadonlyArray<string>; }; }; "act": { kind: "unit"; detail: { "item": string; "action": "take" | "reverse"; }; action: { "item": string; "action": "take" | "reverse"; }; }; };
export {};
