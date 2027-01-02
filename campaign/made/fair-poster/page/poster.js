// Draws the poster as an SVG whose units are millimetres on an A3 sheet.
export const PAIRS = {
  navy: { name: "navy on yellow", paper: "#ffcf24", ink: "#16245c", note: "One ink: a copier can run it on yellow paper." },
  blue: { name: "blue on pink", paper: "#ffb9cf", ink: "#1b32a6", note: "One ink: a copier can run it on pink paper." },
  red: { name: "white on red", paper: "#cf281d", ink: "#ffffff", note: "Solid red to the edges takes a lot of ink." },
  green: { name: "yellow on green", paper: "#0b5a3d", ink: "#ffe45c", note: "Solid green to the edges takes a lot of ink." },
};
export const HEADLINES = {
  plain: "Summer Fair",
  come: "Come to the Summer Fair",
  treats: "Cake, games, sunshine",
};
export const SAMPLES = {
  own: "Your headline",
  date: "Saturday 19 June",
  time: "12 to 4pm",
  place: "School field",
  school: "Your School",
  stalls: "Cake stall, tombola, face painting, barbecue, plants and second-hand books",
  extra: "Free entry. In the hall if it rains. To run a stall or bake a cake, ask at the school office.",
};
const W = 297, H = 420, M = 16, IW = W - 2 * M;
const SHOW = "900 100px 'Londrina Solid'";
const TEXT = "700 100px 'Bricolage Grotesque'";
const pen = document.createElement("canvas").getContext("2d");
pen.textRendering = "geometricPrecision";
const em = (text, font) => ((pen.font = font), pen.measureText(text).width / 100);
let capEm = 0.7;
export async function ready() {
  await Promise.all([document.fonts.load(SHOW), document.fonts.load(TEXT)]);
  pen.font = SHOW;
  capEm = pen.measureText("H").actualBoundingBoxAscent / 100;
}
const esc = (s) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const n = (v) => Math.round(v * 100) / 100;

// Every way to break the words into lines, keeping their order.
function breaks(words) {
  if (words.length > 9) words = [...words.slice(0, 8), words.slice(8).join(" ")];
  const out = [];
  for (let bits = 0; bits < 1 << (words.length - 1); bits++) {
    const lines = [words[0]];
    for (let i = 1; i < words.length; i++)
      if (bits & (1 << (i - 1))) lines.push(words[i]);
      else lines[lines.length - 1] += " " + words[i];
    out.push(lines);
  }
  return out;
}
// Largest headline for the room: each line its own size to fill the width, or all alike.
function fitHeadline(text, room, fill) {
  const gap = /[À-ÖØ-Þ]/.test(text.toUpperCase()) ? 20 : 9; // room for accents
  let best;
  for (const lines of breaks(text.toUpperCase().split(/\s+/).filter(Boolean))) {
    let sizes = lines.map((l) => IW / em(l, SHOW));
    if (!fill) sizes = sizes.map(() => Math.min(...sizes));
    const free = room - gap * (lines.length - 1);
    const tall = sizes.reduce((a, s) => a + s * capEm, 0);
    const k = Math.min(1, free / tall);
    sizes = sizes.map((s) => s * k);
    const area = lines.reduce((a, l, i) => a + em(l, SHOW) * sizes[i] * sizes[i] * capEm, 0);
    const score = Math.min(...sizes) * 200 + (fill ? area * 1.2 : 0);
    if (!best || score > best.score) best = { lines, sizes, score, gap, tall: tall * k + gap * (lines.length - 1) };
  }
  return best;
}
function wrap(text, size, max) {
  for (; ; size *= 0.94) {
    const lines = [];
    let line = "";
    for (const w of text.split(/\s+/)) {
      const next = line ? line + " " + w : w;
      if (line && em(next, TEXT) * size > IW) lines.push(line), (line = w);
      else line = next;
    }
    lines.push(line);
    if ((lines.length <= max && lines.every((l) => em(l, TEXT) * size <= IW)) || size < 3) return { lines, size };
  }
}

function sun(y0, y1, ink, paper) {
  const r = (y1 - y0) / 1.92, cx = W / 2, cy = y1 - r * 0.36;
  let s = "";
  for (let i = 0; i < 20; i++) {
    const long = i % 2 === 0;
    s += `<path transform="rotate(${i * 18} ${cx} ${n(cy)})" d="M${n(cx - r * 0.1)} ${n(cy - r * 1.13)}L${n(cx)} ${n(cy - r * (long ? 1.53 : 1.36))}L${n(cx + r * 0.1)} ${n(cy - r * 1.13)}Z" stroke="${ink}" stroke-width="${n(r * 0.05)}" stroke-linejoin="round"/>`;
  }
  const arc = (x, y, w, h) => `<path d="M${n(x - w)} ${n(y)}q${n(w)} ${n(h)} ${n(2 * w)} 0" fill="none" stroke="${paper}" stroke-width="${n(r * 0.075)}" stroke-linecap="round"/>`;
  return `<circle cx="${cx}" cy="${n(cy)}" r="${n(r)}"/>${s}` +
    arc(cx - r * 0.36, cy - r * 0.2, r * 0.15, -r * 0.28) + arc(cx + r * 0.36, cy - r * 0.2, r * 0.15, -r * 0.28) +
    arc(cx, cy + r * 0.02, r * 0.3, r * 0.42) +
    `<circle cx="${n(cx - r * 0.6)}" cy="${n(cy + r * 0.02)}" r="${n(r * 0.1)}" fill="${paper}"/><circle cx="${n(cx + r * 0.6)}" cy="${n(cy + r * 0.02)}" r="${n(r * 0.1)}" fill="${paper}"/>`;
}
function ice(y0, y1, ink, paper) {
  const k = (y1 - y0) / 172;
  const sprinkles = [[-22, 42, 30], [6, 34, -40], [24, 52, 20], [-4, 58, 80], [-34, 62, -20], [-62, 92, 40], [-44, 112, -30], [-70, 118, 10], [44, 96, -50], [66, 106, 25], [38, 118, 70], [76, 88, -10]]
    .map(([x, y, a]) => `<rect x="${x - 5}" y="${y - 1.8}" width="10" height="3.6" rx="1.8" fill="${paper}" transform="rotate(${a} ${x} ${y})"/>`).join("");
  let waffle = "";
  for (let i = -6; i <= 6; i++) waffle += `M${i * 26 - 60} 120L${i * 26 + 20} 210M${i * 26 + 60} 120L${i * 26 - 20} 210`;
  return `<g transform="translate(${W / 2} ${n(y0)}) scale(${n(k)})">
<g transform="rotate(24 30 30)"><rect x="24" y="-6" width="17" height="60" rx="2"/><path d="M29.600 0v40M35.400 0v40" stroke="${paper}" stroke-width="2"/></g>
<clipPath id="CLIP"><path d="M-84 126H84L48 212H-48Z"/></clipPath>
<path d="M-84 126H84L48 212H-48Z" fill="${paper}"/>
<g clip-path="url(#CLIP)"><path d="${waffle}" stroke="${ink}" stroke-width="4.500" fill="none"/></g>
<path d="M-84 126L-48 212M84 126L48 212" stroke="${ink}" stroke-width="6"/>
<path d="M-96 126a49 49 0 1 1 96 -14a49 49 0 1 1 96 14q-2 12-13 12t-13-8q-3 24-15 24t-14-24q-3 10-14 10t-14-8q-4 34-18 34t-16-34q-4 12-15 12t-14-12q-3 18-14 18t-13-18q-4 8-12 8t-10-4Z"/>
<circle cx="0" cy="62" r="50" stroke="${paper}" stroke-width="5"/>
${sprinkles}</g>`;
}

// Returns { svg, sizes } where sizes are capital heights in mm on A3.
export function poster(s, { key, ids = false }) {
  const { paper, ink } = PAIRS[s.pair] ?? PAIRS.navy;
  const word = (k) => (s[k] ?? "").trim() || SAMPLES[k];
  const head = s.headline === "own" ? word("own") : HEADLINES[s.headline] ?? HEADLINES.plain;
  const none = s.drawing === "none";
  const school = /fair|fête|fete|fayre/i.test(head) ? word("school") : word("school") + " Summer Fair";
  const id = (name) => (ids ? ` id="poster-${name}"` : "");
  const show = `font-family="Londrina Solid" font-weight="900"`;
  const text = `font-family="Bricolage Grotesque" font-weight="700"`;
  const foot = none ? paper : ink;
  const sizes = {};
  let low = "", y = H - M - 1;
  const block = (key, max, size, lead, after) => {
    const w = wrap(word(key), size, max);
    y -= w.size * 0.05;
    low = `<text${id(key)} fill="${foot}" ${text} font-size="${n(w.size)}">${w.lines.map((l, i) => `<tspan x="${M}" y="${n(y - (w.lines.length - 1 - i) * w.size * lead)}">${esc(l)}</tspan>`).join(" ")}</text>` + low;
    y -= (w.lines.length - 1) * w.size * lead + w.size * 0.72 + after;
    sizes[key] = w.size * 0.7;
  };
  if (s.detail === "all") block("extra", 3, 9, 1.25, 8);
  if (s.detail !== "basics") block("stalls", 4, 14, 1.16, 11);
  const line = (key, t, max, after) => {
    const size = Math.min(max, IW / em(t, SHOW));
    low = `<text${id(key)} fill="${foot}" ${show} font-size="${n(size)}" x="${M}" y="${n(y)}">${esc(t)}</text>` + low;
    y -= size * capEm + after;
    sizes[key] = size * capEm;
  };
  line("where", `${word("time")}, ${word("place")}`, none ? 40 : 30, none ? 12 : 11);
  line("date", word("date"), none ? 60 : 46, 0);
  const top = y;
  const ks = Math.min(17, IW / em(school, SHOW));
  const kick = `<text${id("school")} fill="${ink}" ${show} font-size="${n(ks)}" x="${M}" y="${n(M + ks * capEm)}">${esc(school)}</text>`;
  const hy = M + ks * capEm + 11;
  const room = none ? top - 15 - 14 - hy : Math.min(122, (top - hy) * 0.45);
  const h = fitHeadline(head, room, none);
  let gap = h.gap, b = hy;
  if (none) b += Math.max(0, room - h.tall) / 2;
  const lines = h.lines.map((l, i) => {
    b += h.sizes[i] * capEm;
    const t = `<tspan x="${M}" y="${n(b)}" font-size="${n(h.sizes[i])}">${esc(l)}</tspan>`;
    b += gap;
    return t;
  });
  b -= gap;
  sizes.headline = Math.min(...h.sizes) * capEm;
  let art = "";
  if (none) art = `<rect x="0" y="${n(top - 15)}" width="${W}" height="${n(H - top + 16)}" fill="${ink}"/>`;
  else {
    const y1 = top - 12, y0 = b + 10, c = `clip-${key}`;
    art = `<clipPath id="${c}"><rect width="${W}" height="${n(y1)}"/></clipPath><g${id("drawing")} fill="${ink}" clip-path="url(#${c})">${(s.drawing === "ice" ? ice : sun)(y0, y1, ink, paper).replaceAll("CLIP", c + "w")}</g><rect y="${n(y1 - 2)}" width="${W}" height="3.5" fill="${ink}"/>`;
  }
  const label = ids ? `role="img" aria-label="Poster: ${esc([school, head, word("date"), word("time"), word("place")].join(", "))}"` : `aria-hidden="true"`;
  return {
    sizes,
    svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" text-rendering="geometricPrecision" ${label}><rect width="${W}" height="${H}" fill="${paper}"/>${kick}<text${id("headline")} fill="${ink}" ${show}>${lines.join(" ")}</text>${art}${low}</svg>`,
  };
}
