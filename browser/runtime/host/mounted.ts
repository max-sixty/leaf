/* The Leaf application this document mounted, for code that must reach it without
   loading it. `mountApplication` sets it once; a document Leaf doesn't serve never
   does. Effect UI widgets' services (widget-services.js) and the margin entries a view
   draws (effect-widget.js, `Margin`) read it, so a widget there loads none of the
   application, and a call made on a Leaf page runs in the task of the input that asked
   rather than after a module load. The render gate and the suite read it too
   (check-api.js), for the routes under those services with every option the routes
   take. */
import type { ServiceRoutes } from "./application.js";
import type { showHeldReadings } from "../records/thread/held-news.js";
import type { readFile, saveFile } from "./file-api.js";
import type { fetchConnection } from "./http-api.js";
import type { generate } from "./llm-api.js";
import type { draft } from "../records/draft-delivery.js";
import type { registerContribution } from "../features/contributions.js";

export type MountedApplication = ServiceRoutes & {
  showHeldReadings: typeof showHeldReadings;
  generate: typeof generate;
  fetchConnection: typeof fetchConnection;
  readFile: typeof readFile;
  saveFile: typeof saveFile;
  draft: typeof draft;
  registerContribution: typeof registerContribution;
};

let current: MountedApplication | null = null;

/** The mounted application, or null where none is. */
export const mounted = (): MountedApplication | null => current;

export const setMounted = (application: MountedApplication) => {
  current = application;
};
