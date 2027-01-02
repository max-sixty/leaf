/* Generated from registry.json by `leaf package types` — do not edit by hand. */
export type DataPlaywrightTraceBox = { "x": number; "y": number; "width": number; "height": number; };
export type DataPlaywrightTraceNode = { "path": string; "role": string | null; "name": string | null; "text": string | null; "box": DataPlaywrightTraceBox | null; };
export type DataPlaywrightTraceTree = { "timestamp": number; "nodes": ReadonlyArray<DataPlaywrightTraceNode>; };
export type DataPlaywrightTracePhase = { "pageId": string; "timestamp": number; "imageId": string | null; "tree": DataPlaywrightTraceTree | null; };
export type DataPlaywrightTracePoint = { "x": number; "y": number; };
export type DataPlaywrightTraceViewport = { "width": number; "height": number; };
export type DataPlaywrightTraceInput = { "selector": string | null; "key": string | null; "point": DataPlaywrightTracePoint | null; "viewport": DataPlaywrightTraceViewport | null; } | null;
export type DataPlaywrightTraceAction = { "id": string; "stream": string; "callId": string; "pageId": string | null; "title": string; "groups"?: ReadonlyArray<string>; "method": string; "input": DataPlaywrightTraceInput; "startTime": number; "endTime": number | null; "error": string | null; "phases": { "before"?: DataPlaywrightTracePhase; "action"?: DataPlaywrightTracePhase; "after"?: DataPlaywrightTracePhase; }; };
export type DataPlaywrightTraceImage = { "id": string; "pageId": string; "stream": string; "timestamp": number; "kind": "frame"; "url": string; "width": number; "height": number; "callId": null; "phase": null; } | { "id": string; "pageId": string; "stream": string; "timestamp": number; "kind": "checkpoint"; "url": string; "width": number; "height": number; "callId": string; "phase": "before" | "action" | "after"; };
export type DataPlaywrightTracePage = { "id": string; "stream": string; "pageId": string; };
export type DataPlaywrightTraceStream = { "id": string; "origin": string; "playwrightVersion": string | null; "wallTime": number | null; "monotonicTime": number | null; };
export type DataPlaywrightTrace = { "archive": { "sha256": string; "format": 9 | 10; }; "viewerUrl"?: string; "streams": ReadonlyArray<DataPlaywrightTraceStream>; "pages": ReadonlyArray<DataPlaywrightTracePage>; "actions": ReadonlyArray<DataPlaywrightTraceAction>; "images": ReadonlyArray<DataPlaywrightTraceImage>; };
export type LfTrace = {};
export type LfTraceBookmark = {};
export type LfTraceCompare = {};
export {};
