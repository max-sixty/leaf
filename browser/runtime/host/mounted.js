/* Compiled from mounted.ts by build/typescript.mjs; edit that file. */ /* The routes the Leaf application builds over its own state as it starts, such as the
   thread actions and a widget's dispatch. `mountApplication` sets them once, before
   the boot draws the page, loads a widget's module or runs the page's `<script>`
   elements (leaf.js); reading them before then throws. */







































































let current                            = null;

/** The mounted application, failing clearly when called before boot mounts it. */
export const mounted = ()                     => {
  if (!current) throw new Error("Leaf application has not been mounted");
  return current;
};

export const setMounted = (application                    ) => {
  current = application;
};
