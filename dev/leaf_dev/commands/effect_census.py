"""Count the old imperative architecture left in the browser runtime and the widget
modules, which the move onto Effect UI retires (`notes/effect-ui-transition.md`).

The census lists, for each class of old owner or bridge, each top-level declaration of a
TypeScript module that holds sites of it, with how many: a module of `browser/runtime/`,
or a widget module, Leaf's own (under `browser/widgets/`) or a bundled package's (under
`packages/*/widgets/`). An entry's identity is its class, module and declaration, so it
survives moving lines and editing inside the declaration, and a site in another
declaration is another entry; the count makes a site added beside others in one large
factory show too.

The classes the check enforces are calls whose API the scanner identifies, under any
import alias: the old architecture's own functions and methods, the document runtime's
atom registry, and Leaf's event names:

- `chrome-root`: `mountChrome`, a root an imperative owner mounts for its surface.
- `atom-pump`: `subscribe` on the document runtime's atom registry (or a name the module
  binds to it, to `AtomRegistry.make()` or to the `AtomRegistry` service) or on a
  selection of the application's state, outside the call that makes an Effect UI
  component, Mount, Command, Subscription or Layer: code following state to drive a
  view or the DOM. A subscription a Mount runs belongs inside the Mount's call.
- `atom-read`: `readAtom` or the registry's `get` outside those owners: code reading
  state to decide what to draw.
- `draw-wait`: a wait on Effect UI's flush, a chrome root's commit or the document pass
  (`afterDraw`, `.committed()`, `when*Presented`) or a hold around a draw (`holdFocus`,
  `keepAcross`, `holdRendering`).
- `hand-runtime`: an Effect run by hand (`Effect.run*`, `Scope.makeUnsafe`,
  `ManagedRuntime`, `documentRuntime`'s `fork` and `makeHandle`) rather than launched
  from a Layer.
- `stage`: a registration with or claim on the document pass (`documentStage`,
  `documentPass.stage`, `presentDocument`, `attach*Presentation`).
- `bus`: an `Event` or `CustomEvent` under an `lf-` name only Leaf's runtime and its
  tests hear.

The classes a reviewer judges, whose growth the check reports without refusing it:

- `setter`: an exported function that wires a service, a function or an object of them,
  into a module-level `let`.
- `listener-set`: a collection of callbacks a module adds to, deletes from and calls the
  members of.
- `named`: an owner the roadmap names that no pattern finds (`NAMED`), while its module
  still declares it.

The bundled-widgets item retires what a widget does by hand that an ordinary Effect UI
component carries in its view, Model and Mount args. Its classes are reviewed and read
only in widget modules. Which binding a name stands for comes from ESLint's scope
analysis over the parser the repository lints its TypeScript with:

- `dom-write`: a call or assignment that writes the DOM by the platform's name
  (`setAttribute`, `append`, `classList.add`, `textContent =`, …), or Leaf's `keeps`,
  `setChildLists` or `setRenderedChildren`.
- `dom-read`: a read of the drawn tree by name (`querySelector`, `closest`,
  `getAttribute`, `matches`, `contains`, `activeElement`, `parentElement`, …);
  measuring a box is none.
- `impure-component`: in a component's `init`, `update` or `view` as it runs, a write
  to the module's top-level state, a call of a module function that writes it or
  reaches for the browser's globals, or a reach for those globals (`document`,
  `window`, `location`, `matchMedia`, …) itself.
- `module-state`: a top-level `let`, or a top-level `const` other than a function that
  the module changes.
- `stateful-mount`: a `let`, record, array or collection a Mount declares that a
  function inside it changes, so the Mount holds state from one call of that function
  to the next, or an instance it makes of a module class that changes its own fields.
- `element-channel`: a value or function a widget hands Leaf on an element, through
  `declare`, a view's `.prop("lf…")` or an `lf…` property it assigns.

`dom-write` and `dom-read` are syntax: a call on a receiver named with a capital, such
as Effect's `Array.append`, is no site, and a field of a name bound to an object
literal is no element's. They point a reviewer at candidates, so a zero there doesn't
show that ownership moved.

`effect_census.mjs` reads the sites out of each module; `KEPT` drops the boundaries the
roadmap keeps outside Effect UI. `notes/effect-ui-census.tsv` holds the
census of main. The old architecture can't grow: the pre-commit hook runs `--check`,
which refuses a change that leaves an enforced class with more sites than its baseline,
reports the reviewed classes that grew, and asks a change that retires or moves entries
to rewrite the file with `--write`, so its diff shows what it retired. The baseline is
the scanned modules at `EFFECT_CENSUS_BASE` (a pull request's base in CI, else `HEAD`),
read by this tree's scanner, so a change to the scanner reads both sides alike. Without
an option, the command prints the census.
"""

import json
import os
import subprocess
import tempfile
from collections import Counter
from pathlib import Path

import click

from leaf_dev import ROOT

INVENTORY = "notes/effect-ui-census.tsv"
HEADER = ("class", "file", "declaration", "sites")
RUNTIME = "browser/runtime"

# The boundaries `notes/effect-ui-transition.md` keeps outside Effect UI ("Kept outside
# Effect UI") that the census would otherwise count, each with its reason: a module, or
# a module and declaration where the boundary is one function of a module that holds
# more.
KEPT = frozenset(
    {
        # The failed-load path and the earliest input, which run before ES modules load.
        "browser/runtime/prepaint.ts",
        "browser/runtime/bootstrap.ts",
        "browser/runtime/base/document-inputs.ts",
    }
)

# Owners the roadmap names that no pattern class finds, by module under the runtime and
# the names it declares them by; `outer.inner` is an `inner` declared inside the
# top-level `outer`. Each group is the roadmap item that retires them.
NAMED = (
    # Composition root, services and configuration.
    ("host/mounted.ts", "mounted"),
    ("base/effect-runtime.ts", "createDocumentRuntime.setDefectReporter"),
    ("readings/effect-root.ts", "documentContexts"),
    (
        "state/context.ts",
        "offlineInteractive annotationMode DELIVERY PAGE_ROOT SHARE_ROOT",
    ),
    ("state/registry.ts", "adoptRegistry"),
    ("readings/anchor-resolution.ts", "anchoringReady"),
    ("state/presence.ts", "clockSkew calibrated pinned atClock"),
    (
        "transport/layer-client.ts",
        "leafReloading layerReloading sessionMode agentStopped layerKnown",
    ),
    ("host/sample-child.ts", "commands"),
    ("base/reading-continuity.ts", "generation"),
    ("dom/page-modes.ts", "active"),
    ("base/page-controls.ts", "rows revision"),
    ("panel/page-keys/touch-controls.ts", "presses stance"),
    ("state/tab-store.ts", "keptAtoms"),
    ("state/widget-reading.ts", "selections"),
    # Code dressing after head scripts.
    ("readings/code-dressing.ts", "dressCode"),
    # Registrations from Mounts.
    ("dom/arrivals.ts", "watchOwner frameFor whileConnected"),
    ("records/native-content.ts", "watchNativeContent"),
    ("readings/reading-regions.ts", "regions byHost byBody readMarks"),
    # Scroll reach and DOM-anchored services.
    ("dom/focus.ts", "claimReachStop"),
    ("host/widget-seat.ts", "makeSeatLayer.bound"),
    # Where a thread is drawn.
    ("records/thread/surfaces.ts", "claimedIds claimedThreadsAtom"),
    ("threads.ts", "primaryHosts"),
    ("panel/panel-state.ts", "panelNominationKey panelNominationStamp"),
    (
        "panel/panel-thread-controller.ts",
        "createPanelThreadController.nominateAsked "
        "createPanelThreadController.nominateThread",
    ),
    ("panel/panel-view.ts", "PresentView"),
    # Editing and composition session.
    (
        "annotations/composing/input.ts",
        "INPUT_DRAFT INPUT_MEDIA draftOf writesInWith holdsDraftWith takesNoWords "
        "coveredBox standsAtItsBox inputWired thumbnailVersion wireInput.boxMoved "
        "wireInput.paintSeatedSend",
    ),
    (
        "annotations/composing/selection.ts",
        "fabBar fabInput fabRest fabOptions composer composerQuote boxOpen "
        "pendingAnchor pendingAbout pendingDrawing createSelectionComposer.composerEpoch",
    ),
    (
        "annotations/composing/surface.ts",
        "createResponseSurface.seatFab createResponseSurface.restoreFab "
        "createResponseSurface.moveFab createResponseSurface.fabPositionWaiters",
    ),
    ("dom/widget-elements.ts", "responseAction"),
    ("records/thread/replies.ts", "replyStateAtom rowSurfaces sendSurfaces"),
    ("records/drafts.ts", "draftListeners listenToDraft tellDraft draftCache writing"),
    (
        "records/draft-editors.ts",
        "editorsByContext editorsByField prefixHosts watchDraft",
    ),
    ("records/thread/message-edit.ts", "openIds liveEditors lastInputs entering"),
    # Held news's release and focus handoff.
    ("records/thread/held-news.ts", "HeldNews.#released HeldNews.#waiting"),
    ("readings/seat.ts", "SeatFlush"),
    (
        "dom/focus.ts",
        "standing restoring placements focusInSuppressed focusEventsSuppressed",
    ),
    # Layer stack.
    ("dom/layer-stack.ts", "layersMoved"),
    ("dom/focus-layers.ts", "onLetGo onLanding"),
    # Page readings without a second engine.
    ("state/kept.ts", "version kept keptEach"),
    ("readings/passages.ts", "documents pieceVersions frame parts stretches flat"),
    ("base/state-atom.ts", "invalidation"),
    ("state/semantic-state.ts", "documentChangesAtom"),
    (
        "application.ts",
        "createApplication.pageReadings createApplication.regionReadings "
        "createApplication.regionIdReadings",
    ),
    # Keyboard scopes.
    (
        "dom/keyboard/scopes.ts",
        "unpainted reflections reflectElementShortcuts elementScopes projectedScopes "
        "localContexts keysDirty availabilityDirty dirtySources movedSources",
    ),
    ("dom/keyboard/register.ts", "scopes commands resolved"),
    ("dom/keyboard/control-keys.ts", "painting"),
    ("features/contributions.ts", "contributions listeners owed drawn publishing"),
    ("effect-widget.ts", "margined"),
    # Thread cards and package thread readers.
    ("records/thread/surfaces.ts", "registerThreadSeat registrations"),
    ("records/thread/inline.ts", "seats activeSeats activeBatch ResolvedThreads"),
    ("dom/dom-children.ts", "setChildren"),
    (
        "annotations/annotation-overlay/thread-preview.ts",
        "createThreadPreview.threadInputAtom AttachThreadMount",
    ),
    ("panel/queue-view.ts", "HoldCardSeat"),
    ("records/thread/held-news.ts", "newsNotice"),
    # Margin rail and annotation inventory.
    (
        "annotations/annotation-overlay/margin-projection.ts",
        "createMarginProjection.hosts createMarginProjection.drawnFrom "
        "createMarginProjection.walkPlace createMarginProjection.renderNow "
        "createMarginProjection.marginDrawn",
    ),
    (
        "annotations/annotation-overlay/margin-cluster-view.ts",
        "createMarginClusterViews.contributionNotices createMarginClusterViews.spills",
    ),
    (
        "annotations/annotation-overlay/margin-layout.ts",
        "registerMarginRow pending seatings pageMoved layer faces",
    ),
    (
        "annotations/annotation-overlay/margin-roving.ts",
        "createMarginRoving.drawnMargin",
    ),
    (
        "features/annotation-inventory.ts",
        "createAnnotationInventory.entries createAnnotationInventory.watchers "
        "createAnnotationInventory.watch createAnnotationInventory.targets "
        "createAnnotationInventory.itemSources createAnnotationInventory.points "
        "createAnnotationInventory.parts createAnnotationInventory.passages",
    ),
    # Anchor marks and controls.
    (
        "annotations/anchor-paint.ts",
        "createAnchorPaint.paintOutlines createAnchorPaint.paintHand MARKED_ATTR "
        "PENDING_ATTR ACTION_TARGET_ATTR HOVER_ATTR HERE_ATTR",
    ),
    (
        "annotations/anchor-controls.ts",
        "createAnchorControls.visualActionGroups createAnchorControls.seated "
        "createAnchorControls.invalidationQueued "
        "createAnchorControls.pendingVisualActions",
    ),
    ("annotations/anchor-note-view.ts", "createAnchorNoteProjection.claims"),
    # Contribution controls.
    (
        "features/contribution-controls.ts",
        "materializeContributionControls contributionControls presented records "
        "controlContributions faces placements commandScopes claimArrivals "
        "controlArrivals",
    ),
    # Remaining chrome shells.
    ("records/media.ts", "loading showing preparing requested"),
    ("transport/traffic.ts", "watchPendingTraffic"),
    ("annotations/design.ts", "inspectEl legendRoot createDesignMode.paintLegend"),
    ("annotations/composing/aim.ts", "createAim.paintInspect"),
    ("transport/copy-control.ts", "copyControl"),
    ("annotations/annotation-overlay/floating.ts", "floatingPlacement"),
    (
        "readings/key-badges/hints.ts",
        "chipMarks createHintSession.typed createHintSession.walkAt "
        "createHintSession.unread createHintSession.mapped createHintSession.miss "
        "createHintSession.offeredAtom",
    ),
    ("panel/page-keys/go-to-sequence.ts", "goToJumps"),
    ("dom/keyboard/key-sequence.ts", "paintKeySequence"),
    (
        "panel/floating-panel.ts",
        "createFloatingPanel.heardPanel createFloatingPanel.panelProps "
        "createFloatingPanel.afterCommit createFloatingPanel.listRows "
        "createFloatingPanel.rowKey createFloatingPanel.placeOf createFloatingPanel.places "
        "createFloatingPanel.openView.setThreadHead.openingId "
        "createFloatingPanel.stageProps.landingGen",
    ),
    ("panel/panel-state.ts", "createPanelStore"),
    ("panel/box-motion-controller.ts", "createBoxMotionController"),
    ("panel/threads-controller.ts", "createThreadsController.settleKeyAtom"),
    ("panel/page-status.ts", "toneProbe"),
    ("annotations/annotation-layer.ts", "hidden"),
    ("transport/notifications.ts", "liveEl"),
    # History, views and the thread address.
    (
        "records/history.ts",
        "writing pushEntry replaceEntry reloadAt leaving restoring",
    ),
    ("records/thread/address.ts", "createThreadAddress.followOpenThread.last"),
    ("records/views.ts", "viewStates viewMembers activeViewAtom"),
    ("base/view-reveals.ts", "activeViewExit claimViewExit finishViewExit"),
    ("effect-widget.ts", "viewsOf"),
    # Document scheduler.
    ("state/semantic-state.ts", "documentPassAtom registeredStages"),
    ("state/semantic-application.ts", "createSemanticApplication.publishFold"),
    (
        "application.ts",
        "createApplication.invalidateDom createApplication.queuedInvalidation "
        "createApplication.liveRepaintPainters createApplication.offlineRepaintPainters",
    ),
    ("dom/repaint.ts", "repaint"),
    ("panel/page-keys/status-context.ts", "paintStatusContext"),
    ("panel/page-keys/touch-controls.ts", "paintTouchControls"),
    (
        "readings/presentation.ts",
        "presented arriving deferredArrival afterArrival whenArrived startNearWork "
        "firstAnswer",
    ),
    ("host/widget-seat.ts", "liveSeats unseatedTasks earlyPendingTasks"),
    ("lib/failure.ts", "stages shown"),
    ("base/rendering.ts", "afterScript"),
    # Widget-to-Leaf channels, the frame pass and the runtime's DOM builders.
    ("lib/frame-pass.ts", "queued running afterPaint"),
    ("effect-widget.ts", "declare HoldReading.rememberedBy"),
    ("readings/passages.ts", "elementById"),
    ("lib/failure.ts", "failSoft placers placesFailure"),
    ("host/widget-seat.ts", "SeatHostMount.publishOutputs SeatHostMount.handleDrawn"),
    ("readings/widget-primitives.ts", "DispatchWidgetEvent"),
    ("dom/dom-children.ts", "setChildLists setRenderedChildren"),
    ("records/projection/data.ts", "projectMarked constructed"),
    ("lib/controls.ts", "offer offerAction"),
    ("lib/elements.ts", "el"),
    ("lib/roving.ts", "rove"),
    ("lib/icon-paths.ts", "iconElement"),
)


ENFORCED = frozenset(
    {
        "chrome-root",
        "atom-pump",
        "atom-read",
        "draw-wait",
        "hand-runtime",
        "stage",
        "bus",
    }
)

Entry = tuple[str, str, str]


def census(root: Path) -> Counter[Entry]:
    """The sites of each class in each declaration of `root`'s scanned modules."""
    result = subprocess.run(
        ["node", str(Path(__file__).with_suffix(".mjs")), str(root)],
        input=json.dumps(
            [
                (f"{RUNTIME}/{module}", name)
                for module, names in NAMED
                for name in names.split()
            ]
        ),
        capture_output=True,
        text=True,
        check=False,
    )
    if result.returncode:
        raise click.ClickException(result.stderr.strip() or "effect_census.mjs failed")
    return Counter(
        (site["kind"], site["file"], site["declaration"])
        for site in json.loads(result.stdout)
        if site["file"] not in KEPT
        and f"{site['file']}\t{site['declaration']}" not in KEPT
    )


def render(entries: Counter[Entry]) -> str:
    rows = [HEADER, *((*entry, str(n)) for entry, n in sorted(entries.items()))]
    return "".join("\t".join(row) + "\n" for row in rows)


def census_at(revision: str) -> Counter[Entry]:
    """The census of the scanned modules at `revision`, read by this tree's scanner,
    which picks them from the revision's TypeScript."""
    archive = subprocess.run(
        ["git", "-C", str(ROOT), "archive", revision, "--", "*.ts"],
        capture_output=True,
    )
    if archive.returncode:
        raise click.ClickException(
            f"No modules at EFFECT_CENSUS_BASE {revision}: {archive.stderr.decode()}"
        )
    with tempfile.TemporaryDirectory() as tree:
        subprocess.run(["tar", "-x", "-C", tree], input=archive.stdout, check=True)
        return census(Path(tree))


def growth(baseline: Counter[Entry], current: Counter[Entry]) -> dict[str, str]:
    """Each class that holds more sites than in `baseline`, with how many more and the
    entries that grew. Sites that moved, between declarations or modules, add nothing
    while their class holds no more than before."""
    classes: Counter[str] = Counter()
    for (kind, *_), n in current.items():
        classes[kind] += n
    for (kind, *_), n in baseline.items():
        classes[kind] -= n
    return {
        kind: f"  {kind}: {n} more site{'s' if n > 1 else ''}\n"
        + "".join(
            f"    {file}\t{declaration}\t+{current[kind, file, declaration] - baseline[kind, file, declaration]}\n"
            for (entry_kind, file, declaration) in sorted(current)
            if entry_kind == kind
            and current[kind, file, declaration] > baseline[kind, file, declaration]
        )
        for kind, n in sorted(classes.items())
        if n > 0
    }


@click.command()
@click.option(
    "--check",
    is_flag=True,
    help=f"Refuse a change whose census grew or differs from {INVENTORY}.",
)
@click.option(
    "--write",
    is_flag=True,
    help=f"Rewrite {INVENTORY} once a change retires or moves entries.",
)
def effect_census(check: bool, write: bool) -> None:
    """Print the census of the old architecture in the browser runtime and widget
    modules, or check or rewrite the committed one."""
    current = census(ROOT)
    if not (check or write):
        click.echo(render(current), nl=False)
        return
    inventory = ROOT / INVENTORY
    grown = growth(census_at(os.environ.get("EFFECT_CENSUS_BASE") or "HEAD"), current)
    enforced = "".join(lines for kind, lines in grown.items() if kind in ENFORCED)
    reviewed = "".join(lines for kind, lines in grown.items() if kind not in ENFORCED)
    if reviewed:
        click.echo(
            "Check by review: this change grows the old architecture's reviewed "
            "classes, which the check doesn't refuse:\n" + reviewed,
            err=True,
        )
    if enforced:
        raise click.ClickException(
            "The old architecture can't grow, and this change grows "
            "it:\n\n" + enforced + "\nFix an unported surface in its existing "
            "owner without a new bridge; if the fix needs one, move that interaction "
            'into its parent component (notes/effect-ui-transition.md, "How the work '
            'proceeds"). If a match is false, correct the rule that made it in '
            "dev/leaf_dev/commands/effect_census.mjs."
        )
    if write:
        inventory.write_text(render(current))
    elif not inventory.exists() or inventory.read_text() != render(current):
        raise click.ClickException(
            f"The census no longer matches {INVENTORY}, as when a change retires "
            "entries or moves them. Run `uv run leaf-dev effect-census --write` so this "
            "change's diff shows what it retired."
        )
