/* A playback as one HTML file, which plays in any browser with nothing else beside it.

   The file holds the recording, this view's strip as it is drawn and the player's bundle. What the recording names by address is put in it: each stylesheet
   the page drew with, and each picture the page's server holds, since neither opens away
   from this machine. Making it sends nothing anywhere. */
import type { eventWithTime } from "/vendor/rrweb-record.esm.js";
import { type Recording, STATES } from "../shared/recording.js";
import { runtimeResource } from "../state/context.js";

type AdoptedStyles = readonly { readonly rules: readonly { rule: string }[] }[];

const PLAYER = "/vendor/rrweb-replay.esm.js";
const elementsOf = async (events: readonly eventWithTime[]) =>
  (await import("/vendor/rrweb-replay.esm.js")).recordedElements(events);

const fetched = async (url: string) => {
  // A file the page already drew with, by its own address, as shadow.css is read
  // (dom/shadow.js).
  const answer = await window.fetch(url);
  if (!answer.ok) throw new Error(`${url} answered ${answer.status}`);
  return answer;
};
const textOf = async (url: string) => (await fetched(url)).text();

const dataUrl = (type: string, bytes: Uint8Array) =>
  `data:${type};base64,${bytes.toBase64()}`;

// A file of the page's own server as a data URL, or the address as it was where it has gone.
const inlined = async (address: string) => {
  const url = new URL(address, document.baseURI);
  if (url.origin !== location.origin) return address;
  try {
    const blob = await (await fetched(url.href)).blob();
    return dataUrl(blob.type, await blob.bytes());
  } catch {
    return address;
  }
};

const CSS_URL = /url\(\s*(["']?)(?!data:|#)([^"')]+)\1\s*\)/g;
const sheetText = async (href: string) => {
  const css = await textOf(href);
  const files = new Map<string, string>();
  for (const [, , address] of css.matchAll(CSS_URL))
    if (address && !files.has(address))
      files.set(address, await inlined(new URL(address, href).href));
  return css.replace(
    CSS_URL,
    (_whole, _quote, address) => `url("${files.get(address)}")`,
  );
};

// The states a closed root's styles read, as the attribute the recorder wrote them in.
const readingStates = (css: string) =>
  css.replace(/:state\(([\w-]+)\)/g, (_whole, state) => `[${STATES}~="${state}"]`);

/** `events` with the text of each stylesheet in place of its address. The replayer's frame
 *  runs no script, so nothing outside it hears when a sheet there has loaded, and a sheet
 *  already in the events is there from the first frame. */
export async function withSheets(events: eventWithTime[], text = textOf) {
  for (const { attributes } of await elementsOf(events)) {
    const { rel, href } = attributes;
    if (rel !== "stylesheet" || typeof href !== "string") continue;
    attributes["_cssText"] = readingStates(await text(href));
    delete attributes["rel"];
    delete attributes["href"];
  }
  for (const { data } of events as readonly { data: { styles?: AdoptedStyles } }[])
    for (const { rules } of data.styles ?? [])
      for (const own of rules) own.rule = readingStates(own.rule);
  return events;
}

async function withPictures(events: eventWithTime[]) {
  const pictures = new Map<string, Promise<string>>();
  for (const { attributes } of await elementsOf(events)) {
    const { src } = attributes;
    if (typeof src !== "string" || src.startsWith("data:")) continue;
    if (!pictures.has(src)) pictures.set(src, inlined(src));
    attributes["src"] = await pictures.get(src)!;
    delete attributes["srcset"];
  }
  return events;
}

// What the file runs: the strip's controls over the same player the page uses.
const FILE_SCRIPT = `
import { openPlayer, recordedElements } from "PLAYER";
const { events, length } = JSON.parse(document.getElementById("recording").textContent);
// The page's own sheets draw the strip too, in the order the page has them.
const wear = (css) => {
  const sheet = document.createElement("style");
  sheet.textContent = css;
  document.head.append(sheet);
};
const own = document.querySelector("style");
const linked = [...recordedElements(events)].filter((node) => node.attributes._cssText);
for (const node of linked.sort((a, b) => a.id - b.id)) wear(node.attributes._cssText);
const page = events.find(({ data }) => data.node).data.node.id;
for (const { data } of events)
  if (data.id === page)
    for (const { rules } of data.styles ?? []) wear(rules.map(({ rule }) => rule).join("\\n"));
document.head.append(own);
const at = (name) => document.querySelector(".lf-playback-" + name);
const press = at("play"), time = at("time"), clock = at("clock");
let playing = false;
const show = (now) => {
  time.value = now;
  clock.textContent = (now / 1000).toFixed(1) + " / " + (length / 1000).toFixed(1) + " s";
  const word = playing ? "Pause" : "Play";
  if (press.textContent !== word) press.textContent = word;
};
const player = await openPlayer(at("stage"), events, {
  onTime: (now) => playing && show(Math.min(now, length)),
  onEnd: () => { playing = false; show(length); },
});
document.documentElement.classList.add("ready");
const stand = (now) => { playing = false; player.stand(now); show(now); };
const toggle = () => {
  if (playing) {
    playing = false;
    player.pause();
    return show(Number(time.value));
  }
  if (Number(time.value) >= length - 100) stand(0);
  playing = true;
  player.play();
};
press.addEventListener("click", toggle);
time.addEventListener("input", () => stand(Math.min(Number(time.value), length)));
document.addEventListener("keydown", (event) => {
  if (event.key !== " " || event.target === press) return;
  event.preventDefault();
  toggle();
});
show(0);
`;

// A browser drops the rules another names its thumb by from the sheets it hands over, so
// the file brings the strip's playhead for each.
const FILE_STYLE = `
html, body { margin: 0; height: 100%; }
body { display: block; max-width: none; }
.lf-playback-time::-moz-range-track { height: 100%; background: none; }
.lf-playback-time::-moz-range-thumb { width: 2px; height: 100%; border: 0; border-radius: 0; background: var(--lf-ink); }
.lf-playback-time::-webkit-slider-runnable-track { height: 100%; }
.lf-playback-time::-webkit-slider-thumb { appearance: none; width: 2px; height: 100%; background: var(--lf-ink); }
html:not(.ready) .lf-playback { visibility: hidden; }
.lf-playback { box-sizing: border-box; position: fixed; inset: 0; height: auto; padding: 16px; }
`;

const moduleUrl = (text: string) =>
  dataUrl("text/javascript", new TextEncoder().encode(text));
// A script element's text ends at the first `</script`.
const scriptText = (text: string) => text.replaceAll("</", "<\\/");

async function playbackFile({ events, length }: Recording, view: HTMLElement) {
  const drawn = view.cloneNode(true) as HTMLElement;
  const stage = drawn.querySelector(".lf-playback-stage")!;
  stage.replaceChildren();
  stage.setAttribute("data-lf-state", "ready");
  for (const own of drawn.querySelectorAll(".lf-playback-download, .lf-playback-says"))
    own.remove();
  const player = moduleUrl(await textOf(runtimeResource(PLAYER)));
  const recording = JSON.stringify({
    events: await withPictures(await withSheets(JSON.parse(events), sheetText)),
    length,
  });
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>Leaf playback</title>
<style>${FILE_STYLE}</style>
<body>
<div class="lf-chrome">${drawn.outerHTML}</div>
<script type="application/json" id="recording">${recording.replaceAll("<", "\\u003c")}</script>
<script type="module">${scriptText(FILE_SCRIPT.replace("PLAYER", () => player))}</script>
`;
}

/** Saves `recording`, with the strip `view` draws, as a file the browser downloads. */
export async function downloadPlayback(recording: Recording, view: HTMLElement) {
  const file = new window.Blob([await playbackFile(recording, view)], {
    type: "text/html",
  });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  const stamp = new Date().toISOString().slice(0, 19).replaceAll(":", "-");
  link.download = `leaf-playback-${stamp}.html`;
  link.click();
  // The browser reads the address as the press is made, and holds the file from then.
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}
