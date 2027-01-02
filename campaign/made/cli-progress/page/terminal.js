import { nextAnimation, cancelAnimation } from "/runtime/lib/frame-pass.js";

/* ---- The sample copy: 214 files, timed from their sizes ---- */
const FOLDERS = ["lisbon", "garden", "anna-wedding", "harbour", "winter-walk"];
const FAILS = { 57: "permission denied", 163: "file vanished" };
const files = [];
let clock = 0.15;
for (let i = 0; i < 214; i++) {
  const video = i === 96 || i === 171;
  const mb = video ? 165 + (i % 7) * 4 : 2.4 + ((i * 37) % 53) / 10;
  const took = 0.012 + mb / 118;
  files.push({
    dir: `${FOLDERS[Math.floor(i / 43)]}/`,
    name: video ? `clip_${1000 + i}.mov` : `img_${4000 + i * 3}.jpg`,
    mb, took, start: clock, end: (clock += took),
  });
}
const TOTAL = clock;
const ALL_MB = files.reduce((sum, file) => sum + file.mb, 0);

/* ---- Text ---- */
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const mark = (role, text) => `<span class="${role}">${esc(text)}</span>`;
const minutes = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const size = (mb) => (mb >= 1000 ? `${(mb / 1000).toFixed(1)} GB` : `${mb.toFixed(1)} MB`);

/** A file's path in at most `room` characters, cut at its end. */
function path(file, room, pad = false) {
  const full = file.dir + file.name;
  const text = full.length > room ? `${full.slice(0, Math.max(1, room - 1))}…` : full;
  const split = Math.min(file.dir.length, text.length);
  return mark("dir", text.slice(0, split)) + esc(text.slice(split)) +
    (pad ? " ".repeat(Math.max(0, room - text.length)) : "");
}

const fraction = (t) => files.reduce((sum, f) =>
  sum + f.mb * Math.min(1, Math.max(0, (t - f.start) / f.took)), 0) / ALL_MB;

/** Every row the terminal holds `t` seconds into the copy: `[key, html]`. */
function rowsAt(t, set, cols) {
  const times = set.times === "on";
  const fails = set.scene === "fail" ? FAILS : {};
  const failed = (i) => i in fails;
  const rows = [["command", "$ copytool photos/ /mnt/backup/"]];
  if (t <= 0) return rows;
  const done = files.findIndex((file) => file.end > t);
  const count = t >= TOTAL || done < 0 ? files.length : done;

  for (let i = 0; i < count; i++) {
    const file = files[i];
    if (failed(i)) {
      const why = ` failed: ${fails[i]}`;
      rows.push([`file-${i + 1}`, `${mark("bad", "✗")} ${path(file, cols - 2 - why.length)}${mark("bad", why)}`]);
    } else if (set.progress === "lines") {
      const room = Math.min(44, cols - 2 - 10 - (times ? 8 : 0));
      rows.push([`file-${i + 1}`, `${mark("ok", "✓")} ${path(file, room, true)}` +
        mark("size", size(file.mb).padStart(10)) +
        (times ? mark("time", `${file.took.toFixed(2)}s`.padStart(8)) : "")]);
    }
  }

  if (t < TOTAL) {
    const of = `${String(count).padStart(3)}/${files.length}`;
    if (set.progress === "bar") {
      const part = fraction(t);
      const lead = cols >= 62 ? "Copying  " : "";
      const gone = ` ${minutes(t)}`;
      const left = `, ${minutes(Math.floor(TOTAL) - Math.floor(t))} left`;
      const tail = `  ${String(Math.floor(part * 100)).padStart(3)}%  ${of}`;
      const width = Math.max(8, Math.min(28, cols - lead.length - tail.length - (times ? 17 : 0)));
      const fill = Math.round(part * width);
      rows.push(["bar", lead + mark("fill", "█".repeat(fill)) + mark("rest", "░".repeat(width - fill)) +
        tail + (times ? ` ${mark("time", gone + left)}` : "")]);
    } else if (set.progress === "spinner") {
      const glyph = "⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏"[Math.floor(t * 12) % 10];
      const room = cols - 12 - (times ? 6 : 0);
      rows.push(["spinner", `<span class="spin fill">${glyph}</span> ${of}` +
        (times ? ` ${mark("time", minutes(t).padStart(5))}` : "") + `  ${path(files[count], room)}`]);
    }
    return rows;
  }

  const lost = Object.keys(fails).length;
  const good = files.length - lost;
  const mb = files.reduce((sum, f, i) => sum + (failed(i) ? 0 : f.mb), 0);
  if (set.end === "line") {
    const took = times ? ` in ${mark("time", minutes(t))}` : "";
    rows.push(["ending", lost
      ? `${mark("bad", "✗")} Copied ${good} of ${files.length} files${took}, ${mark("bad", `${lost} failed`)}`
      : `${mark("ok", "✓")} Copied ${good} files, ${mark("size", size(mb))}${took}`]);
  } else if (set.end === "totals") {
    rows.push(["ending-copied", `${mark("ok", "Copied")}  ${good} files`]);
    rows.push(["ending-failed", lost ? `${mark("bad", "Failed")}  ${mark("bad", `${lost} files`)}` : "Failed  none"]);
    rows.push(["ending-size", `Size    ${mark("size", size(mb))}`]);
    if (times) rows.push(["ending-time", `Time    ${mark("time", minutes(t))}`]);
  }
  rows.push(["prompt", '$ <span class="cursor"></span>']);
  return rows;
}

/* ---- Drawing ---- */
const at = (id) => document.getElementById(id);
const FIELDS = ["progress", "times", "color", "end", "scene"];
const settings = () => Object.fromEntries(
  FIELDS.map((name) => [name, at("output").getAttribute(`data-lf-playground-field-${name}`)]));
const picked = (name) => document.querySelector(`#output input[name="${name}"]:checked`)?.value;

const ruler = document.createElement("canvas").getContext("2d");
function columns(term) {
  const style = getComputedStyle(term);
  ruler.font = `${style.fontSize} ${style.fontFamily}`;
  const room = term.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  return Math.max(30, Math.min(80, Math.floor(room / ruler.measureText("0").width)));
}

function paint(term, rows, height) {
  const shown = rows.slice(-height);
  const old = new Map([...term.children].map((row) => [row.id, row]));
  const next = shown.map(([key, html]) => {
    const id = `${term.id}-${key}`;
    const row = old.get(id) ?? Object.assign(document.createElement("div"), { id });
    if (row.source !== html) row.innerHTML = row.source = html;
    return row;
  });
  if (next.length !== term.children.length || next.some((row, i) => row !== term.children[i]))
    term.replaceChildren(...next);
}

const STILL = 0.38;
let now = TOTAL * STILL;
let started = false;
let frame = 0;
let last = 0;

function draw() {
  const set = settings();
  if (!set.progress) return;
  // Pointing at a preset shows its progress even after the run has ended.
  const trying = ["progress", "times", "color"].some((name) => set[name] !== picked(name));
  const t = trying && now >= TOTAL ? TOTAL * STILL : now;
  paint(at("live-term"), rowsAt(t, set, columns(at("live-term"))), 8);
  const rest = rowsAt(TOTAL, set, columns(at("after-term")));
  paint(at("after-term"), rest, 8);
  const lines = rest.length - 2;
  at("left").textContent = lines === 0 ? "leaves nothing behind"
    : `leaves ${lines} ${lines === 1 ? "line" : "lines"} behind${rest.length > 8 ? ", the last of them here" : ""}`;
  at("run").textContent = frame ? "Pause" : now >= TOTAL ? "Run again" : started ? "Continue" : "Run the copy";
}

function stop() {
  cancelAnimation(frame);
  frame = 0;
}
function tick(time) {
  now = Math.min(TOTAL, now + Math.min(0.1, (time - last) / 1000));
  last = time;
  frame = now < TOTAL ? nextAnimation(tick) : 0;
  at("moment").value = Math.round((now / TOTAL) * 1000);
  draw();
}
function play(from) {
  stop();
  now = from;
  started = true;
  last = performance.now();
  frame = nextAnimation(tick);
  draw();
}

document.body.addEventListener("click", (event) => {
  if (!event.target.closest?.("#run")) return;
  if (frame) { stop(); draw(); }
  else play(!started || now >= TOTAL ? 0 : now);
});
document.body.addEventListener("input", (event) => {
  if (event.target.id === "moment") {
    stop();
    started = true;
    now = (event.target.value / 1000) * TOTAL;
    draw();
  } else if (["progress", "times", "color"].includes(event.target.name) && started && !frame && now >= TOTAL) {
    // The run is over, so this change would show nothing in it: play it again.
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      now = TOTAL * STILL;
      at("moment").value = STILL * 1000;
    } else play(0);
  }
});

const fields = new MutationObserver(draw);
const widths = new ResizeObserver(draw);
document.addEventListener("lf-page-interface", () => {
  fields.observe(at("output"), { attributes: true });
  widths.observe(at("live-term"));
  draw();
});
