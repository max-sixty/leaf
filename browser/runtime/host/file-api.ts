/* Explicitly bound files belong to the host filesystem, outside page event state.
   This transport keeps their addresses within the current page, including samples,
   and applies the same delivery-generation gate as Leaf's other HTTP consumers.
   A captured document or export never gains write access to a live file. The state
   answer names each binding (`file_bindings.bound_files`), so `label` names a file
   before it is read, and holds the file as the source under the binding's id
   (`data.file_sources`), whose run moves with each write, so `watch` hears a file move
   on the page's own news rather than by reading it on a timer.

   `boundFile` reads what Leaf's state says of a file; `readFile` and `saveFile` ask
   the page's server, under a widget's `ReadFile` and `SaveFile` (effect-widget.js). */
import { pageUrl, serverReachable, serverReachableWith } from "../state/context.js";
import { LayerRefused, RequestError, requestJson } from "../transport/layer-client.js";
import { applicationState } from "../state/semantic-state.js";
import type { AtomRead } from "../base/state-atom.js";
import type { ServedFileSnapshot } from "../../types/contract.js";

async function request<T>(binding: string, options: RequestInit = {}): Promise<T> {
  if (!serverReachable()) throw new Error("File editing is available in live pages.");
  try {
    return await requestJson(
      pageUrl(`api/files/${encodeURIComponent(binding)}`),
      { cache: "no-store", ...options },
      "file",
    );
  } catch (error) {
    // Each failure reads as one sentence the editor can show and follow with its
    // own: the server's words where it gave any, and these where it gave none. A
    // request that got no answer rejects in the engine's words ("Failed to fetch",
    // "Load failed"), and a proxy's page names only a status.
    if (error instanceof LayerRefused)
      throw new Error("Leaf changed while accessing the file.", { cause: error });
    if (!(error instanceof RequestError))
      throw new Error("The page's server did not answer.", { cause: error });
    if (error.said === undefined)
      throw new Error(
        error.status < 400
          ? "The page's server answered in a form the page cannot read."
          : `The page's server answered HTTP ${error.status}.`,
        { cause: error },
      );
    throw error;
  }
}

// The server answers a binding the page lacks as no file, keeping the console clean
// for a designed state; the editor still shows it as unavailable.
export async function readFile(binding: string) {
  const file: ServedFileSnapshot | null = await request(binding);
  if (file === null) throw new Error(`No file is bound as '${binding}'.`);
  return file;
}

// Resolves the saved file, or a refusal in the server's own words, which wrote
// nothing, with the newer file where the file had moved on from `revision`. It
// rejects where the page can't write, and where no such answer came, when the save may
// have reached the file. A server fault (5xx) is no such answer: the server may have
// written the file and then failed, as a host that keeps the page elsewhere does when
// its store refuses the commit.
export async function saveFile(
  binding: string,
  snapshot: Pick<ServedFileSnapshot, "revision" | "text">,
): Promise<
  ServedFileSnapshot | { refused: string; current: ServedFileSnapshot | null }
> {
  try {
    return await request(binding, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(snapshot),
    });
  } catch (error) {
    // `request` passes on a `RequestError` only where the server said why.
    if (!(error instanceof RequestError) || error.status >= 500) throw error;
    return { refused: error.message, current: error.current ?? null };
  }
}

// Each binding's label through a selection of its own, so a reader of one file's label
// reads again only as that label moves.
const labels = new Map<
  string,
  ReturnType<typeof applicationState.select<string | null>>
>();
const labelOf = (binding: string) => {
  let label = labels.get(binding);
  if (!label) {
    label = applicationState.select(
      (root) => root.authoritative?.files[binding]?.label ?? null,
    );
    labels.set(binding, label);
  }
  return label;
};

/** What Leaf's state says of the file bound as `binding`. `writable`, `label` and
 * `beside` read through `get`, as they are read, so a widget's `inputs` follows only
 * what it reads of them there. */
export function boundFile(get: AtomRead, binding: string) {
  const label = labelOf(binding);
  return {
    get writable() {
      return serverReachableWith(get);
    },
    // The name the page shows for the file, a path below the folder holding every
    // file the page binds, or null before the server has named it or where the page
    // binds none.
    get label() {
      return get(label.atom);
    },
    // The address the page's own server answers a file at by its path from the bound
    // file's folder, such as a picture a README names, `../` included, or null where
    // the page can't reach its server's files, as in an export.
    beside: (path: string) =>
      serverReachableWith(get)
        ? pageUrl(
            `api/files/${encodeURIComponent(binding)}/beside?path=${encodeURIComponent(path)}`,
          )
        : null,
    // Calls back each time an adopted state answer carries a different label for this
    // binding, or a different run of its source, the tab's first answer included,
    // until the returned function stops it. A run says only that the file was
    // written; `readFile`'s revision says whether its text moved.
    watch(callback: () => void) {
      let subscribing = true;
      const stop = applicationState
        .select((root) => {
          // A source under the id is the file's only while the page grants it; a
          // publication under an unbound id is not.
          const name = root.authoritative?.files[binding]?.label;
          if (!name) return "";
          const file = Object.hasOwn(root.data.sources, binding)
            ? root.data.sources[binding]
            : null;
          return `${name}\n${file?.run ?? ""}`;
        })
        .subscribe(() => {
          if (!subscribing) callback();
        });
      subscribing = false;
      return stop;
    },
  };
}
