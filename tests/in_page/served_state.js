/* Compiled from served_state.ts by build/typescript.mjs; edit that file. */ /* The state a page's server serves, for the modules that ask something of it. */


/** The state served at `path`. */
export const servedState = async (path        )                       =>
  (await (await fetch(path)).json())               ;
