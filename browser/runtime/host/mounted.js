/* Compiled from mounted.ts by build/typescript.mjs; edit that file. */ /* The Leaf application this document mounted, for code that must reach it without
   loading it. `mountApplication` sets it once; a document Leaf doesn't serve never
   does. Effect UI widgets' services (effect-widget.js), the margin entries a view
   draws (effect-widget.js, `Contribute`), the public facade's mounted routes
   (widget-api.js), and the widget controller (host/widget-controller.js) read it, so
   none of them loads the application, and a call made on a Leaf page runs in the task
   of the input that asked rather than after a module load. The render gate and the
   suite read it too (check-api.js), for the routes under those services with every
   option the routes take. */

















































































































let current                            = null;

/** The mounted application, or null where none is. */
export const mounted = ()                            => current;

/** The mounted application, failing clearly when called before boot mounts it. */
export const requireMounted = ()                     => {
  if (!current) throw new Error("Leaf application has not been mounted");
  return current;
};

export const setMounted = (application                    ) => {
  current = application;
};
