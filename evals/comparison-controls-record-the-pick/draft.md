You keep a Leaf page for the user's UI hill-climbing campaign on Leaf itself. It was
initialized with `--package ui --package diagram`. Its "Wave 7 core UX calls" section,
below, holds three choices waiting on the user. On that section the user commented:
"please please present these very visually!!"

Your notes on the three choices:

- `lf-draft` toolbar. While a draft is being edited, its Save, Discard and Copy buttons
  (about 72 px wide) sit in the top-right corner over the end of line 1, covering the
  words "All queued" in the Wave 7 draft. After typing, `RestOnTools` sets
  `pointer-events: none` on the toolbar for 150 ms, so a Save click right after the last
  keystroke is swallowed (2 of 2 Antigravity runs, 1 of 2 Astra runs). Moving the
  toolbar out of line 1 costs about 24 to 28 px of box height, or a bar on the outer
  border, and deletes about 60 lines of dwell code.
- `lf-diff` wrap cutoff. A diff wraps long lines anywhere above 34 rem (544 px) and
  scrolls sideways at 34 rem and narrower. The Wave 7 three-pane review drew its
  centre diff at 574 px, so `def test_upload_preserves_tenant_header_across_retries(client, payload):`
  broke with `def` alone on its row and `"tenant-a"` split across rows, in 8 of 8 runs.
  Raising the cutoff to about 54 rem (864 px) fixes three-pane and column diffs but
  still wraps full-screen panes; scrolling sideways on screen at every width keeps
  every line whole with sticky line numbers, prints wrapped, and removes about 10 lines.
- Signal for an empty Questions list. When the user answers the last item waiting on
  them, the floating panel shows a "Nothing waiting on me" pill for 4 seconds, and in all 3 Wave 7
  scenarios it covered the content under it: option cards, a confirmation banner, the
  REVIEW pane's header. Signalling on the icon itself, with a short check pulse
  inside the icon, removes the pill and about 15 lines.

The page's current source:

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>UI hill-climb · Wave 7</title>
    <meta
      name="description"
      content="Wave 7 multi-turn results and three open core UX choices."
    />
  </head>
  <body>
    <main class="layout-column">
      <hgroup id="intro">
        <p>UI hill-climbing campaign · eval waves paused · 3 choices waiting on you</p>
        <h1>Wave 7 multi-turn results &amp; three core UX calls</h1>
      </hgroup>

      <p class="lf-lede">
        New eval waves stay paused, and every campaign PR is merged. Three core UX
        choices from Wave 7 wait on you below.
      </p>

      <section id="wave7-ux" class="decision-block">
        <h2>Wave 7 core UX calls</h2>
        <p>
          Across the Wave 7 multi-turn scenarios, Leaf lost every blind order to plain
          HTML on <code>draft-review</code> and <code>patch-review</code>. Three of the
          causes are core UX choices.
        </p>
        <lf-group id="q-ux-draft-toolbar" label="Move lf-draft toolbar outside line 1?">
          <h3>
            Move <code>lf-draft</code>’s corner toolbar outside line 1 and drop
            <code>RestOnTools</code>?
          </h3>
          <p>
            Moves Save/Discard/Copy out of line 1, ending line-1 occlusion and swallowed
            Save clicks after typing, and deletes about 60 lines of dwell code (cost:
            24–28 px of box height or an outer-border bar).
          </p>
          <lf-options id="ux-draft-toolbar" across>
            <lf-option
              id="ux-draft-move-outside"
              label="Move lf-draft toolbar outside line 1"
            >
              <strong class="lf-recommended"
                >Move the toolbar outside line 1 and drop
                <code>RestOnTools</code></strong
              >
              <p>
                Ends line-1 occlusion and swallowed Save clicks; deletes about 60 lines.
              </p>
            </lf-option>
            <lf-option
              id="ux-draft-keep-corner"
              label="Keep lf-draft corner toolbar inside line 1"
            >
              <strong>Keep it inside line 1</strong>
              <p>Keeps today’s compact box height and <code>RestOnTools</code>.</p>
            </lf-option>
          </lf-options>
        </lf-group>
        <lf-group id="q-ux-diff-wrap" label="Raise lf-diff sideways-scroll threshold?">
          <h3>
            Raise <code>lf-diff</code>’s sideways-scroll threshold, or scroll screen
            diffs at every width?
          </h3>
          <p>
            Diffs scroll sideways only at 34 rem (544 px) and narrower, so a 574 px
            three-pane diff wraps mid-token. Raising the cutoff to about 54 rem, or
            scrolling on screen at every width, keeps code lines whole with sticky line
            numbers (cost: sideways scrolling in medium panes).
          </p>
          <lf-options id="ux-diff-wrap" across>
            <lf-option id="ux-diff-keep-34rem" label="Keep the 34 rem wrap cutoff">
              <strong>Keep the 34 rem cutoff</strong>
              <p>
                No sideways scrolling above 544 px; relies on authors setting
                <code>overflow="scroll"</code>.
              </p>
            </lf-option>
            <lf-option id="ux-diff-raise-54rem" label="Raise the cutoff to 54 rem">
              <strong>Raise the cutoff to 54 rem (864 px)</strong>
              <p>
                Fixes three-pane and column diffs; full-screen panes still wrap long
                lines.
              </p>
            </lf-option>
            <lf-option
              id="ux-diff-scroll-default"
              label="Scroll screen diffs sideways at every width"
            >
              <strong class="lf-recommended"
                >Scroll screen diffs sideways at every width</strong
              >
              <p>Keeps code whole at every width; print still wraps.</p>
            </lf-option>
          </lf-options>
        </lf-group>
        <lf-group
          id="q-ux-empty-peek"
          label="Signal an empty Questions list on the icon instead of a floating pill?"
        >
          <h3>
            Signal an empty Questions list on the icon instead of a floating pill?
          </h3>
          <p>
            Stops the 4-second “Nothing waiting on me” pill from covering option cards
            and pane headers right after the user answers (about −15 lines).
          </p>
          <lf-options id="ux-empty-peek" across>
            <lf-option
              id="ux-peek-on-leaf"
              label="Signal an empty Questions list on the icon"
            >
              <strong class="lf-recommended"
                >Signal on the icon and drop the pill</strong
              >
              <p>Nothing covers the page after the last answer.</p>
            </lf-option>
            <lf-option
              id="ux-peek-keep-pill"
              label="Keep the floating Nothing waiting on me pill"
            >
              <strong>Keep the floating pill</strong>
              <p>Keeps explicit words when the last item clears.</p>
            </lf-option>
          </lf-options>
        </lf-group>
      </section>
    </main>
  </body>
</html>
```

Revise the page for the user's comment and save it.
