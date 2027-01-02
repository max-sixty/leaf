/* Generated from registry.json by `leaf package types` — do not edit by hand. */
export type DataUnifiedDiff = string | { "files": ReadonlyArray<{ "path": string; "patch": string; "before"?: string; }>; };
export type DataCalldiffNode = { "key": string; "label": string; "status": "same" | "added" | "removed"; "kind"?: "call" | "branch"; "file"?: string; "line"?: number; "endLine"?: number; "children": ReadonlyArray<DataCalldiffNode>; };
export type DataCalldiff = { "mode": "diff"; "from": string; "to": string; "message"?: string; "trees": ReadonlyArray<{ "entry": string; "tree": DataCalldiffNode; }>; };
export type DataTextDocument = string | { "key"?: string; "name": string; "text": string; "revision"?: string; };
export type DataFileList = { "files": ReadonlyArray<{ "path": string; "key"?: string; "status"?: "added" | "modified" | "deleted" | "renamed"; "additions"?: number; "deletions"?: number; }>; "current"?: string; };
export type LfDiff = {};
export type LfProseDiff = {};
export type LfCallDiff = {};
export type LfWorktreeDiffs = {};
export type LfWorktree = {};
export type LfDiffNote = {};
export {};
