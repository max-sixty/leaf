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
  newestShown: 0,
  threadId: null,
  hasFragmentTarget: false,
  ...overrides,
});

test("an arrival reads the load's timing first, then the activation", () => {
  assert.equal(normalizeNavigationKind("reload", undefined), "reload");
  assert.equal(normalizeNavigationKind("traverse", undefined), "traverse");
  assert.equal(normalizeNavigationKind("push", undefined), "navigate");
  assert.equal(normalizeNavigationKind("replace", "back_forward"), "traverse");
  assert.equal(normalizeNavigationKind("push", "reload"), "reload");
  assert.equal(normalizeNavigationKind("traverse", "navigate"), "navigate");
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
  assert.equal(freshAlone.aimsFragment, false);

  const freshBeside = resolveDocumentArrival(
    baseInput({ threadId: "m1", hasFragmentTarget: true }),
  );
  assert.deepEqual(freshBeside.thread, {
    kind: "fresh",
    id: "m1",
    besideFragment: true,
  });
  assert.equal(freshBeside.aimsFragment, true);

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

  const reloadNoRecord = resolveDocumentArrival(
    baseInput({
      navigation: "reload",
      hasEntryRecord: false,
      threadId: "m1",
      hasFragmentTarget: true,
    }),
  );
  assert.deepEqual(reloadNoRecord.thread, { kind: "restored", id: "m1" });

  const reloadWithRecord = resolveDocumentArrival(
    baseInput({
      navigation: "reload",
      hasEntryRecord: true,
      threadId: "m1",
    }),
  );
  assert.deepEqual(reloadWithRecord.thread, { kind: "none" });
});

test("savedView uses live currentRevision for restore and updated notice", () => {
  const arrival = resolveDocumentArrival(
    baseInput({
      hasSavedView: true,
      savedViewRevision: 5,
      newestShown: 5,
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

  // A tab that has shown no revision has none to have been updated from.
  assert.equal(resolveDocumentArrival(baseInput()).showsUpdatedNotice(5), false);

  // Back from an older pinned version: only a revision the tab hasn't shown is news.
  const fromOlder = resolveDocumentArrival(
    baseInput({ hasSavedView: true, savedViewRevision: 3, newestShown: 5 }),
  );
  assert.equal(fromOlder.showsUpdatedNotice(5), false);
  assert.equal(fromOlder.showsUpdatedNotice(6), true);

  const onReload = resolveDocumentArrival(
    baseInput({
      navigation: "reload",
      hasSavedView: true,
      savedViewRevision: 3,
      newestShown: 3,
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
      newestShown: 1,
      threadId: "m2",
      hasFragmentTarget: true,
    }),
  );
  assert.equal(offlineFresh.aimsFragment, true);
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
