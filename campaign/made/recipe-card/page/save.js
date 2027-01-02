// Save in the preview only shows its pressed look. Nothing is recorded.
document.body.addEventListener("click", (event) => {
  const save = event.target.closest?.("#front-page .save");
  if (save) save.setAttribute("aria-pressed", String(save.ariaPressed !== "true"));
});
