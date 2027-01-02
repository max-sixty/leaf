// A draft's toolbar stays at the foot of the window, over the bar or the keyboard, until
// the draft's own bottom border comes into sight.
addEventListener("DOMContentLoaded", () => {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    html { --proposed-foot: 76px; }
    html:has(.lf-draft-edit:focus-within) { --proposed-foot: 344px; }
    .lf-draft-tools { position: sticky !important; inset-block: auto var(--proposed-foot) !important;
      align-self: end !important; translate: none !important;
      margin-block: 0 calc(-1 * var(--lf-draft-pad-block) - 11px) !important; }`);
  document.adoptedStyleSheets.push(sheet);
});
