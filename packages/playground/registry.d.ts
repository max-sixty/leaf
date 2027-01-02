/* Generated from registry.json by `leaf package types` — do not edit by hand. */
export type DataValues = { [key: string]: string | number | boolean | null | ReadonlyArray<string>; };
export type LfPlayground = { "choose": { kind: "widget"; detail: Partial<{ "values": { [key: string]: unknown; }; "changed": ReadonlyArray<string>; "says"?: { [key: string]: string; }; }> | { "value": null; }; action: { "values": { [key: string]: unknown; }; "changed": ReadonlyArray<string>; "says"?: { [key: string]: string; }; } | { "value": null; }; }; "tune": { kind: "widget"; detail: Partial<{ "values": { [key: string]: unknown; }; "scripted"?: ReadonlyArray<string>; }>; action: { "values": { [key: string]: unknown; }; "scripted"?: ReadonlyArray<string>; }; }; };
export {};
