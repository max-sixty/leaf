import { DevTools } from "@effect/ui-devtools";

// Leaf's floating panel stands at the foot of the window.
export const devToolsLayer = DevTools.layer({ position: "TopRight" });
