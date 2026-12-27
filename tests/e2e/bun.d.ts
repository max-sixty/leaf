/** Bun as these specs' compile sees it. The server modules they import name it, and
 *  `check:server` types those; `@types/bun` itself would replace the DOM's event types. */
declare const Bun: any;
declare module "bun:ffi" {
  export type Pointer = any;
  export const dlopen: any;
  export const FFIType: any;
  export const ptr: any;
  export const read: any;
}
