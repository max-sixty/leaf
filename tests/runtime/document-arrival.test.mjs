import assert from "node:assert/strict";
import test from "node:test";

const {
  isRestoredNavigation,
  normalizeNavigationKind,
  readNavigationKind,
  resolveDocumentArrival,
} = await import("/runtime/records/document-arrival.js");

const baseInput = (overrides = {}) => ({
  offline: false,
  navigation: "navigate",
  hasEntryRecord: false,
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

test("a reload's record places the page, whoever asked for the reload", () => {
  const arrival = resolveDocumentArrival(
    baseInput({ navigation: "reload", hasEntryRecord: true, threadId: "m1" }),
  );
  assert.equal(arrival.aimsFragment, false);
  assert.deepEqual(arrival.thread, { kind: "none" });
  assert.equal(arrival.opensSavedAnchoredCommentBox, false);
  assert.equal(arrival.restoresSavedView(false, 5), false);
  assert.equal(arrival.landsAutofocus(false, 5), false);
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
  assert.equal(freshAlone.opensSavedAnchoredCommentBox, false);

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
  assert.equal(emptyThreadParam.opensSavedAnchoredCommentBox, true);

  const reloadNoRecord = resolveDocumentArrival(
    baseInput({
      navigation: "reload",
      hasEntryRecord: false,
      threadId: "m1",
      hasFragmentTarget: true,
    }),
  );
  assert.deepEqual(reloadNoRecord.thread, { kind: "restored", id: "m1" });
  assert.equal(reloadNoRecord.opensSavedAnchoredCommentBox, false);

  const reloadNoRecordNoThread = resolveDocumentArrival(
    baseInput({ navigation: "reload", hasEntryRecord: false, threadId: null }),
  );
  assert.equal(reloadNoRecordNoThread.opensSavedAnchoredCommentBox, true);

  const reloadWithRecord = resolveDocumentArrival(
    baseInput({
      navigation: "reload",
      hasEntryRecord: true,
      threadId: "m1",
    }),
  );
  assert.deepEqual(reloadWithRecord.thread, { kind: "none" });
  assert.equal(reloadWithRecord.opensSavedAnchoredCommentBox, false);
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
  assert.equal(arrival.restoresSavedView(false, 6, true), false);
  assert.equal(arrival.showsUpdatedNotice(6), true);
  // Navigating to an older pinned version (revision 3 < savedView 5): restores view, no Updated notice.
  assert.equal(arrival.restoresSavedView(false, 3), true);
  assert.equal(arrival.showsUpdatedNotice(3), false);

  // Null/undefined savedViewRevision never coerces to 0 < currentRevision.
  const missingRev = resolveDocumentArrival(
    baseInput({ hasSavedView: true, savedViewRevision: null }),
  );
  assert.equal(missingRev.showsUpdatedNotice(5), false);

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
      hasSavedView: true,
      savedViewRevision: 1,
      threadId: "m2",
      hasFragmentTarget: true,
    }),
  );
  assert.equal(offlineFresh.aimsFragment, true);
  assert.equal(offlineFresh.opensSavedAnchoredCommentBox, false);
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
