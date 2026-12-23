/* The trial's switch: says which arrangement is pressed on the root, where
   browser/runtime/panel/trial-switch.ts reads it. */
const KEY = "leaf-trial-thread-place";
const choose = (value) => {
  document.documentElement.setAttribute("data-trial-thread-place", value);
  for (const input of document.querySelectorAll("#trial-switch input"))
    input.checked = input.value === value;
};
document.addEventListener("change", ({ target }) => {
  if (target.name !== "trial-place") return;
  sessionStorage.setItem(KEY, target.value);
  choose(target.value);
});
choose(sessionStorage.getItem(KEY) ?? "today");
