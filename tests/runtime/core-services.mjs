/* Shared core Effect service Layers for Node runtime tests. Importing this module is
   inert so tests that stage served `<meta>`/`<link>` metadata first can build the
   document's services afterward via `provideCoreServices()`. */
import { Layer } from "/vendor/effect-ui.js";
import { provideDocumentLayer } from "/runtime/base/document-context.js";
import { seatLayer } from "/runtime/host/widget-seat.js";
import { DocumentConfig } from "/runtime/state/context.js";
import { Presence } from "/runtime/state/presence.js";
import { leafHttpLayer } from "/runtime/transport/http.js";
import { Traffic } from "/runtime/transport/traffic.js";
import { InteractionLog } from "/runtime/transport/interaction-log.js";
import { Notifications } from "/runtime/transport/notifications.js";
import { Errors } from "/runtime/transport/errors.js";
import { LayerClient } from "/runtime/transport/layer-client.js";
import { Drafts } from "/runtime/records/drafts.js";
import { LiveLeaves } from "/runtime/host/live-leaves.js";
import { SampleRuntime } from "/runtime/host/sample.js";

export function makeCoreServicesLayer(doc = document) {
  const foundation = Layer.mergeAll(
    DocumentConfig.layer(doc),
    leafHttpLayer,
    Presence.layer,
    Traffic.layer(),
    seatLayer,
  );
  const telemetry = Layer.mergeAll(
    InteractionLog.layer,
    Notifications.layer,
    LiveLeaves.layer,
  ).pipe(Layer.provideMerge(foundation));
  const errors = Errors.layer.pipe(Layer.provideMerge(telemetry));
  const client = LayerClient.layer.pipe(Layer.provideMerge(errors));
  return Layer.mergeAll(Drafts.layer, SampleRuntime.layer).pipe(
    Layer.provideMerge(client),
  );
}

export function provideCoreServices(doc = document) {
  return provideDocumentLayer(doc, makeCoreServicesLayer(doc));
}
