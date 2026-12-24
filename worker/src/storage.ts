/** Durable page records and their Python-produced, dormant delivery publication.
 *
 * Python stages one successor per page under its append lease, uploads missing
 * content-addressed chunks, then commits the returned content identity to atomically
 * publish the stored files and captured HTTP 200 responses. The identity describes
 * content, not a prepare attempt: preparing identical content keeps the same identity.
 * Committed records, staged successors and in-flight delivery/restore streams are the
 * complete set of chunk owners. Replacing or committing a stage reclaims unused
 * bytes; an interrupted upload retains at most one successor until that page retries.
 * This owner never interprets the log, computes widget state or infers activity.
 * A page's drafts store is a record of its own, the store of record, which Python
 * replaces whole with each write before it answers the write (`saveDrafts`,
 * `save_drafts` in `worker/leaf_website/storage.py`). A save names the store and
 * version it replaces, and is taken only over that, so a save that arrives late, as
 * one whose answer the container never heard, finds a newer store and changes
 * nothing; the answer is the store held, which the container then works from. No page
 * commit carries it, so no commit puts an older store back, and a saved `api/drafts`
 * answer, or the one news event a saved `api/news` stream says, is served with the
 * stored drafts in place of those it was captured with. Each drafts store is kept under the `format` of the drafts record it
 * was written at (the manifest's `drafts_format`), and a release reads and replaces
 * only the stores at its own format, as a local Leaf reads only the
 * `drafts@<since>.json` of its own shape (`state.Record`). So a release whose Leaf
 * changed the drafts' shape finds no store for a page, and a release back at the
 * earlier shape finds that store as it was left.
 * GET /records is one uncompressed TAR snapshot: records.json first contains the
 * committed file descriptors and each page's drafts store; each referenced chunk
 * follows once as a regular file named by its hex digest. Capture and stream
 * retention share one synchronous reading. The container consumes the snapshot
 * before replacing any local inputs.
 * A page's record is its whole page directory as the session left it, every revision
 * it reads included, so a later release at the same page protocol restores and serves
 * it as a local Leaf serves a page an earlier Leaf wrote. A captured response names the
 * assets of the release whose container captured it, so the store keeps that release
 * beside each committed page and serves the page's responses only to it; under another
 * release the request wakes the container, which serves the page on its own runtime
 * and saves the page's responses again after its first request on the page
 * (`Publications` in `worker/leaf_website/storage.py`).
 * Each request a container makes names the release its image runs (`Leaf-Release`).
 * A container running when a deploy lands keeps the previous image until its session's
 * first request after the deploy stops it (`VisitorSession` in `index.ts`). The session
 * object answers a store request from a release other than its own code's with 409
 * before reading or writing anything (`pageStore`), so every commit since the object
 * moved to the deployed code was written by the deployed release's image.
 * The store itself also outlives deploys, so every later release reads the tables and
 * stored values an earlier one wrote. `STORE_FORMAT` names their shape: the tables
 * (`STORE_TABLES`, which a test pins to the format), the encodings stored in their
 * columns, and the session object's own keys (`index.ts`). A change to any of them moves
 * it, which, as a page protocol bump does, starts every visitor on the published page,
 * since the session's key names it (`SiteManifest`), rather than leaving a later
 * release to misread an earlier one's rows. Nothing migrates a store.
 * Delivery identity is the pathname and sorted decoded query pairs, independent
 * of the HTTP serializer used by Python or the browser. A saved response keeps the
 * headers Python captured, so it is cached as the live answer would be.
 */

import * as Sse from "effect/encoding/Sse";
import * as Schema from "effect/Schema";
import { createTarPacker } from "modern-tar";
import type {
  ServedDraftsResponse,
  ServedNewsEvent,
  ServedState,
} from "../../browser/types/contract.js";
import { hex, type SiteManifest } from "./routing";

// The lowercase hex SHA-256 of `bytes`: a chunk's name, a publication's identity,
// and the container-response body integrity check (`index.ts`).
export async function sha256Hex(bytes: BufferSource): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)));
}

const digest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u));
const chunks = Schema.Array(digest);
const file = Schema.Struct({ chunks, modified: Schema.Finite });
const publicationSchema = Schema.Struct({
  root: Schema.String,
  record: Schema.Record(Schema.String, Schema.mutableKey(file)),
  responses: Schema.Record(
    Schema.String,
    Schema.mutableKey(
      Schema.Struct({
        headers: Schema.Record(Schema.String, Schema.String),
        chunks,
      }),
    ),
  ),
});

export type PagePublication = typeof publicationSchema.Type;
const draftsSchema = Schema.Struct({
  root: Schema.String,
  replaces: Schema.NullOr(
    Schema.Struct({ store: Schema.String, version: Schema.Finite }),
  ),
  drafts: Schema.Struct({
    store: Schema.String,
    version: Schema.Finite,
    drafts: Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.Unknown)),
    cancelled: Schema.optionalKey(Schema.Record(Schema.String, Schema.Literal(true))),
  }),
});
type PageDrafts = typeof draftsSchema.Type;
type StoredDrafts = ServedDraftsResponse & Pick<PageDrafts["drafts"], "cancelled">;
const strictOptions = { onExcessProperty: "error" } as const;
const decodeDigest = Schema.decodeUnknownSync(digest);
const decodePageDrafts = Schema.decodeUnknownSync(draftsSchema, strictOptions);
export function readPageDrafts(value: unknown): PageDrafts {
  return decodePageDrafts(value);
}
type WebsitePages = Pick<SiteManifest, "release" | "drafts_format"> & {
  pages: Record<string, unknown>;
};
const commitSchema = Schema.Struct({ root: Schema.String, identity: digest });
type PublicationCommit = typeof commitSchema.Type;
const decodePublicationCommit = Schema.decodeUnknownSync(commitSchema, strictOptions);
export function readPublicationCommit(value: unknown): PublicationCommit {
  return decodePublicationCommit(value);
}

const decodePublication = Schema.decodeUnknownSync(publicationSchema, strictOptions);
export function readPublication(value: unknown): PagePublication {
  return decodePublication(value);
}

function responseIdentity(path: string): string {
  const address = new URL(path, "https://leaf.page/");
  address.searchParams.sort();
  return JSON.stringify([address.pathname, [...address.searchParams]]);
}

function responseEntries(publication: PagePublication) {
  return Object.entries(publication.responses).map(
    ([path, response]) => [responseIdentity(path), response] as const,
  );
}

/** Delivery dates calibrate the clock and order answers; folded content stays as
 * Python captured it. As on the live Python route, a tab naming the data version it
 * holds needs only that version back; its request owns completion of those sources.
 */
export function prepareStateDelivery(
  state: Pick<ServedState, "now" | "taken" | "data">,
  request: Request,
): void {
  const delivered = new Date();
  state.now = delivered.toISOString();
  state.taken = delivered.getTime() / 1000;
  if (request.headers.get("Leaf-Data-Version") === state.data.version)
    state.data = { version: state.data.version };
}

/** The `Cache-Control` of a document and of the state answer beside it, as a local Leaf
 * gives it (`src/leaf/serving/http_security.py`). */
export const CACHE_CONTROL = "private, no-cache";

// How Python opens the element that carries a document's first state answer, and the one
// after it that holds the author's body (`src/leaf/serving/revision_delivery.py`).
const FIRST_ANSWER =
  '<script type="application/json" data-lf-first-answer data-lf-runtime>';
const AUTHORED_BODY = '<template id="lf-source">';

/** `document` carrying its first state answer as this delivery gives it. Python writes
 * the answer into the head as it serves or publishes the document: the reading of the
 * document's revision and the headers its state answer carries, or the fault that
 * reading met, which goes as it came. `deliver` does to them what this delivery does to
 * that revision's `api/state` answer, so the tab reads its first answer as that route
 * would give it (`documentRead` in `runtime/host/state-feed.js`). `head` goes in beside
 * the answer.
 */
export async function deliverDocumentAnswer(
  document: Response,
  deliver: (headers: Headers, state: ServedState) => void,
  head = "",
): Promise<Response> {
  const delivered = (text: string | null) => {
    const response = new Response(text, document);
    response.headers.delete("Content-Length");
    return response;
  };
  if (document.body === null) return delivered(null);
  const html = await document.text();
  const opening = html.indexOf(FIRST_ANSWER);
  // A document can carry none, and the author's own markup can hold such an element.
  if (opening === -1 || opening > html.indexOf(AUTHORED_BODY)) return delivered(html);
  const start = opening + FIRST_ANSWER.length;
  const end = html.indexOf("</script>", start);
  const answer = JSON.parse(html.slice(start, end)) as {
    status: number;
    headers: Record<string, string>;
    body: ServedState;
  };
  if (answer.status !== 200) return delivered(html);
  const headers = new Headers(answer.headers);
  deliver(headers, answer.body);
  answer.headers = Object.fromEntries(headers);
  // As Python's `json_script`: no `<` survives to end the element early.
  const json = JSON.stringify(answer).replaceAll("<", "\\u003c");
  return delivered(
    html.slice(0, opening) + head + FIRST_ANSWER + json + html.slice(end),
  );
}

export { default as STORE_FORMAT } from "./store-format.json";
export const STORE_TABLES = `CREATE TABLE IF NOT EXISTS leaf_pages (
  root TEXT, staged INTEGER, identity TEXT, release TEXT, PRIMARY KEY(root, staged)
); CREATE TABLE IF NOT EXISTS leaf_files (
  root TEXT, staged INTEGER, path TEXT, chunks TEXT, modified REAL,
  PRIMARY KEY(root, staged, path)
); CREATE TABLE IF NOT EXISTS leaf_responses (
  root TEXT, staged INTEGER, path TEXT, headers TEXT, chunks TEXT,
  PRIMARY KEY(root, staged, path)
); CREATE TABLE IF NOT EXISTS leaf_blobs (
  digest TEXT PRIMARY KEY, bytes BLOB
); CREATE TABLE IF NOT EXISTS leaf_drafts (
  root TEXT, format TEXT, drafts TEXT, PRIMARY KEY(root, format)
)`;

export class PageStore {
  private deliveries = new Set<string[]>();

  constructor(private storage: DurableObjectStorage) {
    storage.sql.exec(STORE_TABLES);
  }

  private references(staged?: boolean, root?: string): string[] {
    const conditions = [];
    const bindings: (string | number)[] = [];
    if (staged !== undefined) {
      conditions.push("staged = ?");
      bindings.push(Number(staged));
    }
    if (root !== undefined) {
      conditions.push("root = ?");
      bindings.push(root);
    }
    const where = conditions.length ? ` WHERE ${conditions.join(" AND ")}` : "";
    return ["leaf_files", "leaf_responses"].flatMap((table) =>
      this.storage.sql
        .exec<{ chunks: string }>(`SELECT chunks FROM ${table}${where}`, ...bindings)
        .toArray()
        .flatMap(({ chunks }) => JSON.parse(chunks) as string[]),
    );
  }

  private collect(): void {
    const held = new Set([...this.references(), ...[...this.deliveries].flat()]);
    for (const { digest } of this.storage.sql
      .exec<{ digest: string }>("SELECT digest FROM leaf_blobs")
      .toArray()) {
      if (!held.has(digest))
        this.storage.sql.exec("DELETE FROM leaf_blobs WHERE digest = ?", digest);
    }
  }

  private erase(root: string, staged: boolean): void {
    for (const table of ["leaf_pages", "leaf_files", "leaf_responses"]) {
      this.storage.sql.exec(
        `DELETE FROM ${table} WHERE root = ? AND staged = ?`,
        root,
        Number(staged),
      );
    }
  }

  private checkRoot(root: string, manifest: WebsitePages): void {
    if (!(root in manifest.pages))
      throw new Error("publication does not name a page in this website release");
  }

  async prepare(
    publication: PagePublication,
    manifest: WebsitePages,
  ): Promise<{ identity: string; missing: string[] }> {
    this.checkRoot(publication.root, manifest);
    // JSON's replacer sorts every object while preserving array order. Normalize
    // response addresses by the same rule used to store and serve them.
    const descriptor = JSON.stringify(
      { ...publication, responses: Object.fromEntries(responseEntries(publication)) },
      (_key, value) =>
        value && typeof value === "object" && !Array.isArray(value)
          ? Object.fromEntries(
              Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
            )
          : value,
    );
    const identity = await sha256Hex(new TextEncoder().encode(descriptor));
    return this.storage.transactionSync(() => {
      const root = publication.root;
      this.erase(root, true);
      this.storage.sql.exec(
        "INSERT INTO leaf_pages VALUES (?, 1, ?, ?)",
        root,
        identity,
        manifest.release,
      );
      for (const [path, file] of Object.entries(publication.record)) {
        this.storage.sql.exec(
          "INSERT INTO leaf_files VALUES (?, 1, ?, ?, ?)",
          root,
          path,
          JSON.stringify(file.chunks),
          file.modified,
        );
      }
      for (const [path, response] of responseEntries(publication)) {
        this.storage.sql.exec(
          "INSERT INTO leaf_responses VALUES (?, 1, ?, ?, ?)",
          root,
          path,
          JSON.stringify(response.headers),
          JSON.stringify(response.chunks),
        );
      }
      this.collect();
      return { identity, missing: this.missing(this.references(true, root)) };
    });
  }

  async saveBlob(name: string, bytes: ArrayBuffer): Promise<void> {
    decodeDigest(name);
    const actual = await sha256Hex(bytes);
    if (actual !== name)
      throw new Error("page storage chunk digest does not match bytes");
    if (!this.references(true).includes(name)) {
      throw new Error("page storage chunk has no staged owner");
    }
    this.storage.sql.exec(
      "INSERT OR IGNORE INTO leaf_blobs VALUES (?, ?)",
      name,
      new Uint8Array(bytes),
    );
  }

  blob(name: string): ArrayBuffer | null {
    decodeDigest(name);
    const rows = this.storage.sql
      .exec<{
        bytes: ArrayBuffer;
      }>("SELECT bytes FROM leaf_blobs WHERE digest = ?", name)
      .toArray();
    return rows[0]?.bytes ?? null;
  }

  private missing(names: string[]): string[] {
    return [...new Set(names)].filter(
      (name) =>
        this.storage.sql
          .exec("SELECT digest FROM leaf_blobs WHERE digest = ?", name)
          .toArray().length === 0,
    );
  }

  publish(commit: PublicationCommit): void {
    this.storage.transactionSync(() => {
      const root = commit.root;
      const pages = this.storage.sql
        .exec<{ identity: string }>(
          "SELECT identity FROM leaf_pages WHERE root = ? AND staged = 1",
          root,
        )
        .toArray();
      if (pages[0]?.identity !== commit.identity)
        throw new Error("page publication was not staged");
      const missing = this.missing(this.references(true, root));
      if (missing.length) throw new Error(`missing page storage chunk ${missing[0]}`);
      this.erase(root, false);
      for (const table of ["leaf_pages", "leaf_files", "leaf_responses"]) {
        this.storage.sql.exec(
          `UPDATE ${table} SET staged = 0 WHERE root = ? AND staged = 1`,
          root,
        );
      }
      this.collect();
    });
  }

  /** Take a page's drafts store where the one held is the one it `replaces`, and
   * answer with the store held once it has: the one saved, or the one that turned
   * it away. */
  saveDrafts(value: PageDrafts, manifest: WebsitePages): StoredDrafts | null {
    this.checkRoot(value.root, manifest);
    const held = this.drafts(value.root, manifest);
    const replaces = value.replaces;
    if (
      replaces === null
        ? held !== null
        : held?.store !== replaces.store || held.version !== replaces.version
    )
      return held;
    this.storage.sql.exec(
      "INSERT OR REPLACE INTO leaf_drafts VALUES (?, ?, ?)",
      value.root,
      manifest.drafts_format,
      JSON.stringify(value.drafts),
    );
    return value.drafts as StoredDrafts;
  }

  private drafts(root: string, manifest: WebsitePages): StoredDrafts | null {
    const rows = this.storage.sql
      .exec<{ drafts: string }>(
        "SELECT drafts FROM leaf_drafts WHERE root = ? AND format = ?",
        root,
        manifest.drafts_format,
      )
      .toArray();
    return rows.length ? (JSON.parse(rows[0].drafts) as StoredDrafts) : null;
  }

  records(manifest: WebsitePages): Response {
    const records = Object.fromEntries(
      this.storage.sql
        .exec<{ root: string }>(
          "SELECT root FROM leaf_pages WHERE staged = 0 ORDER BY root",
        )
        .toArray()
        .map(({ root }) => [root, {} as PagePublication["record"]]),
    );
    for (const { root, path, chunks, modified } of this.storage.sql
      .exec<{
        root: string;
        path: string;
        chunks: string;
        modified: number;
      }>(
        "SELECT root, path, chunks, modified FROM leaf_files WHERE staged = 0 ORDER BY root, path",
      )
      .toArray()) {
      records[root][path] = { chunks: JSON.parse(chunks), modified };
    }
    const drafts = Object.fromEntries(
      this.storage.sql
        .exec<{ root: string; drafts: string }>(
          "SELECT root, drafts FROM leaf_drafts WHERE format = ? ORDER BY root",
          manifest.drafts_format,
        )
        .toArray()
        .map(({ root, drafts }) => [root, JSON.parse(drafts)]),
    );
    const names = [
      ...new Set(
        Object.values(records).flatMap((record) =>
          Object.values(record).flatMap(({ chunks }) => chunks),
        ),
      ),
    ];
    const { readable, controller } = createTarPacker();
    const stream = this.hold(names, readable);
    // Capture descriptors and retain their chunks synchronously before yielding.
    // TAR supplies framing and backpressure; one restore crosses the outbound
    // proxy once, regardless of how many revisions share these chunks.
    void (async () => {
      const add = async (name: string, bytes: Uint8Array) => {
        const writer = controller.add({ name, size: bytes.byteLength }).getWriter();
        await writer.write(bytes);
        await writer.close();
      };
      await add(
        "records.json",
        new TextEncoder().encode(JSON.stringify({ records, drafts })),
      );
      for (const name of names) {
        const bytes = this.blob(name);
        if (bytes === null) throw new Error("published page storage chunk disappeared");
        await add(name, new Uint8Array(bytes));
      }
      controller.finalize();
    })().catch((error) => controller.error(error));
    return new Response(stream, { headers: { "Content-Type": "application/x-tar" } });
  }

  private hold(
    names: string[],
    stream: ReadableStream<Uint8Array>,
  ): ReadableStream<Uint8Array> {
    this.deliveries.add(names);
    const finish = () => this.deliveries.delete(names);
    const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
    void stream.pipeTo(writable).then(finish, finish);
    return readable;
  }

  private body(names: string[]): ReadableStream<Uint8Array> {
    let part = 0;
    return this.hold(
      names,
      new ReadableStream(
        {
          pull: (controller) => {
            if (part === names.length) controller.close();
            else {
              const bytes = this.blob(names[part++]);
              if (bytes === null)
                throw new Error("published page storage chunk disappeared");
              controller.enqueue(new Uint8Array(bytes));
            }
          },
        },
        { highWaterMark: 0 },
      ),
    );
  }

  /** The response the page's last commit captured at `path`, or null where it captured
   * none under the manifest's release. */
  async response(
    root: string,
    path: string,
    request: Request,
    manifest: WebsitePages,
  ): Promise<Response | null> {
    const rows = this.storage.sql
      .exec<{
        headers: string;
        chunks: string;
      }>(
        `SELECT headers, chunks FROM leaf_responses JOIN leaf_pages USING (root, staged)
         WHERE root = ? AND path = ? AND staged = 0 AND release = ?`,
        root,
        responseIdentity(path),
        manifest.release,
      )
      .toArray();
    if (rows.length === 0) return null;
    const response = rows[0];
    const headers = new Headers(JSON.parse(response.headers));
    // Served while the container is stopped, so the tab reads that its next write
    // waits for the container to launch (`writeLaunchesAgent` in `transport/server-client.js`).
    headers.set("Leaf-State-Source", "durable");
    const drafts =
      path === "api/drafts" || path === "api/news" ? this.drafts(root, manifest) : null;
    if (drafts !== null) headers.delete("Content-Length");
    if (request.method === "HEAD") return new Response(null, { headers });
    if (drafts !== null && path === "api/drafts") {
      const { store, version, drafts: active } = drafts;
      return Response.json({ store, version, drafts: active }, { headers });
    }
    const body = this.body(JSON.parse(response.chunks));
    if (drafts !== null) {
      // A captured page's news stream says its one reading and ends (`news.py`), so the
      // tab hears it and asks again a tick later.
      const said: Sse.Event[] = [];
      Sse.makeParser((each) => {
        if (each._tag === "Event") said.push(each);
      }).feed(await new Response(body).text());
      const event = said.find((each) => each.event === "news");
      if (event === undefined) throw new Error("a saved news stream said no news");
      const news = JSON.parse(event.data) as ServedNewsEvent;
      news.drafts = { store: drafts.store, version: drafts.version };
      return new Response(Sse.encoder.write({ ...event, data: JSON.stringify(news) }), {
        headers,
      });
    }
    if (path === "api/state" || path.startsWith("api/state?")) {
      const state = (await new Response(body).json()) as ServedState;
      prepareStateDelivery(state, request);
      headers.delete("Content-Length");
      return Response.json(state, { headers });
    }
    if (headers.get("Content-Type")?.startsWith("text/html"))
      return deliverDocumentAnswer(new Response(body, { headers }), (answer, state) => {
        prepareStateDelivery(state, request);
        answer.set("Leaf-State-Source", "durable");
      });
    return new Response(body, { headers });
  }
}
