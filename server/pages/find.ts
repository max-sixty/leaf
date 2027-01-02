/**
 * Finds a page of this machine by anything said on it, for a page that lists the others,
 * as Fleet does (`POST /api/find`), and opens one whose server has ended
 * (`POST /api/pages/:key/open`).
 *
 * It looks through every page the state home knows (`knownPages`), whether or not a
 * session still holds it: each title the page has had, what the user and the agent said in
 * its threads, and every passage of every revision, since a finished page is cut down to
 * its outcome and the user remembers what it said before. What was said in a session's
 * own window counts too (`transcripts.ts`), and finds a session that never had a page.
 *
 * The index is an SQLite full-text one in this server's memory, so nothing is stored that
 * could fall behind the pages. A search first reads again each page whose log has moved
 * since the last, as every revision and message moves it. The first search reads them all,
 * so a search field asks for no words as it opens.
 */
import { Database } from "bun:sqlite";
import { Duration, Effect, Exit, FileSystem, Path, Scope } from "effect";
import * as parse5 from "parse5";
import { RefusedError } from "../platform/refusals";
import { shellQuote } from "../platform/util";
import { initialTailState, readTail, withdrawnIds } from "../records/events";
import type { EventRecord } from "../records/events";
import type { PageFinder } from "../serving/context";
import { type PageServerHandle, startPageServer } from "../serving/page-server";
import type { ServedFoundPage } from "../serving/served-state";
import { PageServices } from "../serving/service-record";
import { htmlTitle } from "../source/html";
import { pagePassages } from "../source/passages";
import type { ComposedRegistry } from "../source/registry";
import { revisionEvents, storedDocument } from "../source/revisions";
import { EVENTS_FILE, canonicalPath } from "../storage/files";
import { pageKeyOfCanonical } from "../storage/state-home";
import { knownPages } from "./known-pages";
import { makeTranscripts } from "./transcripts";

type Passage = ServedFoundPage["passage"];
type Voice = Passage["voice"];

// What a word is worth in each voice: a title says what the page is about, and people
// remember their own words better than the page's.
const WEIGHTS: Readonly<Record<Voice, number>> = {
  title: 8,
  user: 4,
  heading: 4,
  agent: 2,
  page: 1,
};
const VOICES = Object.keys(WEIGHTS) as ReadonlyArray<Voice>;
const HEADING = /^h[1-6]$/;
const MOST = 30;
// How long a reading of the pages serves, which one search typed letter by letter shares.
const FRESH_FOR = Duration.seconds(1);
// The words of a question that say nothing of what it is about.
const ASKING: ReadonlySet<string> = new Set(
  (
    "a an and any are as at be been but by can did do does for from had has have he her how i in into is it its " +
    "me my of on or our she so that the their them then there they this to us was we were what when where which " +
    "who whom why will with you your s t d ll ve re"
  ).split(" "),
);

/** The words of a search worth looking for, or all of them where none is. */
const wordsOf = (query: string): ReadonlyArray<string> => {
  const words = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])];
  const telling = words.filter((word) => !ASKING.has(word));
  return telling.length > 0 ? telling : words;
};

/** A snippet from two words before its first match, so a narrow row shows the match. */
const fromMatch = (snippet: string): string => {
  const before = snippet.slice(0, snippet.indexOf("\u0001")).match(/\S+\s*/g) ?? [];
  const cut = before.slice(0, -2).join("");
  return cut ? `…${snippet.slice(cut.length)}` : snippet;
};

/** What the user and the agent said in the page's threads, as it stands now. */
const spoken = (events: ReadonlyArray<EventRecord>): ReadonlyArray<Passage> => {
  const withdrawn = withdrawnIds(events);
  const said = new Map<string, Passage>();
  for (const event of events) {
    const { id, kind, author, text, ts } = event;
    if (withdrawn.has(id)) continue;
    if (kind === "thread_title") {
      const { thread, title } = event;
      if (thread !== undefined && title !== undefined)
        said.set(`title:${thread}`, {
          voice: "agent",
          text: title,
          ts,
          target: null,
          thread,
        });
    } else if (text === undefined || (author !== "user" && author !== "agent")) {
      continue;
    } else if (kind === "edit" && event.message !== undefined) {
      const was = said.get(event.message);
      if (was) said.set(event.message, { ...was, text });
    } else if (kind === "comment" || kind === "reply") {
      const thread = (kind === "reply" && said.get(event.parent ?? "")?.thread) || id;
      said.set(id, { voice: author, text, ts, target: null, thread });
    }
  }
  return [...said.values()];
};

/** Every title the page has had, its last first, and every passage its revisions hold,
 *  each once, as the last revision that holds it places it. */
const written = Effect.fnUntraced(function* (
  page: string,
  events: ReadonlyArray<EventRecord>,
) {
  const titles = new Map<string, Passage>();
  const passages = new Map<string, Passage>();
  const read = new Set<string>();
  let registry:
    | { readonly packages: string; readonly is: ComposedRegistry }
    | undefined;
  let ids: ReadonlySet<string> | undefined;
  for (const { activation = "", ts } of [
    ...revisionEvents(events).values(),
  ].reverse()) {
    yield* Effect.yieldNow;
    const stored = yield* storedDocument(page, activation);
    if (read.has(stored.document)) continue;
    read.add(stored.document);
    if (registry?.packages !== stored.packages)
      registry = { packages: stored.packages, is: yield* stored.readRegistry };
    const html = yield* stored.readHtml;
    const title = htmlTitle(html);
    if (title && !titles.has(title))
      titles.set(title, {
        voice: "title",
        text: title,
        ts,
        target: null,
        thread: null,
      });
    const tree = parse5.parse(html, { scriptingEnabled: true });
    const { blocks, enclosing } = pagePassages({ tree }, registry.is);
    ids ??= new Set(enclosing.keys());
    for (const { tag, id, words } of blocks) {
      if (!words || passages.has(words)) continue;
      const voice = HEADING.test(tag) ? "heading" : "page";
      const target = id !== null && ids.has(id) ? id : null;
      passages.set(words, { voice, text: words, ts: null, target, thread: null });
    }
  }
  return [...titles.values(), ...passages.values()];
});

interface Indexed {
  readonly key: string;
  /** Null for a session with no page, which `resume` goes back to. */
  readonly page: string | null;
  readonly resume: string | null;
  readonly title: string;
  readonly ts: string;
  readonly stamp: string;
  readonly row: number;
  readonly passages: ReadonlyArray<Passage>;
}

type PageReading = Omit<Indexed, "row" | "resume"> & {
  readonly page: string;
  readonly session: string | null;
};

const makeIndex = () => {
  const db = new Database(":memory:");
  const tokens = "tokenize='porter unicode61 remove_diacritics 2'";
  db.run(`CREATE VIRTUAL TABLE pages USING fts5(${VOICES.join(", ")}, ${tokens})`);
  db.run(
    `CREATE VIRTUAL TABLE passages USING fts5(text, page UNINDEXED, at UNINDEXED, ${tokens})`,
  );
  const byKey = new Map<string, Indexed>();
  const byRow = new Map<number, Indexed>();
  let rows = 0;
  const weights = VOICES.map((voice) => WEIGHTS[voice]).join(", ");
  const insertPage = db.query(
    `INSERT INTO pages(rowid, ${VOICES.join(", ")}) VALUES (?, ${VOICES.map(() => "?").join(", ")})`,
  );
  const insertPassage = db.query(
    "INSERT INTO passages(text, page, at) VALUES (?, ?, ?)",
  );
  const holding = db.query<{ rowid: number }, [string]>(
    "SELECT rowid FROM pages WHERE pages MATCH ?",
  );
  const ranked = db.query<{ rowid: number; score: number }, [string]>(
    `SELECT rowid, -bm25(pages, ${weights}) AS score FROM pages WHERE pages MATCH ? ORDER BY score DESC`,
  );
  const inPage = db.query<{ at: number; said: string }, [string, number]>(
    `SELECT at, snippet(passages, 0, char(1), char(2), '…', 16) AS said
     FROM passages WHERE passages MATCH ? AND page = ? ORDER BY rank LIMIT 4`,
  );

  const drop = (key: string) => {
    const held = byKey.get(key);
    if (!held) return;
    db.query("DELETE FROM pages WHERE rowid = ?").run(held.row);
    db.query("DELETE FROM passages WHERE page = ?").run(held.row);
    byKey.delete(key);
    byRow.delete(held.row);
  };
  return {
    byKey,
    drop,
    put: db.transaction((read: Omit<Indexed, "row">) => {
      drop(read.key);
      const row = ++rows;
      const held = { ...read, row };
      byKey.set(read.key, held);
      byRow.set(row, held);
      const text = (voice: Voice) =>
        read.passages
          .filter((passage) => passage.voice === voice)
          .map(({ text }) => text)
          .join("\n");
      insertPage.run(row, ...VOICES.map(text));
      for (const [at, passage] of read.passages.entries())
        insertPassage.run(passage.text, row, at);
    }),
    search: (query: string): ReadonlyArray<ServedFoundPage> => {
      const words = wordsOf(query);
      if (words.length === 0) return [];
      // The last word may be half typed.
      const terms = words.map(
        (word, at) =>
          `"${word}"${at === words.length - 1 && word.length > 2 ? "*" : ""}`,
      );
      const any = terms.join(" OR ");
      const held = new Map<number, number>();
      for (const term of terms)
        for (const { rowid } of holding.all(term))
          held.set(rowid, (held.get(rowid) ?? 0) + 1);
      return ranked
        .all(any)
        .slice(0, MOST)
        .map(({ rowid }) => {
          const { key, title, ts, resume, passages } = byRow.get(rowid)!;
          const matches = inPage.all(any, rowid);
          // The title it has now stands beside the passage anyway.
          const best = matches.find(({ at }) => at > 0) ?? matches[0]!;
          const { voice, ts: said } = passages[best.at]!;
          // An earlier title stands nowhere on the page, so the next best says where to go.
          const { target = null, thread = null } =
            matches
              .map(({ at }) => passages[at]!)
              .find((passage) => passage.target !== null || passage.thread !== null) ??
            {};
          return {
            page_key: key,
            title,
            ts,
            resume,
            missing: terms.length - held.get(rowid)!,
            passage: { voice, ts: said, target, thread, text: fromMatch(best.said) },
          };
        });
    },
  };
};

/** What answers a page that looks for another. `ownDir` is the page asking, which finds
 *  every page but itself, and `address` where a page it opens is served. */
export const makeFinder = Effect.fn("find.makeFinder")(function* (
  ownDir: string,
  address: { readonly host: string; readonly bind: string; readonly token: string },
) {
  const scope = yield* Scope.Scope;
  const services = yield* Effect.context<
    | Effect.Services<ReturnType<typeof knownPages>>
    | Effect.Services<ReturnType<typeof startPageServer>>
  >();
  const fs = yield* FileSystem.FileSystem;
  const { join } = yield* Path.Path;
  const { isPreview } = yield* PageServices;
  let index: ReturnType<typeof makeIndex> | undefined;
  let opened:
    | {
        readonly key: string;
        readonly scope: Scope.Closeable;
        readonly handle: PageServerHandle;
      }
    | undefined;

  const transcripts = yield* makeTranscripts;
  const pages = new Map<string, PageReading>();

  const refresh = yield* Effect.gen(function* () {
    index ??= makeIndex();
    const { byKey, put, drop } = index;
    const gone = new Set(pages.keys());
    yield* Effect.forEach(
      yield* knownPages(),
      (page) =>
        Effect.gen(function* () {
          if (page === ownDir || (yield* isPreview(page))) return;
          const log = join(page, EVENTS_FILE);
          const { mtime, size } = yield* fs.stat(log);
          const stamp = `${mtime._tag === "Some" ? mtime.value.getTime() : ""}:${size}`;
          const key = pageKeyOfCanonical(page);
          gone.delete(key);
          if (pages.get(key)?.stamp === stamp) return;
          const { events } = yield* readTail(log, initialTailState());
          const text = yield* written(page, events);
          const title = text.find(({ voice }) => voice === "title")?.text ?? "";
          const ts = events.findLast(({ author }) => author !== "page")?.ts ?? "";
          const session = events.findLast((event) => event.session)?.session ?? null;
          const passages = [...text, ...spoken(events)];
          pages.set(key, { key, page, title, ts, stamp, passages, session });
          // A page that can't be read, such as one being deleted, is found by no words.
        }).pipe(Effect.ignore),
      { concurrency: 8 },
    );
    for (const key of gone) pages.delete(key);

    // What was said in a session's window is found at the page it last worked on, or as
    // the session itself where it has none.
    const latest = new Map<string, PageReading>();
    for (const page of pages.values())
      if (page.session && (latest.get(page.session)?.ts ?? "") <= page.ts)
        latest.set(page.session, page);
    const wanted = new Map<string, Omit<Indexed, "row">>();
    for (const page of pages.values()) wanted.set(page.key, { ...page, resume: null });
    for (const [session, { stamp, cwd, said }] of yield* transcripts.read) {
      if (said.length === 0) continue;
      const passages = said.map((one) => ({ ...one, target: null, thread: null }));
      const page = latest.get(session);
      if (page) {
        wanted.set(page.key, {
          ...page,
          ...{ stamp: `${page.stamp}:${stamp}`, resume: null },
          passages: [...page.passages, ...passages],
        });
      } else {
        const asked = said.find(({ voice }) => voice === "user")?.text ?? "";
        wanted.set(session, {
          ...{ key: session, page: null, stamp, passages, ts: said.at(-1)!.ts },
          title: asked.split("\n")[0]!.slice(0, 120),
          resume: `cd ${shellQuote(cwd)} && claude --resume ${session}`,
        });
      }
    }
    for (const key of byKey.keys()) if (!wanted.has(key)) drop(key);
    for (const read of wanted.values())
      if (byKey.get(read.key)?.stamp !== read.stamp) put(read);
    return index;
  }).pipe(Effect.cachedWithTTL(FRESH_FOR));

  return {
    find: (query) =>
      Effect.map(refresh, ({ search }) => search(query)).pipe(
        Effect.provideContext(services),
      ),
    // One ended page is served at a time, from this process and for as long as it is the
    // last one opened, so looking back leaves no server behind.
    open: (key) =>
      Effect.gen(function* () {
        if (opened?.key === key) return opened.handle.url;
        const page = (yield* refresh).byKey.get(key)?.page;
        if (!page) return yield* new RefusedError({ reason: "That page is gone" });
        if (opened) yield* Scope.close(opened.scope, Exit.void);
        opened = undefined;
        const child = yield* Scope.fork(scope);
        const handle = yield* startPageServer({
          ...{ pageDir: yield* canonicalPath(page), port: 0, token: address.token },
          ...{ host: address.host, bindHost: address.bind },
        }).pipe(
          Scope.provide(child),
          Effect.onError(() => Scope.close(child, Exit.void)),
          Effect.catchTag("ServeError", (cause) =>
            Effect.fail(
              new RefusedError({ reason: "That page can’t be served", cause }),
            ),
          ),
        );
        opened = { key, scope: child, handle };
        return handle.url;
      }).pipe(Effect.provideContext(services)),
  } satisfies PageFinder;
});
