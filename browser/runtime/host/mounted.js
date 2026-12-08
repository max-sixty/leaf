/* Compiled from mounted.ts by build/typescript.mjs; edit that file. */ /* The routes the Leaf application this document mounted builds over its own state, for
   code that must reach them without loading the application: the thread actions, a
   widget's dispatch and the other closures `mountApplication` composes from the
   collaborators it constructs. A function a module owns is imported from that module,
   which a page evaluates once however many entries name it (build/runtime-bundle.mjs),
   so none passes through here. `mountApplication` sets the application once, before
   the boot draws the page, loads a widget's module or runs the page's `<script>`
   elements (leaf.js), and reading it before then throws. Leaf's widget services
   (leaf-services.js), the thread widget API (threads.js) and the public facade
   (widget-api.js) read it, so none of them loads the application, and a call runs in
   the task of the input that asked rather than after a module load. The render gate
   and the suite read it too (check-api.js), for the routes under those services with
   every option the routes take. */






































































let current                            = null;

/** The mounted application, failing clearly when called before boot mounts it. */
export const mounted = ()                     => {
  if (!current) throw new Error("Leaf application has not been mounted");
  return current;
};

export const setMounted = (application                    ) => {
  current = application;
};
