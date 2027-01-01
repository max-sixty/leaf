/* Generated from registry.json by `leaf package types` — do not edit by hand. */
export type DataChoice = { "value": string; "options": ReadonlyArray<{ "value": string; "label": string; }>; "disabled": boolean; };
export type DataFileList = { "files": ReadonlyArray<{ "path": string; "key"?: string; "status"?: "added" | "modified" | "deleted" | "renamed"; "additions"?: number; "deletions"?: number; }>; "current"?: string; };
export type DataTextDocument = string | { "key"?: string; "name": string; "text": string; "revision"?: string; };
export type DataSourceLines = string;
export type LfOptions = { "choose": { kind: "widget"; detail: { "value": ReadonlyArray<string>; "words"?: ReadonlyArray<string>; } | { "value": null; }; action: { "value": ReadonlyArray<string>; "words"?: ReadonlyArray<string>; } | { "value": null; }; }; "mark": { kind: "widget"; detail: { "value": ReadonlyArray<string>; "words"?: ReadonlyArray<string>; }; action: { "value": ReadonlyArray<string>; "words"?: ReadonlyArray<string>; }; }; };
export type LfBoard = { "move": { kind: "position"; detail: { "value": string; "unit": string; "rank": string; }; action: { "value": string; "unit": string; "rank": string; }; }; };
export type LfDraft = { "edit": { kind: "widget"; detail: { "value": string; "unmerged"?: ReadonlyArray<{ "was": string; "now": string; }>; }; action: { "value": string; "unmerged"?: ReadonlyArray<{ "was": string; "now": string; }>; }; }; };
export {};
