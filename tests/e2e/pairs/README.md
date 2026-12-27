# Every arrival against everything a person can be in the middle of

`places/` puts someone in a box, a menu or a gesture; `arrivals/` is what comes while
they are there. A pair passes once it has been played. `table.ts` says what it lost. The
boxes in `places/opened.ts`, whose caret an opening gave them, are played only while empty.

## Play it on a commit

From a clean checkout, with this folder's branch fetched as `PAIRS`:

    git checkout COMMIT && git checkout PAIRS -- tests/e2e/pairs .config/playwright.config.ts
    pnpm install --frozen-lockfile && uv run --frozen leaf-dev setup
    rm -rf .tmp/pairs
    for p in pairs pairs-firefox pairs-webkit; do pnpm exec playwright test --config \
      .config/playwright.config.ts --project=$p --trace off --fully-parallel --workers=4; done
    node tests/e2e/pairs/table.ts

On four CPUs, Chromium's 6,500 pairs take about four hours, and each of the others about
as long. `PAIRS_ROW` and `PAIRS_COLUMN` are patterns that play some, and a later play of a
pair replaces the earlier. `PAIRS_SHOTS` names a folder for pictures.

## Read the table

Its foot explains the marks, and the lists under it sort the faults by cause. Start at `not
traced`: a new cause, or a mended one back. A pair the runner calls failed wasn't played.
