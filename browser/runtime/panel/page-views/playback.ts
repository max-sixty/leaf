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
  HtmlFiles,
  Mount,
  Schema,
  UiAtom,
  UiSchema,
} from "/vendor/effect-ui.js";
import { asDataUrl } from "../../host/page-image.js";
import { copyOf } from "../../host/recorder.js";
import { buttonAttributes } from "../../lib/controls.js";
import { objectRef } from "../../lib/effect-helpers.js";
import { runtimeResource } from "../../state/context.js";
import { authoredTitleAtom } from "../../state/page-source.js";
import { recordingAtom, ViewEvents } from "./dialog.js";

// The address is computed, so no export embeds the bundle.
const PLAYER = runtimeResource("/vendor/rrweb-replay.esm.js");
const player = (): Promise<typeof import("/vendor/rrweb-replay.esm.js")> =>
  import(PLAYER);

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
  const files = new Map<string, Promise<string>>();
  // The file as a data URL, or its address where it has gone, is another server's or
  // isn't media, as an empty address is this page's own.
  const file = (address: string, base = document.baseURI) => {
    const url = URL.parse(address, base);
    if (url?.origin !== location.origin) return url?.href ?? address;
    const read = async () => {
      const blob = await (await fetched(url.href)).blob();
      return /^(image|font|audio|video)\//.test(blob.type) ? asDataUrl(blob) : address;
    };
    if (!files.has(url.href))
      files.set(
        url.href,
        read().catch(() => address),
      );
    return files.get(url.href)!;
  };
  const inlined = async (css: string, base?: string) => {
    const urls = await Promise.all(
      [...css.matchAll(CSS_URL)].map(([, , url]) => file(url!, base)),
    );
    return (
      css
        .replace(CSS_URL, () => `url("${urls.shift()}")`)
        // The player's frame has no custom states, and the recorder wrote them as an
        // attribute.
        .replace(/:state\(([\w-]+)\)/g, (_, state) => `[${STATES}~="${state}"]`)
    );
  };
  const sheets = new Map<string, Promise<string | null>>();
  const sheet = (href: string) => {
    const read = async () => {
      const answer = await fetched(href);
      return inlined(await answer.text(), answer.url);
    };
    if (!sheets.has(href))
      sheets.set(
        href,
        read().catch(() => null),
      );
    return sheets.get(href)!;
  };
  const fill = async ({ attributes = {}, childNodes = [] }: Node): Promise<void> => {
    const { rel, href, src } = attributes;
    for (const css of ["style", "_cssText"])
      if (typeof attributes[css] === "string")
        attributes[css] = await inlined(attributes[css]);
    const linked =
      rel === "stylesheet" && typeof href === "string" && (await sheet(href));
    if (linked) {
      attributes["_cssText"] = linked;
      delete attributes["rel"];
      delete attributes["href"];
    }
    if (typeof src === "string") {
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
      own.rule = await inlined(own.rule);
  }
  return events;
}

type Playback = Readonly<{ title: string; events: eventWithTime[] }>;
const playbackAtom = Atom.make((get) => {
  const recording = get(recordingAtom);
  const title = get(authoredTitleAtom);
  return Effect.tryPromise(
    async (): Promise<Playback | null> =>
      recording && { title, events: await selfContained(copyOf(recording)) },
  );
});
const PlaybackReading = UiAtom.share(playbackAtom, { name: "PagePlayback.reading" });

const POLICY =
  "default-src 'none'; script-src 'unsafe-inline' data:; style-src 'unsafe-inline'; " +
  "img-src data:; font-src data:; media-src data:";
const fileOf = async ({ title: named, events }: Playback) => {
  const module = await asDataUrl(await (await fetched(PLAYER)).blob());
  const title = document.createElement("title");
  title.textContent = `${named}, ${new Date().toLocaleString()}`;
  // Inside a script element only a `<` can end it.
  const recording = JSON.stringify(events).replaceAll("<", "\\u003c");
  const html = `<!doctype html>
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
import { openPlayer } from "${module}";
const events = JSON.parse(document.getElementById("recording").textContent);
// Firefox goes on loading a page whose frame is written to before it has loaded.
addEventListener("load", () => openPlayer(document.querySelector("main"), events));
</script>
`;
  const stamp = new Date().toISOString().slice(0, 19).replaceAll(":", "-");
  return new window.File([html], `leaf-playback-${stamp}.html`, { type: "text/html" });
};

const Message = UiSchema.TaggedEnum({
  Opened: { played: Schema.Boolean },
  PressedDownload: {},
  Downloaded: { saved: Schema.Boolean },
});
const PlaybackSchema = objectRef<Playback>();

const Play = Mount.make(
  "PagePlayback.play",
  { args: { playback: PlaybackSchema } },
  (box: HTMLElement, { playback }) =>
    Effect.acquireRelease(
      Effect.tryPromise(async () => (await player()).openPlayer(box, playback.events)),
      (close) => Effect.sync(close),
    ).pipe(
      Effect.match({
        onSuccess: () => Message.Opened({ played: true }),
        onFailure: () => Message.Opened({ played: false }),
      }),
    ),
);

const Download = Command.make(
  "PagePlayback.download",
  { args: { playback: PlaybackSchema } },
  ({ playback }) =>
    Effect.tryPromise(() => fileOf(playback)).pipe(
      Effect.flatMap(HtmlFiles.download),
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
            Download.make({ playback: playback.value }),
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
        .onMount(Play({ playback: playback.value }))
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
