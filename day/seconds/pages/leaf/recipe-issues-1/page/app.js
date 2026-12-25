const JOBS = JSON.parse(document.getElementById("jobs-data").textContent);
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids);
  return n;
};
const DAYS = [["Saturday", 0, 8], ["Sunday morning", 8, 4]];
const ids = (n) => [n, ...JOBS[n].x].map((k) => "#" + k).join(", ");

const order = () => JSON.parse($("order").value);
const picked = () => order().filter((n) => $("pick-" + n).checked);
const hours = (n) => Math.max(0, Number($("hours-" + n).value) || 0);

function draw() {
  const list = picked();
  const total = list.reduce((s, n) => s + hours(n), 0);
  const cal = $("cal");
  const focused = document.activeElement?.closest?.("#cal .mv")?.id;

  const parts = DAYS.map(([name, from, len]) => {
    const slots = el("div", { className: "slots" });
    slots.style.setProperty("--h", len);
    let at = 0;
    list.forEach((n, i) => {
      const a = Math.max(at, from), b = Math.min(at + hours(n), from + len);
      const carried = at < from;
      at += hours(n);
      if (b <= a) return;
      const title = JOBS[n].t;
      const blk = el("div", { className: "blk", id: `block-${n}${carried ? "-rest" : ""}` },
        el("span", { title }, carried ? `(continued) ${title}` : title));
      blk.style.setProperty("--at", a - from);
      blk.style.setProperty("--n", b - a);
      if (!carried) blk.append(...controls(n, i, list.length));
      slots.append(blk);
    });
    return [el("p", { className: "day" }, name), slots];
  });
  cal.replaceChildren(...parts.flat());
  if (focused) $(focused)?.focus({ preventScroll: true });

  const over = total - 12;
  const text = over > 0 ? `${total} of 12 hours, ${over} too many` : `${total} of 12 hours`;
  if ($("status").textContent !== text) $("status").textContent = text;
  $("status").classList.toggle("over", over > 0);
  $("strip").textContent = `Your weekend: ${text}`;

  // Things that only matter for this particular set of picks
  const notes = [];
  let start = 0;
  for (const n of list) {
    if (start >= 12) notes.push(el("p", { id: "over-" + n, className: "bad" }, `No room for: ${JOBS[n].t} `, ...controls(n, list.indexOf(n), list.length, true)));
    else if (start + hours(n) > 12) notes.push(el("p", { id: "over-" + n, className: "bad" }, `Runs past Sunday lunch: ${JOBS[n].t}`));
    start += hours(n);
  }
  const p84 = list.indexOf(84), p95 = list.indexOf(95);
  if (p95 >= 0 && (p84 < 0 || p84 > p95))
    notes.push(el("p", { id: "note-95" }, "The same-name photo fix renames people’s photos. Put the backup (#84) before it, so there’s a copy if the renaming goes wrong."));
  if (list.includes(86) && !list.includes(29))
    notes.push(el("p", { id: "note-86" }, "Keeping the screen on needs https. The reverse proxy docs (#29) would help people get it."));
  if (total === 12)
    notes.push(el("p", { id: "note-full" }, "That’s all 12, with no time left to put 2.6 out."));
  $("notes").replaceChildren(...notes);

  $("release-body").replaceChildren(list.length
    ? el("ul", {}, ...list.map((n) => el("li", { id: "release-" + n }, `${JOBS[n].r} (${ids(n)})`)))
    : el("p", {}, "Nothing yet."));

  $("pick-84").setCustomValidity(list.length ? "" : "Tick at least one job first.");
}

function controls(n, i, count, removeOnly) {
  const t = JOBS[n].t;
  const mk = (kind, sign, label, off) => {
    const b = el("button", { type: "button", className: "mv", id: `${kind}-${n}`, textContent: sign, title: label });
    b.setAttribute("form", "");
    b.setAttribute("aria-label", `${label}: ${t}`);
    if (off) b.setAttribute("aria-disabled", "true");
    b.dataset.kind = kind;
    b.dataset.n = n;
    return b;
  };
  const drop = mk("drop", "✕", "Take out");
  if (removeOnly) return [mk("up", "↑", "Earlier", i === 0), drop];
  return [mk("up", "↑", "Earlier", i === 0), mk("down", "↓", "Later", i === count - 1), drop];
}

const changed = (field) => field.dispatchEvent(new Event("input", { bubbles: true }));

document.body.addEventListener("click", (event) => {
  const b = event.target.closest?.("#plan .mv");
  if (!b || b.getAttribute("aria-disabled") === "true") return;
  const n = Number(b.dataset.n);
  if (b.dataset.kind === "drop") {
    $("pick-" + n).checked = false;
    changed($("pick-" + n));
    return;
  }
  const list = picked();
  const other = list[list.indexOf(n) + (b.dataset.kind === "up" ? -1 : 1)];
  const all = order().filter((k) => k !== n);
  all.splice(all.indexOf(other) + (b.dataset.kind === "up" ? 0 : 1), 0, n);
  $("order").value = JSON.stringify(all);
  changed($("order"));
});
document.body.addEventListener("input", (event) => {
  if (event.target.closest?.("#weekend")) draw();
});
document.body.addEventListener("reset", () => setTimeout(draw));
document.addEventListener("lf-page-interface", draw);
draw();
