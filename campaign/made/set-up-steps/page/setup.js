import { Focus } from "/runtime/leaf.js";

const $ = (id) => document.getElementById(id);
const host = () => $("setup-playground");
const field = (name) => host().getAttribute(`data-lf-playground-field-${name}`) ?? "";
const FINISHED = 5;

// Where the customer is lives in the view form, so it survives a reload and is never sent.
function progress() {
  try {
    const p = JSON.parse($("progress").value);
    return { reached: p.reached ?? 1, skipped: p.skipped ?? [] };
  } catch {
    return { reached: 1, skipped: [] };
  }
}
function saveProgress(p) {
  $("progress").value = JSON.stringify(p);
  $("progress").dispatchEvent(new Event("input", { bubbles: true }));
}
const stepNow = () => Number($("view").querySelector("[name=step]:checked").value);

let moving = false; // the set-up's own buttons are changing the step, not the view's control
let refocus = false;
function go(step, p = progress()) {
  moving = true;
  p.reached = Math.max(p.reached, step);
  saveProgress(p);
  const radio = $("view").querySelector(`[name=step][value="${step}"]`);
  radio.checked = true;
  radio.dispatchEvent(new Event("input", { bubbles: true }));
  radio.dispatchEvent(new Event("change", { bubbles: true }));
  moving = false;
  refocus = true;
  draw();
}

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function draw() {
  const show = field("show") || "row";
  const back = field("back");
  const canSkip = field("skip").split(/\s+/).filter(Boolean).map(Number);
  const names = [1, 2, 3, 4].map((n) => field(`name-${n}`).trim() || `Step ${n}`);
  const step = stepNow();
  const p = progress();
  const skipped = (n) => p.skipped.includes(n) && canSkip.includes(n);
  const done = step === FINISHED;

  const setup = $("setup");
  setup.dataset.show = show;
  setup.dataset.done = String(done);

  const item = (n) => {
    const now = n === step;
    const open = !now && n <= p.reached;
    const state = now ? "now" : open ? (skipped(n) ? "skipped" : n < p.reached ? "done" : "open") : "later";
    const note =
      state === "skipped" ? "Skipped" : canSkip.includes(n) && state !== "done" ? "Optional" : "";
    const link = back === "any" && open;
    const name = link
      ? el("button", { type: "button", className: "step-link" }, names[n - 1])
      : el("span", {}, names[n - 1]);
    if (link) name.dataset.go = n;
    const li = el("li", { id: `step-item-${n}` },
      el("span", { className: "mark", ariaHidden: "true" }, state === "done" ? "✓" : String(n)),
      el("span", { className: "words" }, name, el("small", {}, note)));
    li.dataset.state = state;
    if (now) li.setAttribute("aria-current", "step");
    return li;
  };
  const list = (from, to) => {
    const ol = el("ol", { className: "steps", start: from });
    for (let n = from; n <= to; n++) ol.append(item(n));
    return ol;
  };

  const before = $("steps-before");
  const after = $("steps-after");
  before.replaceChildren();
  after.replaceChildren();
  if (!done) {
    if (show === "bar") {
      const track = el("div", { id: "bar-track", ariaHidden: "true" });
      for (let n = 1; n <= 4; n++) {
        const part = el("i");
        part.dataset.on = String(n <= step);
        track.append(part);
      }
      const optional = canSkip.includes(step) ? ", optional" : "";
      const next = step < 4
        ? `Next: ${names[step]}${canSkip.includes(step + 1) ? " (optional)" : ""}`
        : "Last step";
      before.append(track, el("p", { id: "bar-words" },
        el("strong", {}, `Step ${step} of 4${optional}`), el("span", {}, next)));
      if (back === "any") {
        const line = el("p", { id: "bar-links" });
        const others = [1, 2, 3, 4].filter((n) => n !== step && n <= p.reached);
        if (others.length) line.append("Go to: ");
        for (const n of others) {
          const b = el("button", { type: "button", className: "step-link" }, names[n - 1]);
          b.dataset.go = n;
          line.append(b, " ");
        }
        before.append(line);
      }
    } else if (show === "page") {
      if (step > 1) before.append(list(1, step - 1));
      if (step < 4) after.append(list(step + 1, 4));
    } else before.append(list(1, 4));
  }

  const title = $("step-title");
  title.textContent = done ? "You’re all set" : names[step - 1];
  title.dataset.number = done ? "" : step;
  title.dataset.optional = String(canSkip.includes(step));
  for (let n = 1; n <= FINISHED; n++) {
    const panel = $(`panel-${n}`);
    if (n === step) panel.removeAttribute("hidden");
    else if (!panel.hasAttribute("hidden")) panel.setAttribute("hidden", "until-found");
  }
  $("finished-list").replaceChildren(
    ...[1, 2, 3, 4].map((n) => {
      const li = el("li", { id: `finished-${n}` }, el("span", {}, names[n - 1]));
      if (skipped(n)) {
        const b = el("button", { type: "button", className: "step-link", ariaLabel: `Do it now: ${names[n - 1]}` }, "Do it now");
        b.dataset.go = n;
        li.append(el("span", {}, "Skipped · ", b));
      } else li.append(el("span", {}, "✓ Done"));
      return li;
    }),
  );

  $("setup-buttons").hidden = done;
  $("go-back").hidden = back === "none" || step === 1 || done;
  $("go-skip").hidden = !canSkip.includes(step) || done;
  $("go-on").textContent = p.reached === FINISHED ? "Save" : step === 4 ? "Finish" : "Continue";

  if (refocus) {
    refocus = false;
    // A press whose button has gone lands on the new step's heading.
    const at = document.activeElement;
    if (!at || at === document.body || !at.getClientRects().length) Focus.to(title, "move");
  }
}

document.body.addEventListener("click", (event) => {
  const hit = event.target.closest?.("#proposed button");
  if (!hit) return;
  const step = stepNow();
  const p = progress();
  const onward = p.reached === FINISHED ? FINISHED : step + 1;
  if (hit.id === "start-again") go(1, { reached: 1, skipped: [] });
  else if (hit.id === "go-back") go(step - 1);
  else if (hit.id === "go-on") go(onward, { ...p, skipped: p.skipped.filter((n) => n !== step) });
  else if (hit.id === "go-skip") go(onward, { ...p, skipped: [...new Set([...p.skipped, step])] });
  else if (hit.dataset.go) go(Number(hit.dataset.go));
});

// The view's own control puts the customer on that step as if just arriving there.
function arrive(step) {
  saveProgress({ reached: step, skipped: progress().skipped.filter((n) => n < step) });
  draw();
}
document.body.addEventListener("change", (event) => {
  if (!moving && event.target.matches?.("#view [name=step]")) arrive(stepNow());
});
document.body.addEventListener("beforematch", (event) => {
  const n = event.target.id?.match(/^panel-(\d)$/)?.[1];
  if (n) go(Number(n));
});

const observer = new MutationObserver(draw);
document.addEventListener("lf-page-interface", () => {
  observer.observe(host(), { attributes: true });
  draw();
});
