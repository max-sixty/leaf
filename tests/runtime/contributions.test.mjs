/* A margin contribution's registration (features/contributions.js): the focus it owns
   across its controls, where two focuses asked in one script land as a surface lands
   them, what its entries may state, and a chosen offer's reading. */
import assert from "node:assert/strict";
import test from "node:test";
import { Effect, Fiber, Stream } from "/vendor/effect-ui.js";
import { usePageInputs } from "./page-inputs.mjs";

usePageInputs();

// Stands `control` for `offered`'s entry `key` on `surface` as a view's Mount does,
// until the returned function lets it go.
async function stand(surface, control, offered, key) {
  const { standContributionControl } =
    await import("/runtime/features/contribution-controls.js");
  const standing = Effect.runFork(
    standContributionControl(
      surface,
      control,
      Stream.concat(Stream.make(null), Stream.never),
      () => ({ offered, key }),
    ),
  );
  await new Promise((resolve) => setTimeout(resolve));
  return () => Effect.runPromise(Fiber.interrupt(standing));
}

test("a contribution owns current focus across its controls' shadow roots", async () => {
  const { registerContribution, contributionEntries } =
    await import("/runtime/features/contributions.js");
  const owner = document.createElement("section");
  const control = document.createElement("div");
  const outside = document.createElement("button");
  const inner = document.createElement("button");
  control.attachShadow({ mode: "open" }).append(inner);
  owner.append(control, outside);
  document.body.append(owner);
  const registration = registerContribution({
    key: "shadow-current-location",
    target: owner,
    read: () => ({
      entries: [
        {
          key: "inspect",
          label: "Inspect",
          symbol: "check",
          activation: "inspect",
        },
      ],
    }),
    activate: () => {},
  });
  const offered = [...contributionEntries()].find((item) => item.target() === owner);
  const letGo = await stand("map", control, offered, "inspect");
  try {
    inner.focus();
    assert.equal(registration.hasCurrentLocation(), true);
    outside.focus();
    assert.equal(registration.hasCurrentLocation(), false);
  } finally {
    await letGo();
    registration.unregister();
    owner.remove();
  }
});

test("two focuses asked in one script land where the later one asks", async () => {
  const { registerContribution, contributionEntries } =
    await import("/runtime/features/contributions.js");
  const { landAsked } = await import("/runtime/features/contribution-controls.js");
  const owner = document.createElement("section");
  const first = document.createElement("button");
  const second = document.createElement("button");
  owner.append(first, second);
  document.body.append(owner);
  const registration = registerContribution({
    key: "batched-focus",
    target: owner,
    read: () => ({
      entries: ["first", "second"].map((key) => ({
        key,
        label: key,
        symbol: "check",
        activation: key,
      })),
    }),
    activate() {},
  });
  const offered = [...contributionEntries()].find((item) => item.target() === owner);
  const letGoFirst = await stand("margin", first, offered, "first");
  const letGoSecond = await stand("margin", second, offered, "second");
  try {
    registration.update({ focus: "first" });
    registration.update({ focus: "second" });
    // The margin's Command, as its draw of the controls commits.
    landAsked("margin");
    assert.equal(document.activeElement, second);
  } finally {
    await letGoFirst();
    await letGoSecond();
    registration.unregister();
    owner.remove();
  }
});

test("each contribution publication validates its current activation capability", async () => {
  const { registerContribution, contributionEntries } =
    await import("/runtime/features/contributions.js");
  const target = document.createElement("section");
  document.body.append(target);
  let action = false;
  const registration = registerContribution({
    key: "changing-action-probe",
    target,
    read: () => ({
      entries: [
        {
          key: "changing",
          label: "Changing",
          symbol: "check",
          behavior: action ? "action" : "status",
        },
      ],
    }),
  });
  action = true;
  assert.throws(
    () => registration.update(),
    /contribution action needs an activate function/,
  );
  const offered = [...contributionEntries()].find(
    (item) => item.registration === registration,
  );
  assert.equal(offered.reading.entries[0].behavior, "status");
  registration.unregister();
  target.remove();
});

test("a margin entry refuses what its grammar and its owner cannot state", async () => {
  const { registerContribution } = await import("/runtime/features/contributions.js");
  const { contributionEntry } =
    await import("../../browser/runtime/base/contribution-model.js");
  const entry = { key: "cancel", symbol: "cross", label: "Cancel" };
  // Every axis has a default, so an axis named wrongly, the way a rename of this
  // vocabulary reaches a call site, would otherwise state nothing and say nothing.
  assert.throws(
    () => contributionEntry({ ...entry, role: "escape" }),
    /^TypeError: Unknown contribution entry option: role; its options are key, /,
  );
  // One owner plus one entry key identifies one activation source.
  const target = document.createElement("section");
  document.body.append(target);
  assert.throws(
    () =>
      registerContribution({
        key: "ambiguous",
        target,
        read: () => ({
          entries: ["First", "Second"].map((label) =>
            contributionEntry({ key: "same", symbol: "dot", label }),
          ),
        }),
        activate: () => {},
      }),
    /^TypeError: Duplicate contribution entry key "same" in contribution "ambiguous"$/,
  );
  target.remove();
});

test("a chosen contribution offer retains its exact reading across a later update", async () => {
  const { registerContribution, contributionEntries } =
    await import("/runtime/features/contributions.js");
  const owner = document.createElement("section");
  document.body.append(owner);
  let label = "Before the update";
  const registration = registerContribution({
    key: "snapshot-control",
    target: owner,
    read: () => ({ entries: [{ key: "choose", glyph: "✓", label }] }),
    activate() {},
  });
  try {
    const source = [...contributionEntries()].find(
      (source) => source.target() === owner,
    );
    const chosen = source.model;
    label = "After the update";
    registration.update();
    assert.equal(chosen.source(), source);
    assert.equal(chosen.source, source.model.source);
    assert.equal(chosen.reading.entries[0].label, "Before the update");
    assert.equal(source.model.reading.entries[0].label, "After the update");
  } finally {
    registration.unregister();
    owner.remove();
  }
});
