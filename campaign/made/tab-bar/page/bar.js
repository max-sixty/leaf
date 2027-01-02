// The open screen and the number of new items are view fields of the playground.
// Both phones are drawn from them, so they always show the same thing.
const COUNTS = {
  few: { swaps: 3, rota: 1, chat: 2 },
  lots: { swaps: 14, rota: 6, chat: 120 },
  none: {},
};
const host = () => document.getElementById("bar-choice");
const field = (name, otherwise) =>
  host().getAttribute(`data-lf-playground-field-${name}`) || otherwise;
const set = (node, name, value) => {
  if (node.getAttribute(name) === value) return;
  if (value === null) node.removeAttribute(name);
  else node.setAttribute(name, value);
};
const write = (node, text) => {
  if (node.textContent !== text) node.textContent = text;
};

function draw() {
  if (!host()) return;
  const at = field("at", "today");
  const counts = COUNTS[field("news", "few")] ?? {};
  for (const tab of host().querySelectorAll(".tab"))
    set(tab, "aria-current", tab.dataset.at === at ? "page" : null);
  for (const view of host().querySelectorAll(".view"))
    set(view, "hidden", view.dataset.at === at ? null : "until-found");
  for (const mark of host().querySelectorAll(".count")) {
    const n = counts[mark.dataset.of];
    write(mark, n ? (n > 99 ? "99+" : String(n)) : "");
  }
  for (const says of host().querySelectorAll(".sr")) {
    const n = counts[says.dataset.says];
    write(says, n ? `, ${n} new` : "");
  }
}

function open(at) {
  const input = document.getElementById("at");
  if (input.value === at) return;
  input.value = at;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  for (const box of host().querySelectorAll(".scroll")) box.scrollTo(0, 0);
}

document.body.addEventListener("click", (event) => {
  const tab = event.target.closest?.("#bar-choice .tab");
  if (tab) open(tab.dataset.at);
});
document.body.addEventListener("beforematch", (event) => {
  const view = event.target.closest?.("#bar-choice .view");
  if (view) open(view.dataset.at);
});

const observer = new MutationObserver(draw);
document.addEventListener("lf-page-interface", () => {
  observer.observe(host(), { attributes: true });
  draw();
});
