"""Browser tests of the widgets a page declares, one module per widget family or shared
widget mechanism, and the page sources and helpers more than one module uses."""

from playwright.sync_api import expect
from render_harness import (
    close_panel_menu,
    leaf_page,
    panel_menu,
)


def expect_accept_all(page, count):
    """Read the Leaf menu offering Accept all for `count` pending suggestions, enabled,
    then put the menu away; `count` 0 reads no such row at all."""
    menu = panel_menu(page)
    row = menu.locator('.lf-fp-item[data-lf-row="blanket:accept"]')
    if count:
        expect(row).to_be_enabled()
        expect(row).to_contain_text(f"Accept all ({count})")
    else:
        expect(row).to_have_count(0)
    close_panel_menu(page)


PLAYGROUND_PAGE = leaf_page(
    "card playground",
    """
<h1>Card playground</h1>
<style>
  #playground-card {
    --lf-block-frame: 1;
    border: 2px solid var(--lf-playground-field-accent);
    border-radius: calc(var(--lf-playground-field-radius) * 1px);
    padding: 24px;
  }
  #playground-card::before { content: var(--lf-playground-field-title); }
  #card-playground[data-lf-playground-field-compact="true"] #playground-card { padding: 8px; }
  #card-playground[data-lf-playground-field-tone="bold"] #playground-card { font-weight: 700; }
</style>
<lf-group id="card-playground-ask" label="How should the card look?">
  <h2 id="card-playground-ask-h">How should the card look?</h2>
  <lf-playground id="card-playground" controls="top">
    <form>
    <lf-playground-preset id="preset-dense" label="Dense">
      <lf-playground-setting for="radius" value="4"></lf-playground-setting>
      <lf-playground-setting for="compact" value="true"></lf-playground-setting>
      <lf-playground-setting for="tone" value="bold"></lf-playground-setting>
    </lf-playground-preset>

      <label id="radius">Corner radius <input type="range" name="radius"
        min="0" max="28" value="12"></label>
      <label id="compact"><input type="checkbox" name="compact"
        role="switch"> Compact spacing</label>
      <fieldset id="tone"><legend>Tone</legend>
        <label id="tone-quiet"><input type="radio" name="tone"
          value="quiet" checked> Quiet</label>
        <label id="tone-bold"><input type="radio" name="tone"
          value="bold"> Bold</label>
      </fieldset>
      <label id="accent">Accent <input type="color" name="accent" value="#4f766f"></label>
      <label id="title">Title <input name="title" value="Field note"
        placeholder="Card title"></label>
    <button type="reset">Reset</button><button>Use these settings</button></form>
    <article id="playground-card"><strong>Card preview</strong><p>Open until dusk.</p></article>
    <lf-playground-output id="card-instruction">Use a
      <output for="radius"></output>px radius,
      compact spacing set to <output for="compact"></output>,
      a <output for="tone"></output> tone,
      <output for="accent"></output> accents, and the title
      <output for="title"></output>.
    </lf-playground-output>
  </lf-playground>
</lf-group>
""",
)
