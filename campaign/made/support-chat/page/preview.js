// The drawing is all CSS. This says how much of the buy button the chat box covers,
// lets the drawn buttons open and close the chat, and shows the state a setting changes.
import { Focus } from "/runtime/leaf.js";

const host = () => document.getElementById("chat-box");

function covered(buy, box) {
  const a = buy.getBoundingClientRect();
  const b = box.getBoundingClientRect();
  const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  if (!a.width || w <= 1 || h <= 1) return 0;
  return Math.max(1, Math.round((100 * w * h) / (a.width * a.height)));
}
const words = (n) => (n === 0 ? "clear" : n > 98 ? "covered" : `${n}% covered`);

function draw() {
  for (const device of document.querySelectorAll("#stage .device")) {
    const buy = device.querySelector(".buy");
    if (!buy.offsetWidth) continue;
    const closed = covered(buy, device.querySelector(".launcher"));
    const open = covered(buy, device.querySelector(".panel"));
    const text = `Closed: buy button ${words(closed)}\nOpen: buy button ${words(open)}`;
    const out = device.querySelector(".verdict");
    if (out.textContent !== text) out.textContent = text;
  }
}

function show(state) {
  const radio = host().querySelector(`input[name="chat"][value="${state}"]`);
  if (radio.checked) return;
  radio.checked = true;
  radio.dispatchEvent(new Event("input", { bubbles: true }));
  radio.dispatchEvent(new Event("change", { bubbles: true }));
}

document.body.addEventListener("click", (event) => {
  const button = event.target.closest?.("#stage :is(.launcher, .shut)");
  if (!button) return;
  const opening = button.matches(".launcher");
  show(opening ? "open" : "closed");
  const next = button.closest(".screen").querySelector(opening ? ".shut" : ".launcher");
  requestAnimationFrame(() => Focus.to(next, "move"));
});

// Messages and times show only in an open chat, and size only in a closed one.
document.body.addEventListener("change", (event) => {
  if (!event.target.closest?.("#chat-box")) return;
  if (["messages", "times"].includes(event.target.name)) show("open");
  if (event.target.name === "size") show("closed");
});

const attributes = new MutationObserver(draw);
const sizes = new ResizeObserver(draw);
document.addEventListener("lf-page-interface", () => {
  attributes.observe(host(), { attributes: true });
  sizes.observe(document.getElementById("stage"));
  draw();
});
