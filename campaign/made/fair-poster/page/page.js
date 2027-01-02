import { HEADLINES, PAIRS, SAMPLES, poster, ready } from "./poster.js";

const $ = (id) => document.getElementById(id);
const host = () => $("fair");
const DESIGN = ["headline", "own", "pair", "drawing", "detail"];
const WORDS = ["date", "time", "place", "school", "stalls", "extra"];
const get = (k) => host().getAttribute(`data-lf-playground-field-${k}`) ?? "";
const shown = () => Object.fromEntries([...DESIGN, ...WORDS].map((k) => [k, get(k)]));
const DRAWN = { sun: "the sun", ice: "the ice cream", none: "no drawing" };
const SAID = { basics: "when and where only", stalls: "what’s on too", all: "everything on it" };
const put = (node, html) => { if (node && node.was !== html) node.innerHTML = node.was = html; };

const samples = (s) => {
  const on = ["date", "time", "place", "school"];
  if (s.headline === "own") on.unshift("own");
  if (s.detail !== "basics") on.push("stalls");
  if (s.detail === "all") on.push("extra");
  const names = { own: "headline", date: "date", time: "time", place: "place", school: "school", stalls: "what’s on", extra: "small print" };
  return on.filter((k) => !s[k].trim()).map((k) => names[k]);
};

let loaded = false;
function draw() {
  if (!loaded || !host()) return;
  const s = shown();
  const big = poster(s, { key: "hand", ids: true });
  put($("hand-poster"), big.svg);
  put($("road-poster"), poster(s, { key: "road" }).svg);
  for (const el of host().querySelectorAll("[data-draws]")) {
    const [k, v] = el.dataset.draws.split("=");
    put(el, poster({ ...s, [k]: v }, { key: `${k}-${v}` }).svg);
  }
  const words = Object.fromEntries(WORDS.map((k) => [k, s[k]]));
  for (const el of host().querySelectorAll("[data-start]"))
    put(el, poster({ ...words, ...Object.fromEntries(new URLSearchParams(el.dataset.start)) }, { key: el.id }).svg);

  const far = Number(get("distance")) || 10;
  const rows = [["headline", "Headline"], ["date", "Date"], ["where", "Time and place"], ["stalls", "What’s on"], ["extra", "Small print"]];
  put($("reads"), rows.map(([k, name]) => {
    if (!big.sizes[k]) return `<div class="off"><dt>${name}</dt><dd>not on it</dd></div>`;
    const m = Math.max(1, Math.floor(big.sizes[k] / 3));
    return `<div class="${m >= far ? "ok" : "short"}"><dt>${name}</dt><dd>${m >= far ? "Yes" : `from ${m} m`}</dd></div>`;
  }).join(""));

  put($("pair-note"), PAIRS[s.pair]?.note ?? "");
  const left = samples(s);
  put($("samples"), left.length ? `Still my sample words: ${left.join(", ")}.` : "All the words on it are yours.");
  const title = s.headline === "own" ? s.own.trim() || SAMPLES.own : HEADLINES[s.headline];
  const sum = $("summary");
  const say = `“${title}”, ${PAIRS[s.pair]?.name}, ${DRAWN[s.drawing]}, ${SAID[s.detail]}`;
  if (sum.textContent !== say) sum.textContent = say;
  drawKept(words);
}

const keptList = () => { try { return JSON.parse($("kept").value || "[]"); } catch { return []; } };
function saveKept(list) {
  $("kept").value = JSON.stringify(list);
  $("kept").dispatchEvent(new Event("input", { bubbles: true }));
  draw();
}
function drawKept(words) {
  const list = keptList(), box = $("kept-posters");
  const want = new Set(list.map((v) => v));
  for (const li of [...box.children]) if (!want.has(li.dataset.value)) li.remove();
  for (const v of list) {
    let li = [...box.children].find((c) => c.dataset.value === v);
    if (!li) {
      li = document.createElement("li");
      li.dataset.value = v;
      const go = document.createElement("button");
      go.type = "button";
      go.className = "mini";
      go.id = "kept-" + [...v].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(36);
      go.setAttribute("commandfor", "fair");
      go.setAttribute("command", "--set");
      go.value = v;
      const d = Object.fromEntries(new URLSearchParams(v));
      go.setAttribute("aria-label", `Kept: ${d.headline === "own" ? d.own || SAMPLES.own : HEADLINES[d.headline]}, ${PAIRS[d.pair].name}, ${DRAWN[d.drawing]}, ${SAID[d.detail]}`);
      const off = document.createElement("button");
      off.type = "button";
      off.className = "drop";
      off.textContent = "Remove";
      li.append(go, off);
      box.append(li);
    }
    put(li.firstChild, poster({ ...words, ...Object.fromEntries(new URLSearchParams(v)) }, { key: li.firstChild.id }).svg);
  }
}

document.body.addEventListener("click", (e) => {
  const t = e.target;
  if (t.closest("#keep")) {
    const v = new URLSearchParams(DESIGN.map((k) => [k, get(k)])).toString();
    const list = keptList();
    if (!list.includes(v)) saveKept([...list, v]);
    const at = [...$("kept-posters").children].find((c) => c.dataset.value === v);
    const row = $("shelf-row");
    if (at) row.scrollTo({ left: at.offsetLeft - row.clientWidth / 2 });
  } else if (t.closest(".drop")) {
    const v = t.closest("li").dataset.value;
    saveKept(keptList().filter((k) => k !== v));
    $("keep").focus({ preventScroll: true });
  } else if (t.id === "headline-own-radio" && e.detail > 0) $("own").focus({ preventScroll: true });
});
// Typing a headline picks it.
document.body.addEventListener("input", (e) => {
  const radio = $("headline-own-radio");
  if (e.target.id !== "own" || !e.isTrusted || radio.checked) return;
  radio.checked = true;
  radio.dispatchEvent(new Event("input", { bubbles: true }));
  radio.dispatchEvent(new Event("change", { bubbles: true }));
});

const watch = new MutationObserver(draw);
document.addEventListener("lf-page-interface", () => {
  if (host()) watch.observe(host(), { attributes: true });
  draw();
});
await ready();
loaded = true;
draw();
