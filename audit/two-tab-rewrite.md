# Two tabs rewriting one message

Found on `main` by another builder, and tried on `main` at bde9119049 and on this branch at
8ec01de6b3 in Chromium. Both lose the words, so nothing is mended here.

Tab one saves a rewrite, and its save is still on its way. Tab two opens the same message,
finds tab one's words in the box, writes over them and saves. Tab one's save is refused, and
its words are in no box, no draft and not in the log. The page says only that the edit wasn't saved.

## The rule

`giveBackRefused` (`records/draft-delivery.ts`) finds the words only while `sending` holds
them, and gives them back over a newer draft only where the send is marked `apart`. A rewrite
isn't, since words written later are taken to have been written over it. So the words go in
one of three ways, by what tab one has heard of the shared draft when the refusal arrives:

| Tab one has heard                                  | Why the words go                                                                                            |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| tab two's words, then that the draft is settled    | the send isn't `apart`                                                                                      |
| tab two's words, not yet that the draft is settled | the same                                                                                                    |
| only that the draft is settled                     | `adopt` (`records/drafts.ts`) drops the send, as it does where another tab sent or discarded the same words |

#12030 chose the first two on purpose: words another device wrote over saved ones replace
them, and "a refused save comes back beside words that never held it, not over ones that
did" (`tests/runtime/drafts.test.mjs`) holds it to that.

## What was tried

- **Marking a send `apart` whenever another tab's words replace its draft** (`adopt`). It is
  no longer than now and gave the words back 9 of 9 times over three engines, but it breaks
  the #12030 test. Where tab two only added to tab one's words, a refusal would show those
  words twice.
- **Giving the words back where the draft now holds nothing** (`giveBackRefused`). It is one
  more condition and keeps every test in `drafts.test.mjs`. It mends the first row alone:
  23 of 24 runs with the refusal held until the draft had settled, and it failed the one run of the second
  row, where the refusal comes close behind tab two's save.

A whole mend has to tell a draft that another tab's save replaced from one the user sent or
discarded there, which a reading without the draft doesn't say.

## The test

It belongs in `tests/e2e/browser/drafts/shared-drafts.spec.ts`, and fails today:

```ts
test("a rewrite refused once another tab's is saved is an unsaved edit again", async ({
  context,
  serve,
}) => {
  const served = await serve(JOURNEY_V1);
  const said = appendComment(served, "Fit the north bracket.", { id: "said" });
  const first = await openPage(await context.newPage(), served.url);
  const second = await openPage(await context.newPage(), served.url);
  const message = async (page: Page) =>
    (await openPanelThread(page, said)).locator(`.lf-msg[data-lf-event="${said}"]`);
  const box = async (page: Page) => {
    const place = await message(page);
    await place.locator(".lf-msg-text").dblclick();
    return place.locator("leaf-text");
  };

  const events = await holdMatching(first, () => true);
  await writeField(await box(first), "Saved in the first tab.");
  await first.keyboard.press("Enter");
  const refused = await events.next();

  await writeField(await box(second), "Saved in the second tab.");
  await second.keyboard.press("Enter");
  await roundTrip(second);
  await heardDraftSettled(first, `rewrite:${said}`);

  await refused.continue();
  await events.release();
  await expectPanelSays(first, "Edit not saved");
  await expect((await message(first)).locator(".lf-msg-text")).toHaveText(
    "Saved in the second tab.",
  );
  await expect(await box(first)).toHaveJSProperty("value", "Saved in the first tab.");
  await consumeBrowserErrors(first, httpErrorConsole(400));
});
```
