/* Compiled from file-api.ts by build/typescript.mjs; edit that file. */ /* Explicitly bound files belong to the host filesystem, outside page event state.
   A captured document or export never gains write access to a live file. The state
   answer names each binding (server/source/file-bindings.ts, `grantedFiles`), so
   `label` names a file before it is read, and holds the file as the source under the
   binding's id (server/source/data.ts, `fileSources`), whose run moves with each write,
   so a reader of `run` hears a file move on the page's own news rather than by reading
   it on a timer.

   `boundFile` reads what Leaf's state says of a file; `fileRequestError` turns a
   failed file request from `ReadFile` or `SaveFile` (`host/leaf-services.ts`) into
   the one sentence the editor shows. */
import { Atom } from "/vendor/effect-ui.js";
import { pageUrl, serverReachableWith } from "../state/context.js";
import { LayerRefused, RequestError } from "../transport/server-client.js";
import { applicationState } from "../state/semantic-state.js";


/** One sentence the editor can show and follow with its own for a failed file request:
 *  the server's words where it gave any (`RequestError` with `said`), and these where
 *  it gave none. A request that got no answer rejects in the engine's words ("Failed to
 *  fetch", "Load failed"), and a proxy's page names only a status. */
export function fileRequestError(error         )        {
  if (error instanceof LayerRefused)
    return new Error("Leaf changed while accessing the file.", { cause: error });
  if (!(error instanceof RequestError))
    return new Error("The page's server did not answer.", { cause: error });
  if (error.said === undefined)
    return new Error(
      error.status < 400
        ? "The page's server answered in a form the page cannot read."
        : `The page's server answered HTTP ${error.status}.`,
      { cause: error },
    );
  return error;
}

// Each binding's label, and the run of its source, each a selection of its own, so a
// reader of one file's label or run reads again only as that one moves.
const labelOf = Atom.family(
  (binding        ) =>
    applicationState.select((root) => root.authoritative?.files[binding]?.label ?? null)
      .atom,
);
const runOf = Atom.family(
  (binding        ) =>
    applicationState.select((root) =>
      Object.hasOwn(root.data.sources, binding)
        ? (root.data.sources[binding]?.run ?? null)
        : null,
    ).atom,
);

/** What Leaf's state says of the file bound as `binding`. Each field reads through
 * `get` as it is read, so a widget's `inputs` follows only what it reads of them there. */
export function boundFile(get          , binding        ) {
  return {
    get writable() {
      return serverReachableWith(get);
    },
    // The name the page shows for the file, a path below the folder holding every
    // file the page binds, or null before the server has named it or where the page
    // binds none.
    get label() {
      return get(labelOf(binding));
    },
    // The run of the file's source, which moves each time the file is written, or null
    // while the page binds no such file or names no source for it: a source under the
    // id is the file's only while the page grants it. A run says only that the file was
    // written; `ReadFile`'s revision says whether its text moved.
    get run() {
      return get(labelOf(binding)) === null ? null : get(runOf(binding));
    },
    // The address the page's own server answers a file at by its path from the bound
    // file's folder, such as a picture a README names, `../` included, or null where
    // the page can't reach its server's files, as in an export.
    beside: (path        ) =>
      serverReachableWith(get)
        ? pageUrl(
            `api/files/${encodeURIComponent(binding)}/beside?path=${encodeURIComponent(path)}`,
          )
        : null,
  };
}
