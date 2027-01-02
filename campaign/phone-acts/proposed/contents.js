// "On this page" stays at the window's top under a finger, and folds once a section is picked.
addEventListener("DOMContentLoaded", () => {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    lf-toc { position: sticky; top: 0; z-index: 5; margin-inline: -16px; padding-inline: 16px;
      background: var(--lf-surface, Canvas); border-block-end: 1px solid var(--lf-rule); }
    lf-toc .lf-toc-rows { max-block-size: 60dvh; overflow-y: auto; }
    html { scroll-padding-top: 52px !important; }`);
  document.adoptedStyleSheets.push(sheet);
  document.addEventListener("click", (event) => {
    const link = event.target.closest?.("lf-toc a");
    if (link) setTimeout(() => link.closest("details")?.removeAttribute("open"), 50);
  });
});
