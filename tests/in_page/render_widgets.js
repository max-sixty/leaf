/* Compiled from render_widgets.ts by build/typescript.mjs; edit that file. */ /* What tests/journeys/test_render_widgets.py does inside the page. */
let release                      = null;
let reply                             = null;

/** A field of a message on the sample's port, if it has one. */
const field = (message         , name        )          =>
  typeof message === "object" && message !== null
    ? Reflect.get(message, name)
    : undefined;

/** Hold the page's next request that its sample put the user back where they stood
 *  (`restore-current-location`, base/sample-protocol.ts), on the port the host
 *  publishes on the entry (`lfDocumentPort`), until `releaseRestore` sends it; once the
 *  sample answers, `restoreReply` says what. */
export function holdRestore()       {
  const entry = document.querySelector                   ("script[data-lf-entry]");
  const port = entry?.lfDocumentPort;
  if (!port) throw new Error("the page hosts no sample port");
  const post = port.postMessage;
  release = null;
  reply = null;
  // Either form of the port's `postMessage`, sent on as it came.

  const send = (message         , options      ) =>
    void Reflect.apply(post, port, [message, options]);
  port.postMessage = (message         , options       ) => {
    if (field(message, "method") !== "restore-current-location")
      return send(message, options);
    port.postMessage = post;
    release = () => {
      const answered = ({ data }                       ) => {
        if (
          field(data, "type") !== undefined ||
          field(data, "id") !== field(message, "id")
        )
          return;
        port.removeEventListener("message", answered);
        reply = { result: field(data, "result") };
      };
      port.addEventListener("message", answered);
      send(message, options);
    };
  };
}

/** Whether `holdRestore` holds a request. */
export function holdsRestore()          {
  return release !== null;
}

/** Send the request `holdRestore` held. */
export function releaseRestore()       {
  if (!release) throw new Error("no restore is held");
  release();
}

/** What the sample answered the released request, or null before it has. */
export function restoreReply()                             {
  return reply;
}
