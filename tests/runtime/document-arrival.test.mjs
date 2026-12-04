import assert from "node:assert/strict";
import test from "node:test";

const {
  acceptHandoff,
  isRestoredNavigation,
  normalizeNavigationKind,
  readNavigationKind,
  resolveDocumentArrival,
} = await import("/runtime/records/document-arrival.js");

const baseInput = (overrides = {}) => ({
  offline: false,
  navigation: "navigate",
  hasEntryRecord: false,
  hasHandoff: false,
  handoffPlacesUser: false,
  handoffHandedFocus: false,
  hasSavedView: false,
  savedViewRevision: undefined,
  threadId: null,
  hasFragmentTarget: false,
  ...overrides,
});

test("normalizeNavigationKind and isRestoredNavigation reconcile both browser APIs", () => {
  assert.equal(normalizeNavigationKind("reload", "navigate"), "reload");
  assert.equal(normalizeNavigationKind("traverse", "navigate"), "traverse");
  assert.equal(normalizeNavigationKind("push", "reload"), "navigate");
  assert.equal(normalizeNavigationKind("replace", "back_forward"), "navigate");
  assert.equal(normalizeNavigationKind(undefined, "reload"), "reload");
  assert.equal(normalizeNavigationKind(undefined, "back_forward"), "traverse");
  assert.equal(normalizeNavigationKind(undefined, "navigate"), "navigate");
  assert.equal(normalizeNavigationKind(undefined, "prerender"), "navigate");
  assert.equal(normalizeNavigationKind(undefined, undefined), "navigate");

  assert.equal(isRestoredNavigation("navigate"), false);
  assert.equal(isRestoredNavigation("reload"), true);
  assert.equal(isRestoredNavigation("traverse"), true);
  assert.equal(readNavigationKind(), "navigate");
});

test("acceptHandoff enforces revision bounds and allows pre-runtime handoffs", () => {
  const preRuntime = { carry: [] };
  const older = { revision: 3 };
  const same = { revision: 5 };
  const newer = { revision: 6 };

  assert.equal(acceptHandoff(null, 5), null);
  assert.equal(acceptHandoff(undefined, 5), null);
  assert.equal(acceptHandoff(same, null), null);
  assert.equal(acceptHandoff(preRuntime, 5), preRuntime);
  assert.equal(acceptHandoff(older, 5), older);
  assert.equal(acceptHandoff(same, 5), same);
  assert.equal(acceptHandoff(newer, 5), null);
  assert.equal(acceptHandoff({ revision: 4.5 }, 5), null);
  assert.equal(acceptHandoff({ revision: null }, 5), null);
  assert.equal(acceptHandoff({ revision: "3" }, 5), null);
  assert.equal(acceptHandoff({ revision: Number.NaN }, 5), null);
  assert.equal(acceptHandoff({ revision: Number.POSITIVE_INFINITY }, 5), null);
});

test("Leaf reload handoff on the same entry yields focus when handed", () => {
  const withHandedFocus = resolveDocumentArrival(
    baseInput({
      navigation: "reload",
      hasEntryRecord: true,
      hasHandoff: true,
      handoffPlacesUser: true,
      handoffHandedFocus: true,
      threadId: "m1",
    }),
  );
  assert.equal(withHandedFocus.handoffScope, "placed");
  assert.equal(withHandedFocus.returnsRecordFocus, false);
  assert.equal(withHandedFocus.aimsFragment, false);
  assert.deepEqual(withHandedFocus.thread, { kind: "none" });
  assert.equal(withHandedFocus.opensSavedComposer, false);

  const withoutHandedFocus = resolveDocumentArrival(
    baseInput({
      navigation: "reload",
      hasEntryRecord: true,
      hasHandoff: true,
      handoffPlacesUser: true,
      handoffHandedFocus: false,
    }),
  );
  assert.equal(withoutHandedFocus.returnsRecordFocus, true);

  const noHandoff = resolveDocumentArrival(
    baseInput({
      navigation: "reload",
      hasHandoff: false,
      handoffPlacesUser: true,
      handoffHandedFocus: true,
    }),
  );
  assert.equal(noHandoff.handoffScope, "none");
  assert.equal(noHandoff.returnsRecordFocus, true);
});

test("Back-before-boot handoff onto another entry applies document state only", () => {
  const arrival = resolveDocumentArrival(
    baseInput({
      navigation: "traverse",
      hasEntryRecord: true,
      hasHandoff: true,
      handoffPlacesUser: false,
      handoffHandedFocus: true,
    }),
  );
  assert.equal(arrival.handoffScope, "document");
  assert.equal(arrival.returnsRecordFocus, true);
  assert.equal(arrival.restoresSavedView(false, 5), false);
});

test("thread URL arrival obeys record precedence and fragment coexistence", () => {
  const freshAlone = resolveDocumentArrival(
    baseInput({ threadId: "m1", hasFragmentTarget: false }),
  );
  assert.deepEqual(freshAlone.thread, {
    kind: "fresh",
    id: "m1",
    besideFragment: false,
  });
  assert.equal(freshAlone.opensSavedComposer, false);

  const freshBeside = resolveDocumentArrival(
    baseInput({ threadId: "m1", hasFragmentTarget: true }),
  );
  assert.deepEqual(freshBeside.thread, {
    kind: "fresh",
    id: "m1",
    besideFragment: true,
  });

  // Entry records only apply to online restored navigations, not fresh navigations.
  const freshIgnoresStaleRecord = resolveDocumentArrival(
    baseInput({ navigation: "navigate", hasEntryRecord: true, threadId: "m1" }),
  );
  assert.deepEqual(freshIgnoresStaleRecord.thread, {
    kind: "fresh",
    id: "m1",
    besideFragment: false,
  });

  const emptyThreadParam = resolveDocumentArrival(baseInput({ threadId: "" }));
  assert.deepEqual(emptyThreadParam.thread, { kind: "none" });
  assert.equal(emptyThreadParam.opensSavedComposer, true);

  const reloadNoRecord = resolveDocumentArrival(
    baseInput({
      navigation: "reload",
      hasEntryRecord: false,
      threadId: "m1",
      hasFragmentTarget: true,
    }),
  );
  assert.deepEqual(reloadNoRecord.thread, { kind: "restored", id: "m1" });
  assert.equal(reloadNoRecord.opensSavedComposer, false);

  const reloadNoRecordNoThread = resolveDocumentArrival(
    baseInput({ navigation: "reload", hasEntryRecord: false, threadId: null }),
  );
  assert.equal(reloadNoRecordNoThread.opensSavedComposer, true);

  const reloadWithRecord = resolveDocumentArrival(
    baseInput({
      navigation: "reload",
      hasEntryRecord: true,
      threadId: "m1",
    }),
  );
  assert.deepEqual(reloadWithRecord.thread, { kind: "none" });
  assert.equal(reloadWithRecord.opensSavedComposer, false);
});

test("savedView uses live currentRevision for restore and updated notice", () => {
  const arrival = resolveDocumentArrival(
    baseInput({
      hasSavedView: true,
      savedViewRevision: 5,
    }),
  );
  // Same revision at boot: neither restores nor notifies.
  assert.equal(arrival.restoresSavedView(false, 5), false);
  assert.equal(arrival.showsUpdatedNotice(5), false);
  // Initial state read advances in place to revision 6: both evaluate against live revision.
  assert.equal(arrival.restoresSavedView(false, 6), true);
  assert.equal(arrival.restoresSavedView(true, 6), false);
  assert.equal(arrival.showsUpdatedNotice(6), true);
  // Navigating to an older pinned version (revision 3 < savedView 5): restores view, no Updated notice.
  assert.equal(arrival.restoresSavedView(false, 3), true);
  assert.equal(arrival.showsUpdatedNotice(3), false);

  // Null/undefined savedViewRevision never coerces to 0 < currentRevision.
  const missingRev = resolveDocumentArrival(
    baseInput({ hasSavedView: true, savedViewRevision: null }),
  );
  assert.equal(missingRev.showsUpdatedNotice(5), false);

  const withHandoff = resolveDocumentArrival(
    baseInput({ hasHandoff: true, hasSavedView: true, savedViewRevision: 3 }),
  );
  assert.equal(withHandoff.restoresSavedView(false, 5), false);

  const onReload = resolveDocumentArrival(
    baseInput({
      navigation: "reload",
      hasSavedView: true,
      savedViewRevision: 3,
    }),
  );
  assert.equal(onReload.restoresSavedView(false, 5), false);
  assert.equal(onReload.showsUpdatedNotice(5), true);
});

test("offline export keeps fragment aiming and thread URL arrival, disables online continuity", () => {
  const offlineFresh = resolveDocumentArrival(
    baseInput({
      offline: true,
      navigation: "navigate",
      hasEntryRecord: true,
      hasHandoff: true,
      handoffPlacesUser: true,
      hasSavedView: true,
      savedViewRevision: 1,
      threadId: "m2",
      hasFragmentTarget: true,
    }),
  );
  assert.equal(offlineFresh.handoffScope, "none");
  assert.equal(offlineFresh.aimsFragment, true);
  assert.equal(offlineFresh.opensSavedComposer, false);
  assert.equal(offlineFresh.showsUpdatedNotice(5), false);
  assert.equal(offlineFresh.restoresSavedView(false, 5), false);
  assert.deepEqual(offlineFresh.thread, {
    kind: "fresh",
    id: "m2",
    besideFragment: true,
  });

  const offlineReload = resolveDocumentArrival(
    baseInput({
      offline: true,
      navigation: "reload",
      threadId: "m2",
      hasFragmentTarget: true,
    }),
  );
  assert.equal(offlineReload.aimsFragment, false);
  assert.deepEqual(offlineReload.thread, { kind: "restored", id: "m2" });
  assert.equal(offlineReload.landsAutofocus(false, 5), false);
});

test("landsAutofocus holds only for fresh unaddressed arrivals", () => {
  const freshPlain = resolveDocumentArrival(baseInput());
  assert.equal(freshPlain.landsAutofocus(false, 5), true);
  assert.equal(freshPlain.landsAutofocus(true, 5), false);
  assert.equal(freshPlain.landsAutofocus(false, 5, true), false);

  const freshWithThread = resolveDocumentArrival(baseInput({ threadId: "m1" }));
  assert.equal(freshWithThread.landsAutofocus(false, 5), false);

  const freshSavedView = resolveDocumentArrival(
    baseInput({ hasSavedView: true, savedViewRevision: 4 }),
  );
  assert.equal(freshSavedView.landsAutofocus(false, 5), false);
  assert.equal(freshSavedView.landsAutofocus(false, 4), true);

  const reloadPlain = resolveDocumentArrival(baseInput({ navigation: "reload" }));
  assert.equal(reloadPlain.landsAutofocus(false, 5), false);

  const traversePlain = resolveDocumentArrival(baseInput({ navigation: "traverse" }));
  assert.equal(traversePlain.landsAutofocus(false, 5), false);

  const offlinePlain = resolveDocumentArrival(baseInput({ offline: true }));
  assert.equal(offlinePlain.landsAutofocus(false, 5), true);
  assert.equal(offlinePlain.landsAutofocus(true, 5), false);
});
