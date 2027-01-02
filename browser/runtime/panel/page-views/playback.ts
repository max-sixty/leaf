/* Playback: the last half minute before the window opened, played back (host/recorder.ts),
 * and saved as one HTML file that plays in any browser with nothing else beside it.
 *
 * The player is one module that draws its own controls (`build/entries/rrweb/player.ts`),
 * here in a `Mount` and there in the file, so the file shows what the user saw here. What
 * the recording names by address is put in it before either plays it: its stylesheets and
 * its pictures, which don't open away from this machine. The file's policy refuses every
 * request, so opening it tells nobody, and a picture from another server is missing. */
import type { eventWithTime } from "/vendor/rrweb-record.esm.js";
import {
  AsyncResult,
  Atom,
  Command,
  Effect,
  Html,
  Mount,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { copyOf } from "../../host/recorder.js";
import { buttonAttributes } from "../../lib/controls.js";
import { objectRef } from "../../lib/effect-helpers.js";
import { runtimeResource } from "../../state/context.js";
import { recordingAtom, ViewEvents } from "./dialog.js";

// The address is computed, so no export embeds the bundle.
const PLAYER = runtimeResource("/vendor/rrweb-replay.esm.js");
const player = (): Promise<typeof import("/vendor/rrweb-replay.esm.js")> =>
  import(PLAYER);

const dataUrl = (type: string, bytes: Uint8Array) =>
  `data:${type};base64,${bytes.toBase64()}`;
const fetched = async (url: string) => {
  const answer = await window.fetch(url);
  if (!answer.ok) throw new Error(`${url} answered ${answer.status}`);
  return answer;
};

type Node = { attributes?: Record<string, unknown>; childNodes?: readonly Node[] };
type Change = {
  node?: Node;
  adds?: readonly { node: Node }[];
  attributes?: readonly Node[];
  styles?: readonly { rules: readonly { rule: string }[] }[];
};

const CSS_URL = /url\(\s*(["']?)(?!data:|#)([^"')]+)\1\s*\)/g;

/** The recording with the files it names in it. */
async function selfContained(events: eventWithTime[]) {
  const { STATES } = await player();
  // The player's frame has no custom states, and the recorder wrote them as an attribute.
  const readingStates = (css: string) =>
    css.replace(/:state\(([\w-]+)\)/g, (_, state) => `[${STATES}~="${state}"]`);
  const files = new Map<string, Promise<string>>();
  // The file as a data URL, or its address where it has gone or is another server's.
  const file = (address: string, base = document.baseURI) => {
    const { href, origin } = new URL(address, base);
    if (origin !== location.origin) return href;
    const read = async () => {
      const blob = await (await fetched(href)).blob();
      return dataUrl(blob.type, await blob.bytes());
    };
    if (!files.has(href))
      files.set(
        href,
        read().catch(() => href),
      );
    return files.get(href)!;
  };
  const sheets = new Map<string, Promise<string>>();
  const sheet = (href: string) => {
    const read = async () => {
      const css = await (await fetched(href)).text();
      const parts = [...css.matchAll(CSS_URL)].map(([, , url]) => file(url!, href));
      const urls = await Promise.all(parts);
      return readingStates(css.replace(CSS_URL, () => `url("${urls.shift()}")`));
    };
    if (!sheets.has(href)) sheets.set(href, read());
    return sheets.get(href)!;
  };
  const fill = async ({ attributes = {}, childNodes = [] }: Node): Promise<void> => {
    const { rel, href, src } = attributes;
    if (rel === "stylesheet" && typeof href === "string") {
      attributes["_cssText"] = await sheet(href);
      delete attributes["rel"];
      delete attributes["href"];
    }
    if (typeof src === "string" && !src.startsWith("data:")) {
      attributes["src"] = await file(src);
      delete attributes["srcset"];
    }
    await Promise.all(childNodes.map(fill));
  };
  for (const { data } of events as { data: Change }[]) {
    const added = (data.adds ?? []).map(({ node }) => node);
    for (const node of [data.node ?? [], added, data.attributes ?? []].flat())
      await fill(node);
    for (const own of (data.styles ?? []).flatMap(({ rules }) => rules))
      own.rule = readingStates(own.rule);
  }
  return events;
}

const playbackAtom = Atom.make((get) => {
  const recording = get(recordingAtom);
  return Effect.tryPromise(async () => recording && selfContained(copyOf(recording)));
});
const PlaybackReading = UiAtom.share(playbackAtom, { name: "PagePlayback.reading" });

const POLICY =
  "default-src 'none'; script-src 'unsafe-inline' data:; style-src 'unsafe-inline'; " +
  "img-src data:; font-src data:; media-src data:";
const fileOf = async (events: readonly eventWithTime[]) => {
  const module = await (await fetched(PLAYER)).bytes();
  const title = document.createElement("title");
  title.textContent = `${document.title}, ${new Date().toLocaleString()}`;
  // Inside a script element only a `<` can end it.
  const recording = JSON.stringify(events).replaceAll("<", "\\u003c");
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${POLICY}">
${title.outerHTML}
<style>
:root { color-scheme: light dark; }
small { color: GrayText; }
body { box-sizing: border-box; height: 100vh; margin: 0; padding: 16px; }
</style>
<main><small>${title.innerHTML}</small></main>
<script type="application/json" id="recording">${recording}</script>
<script type="module">
import { openPlayer } from "${dataUrl("text/javascript", module)}";
const events = JSON.parse(document.getElementById("recording").textContent);
// Firefox goes on loading a page whose frame is written to before it has loaded.
addEventListener("load", () => openPlayer(document.querySelector("main"), events));
</script>
`;
};

const Message = UiSchema.TaggedEnum({
  Opened: { played: Schema.Boolean },
  PressedDownload: {},
  Downloaded: { saved: Schema.Boolean },
});
const EventsSchema = objectRef<eventWithTime[]>();

const Play = Mount.make(
  "PagePlayback.play",
  { args: { events: EventsSchema } },
  (box: HTMLElement, { events }) =>
    Effect.acquireRelease(
      Effect.tryPromise(async () => (await player()).openPlayer(box, events)),
      (close) => Effect.sync(close),
    ).pipe(
      Effect.match({
        onSuccess: () => Message.Opened({ played: true }),
        onFailure: () => Message.Opened({ played: false }),
      }),
    ),
);

async function save(events: readonly eventWithTime[]) {
  const link = document.createElement("a");
  const blob = new window.Blob([await fileOf(events)], { type: "text/html" });
  link.href = URL.createObjectURL(blob);
  const stamp = new Date().toISOString().slice(0, 19).replaceAll(":", "-");
  link.download = `leaf-playback-${stamp}.html`;
  link.click();
  // The browser reads the address as the press is made, and holds the file from then.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}
const Download = Command.make(
  "PagePlayback.download",
  { args: { events: EventsSchema } },
  ({ events }) =>
    Effect.tryPromise(() => save(events)).pipe(
      Effect.match({
        onSuccess: () => Message.Downloaded({ saved: true }),
        onFailure: () => Message.Downloaded({ saved: false }),
      }),
    ),
);

const HOLDS =
  "The file holds the whole page, even the parts you didn’t see, and what you typed, except passwords.";

export const PagePlayback = Html.component({
  name: "PagePlayback",
  props: Schema.Struct({}),
  model: Schema.Struct({
    /** Whether the player opened, null while it does. */
    played: Schema.NullOr(Schema.Boolean),
    saving: Schema.Boolean,
    unsaved: Schema.Boolean,
  }),
  message: Message,
  events: ViewEvents,
  reads: { playback: { provider: PlaybackReading } },
}).make({
  init: () => ({ played: null, saving: false, unsaved: false }),
  update: {
    Opened: ($, { played }) => $.evolve({ played }),
    PressedDownload: ($) => {
      const { playback } = $.reads;
      return $.model.saving || !AsyncResult.isSuccess(playback) || !playback.value
        ? $.model
        : $.evolve({ saving: true, unsaved: false }).run(
            Download.make({ events: playback.value }),
          );
    },
    Downloaded: ($, { saved }) => $.evolve({ saving: false, unsaved: !saved }),
  },
  view: (h, { played, unsaved }) => {
    const { playback } = h.reads;
    const says = (words: string) => h.p.class("lf-page-view-quiet").children(words);
    if (played === false || AsyncResult.isFailure(playback))
      return says("The last half minute could not be played.");
    if (!AsyncResult.isSuccess(playback)) return says("Reading the last half minute");
    if (!playback.value) return says("Nothing was recorded on this page.");
    return (
      h.div
        .class("lf-playback")
        // The player seats what it holds beside its controls, so all of it shows at once.
        .attr("data-lf-opening", played ? undefined : "")
        .onMount(Play({ events: playback.value }))
        .children(
          h.span
            .class("lf-page-view-quiet")
            .attr("role", "status")
            .children(unsaved ? "The file could not be made." : HOLDS),
          h.button
            .attrs(buttonAttributes("word"))
            .on("click", Message.PressedDownload())
            .children("Download"),
        )
    );
  },
});
