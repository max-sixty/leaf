/* A margin contribution's registration (features/contributions.js): the focus it owns
   across its controls, an update's one publication, what its entries may state, and a
   chosen offer's reading. */
import assert from "node:assert/strict";
import test from "node:test";


test("a contribution owns current focus across its controls' shadow roots", async () => {
  const { registerContribution, contributionEntries } =
    await import("../../browser/runtime/features/contributions.js");
  const { trackContributionControl } =
    await import("../../browser/runtime/features/contribution-controls.js");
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
          icon: "check",
          activation: "inspect",
        },
      ],
    }),
    activate: () => {},
  });
  const offered = [...contributionEntries()].find((item) => item.target() === owner);
  trackContributionControl(offered, "map", "inspect", control);
  try {
    inner.focus();
    assert.equal(registration.contains(inner), true);
    assert.equal(registration.hasCurrentLocation(), true);
    outside.focus();
    assert.equal(registration.hasCurrentLocation(), false);
  } finally {
    registration.unregister();
    owner.remove();
  }
});

test("a batched contribution focus uses the completed render without publishing again", async () => {
  const { registerContribution, contributionEntries, watchContributions } =
    await import("../../browser/runtime/features/contributions.js");
  const { trackContributionControl } =
    await import("../../browser/runtime/features/contribution-controls.js");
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
        icon: "check",
        activation: key,
      })),
    }),
    activate() {},
  });
  const offered = [...contributionEntries()].find((item) => item.target() === owner);
  trackContributionControl(offered, "margin", "first", first);
  trackContributionControl(offered, "margin", "second", second);
  let renders = 0;
  const stop = watchContributions(() => renders++);
  try {
    registration.update({ focus: "first" });
    registration.update({ focus: "second" });
    await new Promise((resolve) => setTimeout(resolve));
    assert.equal(document.activeElement, second);
    assert.equal(renders, 1);
  } finally {
    stop();
    registration.unregister();
    owner.remove();
  }
});

test("each contribution publication validates its current activation capability", async () => {
  const { registerContribution } =
    await import("../../browser/runtime/features/contributions.js");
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
          icon: "check",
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
  assert.equal(registration.entry("changing").behavior, "status");
  registration.unregister();
  target.remove();
});

test("a margin entry refuses what its grammar and its owner cannot state", async () => {
  const { registerContribution } =
    await import("../../browser/runtime/features/contributions.js");
  const { contributionEntry } =
    await import("../../browser/runtime/features/contribution-controls.js");
  const entry = { key: "cancel", icon: "cross", label: "Cancel" };
  // Every axis has a default, so an axis named wrongly, the way a rename of this
  // vocabulary reaches a call site, would otherwise state nothing and say nothing.
  assert.throws(
    () => contributionEntry({ ...entry, role: "escape" }),
    /^TypeError: Unknown contribution entry option: role$/,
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
            contributionEntry({ key: "same", icon: "dot", label }),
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
  const { materializeContributionControls, activateContributionControl } =
    await import("/runtime/features/contribution-controls.js");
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
    const before = materializeContributionControls(
      chosen,
      "margin",
      activateContributionControl,
    )(chosen.reading.entries[0]);
    assert.equal(before.title, "Before the update");
    const after = materializeContributionControls(
      source.model,
      "margin",
      activateContributionControl,
    )(source.model.reading.entries[0]);
    assert.equal(after, before);
    assert.equal(after.title, "After the update");
  } finally {
    registration.unregister();
    owner.remove();
  }
});
