import "@observablehq/plot";

// Plot's Mark constructor (src/mark.js) sets these layout properties; styles.js
// supplies the optional accessible name. They are omitted from its declarations.
declare module "@observablehq/plot" {
  interface Mark {
    dx: number;
    dy: number;
    marginTop: number;
    marginRight: number;
    marginBottom: number;
    marginLeft: number;
    ariaLabel?: string | null | undefined;
  }
}

import "diff";

// createTwoFilesPatch forwards its options to diffLines, whose equals delegates
// to Diff.equals and honors a custom comparator (diff/libcjs/diff/base.js).
declare module "diff" {
  interface CreatePatchOptionsNonabortable {
    comparator?: (oldLine: string, newLine: string) => boolean;
  }
}
