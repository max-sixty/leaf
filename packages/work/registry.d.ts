/* Generated from registry.json by `leaf package types` — do not edit by hand. */
export type LfMyWork = {};
export type LfAgentWork = {};
export type LfWorkPlan = {};
export type LfOpenItems = { "dismiss": { kind: "widget"; detail: { "value": ReadonlyArray<string>; } & { "removed"?: { [key: string]: string; }; } | { "value": null; }; action: { "value": ReadonlyArray<string>; }; }; "clear": { kind: "widget"; detail: Partial<{ "finished": ReadonlyArray<string>; }>; action: { "finished": ReadonlyArray<string>; }; }; "act": { kind: "unit"; detail: { "item": string; "action": "take" | "reverse"; }; action: { "item": string; "action": "take" | "reverse"; }; }; };
export type LfOpenItem = {};
export {};
