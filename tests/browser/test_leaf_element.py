"""The element lifecycle follows host properties without Leaf page services."""

import json

from playwright.sync_api import expect
from smoke.test_plain_page import ROOT, host_page, install

from leaf.serving.revision_delivery import layer_import_map


def test_a_host_updates_and_reconnects_a_portable_element(browser):
    markup = f"""<!doctype html>
<html><head><meta charset="utf-8"><title>Element host</title>
<script type="importmap">{json.dumps(layer_import_map(ROOT))}</script>
</head><body><div id="host"><host-reading id="reading"></host-reading></div>
<script type="module">
try {{
  const {{ readAtom, shadowStage, whileConnected }} = await import("/runtime/portable-api.js");
  const {{ readThreads }} = await import("/runtime/threads.js");
  const {{ keepsText }} = await import("/runtime/lib/keeps.js");
  window.reading = document.querySelector("#reading");
  shadowStage(document.querySelector("#host"), [reading]);
  customElements.define("host-reading", class extends HTMLElement {{
    #value;
    #p;
    #drawn;
    get value() {{ return this.#value; }}
    set value(next) {{
      this.#value = next;
      if (this.isConnected) this.#draw();
    }}
    connectedCallback() {{
      if (!this._init) {{ this._init = true;
        this.setups = (this.setups ?? 0) + 1;
        this.#p = document.createElement("p");
        this.append(this.#p);
        this.connections = [];
        whileConnected(this, () => {{
          this.connections.push("connected");
          return () => this.connections.push("disconnected");
        }});
      }}
      if (this.#value !== this.#drawn) this.#draw();
    }}
    #draw() {{
      keepsText(this.#p, this.#value ?? "");
      this.#drawn = this.#value;
      this.dispatchEvent(new CustomEvent("drawn", {{detail: {{value: this.#value}}}}));
    }}
  }});
  // Reading threads off Leaf returns an empty offline reading without failing.
  window.offlineThreads = readThreads(readAtom, reading);
  window.drawings = [];
  reading.addEventListener("drawn", event => drawings.push({{
    value: event.detail.value, words: reading.querySelector("p").textContent,
  }}));
  reading.value = "First reading";
}} catch (error) {{
  document.querySelector("#failure").textContent = error.stack;
}} finally {{ window.hostReady = true; }}
</script><pre id="failure"></pre></body></html>"""
    with host_page(markup, install()) as url:
        page = browser.new_page()
        page.goto(url)
        page.wait_for_function("window.hostReady")
        assert page.locator("#failure").inner_text() == ""
        expect(page.locator("#reading p")).to_have_text("First reading")
        page.evaluate("reading.value = 'Second reading'")
        expect(page.locator("#reading p")).to_have_text("Second reading")
        page.evaluate("""async () => {
          reading.remove();
          // Let the connection owner observe departure before returning.
          await Promise.resolve();
          reading.value = 'Away reading';
          await Promise.resolve();
        }""")
        assert (
            page.evaluate("reading.querySelector('p').textContent") == "Second reading"
        )
        assert page.evaluate("reading.connections") == ["connected", "disconnected"]
        page.evaluate("document.querySelector('#host').shadowRoot.append(reading)")
        expect(page.locator("#reading p")).to_have_text("Away reading")
        assert page.evaluate("reading.setups") == 1
        assert page.evaluate("offlineThreads.phase") == "offline"
        assert page.evaluate("offlineThreads.commentable") is False
        assert page.evaluate("offlineThreads.composing") is None
        assert page.evaluate("reading.connections") == [
            "connected",
            "disconnected",
            "connected",
        ]
        assert page.evaluate("drawings") == [
            {"value": "First reading", "words": "First reading"},
            {"value": "Second reading", "words": "Second reading"},
            {"value": "Away reading", "words": "Away reading"},
        ]
        assert page.evaluate("!window.lfRootState")
