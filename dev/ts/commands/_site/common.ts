/** Shared site-build assets and serving layer for `leaf-dev site`. */
import { BunServices } from "@effect/platform-bun";
import { Layer } from "effect";
import { LiveServingLayer } from "../../../../server/serving-layer.ts";

export const SOCIAL_CARD = "demo/session-card.png";
export const FILM = "film/uncut.mp4";

export const SiteServingLayer = LiveServingLayer.pipe(
  Layer.provideMerge(BunServices.layer),
);
