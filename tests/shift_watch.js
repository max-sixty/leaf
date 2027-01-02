// @ts-nocheck: in_page/watch_runtime.ts checks what it hands this watch, by name.
//
// Checks that the page holds still under the user's aim (browser/AGENTS.md), using
// protected reading/control landmarks.
//
// Scope. The sensor credits movement the browser's own placement mechanisms produce,
// modeled in general for any markup, never for one shape Leaf ships: scrolling,
// which layout coordinates remove, except where it carries the control a gesture was
// made on (Scrolls a gesture makes); sticky positioning, through its scroller's travel;
// CSS anchor positioning, through its anchor's scroll; and native animation that a
// scroll drives or an input began (Each trusted gesture), through sampled translation
// or reflow from size changes.
// Beside those, it credits only what that rule itself declares:
// a gesture's rendering, the document while it parses, the page before it
// presents or as it returns from a hidden tab, runtime regions declared with
// `data-lf-reflow`, and a runtime box declared with `data-lf-widens` widening. A script that moves a box by writing its geometry has no credit
// of its own, however the page means it, so a surface that should follow something
// stands by a native mechanism that does. A new layout shape therefore needs no rule
// here: where its motion is native, the general rule already credits it, and where it
// is scripted, the sensor reports it.
//
// A runtime region whose contents rearrange inside it declares `data-lf-reflow` on the
// box that owns the space: `text` where its labels may rewrap while its controls stay
// put, `controls` where its own controls may repack inside the stationary box (as walk
// pips in `slot="start"` do when stops join or leave), and `append` where it grows only
// at its end. A nested region keeps every guarantee of the regions around it.
//
// Leaf's floating surfaces (floating.js) keep two credits for what their solver still
// writes, until a native mechanism carries it: the inset an attachment limiter rewrites
// as an anchored surface's target travels (`native_camera`), and a switch between the
// page's plane and the window or region edge that holds it in (`floating_plane`). The
// owner's last-written held-edge point, published as `lfFloatingSelections`, declares
// each under the same subject, anchor and tenure; its solver dimensions, not the
// holder's rendered displacement, supply the credit, and a rewrite is credited only
// within the travel of its source. That travel is read from an independent, unpainted
// native anchor (a camera), whose point no displacement of the holder moves.
//
// Chrome admits painted layout transitions; a retained per-frame ledger supplies
// their meaning. Source rectangles do not choose which landmarks get examined, so
// anonymous sources, decorative pseudos and the five-source cap cannot excuse a
// surviving control or reading line that was carried. Native visibility records
// closed disclosure content correctly; sampled hidden layout is not painted text.
//
// A box may grow or shrink at one edge while text and controls remain stationary.
// Reading text is measured with Range fragments, including text inside a stationary
// parent. A control's complete text identifies its label: a retained fragment inside
// a replaced label is new content, even when a renderer reuses its text node.
// The control's own box remains protected through that replacement.
// Controls and declared regions keep their actual boxes. Runtime-declared
// bounded reflow retains its historical ownership, stationary-boundary and clipping
// proof. An append region may carry following content inside its stationary
// scrollport or floating container, or in the page's own flow where the user is on the
// thread it grows, by its measured suffix growth: new children,
// the existing ones retaining their boxes, or, where none joins, its last child
// growing at its foot where that
// child declares itself the growing tail (`data-lf-append-tail`), as a thread's
// working message does, or that tail giving way to the children joining in its
// place, as the working message does to the answer. A
// scrollport that grows at its foot by no more than that growth, as a floating card
// sized to its thread does, is stationary for this: it keeps its other edges. One that declares it stands on its
// foot (`data-lf-rises`), as the floating panel's thread view stands on its row and
// a margin card on the edge it holds, may instead rise at its head, and grow at its
// foot as well, by no more than that growth together, carrying all it holds, and its
// own head, up by its rise: the one case where news may carry controls
// (`appendGrowth`).
// Layout coordinates remove scrolling; sticky descendants retain their
// mechanical scroller's ownership. Portals with one unique anchor, in their tree or
// inside the `anchor-scope` that limits its name, or a popover's implicit anchor, the
// `source` it was shown with, and a direct native anchor inset (the anchor's edge,
// alone or added to an offset that reads no anchor), inline or in their
// tree's own rules, or a `position-area` placing them against that anchor, retain that
// scroller and their anchor's own animation too; an anchor's edge nested in a
// larger expression, ambiguous names and rules that disagree receive no inferred
// ownership.
//
// Scrolls a gesture makes. Layout coordinates remove scrolling, so a scroll inside a
// gesture's rendering would credit itself, though it carries the control the user
// just pressed out from under their aim (browser/AGENTS.md, "The page holds still under the user's aim"). So the
// gesture's aim, the control a press lands on or the one holding focus for a key,
// keeps its place on screen through that rendering, read fresh in viewport pixels
// beside the scroll offsets of the boxes that carry it. A scroll may hold it still,
// or take back part of what the gesture's own layout moved it, or bring it whole into
// the view of a box that showed only part of it (its scrollport less its
// scroll-padding, which the aim's scroll-margin must clear, on each side the box can
// still scroll toward; a side it has reached bounds nothing) by no more than the part
// it hid, as the browser's own focus does, and carry it no further. A gesture that takes the user somewhere may:
// a command declares it (`travels` on its register row, which `lf-command-invoked`
// carries once the gesture's run has ended), and so does the history entry a gesture adds, as a
// root view switcher's switch adds one; a link does by the platform's meaning, its script's
// travel included, and a key the page leaves to the browser by the browser's. Back
// and Forward are the user's gestures, made in the browser's chrome, and open a
// rendering as an input does. Caret navigation is also the editor's own where it
// implements those platform keys itself, preventing their defaults (CodeMirror
// does). The runtime owns both the caret keys and which controls take text. A scroll
// is the gesture's on each box its own work called a scrolling API on, and for a
// reveal or focus that doesn't prevent its scroll on every box holding the target,
// as input_work_watch.js names the input of the call; a call work no input owns
// makes during the rendering, as a test's script does, leaves the rendering
// unjudged. So a scroll begun where the input's source is lost, after a native
// `await` or in an observer's delivery, goes unjudged, as does one the browser makes
// alone, such as a clamp. The driver's own scroll before its next press counts only
// on a box the gesture's own work scrolled too.
//
// Each trusted gesture owns its counted rendering until declared completion, and the
// first frame that reads the loop settled (`lfInputRenderingOpen`). Playwright's
// clicks, keys, viewport resizes, and Back and Forward are trusted gestures; a
// script's `click()`, a value set by script and server news are not. A widget
// preparation it began (`observePreparations`) works on in a promise the loop
// cannot see; the gesture owns that preparation's landing, as a rendering from the
// task that settles it until the loop settles again, and nothing while it waits. It
// began one when its declaration carries that input's exact callback source, and when
// the runtime declares one in any IntersectionObserver delivery while the input's
// rendering is open and no news has landed: the delivery reports that rendering. The
// case it serves is a tab, a link or a jump bringing a live sample's frame near the
// window, where the sample's page starts (readings/presentation.js, `whenNear`) and its landing
// is the frame fitting that page. Like any landing, it owns every move from the task
// that settles it until the loop settles again, so a page script's move in the task
// after the fit is the input's too; one after the landing settles is reported.
// An IntersectionObserver delivery reports the frame its entries were computed in,
// and on a loaded machine it can arrive after the input that owned that frame has
// closed its rendering. Such a delivery opens a landing for that input, as a
// preparation's does, so a seat the user's scroll brought into view may move what
// it holds; a late delivery reporting a frame no input owned stays passive.
// Native effects it began retain their sampled displacement within their subtree.
// A native size animation also credits a later box when its size change travels
// through the layout path to that box and matches its movement, and a node inside its
// own box, such as the label a growing button centers, by an amount between the moves
// of that box's two edges (`innerReflow`). A mark pinned to a frame that the box sizes
// is credited with the move of the edge it keeps its distance from (`frameOf`). Its
// continued lifetime never owns unrelated page movement. A script re-times motion by cancelling
// an effect and beginning another in its place in the same task. The new effect
// continues that motion where it has the cancelled effect's target and moving
// properties, ends at the same values in its last keyframe, and starts within a pixel
// of each translation the cancelled effect drew when cancelled. It keeps the cancelled
// effect's beginning and owners, though news may have sealed their credit since. Its
// sampled translation runs on from the cancelled effect's, never through the return
// to underlying style that no frame drew between them. One that starts or ends
// elsewhere is new motion.
// Native scroll effects belong to their retained scroll source, regardless of the
// gesture that created them. Stable timeline bindings and translation trajectories
// credit only source-collinear travel bounded by that source's viewport scroll.
// A uniform keyframe origin rebase is removed from the sampled translation, so a
// compensated placement cannot erase its scroll cause or adopt unrelated motion.
// News starts passive rendering except the first frame shared with the gesture.
// A typing field is observed at its native edit start, independently of Chrome's
// clipped or shadowed source rectangles. Its subject, protected reading/control and
// declared-region ancestors, and visibly painted holders retain their poses.
// Transparent coordinate carriers have no independent pose to protect: a compensated
// carrier rebase can leave every painted subject stationary. Motion
// already running on its ancestors belongs to the gesture that began that motion.
// Continuing translation is credited from sampled animated property values, not
// the ancestor's whole box: independent movement of it or its children still fails.
// This proof supports unique replace effects with pure transform translation, a
// `translate` in pixels or percentages of the border box (including a directly bound
// inline custom property), a pixel-only stylesheet consumer of an inherited custom
// property, or pixel left/top/marginLeft/marginTop. Scale, rotation and
// composed effects receive no inferred translation credit.
//
// Runs of motion. Movement without input is judged from the sensor's own readings,
// which add up a slow animation's steps and run in every engine, rather than relying on
// Chrome's layout-shift entries. Chrome reports a shift only of layout, never of a
// transform, and only for a box that moved at least 3 CSS px between two paints, so its
// report alone would judge a slow animation by the frame rate that draws it. A run of
// motion starts at a frame
// whose reading changed while no input, typing or presentation owned it. It goes on
// while each frame's reading changes or a box keeps moving on its own clock, as a
// running animation that moves a box or a closing disclosure does. A frame that reads
// no change while nothing moves ends it, and so does a frame that input, typing or
// presentation owns. Each frame of a run compares every protected landmark with its
// reading in the frame before the run, crediting the motion owned in any frame of the
// run (`audit`). So a slow animation's steps, each under a pixel on a fast host, add up
// to the move a starved host draws in one frame, and both fail. A declaration's
// permission (append growth, widening, reflow) is asked only of one frame's step, since
// two permitted transitions need not form one from the first frame to the last, and
// the run's comparison takes away what each step it permitted moved. Append growth's
// permission stands whether or not the node shows at its step, since a carry can keep
// the run going until a later frame shows it. A landmark first read during the run,
// read again after it left the page, or held by a popover that opened since the frame
// before, is compared from the frame that read it then. A popover closed and shown
// again in one task, as a preview that stands by the next target the pointer reaches
// is, never reads as gone, but what it shows is a new appearance, not a move.
//
// A landmark held by a box whose scroll offset changed in a frame, the root's
// included, is judged on that frame's step alone, and from where that frame left it.
// Its moves in that frame stand only where Chrome reports painting them, as every move
// did before runs. A scroll moves a landmark on screen and not in layout, and these
// comparisons read a move as the landmark's own where both its screen and its layout
// positions changed by more than the credits explain. In a frame that scrolls, the two
// can change for different reasons: a sticky track whose own scroller scrolls as the
// page scrolls past it moves on screen by its scroll and in layout by its sticking, and
// words in a scroller an animation shrinks move in layout with the box and on screen by
// the scroll that keeps their end in view (`uncredited`). Chrome removes
// scrolling from what it reports. Scroll anchoring, holding the page still as content
// above grows, changes the root's offset too, so it puts every landmark the root holds
// on Chrome's report for that frame.
//
// A move fails where the next reading still finds the landmark away from where the run
// began (`standingMotion`). Typing is judged the same way, from where the key found its
// field and the boxes holding it to each reading of the key's rendering
// (`standingTyping`). The sensor reads in an animation frame callback, and the page's
// own callbacks in that frame can change layout before it paints, so a pose read once
// may never have been painted, as when a frame's callback undoes a task's write. Such a
// roundtrip fails only where Chrome reports painting it: a layout-shift entry whose
// source moved as far as the landmark did in its last frame. The ledger keeps the
// samples from before the entry's frame until the entry is judged, so a late observer
// delivery still finds them. A page that writes the same layout in a task before every
// frame and undoes it in a callback before every paint shows a pose in every reading
// that it never paints, and fails though it held still.
//
// The readings include transforms, so a transform that carries reading or a control
// without input fails as a layout move does: browser/AGENTS.md ("The page holds still
// under the user's aim") keeps still what the user reads, whatever moves it.
//
// Three verdicts still depend on the frame rate. A roundtrip that Chrome doesn't
// report, a transform's or one under 3 px a frame, fails on a fast host, which reads it
// in several frames, and may pass on a starved host, which reads it once. A landmark's
// move in frames where a scroll also moves it stands only on Chrome's report, so one
// under 3 px a frame, a transform's, or one in Firefox or WebKit (which emit no
// layout-shift entries) passes on a fast host and may fail on a starved one. A step
// that moves a landmark less than a pixel is asked only for append growth's
// permission, so a region declared to widen or reflow that slowly fails what follows
// it on a fast host and passes on a starved one, whose steps are larger.
//
// Unchanged frames. A reading appends to the ledger only where a node's reading
// differs from its last, so a frame on which nothing could have changed keeps the
// last complete reading and its population instead of reading every node again.
// Only a complete reading, which reads every node outside skipped content, appends a
// changed pose, so a run's verdict compares complete readings. A layout-shift entry,
// whether the observer hears it or a paint checkpoint takes it, also makes a reading
// complete, reading the entry's paint where the following frame kept an unchanged
// reading, unless a later input already makes that endpoint ambiguous. Announcements
// keep the readings current, which runs, input ownership and typing's verdicts rest
// on: a frame reads completely when a change was announced since the last complete
// reading, and on the frame after one that read an announced change, since native
// anchoring follows its scroller a frame late. Each announcement is made in
// the task of the change it covers: DOM writes in the document and every shadow
// root; a running animation anywhere in the composed tree, or one that stopped or
// left the set, except a scroll-driven one, which moves only as the scroll and
// layout announced here move it; input, focus, scroll, drag, resize, load, reset,
// beforetoggle and contentvisibilityautostatechange events; the emulated media tests
// change; this frame's own visibility; the press a pointer released, on its node or
// on the element at its release point (such as the link a heading's tap shows),
// taking or leaving `:active`, which a tap keeps on a timer after its last event and
// a button's press feedback scales; and the
// calls that restyle without a DOM
// write (custom states, constructed and adopted sheets, form-control values and
// ranges, animation mutators). A child cannot
// observe every change in its embedding page, so child-frame readings remain
// complete. Every
// VERIFY-th unannounced frame, and the first one once the fixture asks for the test's
// verdict, reads completely and fails where any reading differs, naming the innermost
// node that changed, so a source missing from this list is found rather than
// leaving the readings between entries stale. A page that writes while it is read
// announces its change by that write. A change to this gate runs the suite with
// VERIFY = 1, which checks every frame.
//
// Skipped content. The browser draws nothing in the content it skips (`skipped`,
// shared/shadow-tree.js): a shut tab's panel, a closed disclosure's content, the contents of
// an off-screen `content-visibility: auto` box. Nothing there can move on screen, and
// asking any box there for its style or rect makes the browser style and lay out the
// whole skipped subtree first. So a complete reading leaves skipped content out, as
// the runtime's own readings do. On a page whose shut tabs hold most of its nodes,
// reading them would be most of the sensor's work. A node the last
// reading read while it was drawn gets one more reading, the one that sees it go, so
// a fold that shrinks and moves into closed history in one task still credits the
// boxes its shrinking carried. A node is read again from the frame it is drawn again:
// a DOM write or a `contentvisibilityautostatechange` reveals it, and both are
// announcements.
//
// Unpresented frames. Until the runtime stamps `data-lf-presented`, movement without
// input is exempt (Scope: the page before it presents). While such a page is still
// changing, with nothing focused and no input's rendering retained, a frame takes no
// complete reading and leaves its changes unread. The first frame in which the page
// rests reads them, and so does a trusted input before any of the page's handlers
// run; focus, an input's rendering or the stamp then ends the deferral. So
// verification and the poses an input's verdicts look back to are read as before,
// with one known exception: on a page that never rests, a script that scrolls and
// focuses in one task moves an anchored field before the watch first sees it, and
// that scroll goes uncredited if typing follows within a frame. A page still
// upgrading changes in nearly every frame, and each of those readings forced a style
// and layout pass of its own.
//
// Credit accounting. A scroll credit excuses only movement that scroll travel explains.
// Anchored and camera branches subtract the layout's own change from a box's movement
// before they credit travel, and credit nothing when no travel is left, so sub-pixel
// drift of a box that stayed put is never excused (`laggedTravel`, `native_anchor`,
// `native_camera`). A credit taken from scroll never exceeds the travel it follows or
// runs against it (`clampTravel`). A floating surface's run is credited in steps. Each
// step ends at a reading of its holder that has followed its frame's scroll travel.
// Travel the surface already followed cannot excuse a point written after it, a point
// written before the surface follows the travel it answers is paid by that travel, and
// a scroll that reverses keeps its credit (`native_camera`). A native
// transition counts as the user's only when an open gesture or landing owns it, by the
// rule `tick` uses, so a script that closes a `<details>` on its own fails while a fold
// the user made is credited (`nativeClosures`). A new credit branch comes with two tests
// in `tests/e2e/browser/render-shift-watch.spec.ts`: one where nothing travels, and one
// where drift spans several frames.
//
// Movement findings retain the exact comparison and credits that decided them,
// alongside the sampled scroll/attachment/animation inputs. Only admitted failures
// serialize that evidence; healthy frames emit nothing. Passive chains keep their
// individual comparisons instead of inventing an aggregate credit after the fact.
//
// Every finding fails the ordinary browser fixture, which installs this sensor after
// write_watch.js.
export function watchShifts({
  interactive,
  pressControls,
  caretKeys,
  carriedBy,
  clippingAxes,
  elementAxes,
  scrollAxes,
  renderedParent,
  skipped,
  updatesSettled,
  floatingSelections,
  anchorBox,
  modalRoot,
  onPreparations,
  onCommandRan,
  followReading,
}) {
  const {
    listen,
    onDocument,
    whileShown,
    microtask: endOfTask,
    performance: nativePerformance,
    later: nativeTask,
  } = window.lfWatchPlatform;
  // Asked of the platform at each call, since a test holds the watch's frames by
  // replacing the platform's `frame` once the page has loaded.
  const nativeFrame = (callback) => window.lfWatchPlatform.frame(callback);
  // Whether an IntersectionObserver delivery is running: the browser's report of the
  // rendering before it, which no callback source carries (Each trusted gesture, above).
  // `lateLanding` is the landing a late delivery opened for the input it reports.
  let reportingIntersections = 0;
  let lateLanding = null;
  const NativeIntersectionObserver = window.lfWatchPlatform.IntersectionObserver;
  window.IntersectionObserver = class extends NativeIntersectionObserver {
    constructor(callback, options) {
      super(function (...args) {
        reportingIntersections++;
        const outer = lateLanding;
        lateLanding = reportedLate(args[0]);
        try {
          return callback.apply(this, args);
        } finally {
          reportingIntersections--;
          lateLanding = outer;
        }
      }, options);
    }
  };
  // A native paint/task checkpoint retires only evidence it has judged. Execution
  // time says nothing about whether Chrome has delivered an earlier painted shift.
  let retainedFrom = -Infinity;
  const pruneSamples = (list) => {
    while (list.length > 1 && list[1].at <= retainedFrom) list.shift();
  };
  const GEOMETRY =
    /^(transform|translate|scale|rotate|inset|top|left|right|bottom|width|height|blockSize|inlineSize|minBlockSize|minInlineSize|maxBlockSize|maxInlineSize|margin|padding)/;
  const SIZE_GEOMETRY = new Set(["blockSize", "height", "inlineSize", "width"]);
  // The computed displays whose outer display is block: each stacks as one block in
  // a block flow, so a box before it that shrinks carries it whole.
  const BLOCK_LEVEL = new Set([
    "block",
    "flow-root",
    "list-item",
    "flex",
    "grid",
    "table",
  ]);
  // Retain the consumer through finish cleanup. Replacing it while the effect is
  // active cannot borrow the animation's input ownership.
  const translationBindings = new WeakMap();
  const animationProperties = (animation) => {
    const keys = [
      ...new Set((animation.effect?.getKeyframes() ?? []).flatMap(Object.keys)),
    ];
    const properties = keys.filter((key) => GEOMETRY.test(key));
    // A registered property can drive a native translate indirectly. Read the
    // resulting translate, rather than treating its custom-property value as
    // geometry; the box motion uses this to keep translate and clip in one clock.
    if (!translationBindings.has(animation)) {
      const consumer = animation.effect?.target?.style.translate ?? "";
      const vars = new Set(
        [...consumer.matchAll(/var\(\s*(--[-\w]+)/g)].map((match) => match[1]),
      );
      translationBindings.set(
        animation,
        !properties.includes("translate") && keys.some((key) => vars.has(key))
          ? consumer
          : null,
      );
    }
    if (translationBindings.get(animation)) properties.push("translate");
    return properties;
  };
  // Use the runtime's rendered ancestry, including forwarding slots and shadow hosts. A
  // light child of a host whose closed shadow root the watch saw attached renders in a
  // slot there too, though `assignedSlot` names none from outside, as an editor's
  // placeholder renders inside the box that carries its words (text-field.js).
  const closedRoots = new WeakMap();
  const up = (node) => {
    const parent = renderedParent(node);
    const root = parent && node.parentNode === parent ? closedRoots.get(parent) : null;
    if (root)
      for (const slot of root.querySelectorAll("slot"))
        if (slot.assignedNodes().includes(node)) return slot;
    return parent;
  };
  // Decorative media is not an independent reading. Hidden accessibility trees
  // include hoisted target paint and icon faces; their retained text/controls are
  // still measured separately, so this declaration cannot hide a moved button.
  const readingMedia = (element) => {
    if (!element.matches("img, svg, canvas, video, iframe, object, [role=img]"))
      return false;
    if (element.matches('[role="presentation"], [role="none"]')) return false;
    for (let at = element; at instanceof Element; at = up(at))
      if (at.getAttribute("aria-hidden") === "true") return false;
    return true;
  };
  // Where a node stands (write_watch.js, `place`); null once the API no longer names it.
  const name = (node) => (node ? window.lfPlace(node) : null);
  const moved = (from, to, slack = 1) =>
    ["left", "top", "right", "bottom"].some(
      (edge) => Math.abs(to[edge] - from[edge]) >= slack,
    );
  // Native media sources and nodes detached during a reading can have no computed
  // length. Keep that absence stable; NaN would disagree with itself every frame.
  const pixels = (value) => (/^-?[\d.]+px$/.test(value) ? parseFloat(value) : null);
  // A preparation owns only its source-bound landing below. Waiting for its full
  // settlement here would give the input every unrelated move while it waits.
  const settled = updatesSettled;
  // An animation that can move a box: one of its keyframes sets a geometric property.
  const moves = (animation) =>
    animationProperties(animation).length > 0 ||
    GEOMETRY.test(animation.transitionProperty ?? "") ||
    inheritedBindings(animation).length > 0;
  // Every animation in the composed tree: the document's own list leaves out those
  // whose targets are in shadow trees, so each connected shadow root adds its own.
  const allAnimations = () => [
    ...new Set(
      [document, ...[...eachRoot()].filter((root) => root.host.isConnected)].flatMap(
        (tree) => tree.getAnimations(),
      ),
    ),
  ];
  // Native timeline startTime changes when playback rate changes. Input ownership
  // follows the operation that began motion, not that mutable clock coordinate.
  const beganAt = new WeakMap();
  // Pausing keeps the gesture's effect; seeking changes only its sampled native
  // displacement and never credits independent layout or a replaced consumer.
  const activeMotion = (animation) =>
    ["running", "paused"].includes(animation.playState);
  // Motion begun since `start` that moves a box; one still pending begins now.
  const begun = (start) =>
    allAnimations().filter(
      (animation) =>
        activeMotion(animation) &&
        (beganAt.get(animation)?.at ?? animation.startTime ?? Infinity) >= start &&
        moves(animation),
    );
  // A direct native anchor inset, not an unused var() fallback or a named
  // different anchor inside the expression. Floating placement writes this form, and
  // the preview an offset from a custom property: a script that changes the offset
  // moves the box by more than its anchor's travel, which the credit never covers.
  const anchorInset = (value, axis) => {
    const side =
      axis === "left"
        ? "(?:left|right|center|start|end)"
        : "(?:top|bottom|center|start|end)";
    // Its fallback is a length, or for a far edge a length back from the far side.
    const fallback = "(?:-?[\\d.]+px|calc\\(100%\\s*[+-]\\s*-?[\\d.]+px\\))";
    const anchor = `anchor\\(${side}(?:,\\s*${fallback})?\\)`;
    const term = new RegExp(`^${anchor}$`);
    value = value.trim();
    if (term.test(value)) return true;
    const sum = /^calc\((.*)\)$/s.exec(value)?.[1];
    if (!sum) return false;
    // The inset follows its anchor where one added term of the sum is that anchor's
    // edge and no other term reads an anchor: the rest is an offset the anchor's travel
    // leaves alone. Terms split at a top-level `+` or `-`, which calc() sets off by
    // whitespace.
    const terms = [];
    let depth = 0;
    let from = 0;
    let sign = "+";
    for (let i = 0; i < sum.length; i++) {
      const char = sum[i];
      if (char === "(") depth++;
      else if (char === ")") depth--;
      else if (!depth && /\s/.test(char) && /^\s[+-]\s/.test(sum.slice(i, i + 3))) {
        terms.push({ sign, text: sum.slice(from, i).trim() });
        sign = sum[i + 1];
        from = i + 3;
        i += 2;
      }
    }
    terms.push({ sign, text: sum.slice(from).trim() });
    const anchored = terms.filter(({ text }) => /anchor(?:-size)?\(/.test(text));
    return (
      anchored.length === 1 && anchored[0].sign === "+" && term.test(anchored[0].text)
    );
  };
  // Declarations that can win a property: an important inline one alone, else
  // important matching rules, else inline style, else every matching rule. No API
  // reports the cascade's specificity/layer/order result, so consumers require all
  // candidates in that tier to prove the same relationship. Gather only rules
  // stating the requested property, once per sheet and property.
  const declarationRules = new WeakMap();
  const rulesStating = (sheet, property) => {
    if (
      sheet.href &&
      new URL(sheet.href).origin !== window.origin &&
      !sheet.ownerNode?.hasAttribute("crossorigin")
    )
      return [];
    const length = sheet.cssRules.length;
    const cached = declarationRules.get(sheet) ?? new Map();
    const known = cached.get(property);
    if (known?.length === length) return known.rules;
    const rules = [];
    let order = 0;
    // `within` is the selector of the style rule a nested rule stands in, which its
    // own `&` names and its bare declarations apply to.
    const visit = (list, conditions, within) => {
      for (const rule of list) {
        let selector = within;
        if (rule instanceof CSSStyleRule)
          selector = within
            ? rule.selectorText.replaceAll("&", `:is(${within})`)
            : rule.selectorText;
        if (selector && rule.style) {
          const index = order++;
          if (rule.style.getPropertyValue(property))
            rules.push({ rule, selector, conditions, order: index });
        }
        if (rule.cssRules)
          visit(
            rule.cssRules,
            rule instanceof CSSMediaRule || rule instanceof CSSSupportsRule
              ? [...conditions, rule]
              : conditions,
            selector,
          );
      }
    };
    visit(sheet.cssRules, []);
    cached.set(property, { length, rules });
    declarationRules.set(sheet, cached);
    return rules;
  };
  const holds = (condition) =>
    condition instanceof CSSMediaRule
      ? matchMedia(condition.conditionText).matches
      : CSS.supports(condition.conditionText);
  // Chrome's CSSOM reports a longhand that only an important `all` sets as
  // normal, and keeps its importance on `all` alone.
  const priority = (style, property) =>
    style.getPropertyPriority(property) || style.getPropertyPriority("all");
  // An inline inset loses only to an important rule, so a box with one reads those
  // alone: the comment box's placer writes its insets on every frame it moves.
  // Declarations across aliased properties keep stylesheet and rule order.
  const declaredRules = (node, properties, importantOnly) => {
    const root = node.getRootNode();
    const found = { important: [], normal: [] };
    for (const sheet of [
      ...(root.styleSheets ?? []),
      ...(root.adoptedStyleSheets ?? []),
    ]) {
      const matched = [];
      for (const property of properties)
        for (const { rule, selector, conditions, order } of rulesStating(
          sheet,
          property,
        )) {
          const value = rule.style.getPropertyValue(property);
          if (!value || (importantOnly && !priority(rule.style, property))) continue;
          if (!conditions.every(holds)) continue;
          let matches = false;
          try {
            matches = node.matches(selector);
          } catch {
            // A selector `matches` cannot take, such as a pseudo-element's.
          }
          if (matches)
            matched.push({
              order,
              important: Boolean(priority(rule.style, property)),
              value,
            });
        }
      matched.sort((a, b) => a.order - b.order);
      for (const { important, value } of matched)
        found[important ? "important" : "normal"].push(value);
    }
    return found;
  };
  // The anchor names a `::part()` rule in its host's tree gives `node`. Those names
  // belong to the host's tree, as css-anchors.js names a widget's box from the
  // document; a name the shadow tree's own style gives stays private to it.
  const partAnchorNames = (node) => {
    const names = new Set();
    const host = node.getRootNode().host;
    if (!host || !node.part.length) return names;
    const outer = host.getRootNode();
    for (const sheet of [
      ...(outer.styleSheets ?? []),
      ...(outer.adoptedStyleSheets ?? []),
    ])
      for (const { rule, selector: list, conditions } of rulesStating(
        sheet,
        "anchor-name",
      )) {
        if (!conditions.every(holds)) continue;
        // The selector list's top-level members, split outside parentheses.
        const selectors = [];
        let depth = 0;
        let from = 0;
        [...list].forEach((char, i) => {
          if (char === "(") depth++;
          else if (char === ")") depth--;
          else if (char === "," && !depth) {
            selectors.push(list.slice(from, i));
            from = i + 1;
          }
        });
        selectors.push(list.slice(from));
        const named = selectors.some((selector) => {
          const found = /^(.*?)::part\(([^)]*)\)$/s.exec(selector.trim());
          if (!found) return false;
          const parts = found[2].trim().split(/\s+/);
          if (!parts.every((part) => node.part.contains(part))) return false;
          const prefix = found[1];
          try {
            return host.matches(
              !prefix.trim() ? "*" : /[\s>+~]$/.test(prefix) ? `${prefix}*` : prefix,
            );
          } catch {
            return false;
          }
        });
        if (named)
          for (const name of rule.style.getPropertyValue("anchor-name").split(","))
            names.add(name.trim());
      }
    return names;
  };
  // A direct translation consumer is proved from declarations, not a coincidental
  // equality of computed values. Keep the existing conservative cascade tiers:
  // every candidate in the winning tier must name the same animated variable.
  // Several `properties` are aliases the cascade treats as one, as a physical inset and
  // the logical one its writing mode maps onto the same side: their declarations share
  // each tier.
  const declaredValues = (node, ...properties) => {
    const inline = properties
      .filter((property) => node.style.getPropertyValue(property))
      .map((property) => ({ property, value: node.style.getPropertyValue(property) }));
    const forced = inline.filter(({ property }) => priority(node.style, property));
    if (forced.length) return forced.map(({ value }) => value);
    const rules = declaredRules(node, properties, inline.length > 0);
    if (rules.important.length) return rules.important;
    return inline.length ? inline.map(({ value }) => value) : rules.normal;
  };
  const inheritedConsumers = new WeakMap();
  const findConsumers = (target, keys) => {
    keys = keys.filter((key) => key.startsWith("--"));
    const consumers = [];
    if (target && keys.length) {
      const trees = [
        target,
        ...[...eachRoot()].filter((root) => {
          for (let at = root.host; at; at = up(at)) if (at === target) return true;
          return false;
        }),
      ];
      for (const node of new Set(
        trees.flatMap((tree) => [
          ...(tree instanceof Element ? [tree] : []),
          ...tree.querySelectorAll("*"),
        ]),
      )) {
        const values = declaredValues(node, "translate");
        const key = keys.find(
          (key) =>
            values.length && values.every((value) => value.trim() === `var(${key})`),
        );
        if (key) consumers.push({ node, key });
      }
    }
    return consumers;
  };
  const inheritedBindings = (animation) => {
    if (!inheritedConsumers.has(animation))
      inheritedConsumers.set(
        animation,
        translationBindings.get(animation)
          ? []
          : findConsumers(animation.effect?.target, [
              ...new Set((animation.effect?.getKeyframes() ?? []).flatMap(Object.keys)),
            ]),
      );
    return inheritedConsumers.get(animation);
  };
  const consumerOrigins = (bindings) =>
    new Map(
      bindings.map(({ node }) => [
        node,
        animatedValue(node, getComputedStyle(node), "translate"),
      ]),
    );
  const inheritedReading = (animation, binding, returning) => {
    const { node, key } = binding,
      target = animation.effect.target;
    if (
      animation.effect.composite !== "replace" ||
      animation.effect
        .getKeyframes()
        .some(
          (frame) => frame.composite && !["auto", "replace"].includes(frame.composite),
        ) ||
      scrollBinding(animation) ||
      target
        .getAnimations()
        .some(
          (other) =>
            other !== animation &&
            other.effect?.getKeyframes().some((frame) => key in frame),
        )
    )
      return null;
    const values = declaredValues(node, "translate");
    if (
      !node.isConnected ||
      !values.length ||
      !values.every((value) => value.trim() === `var(${key})`)
    )
      return null;
    let reached = false;
    for (let at = node; at; at = up(at)) {
      if (at === target) {
        reached = true;
        break;
      }
      // An override, including an independent animation, breaks inherited source
      // ownership even when its numeric trajectory happens to match.
      if (
        declaredValues(at, key).length ||
        at
          .getAnimations()
          .some(
            (other) =>
              other !== animation &&
              other.effect?.getKeyframes().some((frame) => key in frame),
          )
      )
        return null;
    }
    if (
      !reached ||
      node
        .getAnimations()
        .some(
          (other) =>
            other !== animation && animationProperties(other).includes("translate"),
        )
    )
      return null;
    const style = getComputedStyle(node);
    if (style.getPropertyValue(key) !== getComputedStyle(target).getPropertyValue(key))
      return null;
    const value = animatedValue(node, style, "translate");
    const expected = animationTranslation(
      "translate",
      style.getPropertyValue(key).trim(),
    );
    const actual = animationTranslation("translate", value);
    if (
      !expected ||
      !actual ||
      expected.left !== actual.left ||
      expected.top !== actual.top
    )
      return null;
    if (returning && origins.get(animation)?.consumers?.get(node) !== value)
      return null;
    return { node, key, value, axes: translationAxes(node) };
  };
  // A popover shown with a `source` takes it as its implicit anchor, which
  // `position-anchor: auto` follows and which no style or property names afterwards,
  // so the call itself is read. A popover shown without one has none. Only a call that
  // opens the popover sets its anchor: one made while it stands open, or one that
  // throws, leaves the anchor the browser kept.
  const implicitAnchors = new WeakMap();
  // When each popover last opened, for `reopened`.
  const openedAt = new WeakMap();
  let lastOpened = -Infinity;
  for (const method of ["showPopover", "togglePopover"]) {
    const native = HTMLElement.prototype[method];
    HTMLElement.prototype[method] = function (options) {
      const wasOpen = this.matches(":popover-open");
      const result = native.call(this, options);
      if (!wasOpen && this.matches(":popover-open")) {
        lastOpened = nativePerformance.now();
        openedAt.set(this, lastOpened);
        const source = options instanceof Object ? options.source : null;
        if (source instanceof Element) implicitAnchors.set(this, source);
        else implicitAnchors.delete(this);
      }
      return result;
    };
  }
  // Whether the popover holding `node` opened after `since` (the header's "Runs of
  // motion").
  const reopened = (node, since) => {
    if (lastOpened <= since) return false;
    for (let box = node; box; box = up(box)) {
      const at = openedAt.get(box);
      if (at !== undefined) return at > since;
    }
    return false;
  };
  const implicitAnchor = (node, style) =>
    style.positionAnchor === "auto" && node.matches(":popover-open")
      ? (implicitAnchors.get(node) ?? null)
      : null;
  // The logical inset that sets the same side of `style`'s box as the physical `side`,
  // as `inset-block-start` sets a horizontal-tb box's top. The cascade treats the two
  // as one property, so `top: 50px !important` beats `inset-block-start: anchor(center)`.
  const logicalAlias = (style, side) => {
    const mode = style.writingMode;
    const horizontal = mode.startsWith("horizontal");
    const block = horizontal
      ? ["top", "bottom"]
      : mode.endsWith("rl")
        ? ["right", "left"]
        : ["left", "right"];
    if (block.includes(side))
      return side === block[0] ? "inset-block-start" : "inset-block-end";
    const inline = horizontal ? ["left", "right"] : ["top", "bottom"];
    if ((style.direction === "rtl") !== (mode === "sideways-lr")) inline.reverse();
    return side === inline[0] ? "inset-inline-start" : "inset-inline-end";
  };
  // Whether the declarations that can win the physical `side`, stated under its own
  // name or its logical alias, all place it from its anchor on `axis`.
  const anchoredInset = (node, style, side, axis) => {
    const names = [side, logicalAlias(style, side)];
    const inline = names
      .map((name) => node.style.getPropertyValue(name))
      .filter(Boolean);
    const forced = names
      .filter((name) => node.style.getPropertyValue(name) && priority(node.style, name))
      .map((name) => node.style.getPropertyValue(name));
    if (forced.length) return forced.every((value) => anchorInset(value, axis));
    if (!style.positionAnchor.startsWith("--") && !implicitAnchor(node, style))
      return inline.length > 0 && inline.every((value) => anchorInset(value, axis));
    const declared = declaredValues(node, ...names);
    // A rule that leaves the inset `auto`, as one undoing a popover's default inset
    // does, is in force only where the inset is still `auto`. Typed OM keeps `auto`
    // distinct from a resolved pixel position; Firefox lacks `computedStyleMap`, so
    // fall back to whether the winning tier's last matching declaration in sheet and
    // rule order is `auto` or `revert-layer` (ignoring specificity and cascade layers).
    const auto = node.computedStyleMap
      ? node.computedStyleMap().get(side)?.toString() === "auto"
      : /^(?:auto|revert-layer)$/.test((declared.at(-1) ?? "auto").trim());
    const possible = (value) => auto || value.trim() !== "auto";
    const candidates = declared.filter(possible);
    if (candidates.every((value) => anchorInset(value, axis)))
      return candidates.length > 0;
    if (!candidates.some((value) => value.trim() === "revert-layer")) return false;
    // A rollback can expose a lower tier, as the chrome guard's `all: revert-layer`
    // stands under every chrome rule (styles/chrome-guard.css). Prove every declared
    // alternative that can be in force, including normal rules under an important
    // rollback, before allowing it. With none left, an inset is auto.
    const rules = declaredRules(node, names, false);
    const values = [...rules.normal, ...rules.important, ...inline].filter(
      (value) => value.trim() !== "revert-layer" && possible(value),
    );
    return (
      values.length > 0 && values.every((value) => anchorInset(value, axis)) && !auto
    );
  };
  // A box `position-area` places in the grid its anchor draws around itself follows
  // that anchor on both axes, as a menu hung under its button does.
  const placedByArea = (style) =>
    Boolean(style.positionArea) && style.positionArea !== "none";
  // The box a positioned box's `position-anchor` names. A name an `anchor-scope`
  // limits resolves inside the scoping box, so a name declared once per repeated
  // component still names one anchor for each; elsewhere it must be unique in its tree.
  const anchorOf = (node, style, anchors) => {
    const name = style.positionAnchor;
    if (name === "auto") return implicitAnchor(node, style);
    if (!name.startsWith("--")) return null;
    const names = (value) => value.split(",").map((part) => part.trim());
    for (let at = up(node); at instanceof Element; at = up(at)) {
      const scope = getComputedStyle(at).anchorScope;
      if (scope !== "all" && !names(scope).includes(name)) continue;
      const found = [at, ...at.querySelectorAll("*")].filter((el) =>
        names(getComputedStyle(el).anchorName).includes(name),
      );
      return found.length === 1 ? found[0] : null;
    }
    return anchors.get(node.getRootNode())?.get(name) ?? null;
  };
  // What a `clip-path` leaves of a box on screen, which it clips with all it holds,
  // out-of-flow boxes included: an `inset()` cuts the border box by its insets, so a
  // visually hidden box's `inset(50%)` leaves nothing, and any other shape is read as
  // the border box, which holds it. Null where no clip-path stands.
  const shapeClip = (style, rect, scaleX, scaleY) => {
    if (style.clipPath === "none") return null;
    const inset = /^inset\(([^)]*)\)/.exec(style.clipPath);
    const sides = inset
      ? inset[1]
          .split(/\s+round\s/)[0]
          .trim()
          .split(/\s+/)
      : [];
    const [top = "0", right = top, bottom = top, left = right] = sides;
    const cut = (value, size, scale) => {
      const length = parseFloat(value);
      if (!Number.isFinite(length)) return 0;
      return value.endsWith("%") ? (length / 100) * size : length * scale;
    };
    return {
      left: rect.left + cut(left, rect.width, scaleX),
      top: rect.top + cut(top, rect.height, scaleY),
      right: rect.right - cut(right, rect.width, scaleX),
      bottom: rect.bottom - cut(bottom, rect.height, scaleY),
    };
  };
  // A field's painted holder is a surface in its own right. Pure coordinate
  // containers paint no box; their children keep their independently protected
  // controls and reading landmarks even when carrier coordinates are rebased.
  const paintsBox = (style) =>
    (style.backgroundColor !== "transparent" &&
      !/^rgba\([^,]+,[^,]+,[^,]+,\s*0\)$/.test(style.backgroundColor) &&
      !/\/\s*0\)$/.test(style.backgroundColor)) ||
    style.backgroundImage !== "none" ||
    style.boxShadow !== "none" ||
    ["Top", "Right", "Bottom", "Left"].some(
      (edge) =>
        !["none", "hidden"].includes(style[`border${edge}Style`]) &&
        parseFloat(style[`border${edge}Width`]) > 0,
    ) ||
    (style.outlineStyle !== "none" && parseFloat(style.outlineWidth) > 0);
  const paintedHolder = (node) =>
    paintsBox(getComputedStyle(node)) ||
    ["::before", "::after"].some((pseudo) => {
      const style = getComputedStyle(node, pseudo);
      return (
        style.display !== "none" &&
        style.visibility === "visible" &&
        style.opacity !== "0" &&
        !["none", "normal"].includes(style.content) &&
        (style.content !== '""' || paintsBox(style))
      );
    });
  // Whether anything that can change a node's reading has happened since the last
  // complete one (the header's "Unchanged frames"). Each source sets it in the same
  // task as the change it announces, so it is set before the next frame's reading.
  let unread = true;
  // Whether anything was announced since the last frame's reading, which tells a frame
  // where the page is still changing from one where it has come to rest.
  let fresh = true;
  // Whether a frame has left changes unread before the page presented.
  let deferring = false;
  const announce = () => {
    unread = fresh = true;
  };
  // Chrome animates native details' ::details-content without exposing that
  // transition through getAnimations(). Keep the closure through its final painted
  // frame: a loaded browser can paint the last size change after the nominal CSS
  // duration, and the layout-shift observer reports that paint later still.
  const nativeClosures = new Map();
  const durationMs = (value) =>
    Math.max(
      0,
      ...value.split(",").map((part) => {
        const time = part.trim();
        return (parseFloat(time) || 0) * (time.endsWith("ms") ? 1 : 1000);
      }),
    );
  const observeWrites = (records) => {
    if (!records.length) return;
    const at = nativePerformance.now();
    for (const record of records) {
      const node = record.target;
      if (
        record.type !== "attributes" ||
        record.attributeName !== "open" ||
        !(node instanceof HTMLDetailsElement)
      )
        continue;
      if (node.open) {
        nativeClosures.delete(node);
        continue;
      }
      const style = getComputedStyle(node, "::details-content");
      if (
        !style.transitionProperty
          .split(",")
          .some((name) => name.trim() === "block-size")
      )
        continue;
      const duration = durationMs(style.transitionDuration);
      if (duration)
        nativeClosures.set(node, {
          until: at + duration,
          settledAt: null,
          owned:
            Boolean(open && !open.told) ||
            [...landing].some((rendering) => !rendering.told),
        });
    }
    announce();
  };
  const writes = new MutationObserver(observeWrites);
  // Input, scrolling, loads and native element state, heard in each tree they are
  // dispatched in: scroll, load and toggle do not cross a shadow boundary or reach
  // the window, so the document and every shadow root listen in capture.
  // Pointer events also stand for touch and mouse; a drag suppresses them, so its
  // own events are heard. beforetoggle precedes every popover change, whatever
  // began it.
  const EVENTS = [
    "pointerdown",
    "pointermove",
    "pointerup",
    "pointercancel",
    "pointerover",
    "pointerout",
    "keydown",
    "keyup",
    "beforeinput",
    "input",
    "change",
    "focus",
    "blur",
    "focusin",
    "focusout",
    "dragenter",
    "dragover",
    "dragleave",
    "drop",
    "dragend",
    "scroll",
    "load",
    "error",
    "reset",
    "beforetoggle",
    "contentvisibilityautostatechange",
  ];
  const watchTree = (tree) => {
    writes.observe(tree, {
      subtree: true,
      attributes: true,
      childList: true,
      characterData: true,
    });
    for (const type of EVENTS)
      listen(tree, type, announce, { capture: true, passive: true });
  };
  for (const type of ["resize", "hashchange", "pageshow", "focus", "blur"])
    listen(window, type, announce, { capture: true, passive: true });
  for (const type of ["resize", "scroll"])
    window.visualViewport?.addEventListener(type, announce);
  // Emulated media changes style with no event but its query's.
  const print = matchMedia("print");
  const presentationMedia = [
    print,
    matchMedia("(prefers-color-scheme: dark)"),
    matchMedia("(prefers-reduced-motion: reduce)"),
    matchMedia("(forced-colors: active)"),
    matchMedia("(prefers-contrast: more)"),
  ];
  for (const query of presentationMedia) query.addEventListener("change", announce);
  // A tap's `:active` comes and goes on the browser's timer, after the pointer's last
  // event, on what stood under the finger when the browser took the tap: the node the
  // press began on, which a touch pointer stays captured to, or a control the press
  // showed there, as a heading's tap shows its link. So each frame asks whether the
  // node and the element now at the release point are pressed. A cancelled pointer
  // reports no place.
  let released = null;
  const pressed = ({ node, at }) =>
    [node, at && document.elementFromPoint(...at)]
      .map((each) => each?.matches(":active") ?? false)
      .join();
  for (const type of ["pointerup", "pointercancel"])
    listen(
      window,
      type,
      (event) => {
        const node = event.composedPath()[0];
        const at = type === "pointerup" ? [event.clientX, event.clientY] : null;
        released = node instanceof Element ? { node, at } : null;
        if (released) released.state = pressed(released);
      },
      { capture: true, passive: true },
    );
  const pressChanged = () => {
    if (!released) return false;
    const state = pressed(released);
    if (state === released.state) return false;
    released.state = state;
    return true;
  };
  // Page state that matches selectors or applies style without a DOM write.
  const announcing = (proto, names) => {
    for (const name of names) {
      const own = Object.getOwnPropertyDescriptor(proto, name);
      const original = own.set ?? own.value;
      const wrapped = function (...args) {
        announce();
        return Reflect.apply(original, this, args);
      };
      Object.defineProperty(
        proto,
        name,
        own.set ? { ...own, set: wrapped } : { ...own, value: wrapped },
      );
    }
  };
  announcing(CSSStyleSheet.prototype, [
    "replace",
    "replaceSync",
    "insertRule",
    "deleteRule",
  ]);
  announcing(StyleSheet.prototype, ["disabled"]);
  announcing(Document.prototype, ["adoptedStyleSheets"]);
  announcing(ShadowRoot.prototype, ["adoptedStyleSheets"]);
  announcing(Animation.prototype, [
    "cancel",
    "finish",
    "play",
    "pause",
    "reverse",
    "updatePlaybackRate",
    "persist",
    "effect",
    "timeline",
    "startTime",
    "currentTime",
    "playbackRate",
  ]);
  announcing(KeyframeEffect.prototype, ["setKeyframes", "target", "composite"]);
  announcing(AnimationEffect.prototype, ["updateTiming"]);
  announcing(HTMLInputElement.prototype, [
    "value",
    "checked",
    "indeterminate",
    "setRangeText",
    "stepUp",
    "stepDown",
  ]);
  announcing(HTMLTextAreaElement.prototype, ["value", "setRangeText"]);
  announcing(HTMLSelectElement.prototype, ["value", "selectedIndex"]);
  announcing(HTMLOptionElement.prototype, ["selected"]);
  // A custom state matches `:state()`; the runtime restates them freely, so only a
  // call that changes the set announces.
  const states = CustomStateSet.prototype;
  const { add, delete: remove, clear, has } = states;
  Object.assign(states, {
    add(state) {
      if (!has.call(this, state)) announce();
      return add.call(this, state);
    },
    delete(state) {
      if (has.call(this, state)) announce();
      return remove.call(this, state);
    },
    clear() {
      if (this.size) announce();
      return clear.call(this);
    },
  });
  // Every shadow root, a closed one included, so a reading reaches every element. Held
  // weakly: a tree the page let go of goes with it, so the watch keeps nothing alive
  // that a count of what the page retains (`live_counts`) would read as its leak.
  const rootRefs = new Set();
  const knownRoots = new WeakSet();
  const addRoot = (root) => {
    knownRoots.add(root);
    rootRefs.add(new WeakRef(root));
  };
  // Live iteration, so a root added while it runs is visited too.
  function* eachRoot() {
    for (const ref of rootRefs) {
      const root = ref.deref();
      if (root) yield root;
      else rootRefs.delete(ref);
    }
  }
  const attachShadow = Element.prototype.attachShadow;
  Element.prototype.attachShadow = function (init) {
    const root = attachShadow.call(this, init);
    if (root.mode === "closed") closedRoots.set(this, root);
    addRoot(root);
    watchTree(root);
    announce();
    return root;
  };
  // Whether `node` is a floating surface that Leaf stands in the document (floating.js).
  // Its anchor's scroll carries it as it carries a fixed one, in the same frame, so it
  // reads as fixed to that anchor.
  const inDocument = (node, style) =>
    style.position === "absolute" && node.hasAttribute("data-lf-plane");
  // A zero-sized native anchor independently exposes the compositor source pose
  // consumed by an anchored floating surface. Its own point stays at the source's
  // origin, so displacement of the measured holder cannot pick another camera.
  // Fixed, empty and hidden, it cannot reflow content, paint or receive focus.
  const cameras = new Map();
  const cameraNodes = new Set();
  const readCameras = (selections) => {
    for (const [owner, camera] of cameras)
      if (!selections.has(owner) || !owner.isConnected) {
        camera.remove();
        cameras.delete(owner);
        cameraNodes.delete(camera);
      }
    const readings = new Map();
    for (const [owner, selection] of selections) {
      if (!(selection.frame instanceof Element)) continue;
      const style = getComputedStyle(owner);
      if (
        !["fixed", "absolute"].includes(style.position) ||
        !getComputedStyle(selection.frame)
          .anchorName.split(",")
          .map((name) => name.trim())
          .includes(style.positionAnchor)
      )
        continue;
      if (inDocument(owner, style)) {
        const { left, top } = selection.frame.getBoundingClientRect();
        readings.set(owner, { left, top });
        continue;
      }
      let camera = cameras.get(owner);
      if (!camera) {
        camera = document.createElement("lf-shift-camera");
        camera.style.cssText =
          "all:initial;position:fixed;left:anchor(left);top:anchor(top);width:0;height:0;margin:0;padding:0;border:0;visibility:hidden;pointer-events:none";
        cameras.set(owner, camera);
        cameraNodes.add(camera);
      }
      if (camera.style.positionAnchor !== style.positionAnchor)
        camera.style.positionAnchor = style.positionAnchor;
      if (camera.parentElement !== owner.parentElement) owner.before(camera);
      // The camera stands where `anchor()` resolves its frame, which in Firefox leaves
      // out the frame's transforms; the runtime measures that box (`lfAnchorBox`) to
      // place the surface. Read the camera in the frame's drawn coordinates, so its
      // distance from the drawn frame is lag alone in every engine.
      const point = camera.getBoundingClientRect();
      const drawn = selection.frame.getBoundingClientRect();
      const resolved = anchorBox(selection.frame);
      readings.set(owner, {
        left: point.left + drawn.left - resolved.left,
        top: point.top + drawn.top - resolved.top,
      });
    }
    return readings;
  };
  // "Skipped content" above: the nodes the last complete reading read while they were
  // drawn, and the skipped nodes the current population holds for the reading that
  // sees them go.
  const readDrawn = new WeakSet();
  let leaving = new Set();
  const everything = () => {
    const nodes = [...document.querySelectorAll("*")];
    // The HTML parser creates declarative roots without calling attachShadow.
    // Discover them in the same traversal that records their rendered ancestors.
    const discover = (node) => {
      if (node.shadowRoot && !knownRoots.has(node.shadowRoot)) {
        addRoot(node.shadowRoot);
        watchTree(node.shadowRoot);
      }
    };
    nodes.forEach(discover);
    for (const root of eachRoot())
      if (root.host.isConnected) {
        const children = [...root.querySelectorAll("*")];
        children.forEach(discover);
        nodes.push(...children);
      }
    const words = nodes.flatMap((node) =>
      [...node.childNodes].filter(
        (child) =>
          child.nodeType === Node.TEXT_NODE &&
          child.textContent.trim() &&
          !node.matches("script, style"),
      ),
    );
    const drawnNow = new Map();
    const isDrawn = (element) => {
      if (!drawnNow.has(element))
        drawnNow.set(element, element.checkVisibility({ contentVisibilityAuto: true }));
      return drawnNow.get(element);
    };
    // An element under one that is not drawn either stands in whatever that one stands
    // in, so `skipped` is asked only where drawing stops.
    const standsInSkipped = new Map();
    const inSkipped = (element) => {
      if (!standsInSkipped.has(element)) {
        const parent = up(element);
        standsInSkipped.set(
          element,
          !isDrawn(element) &&
            (parent instanceof Element && !isDrawn(parent)
              ? inSkipped(parent)
              : skipped(element)),
        );
      }
      return standsInSkipped.get(element);
    };
    const skipsContents = (element) =>
      inSkipped(element) ||
      element.getAttribute("hidden") === "until-found" ||
      getComputedStyle(element).contentVisibility === "hidden";
    leaving = new Set();
    const kept = (node, element, skip = inSkipped) => {
      if (!skip(element)) return true;
      if (!readDrawn.has(node)) return false;
      leaving.add(node);
      return true;
    };
    return [
      ...nodes.filter((node) => !cameraNodes.has(node) && kept(node, node)),
      ...words.filter((word) => kept(word, up(word), skipsContents)),
    ];
  };
  // Each frame keeps its node population; geometry and paint evidence keep changes
  // only. Later hiding, clipping, reparenting or removal cannot erase a sampled box.
  const frames = [];
  const placed = new WeakMap();
  const scrolled = new WeakMap();
  const animated = new WeakMap();
  const appendTailMotion = new WeakSet();
  const floating = new WeakMap();
  let floatingOwners = new Set();
  // An animated property's value as a translation reads it. The individual `translate`
  // keeps its percentages in its computed value, each of the target's border box (an
  // HTML element's transform reference box), so the reading resolves them to pixels.
  const animatedValue = (target, style, property) => {
    const value = style[property];
    if (
      property !== "translate" ||
      !value.includes("%") ||
      !(target instanceof HTMLElement)
    )
      return value;
    const edges = (a, b) =>
      ["padding", "border"].reduce(
        (sum, part) =>
          sum +
          parseFloat(style[`${part}${a}${part === "border" ? "Width" : ""}`]) +
          parseFloat(style[`${part}${b}${part === "border" ? "Width" : ""}`]),
        0,
      );
    const content = style.boxSizing === "content-box";
    const size = [
      parseFloat(style.width) + (content ? edges("Left", "Right") : 0),
      parseFloat(style.height) + (content ? edges("Top", "Bottom") : 0),
    ];
    return value
      .split(" ")
      .map((length, axis) =>
        length.endsWith("%") ? `${(parseFloat(length) / 100) * size[axis]}px` : length,
      )
      .join(" ");
  };
  const animationTranslation = (property, value) => {
    if (property === "transform") {
      const matrix = new DOMMatrixReadOnly(value === "none" ? undefined : value);
      return matrix.is2D &&
        matrix.a === 1 &&
        matrix.b === 0 &&
        matrix.c === 0 &&
        matrix.d === 1
        ? { left: matrix.e, top: matrix.f }
        : null;
    }
    // The individual property, which a surface's entrance often slides by: none, or
    // pixel lengths along x, y and z. Travel along z is not a pure translation.
    if (property === "translate") {
      if (value === "none") return { left: 0, top: 0 };
      const [x, y = "0px", z = "0px", ...rest] = value.split(" ");
      return !rest.length &&
        [x, y, z].every((length) => /^-?[\d.]+(?:e[-+]?\d+)?px$/.test(length)) &&
        parseFloat(z) === 0
        ? { left: parseFloat(x), top: parseFloat(y) }
        : null;
    }
    if (
      [
        "left",
        "top",
        "marginLeft",
        "marginTop",
        "marginBlockStart",
        "paddingBlockStart",
      ].includes(property) &&
      /^-?[\d.]+(?:e[-+]?\d+)?px$/.test(value)
    )
      return {
        left: property.endsWith("Left") || property === "left" ? parseFloat(value) : 0,
        top:
          property.endsWith("Top") ||
          property === "top" ||
          property === "marginBlockStart" ||
          property === "paddingBlockStart"
            ? parseFloat(value)
            : 0,
      };
    return null;
  };
  // Cleanup may remove a zero-valued translate binding: `none` and `0px`
  // are the same underlying endpoint, despite their different computed strings.
  const sameTranslation = (property, before, after) => {
    if (before === after) return true;
    if (before === undefined || after === undefined) return false;
    const first = animationTranslation(property, before);
    const last = animationTranslation(property, after);
    return (
      first !== null &&
      last !== null &&
      first.left === last.left &&
      first.top === last.top
    );
  };
  const translationAxes = (target) => {
    const parent = elementAxes(up(target));
    const zoom = Number(getComputedStyle(target).zoom);
    return {
      transform: elementAxes(target),
      layout: {
        x: { x: parent.x.x * zoom, y: parent.x.y * zoom },
        y: { x: parent.y.x * zoom, y: parent.y.y * zoom },
      },
    };
  };
  const scrollBinding = (animation) => {
    const timeline = animation.timeline;
    if (
      typeof window.ScrollTimeline !== "function" ||
      !(timeline instanceof ScrollTimeline) ||
      !(timeline.source instanceof Element)
    )
      return null;
    const source = timeline.source;
    const style = getComputedStyle(source);
    const vertical = !style.writingMode.startsWith("horizontal");
    const axis =
      timeline.axis === "block"
        ? vertical
          ? "x"
          : "y"
        : timeline.axis === "inline"
          ? vertical
            ? "y"
            : "x"
          : timeline.axis;
    // Typed CSS values have no enumerable value in JSON. Retain their unit and
    // value, including percent animation ranges and pixel view-timeline insets.
    const signature = JSON.stringify(
      {
        axis,
        writingMode: style.writingMode,
        direction: style.direction,
        axes: scrollAxes(source),
        width: source.clientWidth,
        height: source.clientHeight,
        scrollWidth: source.scrollWidth,
        scrollHeight: source.scrollHeight,
        start: timeline.startOffset,
        end: timeline.endOffset,
        inset: timeline.inset,
        timing: animation.effect.getTiming(),
        rangeStart: animation.rangeStart,
        rangeEnd: animation.rangeEnd,
        playbackRate: animation.playbackRate,
        startTime: animation.startTime,
      },
      // Firefox lacks CSSUnitValue.
      (_, value) =>
        typeof CSSUnitValue === "function" && value instanceof CSSUnitValue
          ? { value: value.value, unit: value.unit }
          : value,
    );
    return {
      timeline,
      effect: animation.effect,
      target: animation.effect.target,
      source,
      subject: timeline.subject,
      axis,
      signature,
    };
  };
  // A finishing owner may retire its held native effect before the next frame.
  // Read its actual final properties in the finished-promise checkpoint, while
  // that effect still applies, using the same eligibility proof as frame samples.
  const endings = new WeakMap();
  // How and when each effect a reading saw ended, with the beginning it ended, which
  // the shift evidence reports. A replayed effect keeps its Animation but begins anew,
  // so an ending counts only while its beginning is still the effect's latest. An
  // effect a rendering retained before any reading saw it has neither.
  const endedBy = new WeakMap();
  const endingOf = (animation) => {
    const ending = endedBy.get(animation);
    return ending && ending.beginning === beganAt.get(animation)
      ? { how: ending.how, at: ending.at }
      : null;
  };
  // A no-fill native effect retires before its finished promise runs. Capture its
  // underlying translation at the producer, before animate() applies the effect;
  // a later authored change cannot be mistaken for that native return endpoint.
  const origins = new WeakMap();
  const underlying = (target, excluded = null) => {
    const style = getComputedStyle(target);
    const competing = new Set(
      target
        .getAnimations()
        .filter((animation) => animation !== excluded && moves(animation))
        .flatMap(animationProperties),
    );
    return Object.fromEntries(
      [
        "transform",
        "translate",
        "left",
        "top",
        "right",
        "bottom",
        "marginLeft",
        "marginTop",
        "marginBlockStart",
        "paddingBlockStart",
      ]
        .filter((property) => !competing.has(property))
        .map((property) => [property, animatedValue(target, style, property)]),
    );
  };
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (...args) {
    announce();
    const values = underlying(this);
    const frames = Array.isArray(args[0]) ? args[0] : [args[0] ?? {}];
    const bindings = findConsumers(this, [...new Set(frames.flatMap(Object.keys))]);
    const consumers = consumerOrigins(bindings);
    const at = nativePerformance.now();
    const animation = animate.apply(this, args);
    beganAt.set(animation, { at });
    animationProperties(animation);
    inheritedConsumers.set(
      animation,
      translationBindings.get(animation) ? [] : bindings,
    );
    origins.set(animation, {
      ...Object.fromEntries(
        animationProperties(animation)
          .filter((property) => property in values)
          .map((property) => [property, values[property]]),
      ),
      consumers,
    });
    continueMotion(animation);
    claim(animation);
    return animation;
  };
  // Reusing a native effect is a new operation when play resumes or reverse changes
  // its direction. Changing playback rate alone does not transfer input ownership.
  for (const method of ["play", "reverse"]) {
    const original = Animation.prototype[method];
    Animation.prototype[method] = function (...args) {
      const beginning = method === "reverse" || this.playState !== "running";
      const origin =
        this.effect?.target &&
        moves(this) &&
        this.effect.getComputedTiming().progress === null
          ? underlying(this.effect.target, this)
          : null;
      if (origin) origin.consumers = consumerOrigins(inheritedBindings(this));
      const at = nativePerformance.now();
      const result = original.apply(this, args);
      if (beginning) {
        beganAt.set(this, { at });
        if (origin) origins.set(this, origin);
        continueMotion(this);
        claim(this);
      }
      return result;
    };
  }
  const observedStates = new WeakMap();
  const readMotion = (at, ending = null) => {
    const effects = [
      ...new Set([...allAnimations(), ...(ending?.effect?.target ? [ending] : [])]),
    ].filter((animation) => animation.effect?.target?.isConnected && moves(animation));
    const uses = new Map();
    for (const animation of effects) {
      const priorState = observedStates.get(animation);
      if (!beganAt.has(animation))
        beganAt.set(animation, { at: animation.startTime ?? at });
      else if (
        priorState?.state === "paused" &&
        animation.playState === "running" &&
        priorState.beginning === beganAt.get(animation)
      )
        // CSS play-state can resume without calling the native play producer.
        // An explicit play() already supplied a new operation; never restamp it.
        beganAt.set(animation, { at });
      observedStates.set(animation, {
        state: animation.playState,
        beginning: beganAt.get(animation),
      });
      if (
        animation.effect.getComputedTiming().progress === null &&
        animation !== ending
      )
        continue;
      const properties = uses.get(animation.effect.target) ?? new Map();
      for (const property of animationProperties(animation))
        properties.set(property, (properties.get(property) ?? 0) + 1);
      uses.set(animation.effect.target, properties);
    }
    for (const animation of effects) {
      const finished = animation.finished;
      const beginning = beganAt.get(animation),
        watched = endings.get(animation);
      if (watched?.finished !== finished || watched.beginning !== beginning) {
        // A reversal begins anew on the same promise; read its endpoint only once.
        const read = watched?.finished !== finished;
        endings.set(animation, { finished, beginning });
        const end = (how) => {
          const at = nativePerformance.now();
          endedBy.set(animation, { beginning, how, at });
          return at;
        };
        finished.then(
          () => {
            const at = end("finished");
            if (read) readMotion(at, animation);
          },
          () => end("cancelled"),
        );
      }
      const effect = animation.effect,
        style = getComputedStyle(effect.target);
      const replace =
        effect.composite === "replace" &&
        effect
          .getKeyframes()
          .every(
            (frame) =>
              !frame.composite || ["auto", "replace"].includes(frame.composite),
          );
      const returning =
        animation === ending && effect.getComputedTiming().progress === null;
      const origin = origins.get(animation);
      const binding = translationBindings.get(animation);
      // A CSS transition ends at its destination keyframe rather than returning to an
      // animate() origin; verify the destination keyframe when resolvable, and accept
      // unresolved calc() endpoints directly on normal completion.
      const finishedCssTransition =
        returning &&
        typeof CSSTransition === "function" &&
        animation instanceof CSSTransition &&
        endedBy.get(animation)?.how === "finished";
      const finishedTarget = finishedCssTransition
        ? effect.getKeyframes().at(-1)
        : null;
      const matchesReturn = (property, current) => {
        if (!finishedCssTransition)
          return sameTranslation(property, origin?.[property], current);
        const dest = finishedTarget?.[property];
        if (dest === undefined || animationTranslation(property, dest) === null)
          return true;
        return sameTranslation(property, dest, current);
      };
      const values = Object.fromEntries(
        animationProperties(animation)
          .filter(
            (property) =>
              replace &&
              uses.get(effect.target)?.get(property) === 1 &&
              (property !== "translate" ||
                !binding ||
                effect.target.style.translate === binding ||
                returning) &&
              (!returning ||
                matchesReturn(property, animatedValue(effect.target, style, property))),
          )
          .map((property) => [property, animatedValue(effect.target, style, property)]),
      );
      const readings = animated.get(animation) ?? [];
      readings.push({
        at,
        values,
        axes: translationAxes(effect.target),
        scroll: scrollBinding(animation),
        keyframes: effect.getKeyframes(),
        consumers: inheritedBindings(animation).map((binding) =>
          inheritedReading(animation, binding, returning),
        ),
      });
      pruneSamples(readings);
      animated.set(animation, readings);
    }
  };
  // A cancelled no-fill effect returns to its underlying style before the next
  // frame. Keep both sides of that native change while the effect still names its
  // target; getAnimations() no longer includes it after cancel(). The side before is
  // what it drew at the cut, which an effect the same task begins in its place may
  // continue from (`continueMotion`), so the effect and that reading are kept until
  // the task ends.
  let cuts = null;
  const cancel = Animation.prototype.cancel;
  Animation.prototype.cancel = function (...args) {
    const applied =
      this.effect?.target &&
      moves(this) &&
      this.effect.getComputedTiming().progress !== null;
    const at = nativePerformance.now();
    if (applied) readMotion(at);
    const drawn = animated.get(this)?.at(-1);
    const result = cancel.apply(this, args);
    if (applied) {
      readMotion(nativePerformance.now(), this);
      announce();
      if (drawn?.at === at) {
        if (!cuts) {
          cuts = [];
          endOfTask(() => {
            cuts = null;
          });
        }
        cuts.push({ animation: this, drawn });
      }
    }
    return result;
  };
  // Each translation a reading holds, by what it moves: the target's own properties
  // and each bound consumer's translate.
  const placements = (reading) =>
    new Map([
      ...Object.entries(reading.values).map(([property, value]) => [
        property,
        animationTranslation(property, value),
      ]),
      ...reading.consumers.flatMap((consumer) =>
        consumer
          ? [[consumer.node, animationTranslation("translate", consumer.value)]]
          : [],
      ),
    ]);
  // Whether a replacement starts where the cancelled effect was drawn, each translation
  // within the pixel `moved` ignores.
  const startsWhereDrawn = (drawn, start) => {
    const was = placements(drawn),
      now = placements(start);
    return (
      was.size > 0 &&
      was.size === now.size &&
      [...was].every(([key, at]) => {
        const next = now.get(key);
        return (
          at &&
          next &&
          Math.abs(next.left - at.left) < 1 &&
          Math.abs(next.top - at.top) < 1
        );
      })
    );
  };
  // The last keyframe's value of each key that moves an effect's target, a geometric
  // property or a custom property a translation reads.
  const destination = (animation) => {
    const read = new Set(
      [
        ...(translationBindings.get(animation) ?? "").matchAll(/var\(\s*(--[-\w]+)/g),
      ].map((match) => match[1]),
    );
    for (const { key } of inheritedBindings(animation)) read.add(key);
    return JSON.stringify(
      Object.entries(animation.effect?.getKeyframes().at(-1) ?? {}).filter(
        ([key]) => GEOMETRY.test(key) || read.has(key),
      ),
    );
  };
  // A replacement that continues a cancelled effect (the header's "Each trusted
  // gesture") takes three things from it: the cancelled effect's ledger up to the cut,
  // its beginning, and its owners.
  const continuations = new WeakMap();
  const continueMotion = (replacement) => {
    if (!cuts) return;
    const target = replacement.effect?.target;
    const properties = animationProperties(replacement);
    const end = destination(replacement);
    const same = (other) =>
      other.length === properties.length &&
      other.every((property) => properties.includes(property));
    const index = cuts.findIndex(
      ({ animation }) =>
        animation !== replacement &&
        animation.effect?.target === target &&
        same(animationProperties(animation)) &&
        destination(animation) === end,
    );
    if (index === -1) return;
    const { animation: cancelled, drawn } = cuts[index];
    readMotion(nativePerformance.now());
    const readings = animated.get(replacement);
    if (!readings?.length || !startsWhereDrawn(drawn, readings[0])) return;
    cuts.splice(index, 1);
    const history = animated.get(cancelled);
    animated.set(replacement, [
      ...history.slice(0, history.indexOf(drawn) + 1),
      ...readings,
    ]);
    beganAt.set(replacement, beganAt.get(cancelled));
    // A replayed effect that an earlier one had continued begins a motion of its own,
    // so that link no longer leads anywhere (and would loop `continued`).
    continuations.delete(replacement);
    continuations.set(cancelled, replacement);
    for (const rendering of renderings)
      if (rendering.own.has(cancelled)) rendering.own.add(replacement);
  };
  // The effect a motion runs on now: the last replacement that continued it.
  const continued = (animation) => {
    while (continuations.has(animation)) animation = continuations.get(animation);
    return animation;
  };
  // Unchanged frames: the last complete reading's population, the ledger entries
  // appended so far, the unannounced frames in a row, and what the last read saw.
  const VERIFY = 30;
  // The boxes whose scroll offset a reading has seen change since the last frame's
  // audit, a reading between frames, as an observer's, included.
  const scrolledSince = new Set();
  let held = [];
  let written = 0;
  let quiet = 0;
  let wasRunning = false;
  let owed = 0;
  let wasDrawn = null;
  let seenAnimations = [];
  // One finding for a reading that found unannounced changes: the innermost node that
  // changed, what changed on it, and how many other nodes changed with it.
  const missed = (misses) => {
    const depth = (node) => {
      let count = 0;
      for (let at = node; at; at = up(at)) count++;
      return count;
    };
    const [node, changed] = misses.reduce((deepest, miss) =>
      depth(miss[0]) > depth(deepest[0]) ? miss : deepest,
    );
    const named = node ? name(node) : null;
    report(JSON.stringify(["missed", named]), {
      code: "shift-watch-missed",
      node: named,
      changed,
      others: misses.length - 1,
    });
  };
  const read = (time, frame = true) => {
    // Poses belong to their synchronous observation time. The native frame start
    // is kept separately to associate Chrome's painted shift with that frame.
    const at = nativePerformance.now();
    const selections = new Map(
      floatingSelections().map((selection) => [selection.floating, selection]),
    );
    for (const owner of new Set([...floatingOwners, ...selections.keys()])) {
      const readings = floating.get(owner) ?? [];
      readings.push({ at, selection: selections.get(owner) ?? null });
      pruneSamples(readings);
      floating.set(owner, readings);
    }
    floatingOwners = new Set(selections.keys());
    const nativeCameras = readCameras(selections);
    readMotion(at);
    // A running animation changes poses on every frame, and the frame after it stops
    // or leaves the set settles the last of them. A scroll-driven one moves only as
    // its scroller scrolls or its layout changes, which announce themselves, so it
    // reads completely only on those frames, as the contents' window does in lf-toc.
    const animations = allAnimations();
    for (const [node, closure] of nativeClosures) {
      if (!node.isConnected) {
        nativeClosures.delete(node);
        continue;
      }
      if (closure.settledAt !== null || at < closure.until) continue;
      // The size can read 0 before a discrete `content-visibility` transition ends
      // and the browser skips the content, which changes the population with no
      // event to announce it, so the closure lasts until both have settled.
      const content = getComputedStyle(node, "::details-content");
      if (parseFloat(content.blockSize) === 0 && content.contentVisibility === "hidden")
        closure.settledAt = at;
    }
    const timed = animations.filter(
      ({ playState, timeline }) =>
        playState === "running" &&
        !(
          typeof window.ScrollTimeline === "function" &&
          timeline instanceof ScrollTimeline
        ),
    );
    const closing = [...nativeClosures.values()].some(
      ({ settledAt }) => settledAt === null,
    );
    const running = timed.length > 0 || closing;
    // Whether a box is still moving on its own clock, which keeps a run of motion going
    // through a frame that changes no reading (`audit`).
    const moving = closing || timed.some(moves);
    observeWrites(writes.takeRecords());
    // A child frame reads completely on every frame, since its embedding page can
    // hide or move it without telling it; only a hidden tab announces itself here.
    const drawn = !document.hidden;
    const active =
      pressChanged() ||
      fresh ||
      drawn !== wasDrawn ||
      running ||
      wasRunning ||
      animations.length !== seenAnimations.length ||
      animations.some((animation, i) => animation !== seenAnimations[i]);
    if (frame) fresh = false;
    const announced = unread || window !== top || active;
    // Native anchoring follows its scroller one frame late, so the frame after the
    // one that reads an announced change reads completely too.
    const changing = announced || (frame && owed > 0);
    if (frame && owed > 0) owed--;
    if (announced) owed = frame ? 1 : 2;
    wasRunning = running;
    wasDrawn = drawn;
    seenAnimations = animations;
    // A page still changing before it presents leaves its changes unread for the
    // first frame where it rests ("Unpresented frames" above). A page laid out for paper,
    // where nobody aims and every tab shows at once, leaves them for its return.
    const deferred = frame && (print.matches || (active && unpresented()));
    if (deferred) unread = deferring = true;
    const verifying = !deferred && !changing && frame && ++quiet % VERIFY === 0;
    if (deferred || (!changing && !verifying)) {
      if (frame)
        frames.push({
          at,
          start: time,
          on: focusHeld(),
          nodes: held,
          motion: [],
          written,
          moving: false,
          complete: false,
        });
      return at;
    }
    unread = deferring = false;
    if (changing) quiet = 0;
    const misses = [];
    const nodes = everything();
    if (
      verifying &&
      (nodes.length !== held.length || nodes.some((node, i) => node !== held[i]))
    )
      misses.push([null, ["population"]]);
    held = nodes;
    for (const node of nodes)
      if (leaving.has(node)) readDrawn.delete(node);
      else readDrawn.add(node);
    // An anchor name belongs to the tree whose style declares it: a name a
    // `::part()` rule gives a shadow tree's box belongs to the host's tree.
    const anchors = new Map();
    const register = (tree, name, node) => {
      if (!anchors.has(tree)) anchors.set(tree, new Map());
      const names = anchors.get(tree);
      names.set(name, names.has(name) ? null : node);
    };
    for (const node of nodes.filter((node) => node instanceof Element)) {
      const tree = node.getRootNode();
      const given = getComputedStyle(node)
        .anchorName.split(",")
        .map((name) => name.trim())
        .filter((name) => name && name !== "none");
      const outer = given.length ? partAnchorNames(node) : new Set();
      for (const name of given)
        register(outer.has(name) ? tree.host.getRootNode() : tree, name, node);
    }
    const modal = modalRoot();
    // Native modal dialogs escape ancestor inertness and own the current reading;
    // an explicit inert node within that dialog still excludes its descendants.
    const exposed = (element) => {
      for (let at = element; at instanceof Element; at = up(at)) {
        if (at.inert) return false;
        if (at === modal) return true;
      }
      return !modal;
    };
    // A `data-lf-append-tail` element inside a `data-lf-reflow="append"` region owns
    // its own margin shift on its descendants while `appendGrowth` continues to judge
    // every box outside.
    const isAppendTailUnfold = (animation) => {
      if (appendTailMotion.has(animation)) return true;
      const target = animation.effect?.target;
      if (
        !(target instanceof Element) ||
        !target.hasAttribute("data-lf-append-tail") ||
        !moves(animation)
      )
        return false;
      for (let parent = up(target); parent instanceof Element; parent = up(parent)) {
        if (parent.getAttribute("data-lf-reflow") === "append") {
          appendTailMotion.add(animation);
          return true;
        }
      }
      return false;
    };
    const entry = frame
      ? {
          at,
          start: time,
          on: focusHeld(),
          nodes,
          motion: animations.filter(
            (animation) =>
              animated.get(animation)?.at(-1)?.scroll || isAppendTailUnfold(animation),
          ),
          moving,
          complete: true,
        }
      : null;
    if (entry) frames.push(entry);
    for (const node of nodes) {
      const scrolls = scrolled.get(node) ?? [];
      const scroll = { left: node.scrollLeft, top: node.scrollTop };
      const prior = scrolls.at(-1)?.scroll;
      if (prior?.left !== scroll.left || prior?.top !== scroll.top) {
        if (verifying) misses.push([node, ["scroll offset"]]);
        if (prior) scrolledSince.add(node);
        written++;
        scrolls.push({ at, scroll });
        pruneSamples(scrolls);
        scrolled.set(node, scrolls);
      }
      const element = node.nodeType === Node.TEXT_NODE ? up(node) : node;
      const range = node.nodeType === Node.TEXT_NODE ? document.createRange() : null;
      if (range) range.selectNodeContents(node);
      const rect = range ? range.getBoundingClientRect() : node.getBoundingClientRect();
      const scaleX = !range && node.offsetWidth ? rect.width / node.offsetWidth : 1;
      const scaleY = !range && node.offsetHeight ? rect.height / node.offsetHeight : 1;
      const fragments = range ? [...range.getClientRects()] : [rect];
      const style = getComputedStyle(element);
      let labelOwner = null;
      if (range)
        for (
          let ancestor = element;
          ancestor instanceof Element;
          ancestor = up(ancestor)
        )
          if (ancestor.matches(pressControls)) {
            labelOwner = ancestor;
            break;
          }
      let paintedElement = element;
      while (
        paintedElement instanceof Element &&
        getComputedStyle(paintedElement).display === "contents"
      )
        paintedElement = up(paintedElement);
      // A node read once more as it goes into skipped content paints nothing there,
      // though the box it lays out in, past `display: contents`, is drawn: a fold's
      // own box stands while it skips what it holds.
      const shown =
        !leaving.has(node) &&
        paintedElement instanceof Element &&
        exposed(element) &&
        paintedElement.checkVisibility({ checkOpacity: true });
      // Boxless elements retain computed CSS but cannot own clipping,
      // scrollports, or positioned geometry for their descendants.
      const hasBox = !range && node.getClientRects().length > 0;
      const rides = hasBox && inDocument(node, style);
      const position = rides ? "fixed" : hasBox ? style.position : "static";
      const clipping = clippingAxes(style);
      const shape = hasBox ? shapeClip(style, rect, scaleX, scaleY) : null;
      const axes =
        node instanceof Element &&
        (node.scrollLeft ||
          node.scrollTop ||
          node.scrollWidth > node.clientWidth ||
          node.scrollHeight > node.clientHeight)
          ? scrollAxes(node)
          : null;
      const last = placed.get(node)?.at(-1);
      let appendChildren =
        !range && node.getAttribute("data-lf-reflow") === "append"
          ? [...node.children]
          : null;
      if (
        appendChildren &&
        last?.paint.appendChildren?.length === appendChildren.length &&
        appendChildren.every((child, i) => child === last.paint.appendChildren[i])
      )
        appendChildren = last.paint.appendChildren;
      const selection = selections.get(node);
      const nativeOrigin =
        selection?.frame && anchorOf(node, style, anchors) === selection.frame
          ? (nativeCameras.get(node) ?? {})
          : {};
      const paint = {
        parent: up(node),
        domParent: node.parentNode,
        next: range ? null : node.nextElementSibling,
        display: style.display,
        float: style.float,
        writingMode: style.writingMode,
        anchor: range ? null : anchorOf(node, style, anchors),
        anchorX:
          !range &&
          ["fixed", "absolute"].includes(position) &&
          (rides ||
            placedByArea(style) ||
            ["left", "right"].some((side) => anchoredInset(node, style, side, "left"))),
        anchorY:
          !range &&
          ["fixed", "absolute"].includes(position) &&
          (rides ||
            placedByArea(style) ||
            ["top", "bottom"].some((side) => anchoredInset(node, style, side, "top"))),
        nativeLeft: nativeOrigin.left,
        nativeTop: nativeOrigin.top,
        insetX: range ? null : `${node.style.left}|${node.style.right}`,
        insetY: range ? null : `${node.style.top}|${node.style.bottom}`,
        position,
        rides,
        stickyTop: position === "sticky" ? pixels(style.top) : null,
        stickyBottom: position === "sticky" ? pixels(style.bottom) : null,
        scrollXx: axes?.x.x ?? 1,
        scrollXy: axes?.x.y ?? 0,
        scrollYx: axes?.y.x ?? 0,
        scrollYy: axes?.y.y ?? 1,
        block:
          !rides && ["fixed", "absolute"].includes(position) ? node.offsetParent : null,
        clipLeft: range
          ? null
          : node === document.scrollingElement
            ? 0
            : rect.left + node.clientLeft * scaleX,
        clipTop: range
          ? null
          : node === document.scrollingElement
            ? 0
            : rect.top + node.clientTop * scaleY,
        clipRight: range
          ? null
          : node === document.scrollingElement
            ? innerWidth
            : rect.left + (node.clientLeft + node.clientWidth) * scaleX,
        clipBottom: range
          ? null
          : node === document.scrollingElement
            ? innerHeight
            : rect.top + (node.clientTop + node.clientHeight) * scaleY,
        visibility: style.visibility,
        opacity: style.opacity,
        clipsX: hasBox && clipping.x,
        clipsY: hasBox && clipping.y,
        shapeLeft: shape?.left ?? null,
        shapeTop: shape?.top ?? null,
        shapeRight: shape?.right ?? null,
        shapeBottom: shape?.bottom ?? null,
        scrollportY: hasBox && ["auto", "scroll", "hidden"].includes(style.overflowY),
        sideways:
          hasBox &&
          style.overflowY === "hidden" &&
          ["auto", "scroll"].includes(style.overflowX),
        paddingTop: range ? null : pixels(style.paddingTop),
        paddingBottom: range ? null : pixels(style.paddingBottom),
        reflow: range ? null : node.getAttribute("data-lf-reflow"),
        appendTail: !range && node.hasAttribute("data-lf-append-tail"),
        rises: !range && node.hasAttribute("data-lf-rises"),
        widens: !range && node.hasAttribute("data-lf-widens"),
        appendChildren,
        runtime: !range && node.matches(".lf-chrome, [data-lf-runtime]"),
        control: !range && node.matches(interactive),
        reading: Boolean(range) || readingMedia(element),
        labelOwner,
        labelText: labelOwner?.textContent ?? null,
        shown,
      };
      const words = range ? node.textContent : null;
      const seen = placed.get(node) ?? [];
      const sameBox =
        last &&
        ["left", "top", "right", "bottom"].every(
          (edge) => last.rect[edge] === rect[edge],
        );
      if (
        last?.rect.left === rect.left &&
        last.rect.top === rect.top &&
        last.rect.right === rect.right &&
        last.rect.bottom === rect.bottom &&
        last.words === words &&
        Object.keys(paint).every((key) => last.paint[key] === paint[key]) &&
        fragments.length === last.fragments.length &&
        fragments.every((rect, i) =>
          ["left", "top", "right", "bottom"].every(
            (edge) => rect[edge] === last.fragments[i][edge],
          ),
        )
      )
        continue;
      if (verifying)
        misses.push([
          node,
          [
            ...(last ? [] : ["first reading"]),
            ...(last && !sameBox ? ["box"] : []),
            ...(last &&
            (fragments.length !== last.fragments.length ||
              fragments.some((rect, i) =>
                ["left", "top", "right", "bottom"].some(
                  (edge) => rect[edge] !== last.fragments[i][edge],
                ),
              ))
              ? ["fragments"]
              : []),
            ...Object.keys(paint).filter(
              (key) => last && last.paint[key] !== paint[key],
            ),
          ],
        ]);
      written++;
      seen.push({
        at,
        nativeOrigin,
        rect,
        fragments,
        words,
        paint,
      });
      pruneSamples(seen);
      placed.set(node, seen);
    }
    if (entry) entry.written = written;
    // A page that wrote while it was read, as a reading that patches the DOM API
    // does, announced its own change.
    const pending = writes.takeRecords();
    if (pending.length) observeWrites(pending);
    else if (misses.length) missed(misses);
    return at;
  };
  const readingAt = (node, at) => placed.get(node)?.findLast((item) => item.at <= at);
  const boxAt = (node, at) => readingAt(node, at)?.rect;
  const paintAt = (node, at) => readingAt(node, at)?.paint;
  const ancestryAt = (node, at) => {
    const ancestors = [];
    for (
      let parent = node;
      parent instanceof Element;
      parent = paintAt(parent, at)?.parent
    )
      ancestors.push(parent);
    return ancestors;
  };
  // Layout coordinates remove scrolling, which Chrome also removes from its shifts.
  const scrollAt = (node, at) =>
    scrolled.get(node)?.findLast((item) => item.at <= at)?.scroll;
  // Scroll offsets are local layout pixels; protected poses are viewport pixels.
  // Retain each source's axes with its pose so a later transform cannot rewrite
  // the coordinate space in which an earlier scroll was observed.
  const viewportScroll = (node, at, offset = scrollAt(node, at)) => {
    const paint = paintAt(node, at);
    if (!paint) {
      const history = (samples) => ({
        count: samples?.length ?? 0,
        first: samples?.[0].at,
        last: samples?.at(-1).at,
      });
      throw new Error(
        `Missing retained scroll paint: ${JSON.stringify({
          node: name(node),
          nodeType: node.nodeType,
          connected: node.isConnected,
          at: String(at),
          atType: typeof at,
          atFinite: Number.isFinite(at),
          retainedFrom: String(retainedFrom),
          offset: offset ?? null,
          poses: history(placed.get(node)),
          scrolls: history(scrolled.get(node)),
        })}; caller: ${new Error().stack}`,
      );
    }
    const left = offset?.left ?? 0,
      top = offset?.top ?? 0;
    return {
      left: left * paint.scrollXx + top * paint.scrollYx,
      top: left * paint.scrollXy + top * paint.scrollYy,
    };
  };
  const layoutAt = (node, at) => {
    const rect = boxAt(node, at);
    if (!rect) return null;
    // The root border box travels with its own native scroll; nested scrollport
    // borders stay put while their contents move.
    const rootScroll =
      node === document.scrollingElement ? viewportScroll(node, at) : null;
    let left = rect.left + (rootScroll?.left ?? 0),
      top = rect.top + (rootScroll?.top ?? 0);
    for (
      let child = node, parent = paintAt(child, at).parent;
      parent instanceof Element;
      child = parent, parent = paintAt(parent, at).parent
    ) {
      if (paintAt(child, at).position === "fixed") break;
      const scroll = viewportScroll(parent, at);
      left += scroll.left;
      top += scroll.top;
    }
    return { left, top, right: left + rect.width, bottom: top + rect.height };
  };
  // Each input's rendering: when it began; the latest frame it owns; the motion
  // it began; whether news has landed since; and a keystroke's typing, which holds
  // its field; the box of the field
  // and of each element holding it at the key; the animations already moving any of
  // them; and until when the typing rule reads it.
  const renderings = [];
  const inputRenderings = new WeakMap();
  let open = null;
  // The typing rule stops reading the open rendering, which runs on.
  const unwatch = () => {
    if (open?.typing?.until === Infinity)
      open.typing.until = read(nativePerformance.now(), false);
  };
  // When a rendering stopped owning frames: its end, or news sealing it. The one that
  // closed last outlives its retirement from `renderings`, since a late delivery can
  // report its frame after the ledger has dropped that frame.
  let lastClosed = null;
  const close = (rendering) => {
    if (rendering.closed !== Infinity) return;
    rendering.closed = nativePerformance.now();
    lastClosed = rendering;
  };
  const end = () => {
    unwatch();
    // Seal effects the gesture already began before a newer input replaces it.
    if (open && !open.told) {
      for (const animation of begun(open.start)) open.own.add(animation);
      open.told = true;
    }
    if (open) close(open);
    open = null;
  };
  const begin = (start, typing = null, own = new Set(), event = null) => {
    // A newer input ends the open one's aim, after a last look at where it stands.
    if (open) judgeAim(open);
    end();
    open = {
      start,
      first: true,
      through: Infinity,
      own,
      told: false,
      last: false,
      closed: Infinity,
      typing,
      event,
    };
    renderings.push(open);
    if (event) inputRenderings.set(event, open);
  };
  // The renderings preparations' landings opened, each running until the loop settles
  // as an input's own does. The canonical callback source identifies the input that
  // began each preparation; sharing a widget or overlapping its rendering is no cause.
  const landing = new Set();
  const preparing = new WeakMap();
  const began = (preparation) => {
    const source = window.lfInputWork.current();
    const owner = source
      ? inputRenderings.get(source.event)
      : reportingIntersections && open && !open.told
        ? open
        : lateLanding;
    if (owner) preparing.set(preparation, owner);
  };
  const land = (owner) => {
    const rendering = {
      start: nativePerformance.now(),
      first: true,
      through: Infinity,
      own: owner.own,
      told: false,
      last: false,
      closed: Infinity,
      typing: owner.typing,
      event: owner.event,
    };
    landing.add(rendering);
    renderings.push(rendering);
    return rendering;
  };
  const ended = (preparation, landed) => {
    const owner = preparing.get(preparation);
    if (!owner) return;
    preparing.delete(preparation);
    if (landed) land(owner);
  };
  // The landing a delivery whose frame a closed rendering owned opens for that
  // rendering's input (Each trusted gesture, above).
  const reportedLate = (entries) => {
    const time = Math.min(...entries.map((entry) => entry.time));
    const owner = [...renderings, lastClosed]
      .filter((rendering) => rendering && rendering.start <= time)
      .reduce((a, b) => (a && a.start >= b.start ? a : b), null);
    return owner && owner.closed !== Infinity && time < owner.closed
      ? land(owner)
      : null;
  };
  // Whether an input's rendering, or a preparation's landing, is still open. An open
  // rendering owns every frame up to the first one whose tick reads the loop settled,
  // and that frame can paint after a reader outside the page has seen the loop
  // settle. A test that moves the page itself, and expects the move reported, waits
  // until this reads false.
  window.lfInputRenderingOpen = () => open !== null || landing.size > 0;
  // The runtime publishes its observer on its entry script after this script runs.
  onPreparations(began, ended);
  // Shifts whose frame has no reading after it yet.
  const waiting = [];
  // The first key in a text field since the last frame, and the reading it found. A line
  // its handler adds can await a correction due before the paint, so a later key in that
  // frame would read a pose nobody sees.
  let keyed = null;
  const tick = (time) => {
    keyed = null;
    presentationChanged();
    const at = read(time);
    if (open) {
      judgeAim(open);
      // Effects begun before news retain their exact property evidence below.
      // A persistent attachment or a still-running time effect does not keep the
      // creator's counted input rendering open after its declared completion.
      if (!open.told)
        for (const animation of begun(open.start)) open.own.add(animation);
      // A settled reading here counts updates before this one; this frame's own
      // callbacks may still move a box, so the rendering runs through the next, and
      // ends there only if the loop still reads settled. Work queued in between is
      // the input's too: a wheel's scroll reaches the page a frame after the wheel,
      // and what the page's scroll listeners queue then answers that scroll.
      if (open.last && settled()) end();
      else open.last = settled();
    }
    for (const rendering of landing) {
      if (!rendering.told)
        for (const animation of begun(rendering.start)) rendering.own.add(animation);
      if (rendering.last && settled()) {
        landing.delete(rendering);
        close(rendering);
      } else rendering.last = settled();
    }
    // A gesture owns its counted rendering until canonical completion. News seals
    // that credit; continuing motion retains its separate ownership below. A newer
    // input still leaves the prior gesture its first two frame readings.
    for (const rendering of renderings) {
      if (
        !rendering.first &&
        (rendering.through === Infinity ||
          ((rendering === open || landing.has(rendering)) && !rendering.told))
      )
        rendering.through = at;
      rendering.first = false;
    }
    const motion = frames.at(-1).motion;
    for (const rendering of renderings)
      for (const animation of rendering.own)
        if (activeMotion(animation)) motion.push(animation);
    audit();
    standingMotion();
    standingTyping();
    judge(waiting.splice(0));
    nativeFrame(tick);
  };
  window.lfInputWork.subscribeEdits(({ node: field, event }) => {
    // Edits that share a frame are read from where the page last showed the field: what
    // answers the first, as a placement in a ResizeObserver does, may still be to come.
    const shared = open?.first && open.typing?.field === field ? open.typing : null;
    if (shared) {
      begin(nativePerformance.now(), { ...shared, until: Infinity }, new Set(), event);
      return;
    }
    const holding = [];
    for (let at = field; at instanceof Element; at = up(at)) holding.push(at);
    const start = nativePerformance.now();
    const at =
      keyed?.focus === focusHeld() && holding.every((node) => readingAt(node, keyed.at))
        ? keyed.at
        : read(start, false);
    begin(
      start,
      {
        field,
        at,
        found: new Map(
          holding
            .filter((node) => {
              const paint = paintAt(node, at);
              return (
                node === field ||
                paint.reading ||
                paint.control ||
                paint.reflow ||
                paintedHolder(node)
              );
            })
            .map((node) => [node, boxAt(node, at)]),
        ),
        moving: holding
          .flatMap((node) => node.getAnimations())
          .filter((animation) => activeMotion(animation) && moves(animation)),
        until: Infinity,
      },
      new Set(),
      event,
    );
  });
  // Resizing and media preferences change the browser's presentation. Their new
  // state is the fact: layout can precede the native event, as when an embedding page
  // resizes a frame and the frame lays out and paints before its resize event, so each
  // frame checks it before reading, and so does the observer before a shift record
  // delivered meanwhile. The preceding pose seals typing; taking a new pose here would
  // attribute the presentation change to the key.
  const presentationState = () => [
    innerWidth,
    innerHeight,
    window.visualViewport?.height,
    ...presentationMedia.map((query) => query.matches),
  ];
  // Defer the first read until a frame or event arrives: reading `innerWidth` during
  // init-script startup forces layout before stylesheets load in Firefox child frames.
  let presentation = null;
  const presentationChanged = () => {
    const next = presentationState();
    if (!presentation) {
      presentation = next;
      return;
    }
    if (next.every((value, index) => value === presentation[index])) return;
    presentation = next;
    // Layout can precede the native event, so this observation also makes the
    // next reading complete, including clipping changes with no shift record.
    announce();
    // What the new presentation moves is its own, not the open gesture's.
    if (open) open.aim = null;
    const before = frames.at(-1)?.at ?? nativePerformance.now();
    if (open?.typing?.until === Infinity) open.typing.until = before;
    begin(nativePerformance.now());
  };
  // WebKit gives `innerWidth` its new value frames before it lays the page out at that
  // width, so its resize event is a change even where the numbers were read already.
  listen(window, "resize", (event) => {
    if (event.isTrusted && presentation) presentation = [];
    presentationChanged();
  });
  // An on-screen keyboard drawn over the page resizes this alone.
  if (window.visualViewport)
    listen(window.visualViewport, "resize", presentationChanged);
  for (const query of presentationMedia) listen(query, "change", presentationChanged);
  // When the page adopted each server reading.
  const readings = new MutationObserver(() => {
    unwatch();
    if (open) {
      open.told = true;
      close(open);
    }
    for (const rendering of landing) {
      rendering.told = true;
      close(rendering);
    }
  });
  // The motion an input's own work begins is that input's from the moment it begins, so
  // a reading adopted before the next tick doesn't take it away (`begun`). A reading's
  // motion can begin before its stamp in the same task, and no input's work began it.
  const claim = (animation) => {
    const source = window.lfInputWork.current();
    const owner = source && inputRenderings.get(source.event);
    if (!owner || !moves(animation)) return;
    for (const rendering of [open, ...landing])
      if (rendering?.own === owner.own && !rendering.told) owner.own.add(animation);
  };
  const focusHeld = () => {
    let node = document.activeElement;
    while (node?.shadowRoot?.activeElement) node = node.shadowRoot.activeElement;
    return node === document.body || node === document.documentElement ? null : node;
  };
  // A gesture's aim: the control it was made on, which a scroll during the gesture's
  // rendering may not carry on screen (Scrolls a gesture makes, above). A press aims
  // at the control under the pointer, a key at whatever holds focus. A link's
  // activation takes the user somewhere by the platform's own meaning, whether the
  // browser follows it or the page's script travels in its place, and a key the
  // page leaves to the browser, as Tab, Space or an arrow, does what the platform does
  // with it; neither aims. Wheels and drags move the page by the user's own hand.
  const aimOf = (event) => {
    let node = null;
    if (event.type === "keydown") {
      // A key pressed in another document aims at nothing here.
      if (event.target.ownerDocument !== document) return null;
      node = focusHeld();
    } else if (["pointerdown", "pointerup", "click"].includes(event.type)) {
      const path = event.composedPath();
      if (path.some((at) => at instanceof Element && at.matches("a[href], area[href]")))
        return null;
      node = path.find((at) => at instanceof Element && at.matches(interactive));
    }
    if (!node || node.ownerDocument !== document) return null;
    const pose = aimPose(node);
    // Focus can stand on a control scrolled off screen, which nobody aims at.
    const { rect } = pose ?? {};
    if (
      !rect ||
      rect.bottom <= 0 ||
      rect.right <= 0 ||
      rect.top >= innerHeight ||
      rect.left >= innerWidth
    )
      return null;
    return { node, event, ...pose };
  };
  // Where the aim stands on screen, and the scroll offset of each box whose scroll
  // carries it: its rendered ancestors up to the first fixed box among it and them,
  // with what each that scrolls shows (`shownBy`). Read fresh, not from the ledger,
  // whose last reading can predate a script's scroll that the input follows within
  // the frame.
  const aimPose = (node) => {
    if (!node.isConnected || !node.checkVisibility()) return null;
    const rect = node.getBoundingClientRect();
    if (!rect.width && !rect.height) return null;
    const scrolls = new Map();
    for (let child = node; ;) {
      const style = getComputedStyle(child);
      if (style.position === "fixed" || inDocument(child, style)) break;
      const parent = up(child);
      if (!(parent instanceof Element)) break;
      const scrolling =
        parent.scrollWidth > parent.clientWidth ||
        parent.scrollHeight > parent.clientHeight;
      scrolls.set(parent, {
        left: parent.scrollLeft,
        top: parent.scrollTop,
        shown: scrolling ? shownBy(parent) : null,
      });
      child = parent;
    }
    return { rect, scrolls };
  };
  // Where a scroller shows what it holds whole: its scrollport less its scroll-padding,
  // the region the browser's own reveals bring a target into, clear of what the
  // scroller declares stands over its edges (a stuck header, a strip's edge press).
  // A side the scroller has reached the end of bounds nothing: no scroll brings more
  // past it, so a reveal toward it, the browser's own included, ends at the clamp with
  // as much shown as can be, and a strip hides its edge press where there is no more.
  const shownBy = (box) => {
    const root = box === document.scrollingElement;
    const rect = root ? { left: 0, top: 0 } : box.getBoundingClientRect();
    const style = getComputedStyle(box);
    const vertical = !style.writingMode.startsWith("horizontal");
    const rtl = style.direction === "rtl";
    // Offsets run negative away from a scroll origin at the right or bottom.
    const ends = (offset, room, flipped) => {
      const [low, high] = flipped ? [-room, 0] : [0, room];
      return [offset <= low + 0.5, offset >= high - 0.5];
    };
    const [atLeft, atRight] = ends(
      box.scrollLeft,
      box.scrollWidth - box.clientWidth,
      vertical ? style.writingMode.endsWith("rl") : rtl,
    );
    const [atTop, atBottom] = ends(
      box.scrollTop,
      box.scrollHeight - box.clientHeight,
      vertical && rtl,
    );
    const inset = (side) => pixels(style[`scrollPadding${side}`]) ?? 0;
    const left = rect.left + (root ? 0 : box.clientLeft);
    const top = rect.top + (root ? 0 : box.clientTop);
    return {
      left: atLeft ? -Infinity : left + inset("Left"),
      top: atTop ? -Infinity : top + inset("Top"),
      right: atRight ? Infinity : left + box.clientWidth - inset("Right"),
      bottom: atBottom ? Infinity : top + box.clientHeight - inset("Bottom"),
    };
  };
  // A control as a reveal brings it into view: out to its scroll-margin, its ring's room.
  const ringed = (node, rect) => {
    const style = getComputedStyle(node);
    const margin = (side) => pixels(style[`scrollMargin${side}`]) ?? 0;
    return {
      left: rect.left - margin("Left"),
      top: rect.top - margin("Top"),
      right: rect.right + margin("Right"),
      bottom: rect.bottom + margin("Bottom"),
    };
  };
  const whole = (rect, shown, start, end) =>
    rect[start] > shown[start] - 1 && rect[end] < shown[end] + 1;
  // A scroll carried the aim on screen where both its edges moved one way on an axis
  // and the scroll moved it that way too. A scroll that holds it still, or takes back
  // part of what the gesture's own layout moved, carries it nowhere; layout motion
  // stays the gesture's own (Scope). Nor does a box's scroll that brings the aim whole
  // into what that box shows from partly past it, by no more than the part it hid, as
  // the browser's own focus does: the user pressed the part they could see, and the
  // reveal shows them the rest.
  const judgeAim = (rendering) => {
    const aim = rendering.aim;
    if (!aim?.scrolled || aim.foreign) return;
    if (
      aim.event.type === "keydown" &&
      (!aim.event.defaultPrevented ||
        (caretKeys.includes(aim.event.key) && checkTypesText?.(aim.node)))
    ) {
      rendering.aim = null;
      return;
    }
    const now = aimPose(aim.node);
    if (!now) return;
    const scrolled = { left: 0, top: 0 };
    let carriedByScroll = false;
    const [from, to] = [aim.rect, now.rect].map((rect) => ringed(aim.node, rect));
    for (const [axis, far, dim] of [
      ["left", "right", "x"],
      ["top", "bottom", "y"],
    ]) {
      for (const [box, offset] of now.scrolls) {
        const was = aim.scrolls.get(box);
        if (!was || !aim.scrolled.has(box)) continue;
        const past =
          was.shown &&
          Math.max(was.shown[axis] - from[axis], from[far] - was.shown[far]);
        const reveals =
          past >= 1 &&
          Math.abs(offset[axis] - was[axis]) < past + 1 &&
          offset.shown &&
          whole(to, offset.shown, axis, far);
        if (!reveals) scrolled[axis] -= offset[axis] - was[axis];
      }
      if (
        carriedBy(aim.rect, now.rect, dim) !== 0 &&
        Math.abs(scrolled[axis]) >= 1 &&
        Math.sign(scrolled[axis]) === Math.sign(now.rect[axis] - aim.rect[axis])
      )
        carriedByScroll = true;
    }
    if (!carriedByScroll) return;
    rendering.aim = null;
    const input =
      aim.event.type === "keydown"
        ? `${aim.event.type} ${aim.event.key}`
        : aim.event.type;
    report(JSON.stringify(["scrolled", name(aim.node)]), {
      code: "gesture-scrolled",
      node: name(aim.node),
      input,
      by: by(aim.rect, now.rect),
      beside: [],
      evidence: {
        kind: "gesture",
        node: name(aim.node),
        input,
        before: box(aim.rect),
        after: box(now.rect),
        scrolled: [Math.round(scrolled.left), Math.round(scrolled.top)],
      },
    });
  };
  // Whose scroll it was (Scrolls a gesture makes, above): the aim is judged once the
  // gesture's own work has called a scrolling API, and never once other work has
  // during its rendering. A scroll the call starts, a smooth one too, is the gesture's
  // through the rendering, on the boxes the call scrolls: the one it names, or for a
  // reveal or focus every box holding its target.
  const scrollCalled = (target, holders = false) => {
    const aim = open?.aim;
    if (!aim) return;
    const source = window.lfInputWork.current();
    const owner = source && inputRenderings.get(source.event);
    if (!owner || (owner !== open && owner.own !== open.own)) {
      aim.foreign = true;
      return;
    }
    aim.scrolled ??= new Set();
    if (target === window) aim.scrolled.add(document.scrollingElement);
    else if (!holders) aim.scrolled.add(target);
    else
      for (let box = up(target); box instanceof Element; box = up(box))
        aim.scrolled.add(box);
  };
  for (const [owner, names, holders] of [
    [Element.prototype, ["scroll", "scrollTo", "scrollBy"], false],
    [Element.prototype, ["scrollIntoView", "scrollIntoViewIfNeeded"], true],
    [window, ["scroll", "scrollTo", "scrollBy"], false],
    [HTMLElement.prototype, ["focus"], true],
    [SVGElement.prototype, ["focus"], true],
  ])
    for (const key of names) {
      const call = owner[key];
      if (typeof call !== "function") continue;
      owner[key] = function (...args) {
        if (key !== "focus" || !args[0]?.preventScroll) scrollCalled(this, holders);
        return call.apply(this, args);
      };
    }
  for (const key of ["scrollTop", "scrollLeft"]) {
    const offset = Object.getOwnPropertyDescriptor(Element.prototype, key);
    Object.defineProperty(Element.prototype, key, {
      ...offset,
      set(value) {
        scrollCalled(this);
        offset.set.call(this, value);
      },
    });
  }
  // A command that takes the user somewhere declares it on its register row
  // (`travels`, dom/keyboard/bindings.js), which Leaf says once the gesture's run ends,
  // before any frame the watch judges.
  onCommandRan(listen, (travels) => {
    if (travels && open) open.aim = null;
  });
  // So does a gesture that adds a history entry, as a followed link or a root tab
  // set's switch does; renaming the entry the user is on (`replaceState`) takes them
  // nowhere. Back or Forward is the user's own gesture, made in the browser's chrome,
  // which no input event here carries, so it opens a rendering as hearing an input does.
  if (window.navigation)
    listen(window.navigation, "navigate", ({ navigationType }) => {
      if (navigationType === "traverse") begin(nativePerformance.now());
      else if (navigationType === "push" && open) open.aim = null;
    });
  listen(
    window,
    "pointercancel",
    (event) => {
      if (open?.aim?.event.pointerId === event.pointerId) open.aim = null;
    },
    true,
  );
  // Press, drag, release and native activation are phases of one pointer gesture.
  // Each phase keeps its own paint boundary while sharing the effects that press
  // began. A later press starts fresh; native timeline reassignment cannot adopt
  // an unrelated older effect into it.
  const presses = new Map();
  const heard = (event) => {
    if (!event.isTrusted || (event.type === "pointermove" && !event.buttons)) return;
    if (event.type === "pointerdown") presses.set(event.pointerId, new Set());
    if (event.type === "keydown" && !keyed) {
      const focus = focusHeld();
      if (focus && checkTypesText?.(focus))
        keyed = { focus, at: read(nativePerformance.now(), false) };
    }
    begin(
      nativePerformance.now(),
      null,
      presses.get(event.pointerId) ?? new Set(),
      event,
    );
    open.aim = aimOf(event);
    if (event.type === "click") presses.delete(event.pointerId);
  };
  // An input's credits look back to the poses it began from, so where frames left
  // changes unread, read them before any handler of the page's can move anything.
  for (const type of [
    "keydown",
    "pointerdown",
    "pointermove",
    "pointerup",
    "click",
    "wheel",
  ])
    listen(
      window,
      type,
      (event) => {
        if (deferring && event.isTrusted && (type !== "pointermove" || event.buttons))
          read(nativePerformance.now(), false);
      },
      true,
    );
  // An ancestor's listeners belong to this document's life: a frame the page removes
  // stops hearing it, so its renderings, which no frame of its own retires any more,
  // don't keep each later gesture's Event and the nodes it reached. A back-forward
  // cache return hears the ancestors again.
  const hearAncestors = () => {
    const ancestors = new AbortController();
    for (let view = window.parent; ; view = view.parent) {
      if (!hear(view, { capture: true, signal: ancestors.signal })) break;
      if (view === view.parent) break;
    }
    return () => ancestors.abort();
  };
  const hear = (view, options) => {
    let held;
    try {
      held = view.document;
    } catch {
      return false;
    }
    // A gesture has press, active movement and activation/release phases. Hover
    // supplies no geometry ownership; native click also covers keyboard activation.
    for (const type of [
      "keydown",
      "pointerdown",
      "pointermove",
      "pointerup",
      "click",
      "wheel",
    ])
      listen(held, type, heard, options);
    listen(held, "pointercancel", (event) => presses.delete(event.pointerId), options);
    return true;
  };
  if (window.parent !== window) whileShown(hearAncestors);
  // An embedding page this document cannot read, as an opaque sample's host is, sends
  // its input here only as work its port carries under that input's source, which
  // input_work_watch.js marks `carried`. The first such work opens the input's
  // rendering here, as hearing the input would have.
  window.lfInputWork.subscribe((source) => {
    if (source?.carried && !inputRenderings.has(source.event))
      begin(nativePerformance.now(), null, new Set(), source.event);
  });
  // Each finding goes to the fixture as a record, once per `key`, with every node in it
  // named.
  const reported = new Set();
  const report = (key, finding) => {
    if (reported.has(key)) return;
    reported.add(key);
    window.__leafWatchFinding(
      JSON.parse(
        JSON.stringify(finding, (_, value) =>
          value instanceof Node ? name(value) : value,
        ),
      ),
    );
  };
  const box = ({ left, top, width, height }) => ({
    left: Math.round(left),
    top: Math.round(top),
    width: Math.round(width),
    height: Math.round(height),
  });
  const by = (from, to) => [
    Math.round(to.left - from.left),
    Math.round(to.top - from.top),
  ];
  const beside = (sources, node) =>
    sources.filter((source) => source.node !== node).map((source) => name(source.node));
  // Widgets upgrade after the authored document has painted,
  // and the frame that presents the page carries every box their upgrade reshaped. The
  // page before it is presented runs until the second frame after the runtime stamps
  // `data-lf-presented` on a page that has one (runtime/readings/presentation.js). Fixing the
  // defect deletes this.
  let presented = null;
  const presentationStamp = new MutationObserver(() => {
    if (presented !== null || !document.body?.hasAttribute("data-lf-presented")) return;
    connectContinuity();
    presented = Infinity;
    nativeFrame(() =>
      nativeFrame((at) => {
        presented = at;
      }),
    );
  });
  // A hidden-tab return deliberately replaces the layout the reader left. Its
  // first refreshed presentation belongs to that return, even when the network
  // answer arrives later. Consume the runtime's boundary, never a timed grace.
  const returns = [];
  let continuityTurn = 0;
  let continuityAttached = false;
  const onContinuity = (continuous) => {
    const turn = ++continuityTurn;
    const current = returns.at(-1);
    if (!continuous) {
      if (current?.through === Infinity) return;
      returns.push({ start: nativePerformance.now(), through: Infinity });
    } else if (current?.through === Infinity) {
      nativeFrame(() =>
        nativeFrame((at) => {
          if (turn === continuityTurn) current.through = at;
        }),
      );
    }
  };
  // Which controls take text is the runtime's, read through its check API once the
  // page presents. Until that import lands, a caret key an editor handles itself
  // reads as a scroll that carried its aim, so the harness hands a page over only
  // once the watch is connected (`openPage` in `tests/e2e/harness/waits.ts`).
  let checkTypesText = null;
  let connected = Promise.resolve();
  window.lfShiftsConnected = () => connected;
  const connectContinuity = () => {
    if (
      continuityAttached ||
      !document.body?.hasAttribute("data-lf-presented") ||
      // A test page may stamp presentation without a runtime to import from.
      !document.querySelector("script[data-lf-entry]")?.dataset.lfEntry
    )
      return;
    continuityAttached = true;
    connected = followReading(onContinuity).then((typesText) => {
      checkTypesText = typesText;
    });
  };
  // Any page, Leaf's or not, presents first while the HTML parser is still adding its
  // markup: Chrome may paint a half-parsed document, such as a select before its
  // options, and the rest of the markup moves what that paint showed. That runs until
  // the second frame after the parser finishes.
  let parsed = document.readyState === "loading" ? Infinity : -Infinity;
  if (parsed === Infinity)
    listen(document, "readystatechange", () => {
      if (parsed !== Infinity || document.readyState === "loading") return;
      parsed = null;
      nativeFrame(() =>
        nativeFrame((at) => {
          parsed = at;
        }),
      );
    });
  const presenting = ({ startTime }) =>
    parsed === null ||
    startTime < parsed ||
    (document.querySelector("script[data-lf-entry]") &&
      (presented === null ||
        startTime < presented ||
        returns.some(
          ({ start, through }) => startTime >= start && startTime <= through,
        )));
  const unpresented = () =>
    presented === null &&
    renderings.length === 0 &&
    (document.activeElement ?? document.body) === document.body &&
    document.querySelector("script[data-lf-entry]") !== null;
  const permittedReflow = ({ node, previousRect, currentRect }, around, slack = 1) => {
    const element = node?.nodeType === Node.TEXT_NODE ? up(node) : node;
    if (around.length !== 3) return false;
    const regions = new Set(
      around.flatMap(({ at }) =>
        ancestryAt(element, at).filter((ancestor) => {
          const mode = paintAt(ancestor, at)?.reflow;
          return typeof mode === "string" && mode !== "append";
        }),
      ),
    );
    if (!regions.size) return false;
    const stationary = (node) => {
      const rects = around.map(({ at }) => layoutAt(node, at));
      const screen = around.map(({ at }) => boxAt(node, at));
      return (
        rects.every(Boolean) &&
        (rects.every((rect) => !moved(rect, rects[2], slack)) ||
          screen.every((rect) => !moved(rect, screen[2], slack)))
      );
    };
    // Each declaration owns its actual box. Nested regions keep every enclosing
    // guarantee, without borrowing a valid boundary to excuse an invalid one.
    for (const region of regions) {
      // Runtime ownership follows readings/passages.js `leafSurface`, including inline threads.
      if (
        !around.every(({ at }) =>
          ancestryAt(region, at).some((owner) => paintAt(owner, at)?.runtime),
        )
      )
        return false;
      const modes = around.map(({ at }) => paintAt(region, at)?.reflow);
      if (modes.some((mode) => mode !== "text" && mode !== "controls")) return false;
      if (!stationary(region)) return false;
      if (modes.includes("text")) {
        for (const { at, nodes } of around)
          for (const control of nodes)
            if (
              paintAt(control, at)?.control &&
              ancestryAt(control, at).includes(region) &&
              !(
                modes.includes("controls") &&
                around.some((step) => !readIn(step, control))
              ) &&
              !stationary(control)
            )
              return false;
      }
      const inside = (rect) =>
        around.some(({ at }) => {
          const frame = boxAt(region, at);
          return (
            rect.left >= frame.left - 1 &&
            rect.top >= frame.top - 1 &&
            rect.right <= frame.right + 1 &&
            rect.bottom <= frame.bottom + 1
          );
        });
      if (!inside(previousRect) || !inside(currentRect)) return false;
    }
    return true;
  };
  // A runtime box that declares it may widen (`data-lf-widens`), as a thread card at its
  // least width does until a long message arrives (margin-card.js), may grow at one
  // inline edge, keeping the other and its top, and carry all it holds as its words
  // take the new width. It is the one case where news may carry controls or words
  // sideways, which the user chose for a card that widens once. One that also declares
  // it may rise at its head (`data-lf-rises`), as a card over its subject does, may grow
  // at its head and its foot as it widens, by no more than the content that joined a
  // region it holds that grows at its end (`data-lf-reflow="append"`), since the
  // message that joined lifts its head too (`appendGrowth`).
  const permittedWidening = ({ node, previousRect, currentRect }, around) => {
    const element = node?.nodeType === Node.TEXT_NODE ? up(node) : node;
    if (around.length !== 3) return false;
    const first = around[0].at,
      last = around[2].at;
    const inside = (rect, frame) =>
      rect.left >= frame.left - 1 &&
      rect.top >= frame.top - 1 &&
      rect.right <= frame.right + 1 &&
      rect.bottom <= frame.bottom + 1;
    return ancestryAt(element, first).some((owner) => {
      if (!paintAt(owner, first)?.widens) return false;
      if (!ancestryAt(owner, first).some((box) => paintAt(box, first)?.runtime))
        return false;
      const from = boxAt(owner, first),
        to = boxAt(owner, last);
      // How much the regions it holds that grow at their end gained on screen, which
      // bounds how much taller a rising box may stand: the room the children that
      // joined take after the last old one, and the growth of a tail that streams
      // (`data-lf-append-tail`).
      const grown = () => {
        let by = 0;
        for (const source of around[0].nodes) {
          const was = paintAt(source, first),
            is = paintAt(source, last);
          if (
            was?.reflow !== "append" ||
            is?.reflow !== "append" ||
            !ancestryAt(source, first).includes(owner)
          )
            continue;
          const kept = was.appendChildren.filter((child) =>
            is.appendChildren.includes(child),
          );
          const tail = kept.at(-1);
          const joined = is.appendChildren
            .filter((child) => !was.appendChildren.includes(child))
            .map((child) => boxAt(child, last))
            .filter((box) => box && box.bottom > box.top);
          const start = tail ? boxAt(tail, last)?.bottom : boxAt(source, last)?.top;
          if (joined.length && start !== undefined)
            by += Math.max(...joined.map((box) => box.bottom)) - start;
          const before = tail && paintAt(tail, first)?.appendTail && boxAt(tail, first),
            after = before && boxAt(tail, last);
          if (after)
            by += Math.max(0, after.bottom - after.top - (before.bottom - before.top));
        }
        return by;
      };
      return (
        Boolean(from && to) &&
        (Math.abs(to.top - from.top) < 1 ||
          (paintAt(owner, first)?.rises &&
            to.top < from.top &&
            from.bottom - to.bottom < 1 &&
            to.bottom - to.top - (from.bottom - from.top) < grown() + 1)) &&
        to.right - to.left - (from.right - from.left) >= 1 &&
        (Math.abs(to.left - from.left) < 1 || Math.abs(to.right - from.right) < 1) &&
        inside(previousRect, from) &&
        inside(currentRect, to)
      );
    });
  };
  // Append declarations own a source, not all motion in a container. The retained
  // prefix proves that growth came after the old children; unchanged old boxes keep
  // a fold or a rewritten message from borrowing that growth. Only its normal-flow
  // followers in the same stationary runtime scrollport or floating container may
  // be carried by it. A container sized to what it holds grows at its foot with
  // that growth, keeping
  // every other edge, and counts as stationary.
  //
  // A scrollport that declares it stands on its foot (`data-lf-rises`), as the floating
  // panel's thread view stands on its row and a margin card on the edge it holds
  // (margin-card.js), instead rises at its head as it grows with that growth,
  // keeping its sides. It may grow at its foot too, by the rest: a margin card held by
  // its top grows down to the window's foot and rises for the rest in one frame. Its
  // rise and its foot's growth together come to no more than the growth. Its
  // holdings are then
  // read from its head, which carries them all up by its rise, and so does every box
  // standing on its foot with it (its stand): what stands in that stand above the
  // scrollport, such as the view's name, rises with it by the same distance and no
  // more. This is the one place news may carry what is read without a gesture (the
  // user's choices, recorded in `panel/panel.ts`'s header, where an answer
  // the user waits for grows the panel's thread view, and in margin-card.js's header,
  // where news lifts a margin card's head as it holds its foot or its reply box's top,
  // or rises beside its subject). A port whose floating surface switched planes in
  // the step, as a margin card does when it grows past the window's foot, is judged
  // net of the switch, which `floating_plane` credits, and by what it declares after
  // the switch.
  //
  // The page's own flow is a port for one thread: the one the user is on. Its news joins
  // below what they read, and its reply box and the page after it move down (the user's
  // choice, recorded in records/thread/deferred-updates.js). Focus in its reply box keeps the
  // box still instead.
  const growsUnder = (on, source, at) =>
    Boolean(on) &&
    !on.closest(".lf-thread-reply") &&
    ancestryAt(on, at).some(
      (owner) =>
        owner.hasAttribute("data-lf-thread") && ancestryAt(source, at).includes(owner),
    );
  const appendGrowth = (around, animations = []) => {
    if (around.length !== 3) return [];
    const first = around[0].at,
      last = around[2].at;
    // How far a standing scrollport's head has risen by `at`, which its holdings'
    // layout coordinates are read net of.
    let lift = () => 0;
    const read = (node, at, screen = false) => {
      if (screen) return standing(node, at);
      const rect = restingLayout(node, at);
      if (!rect) return rect;
      const by = lift(at);
      return { ...rect, top: rect.top - by, bottom: rect.bottom - by };
    };
    const stable = (node, screen = false) => {
      const rects = around.map(({ at }) => read(node, at, screen));
      return rects.every(Boolean) && rects.every((rect) => !moved(rects[0], rect));
    };
    // Whether `node` keeps every edge but its foot, which grows by no more than `by`.
    const footGrowth = (node, by, screen = false) => {
      const rects = around.map(({ at }) => read(node, at, screen));
      return (
        rects.every(Boolean) &&
        rects.every(
          (rect) =>
            ["left", "right", "top"].every(
              (edge) => Math.abs(rect[edge] - rects[0][edge]) < 1,
            ) &&
            rect.bottom - rects[0].bottom > -1 &&
            rect.bottom - rects[0].bottom < by + 1,
        )
      );
    };
    // How far the switch of a floating surface's plane (`floating_plane`) moved the
    // port and what it holds. A margin card that grew past the window's foot switches
    // to the window's plane in the same step as it grows on, so its rise and its foot
    // are judged net of that move, which the plane credit already takes away.
    let placed = 0,
      placedOwner = null;
    // The reply row a send uncovers, null where it uncovers none. The sent message can
    // start over the row its words left and come up off it as it grows
    // (records/thread/answers.ts, `settleSent`), so the port grows by what it uncovers
    // too, and stands on that row's foot.
    let uncovers = null;
    const foot = (at) => restingBox(uncovers, at)?.bottom ?? -Infinity;
    const placement = (node) =>
      placedOwner && ancestryAt(node, last).includes(placedOwner) ? placed : 0;
    // `node`'s box on screen at `at`, net of its placement.
    const standing = (node, at) => {
      const rect = restingBox(node, at);
      const by = at === last ? placement(node) : 0;
      return (
        rect && {
          left: rect.left,
          right: rect.right,
          top: rect.top - by,
          bottom: Math.max(rect.bottom, foot(at)) - by,
        }
      );
    };
    // How far `node`'s foot moved down on screen, net of its placement.
    const drop = (node) => standing(node, last).bottom - standing(node, first).bottom;
    // Whether `node` keeps its sides while its head rises and its foot holds or
    // grows, net of its placement; how far the head rose, or 0. A rising port's growth
    // bounds the two together.
    const headRise = (node) => {
      const rects = around.map(({ at }) => standing(node, at));
      if (!rects.every(Boolean)) return 0;
      const rise = rects[0].top - rects[2].top;
      return rise > 1e-3 &&
        rects.every(
          (rect) =>
            ["left", "right"].every(
              (edge) => Math.abs(rect[edge] - rects[0][edge]) < 1,
            ) &&
            rect.bottom - rects[0].bottom > -1 &&
            rects[0].top - rect.top > -1 &&
            rects[0].top - rect.top < rise + 1,
        )
        ? rise
        : 0;
    };
    return around[0].nodes.flatMap((source) => {
      lift = () => 0;
      placed = 0;
      placedOwner = null;
      const readings = around.map(({ at }) => paintAt(source, at));
      if (!readings.every((paint) => paint?.reflow === "append")) return [];
      // A floating container owns its following controls even when it clips
      // without scrolling, or temporarily exposes its contents during motion. A box
      // that scrolls only sideways, as a diff's code does, grows down with what it
      // holds.
      const containsAppend = (owner, at) => {
        const paint = paintAt(owner, at);
        return (
          (paint?.scrollportY && !paint.sideways) ||
          ["fixed", "absolute"].includes(paint?.position)
        );
      };
      const port =
        ancestryAt(source, first).find(
          (owner) => owner !== source && containsAppend(owner, first),
        ) ?? document.scrollingElement;
      // A card that switches to standing on its foot declares that it rises only from
      // the switch on, so a port the switch moved is read by its declaration after it.
      if (paintAt(port, last)?.rises)
        for (const term of scrollMotion(port, first, last, animations).terms ?? [])
          if (term.branch === "floating_plane" && term.axis === "top") {
            placed += term.amount;
            placedOwner = term.owner;
          }
      // The reply, with what the surface pads it by. A card's wrapper draws no box.
      const row = [
        ...(source
          .closest(":has(.lf-thread-reply)")
          ?.querySelectorAll(":scope > :has(.lf-thread-reply), .lf-thread-reply") ??
          []),
      ].find((el) => restingBox(el, first)?.height);
      // How much of the row the thread's turns stand over.
      const over = (at) => {
        const turns = restingBox(source, at),
          under = restingBox(row, at);
        return under && under.left < turns.right && turns.left < under.right
          ? Math.max(0, turns.bottom - under.top)
          : 0;
      };
      const uncovered = Math.max(0, over(first) - over(last));
      uncovers = uncovered ? row : null;
      const rise =
        placed || around.every(({ at }) => paintAt(port, at)?.rises)
          ? headRise(port)
          : 0;
      if (rise || placed) {
        const head = restingBox(port, first).top;
        lift = (at) => restingBox(port, at).top - head;
      }
      // Hidden checkpoints may disappear when their visible tail becomes an answer.
      // Only children with a box contribute to the prefix whose geometry we protect.
      const children = readings.map((paint, index) =>
        paint.appendChildren.filter((child) => {
          const box = read(child, around[index].at);
          return box && box.bottom - box.top >= 0.5;
        }),
      );
      const before = children[0],
        after = children[2];
      const prior = read(source, first),
        next = read(source, last);
      if (!prior || !next || next.bottom - prior.bottom <= 1e-3) return [];
      const grown = next.bottom - prior.bottom;
      // The end grows: children join after the old ones, which keep their boxes, or,
      // where none joins, the last old one grows at its foot where it declares itself
      // the region's growing tail (`data-lf-append-tail`), as a thread's working
      // message does, taking a longer step.
      // A tail may also give way to what it stood for, as the working message does to
      // the answer: it leaves, the others keep their boxes, and what joins stands
      // from where it stood.
      const tail = before.at(-1);
      const tailBox = tail && read(tail, first);
      const replaced =
        Boolean(tailBox) &&
        paintAt(tail, first)?.appendTail &&
        !after.includes(tail) &&
        after.length >= before.length &&
        before
          .slice(0, -1)
          .every(
            (child, i) =>
              children.every((nodes) => nodes[i] === child) && stable(child),
          ) &&
        after.slice(before.length - 1).every((child) => {
          const box = read(child, last);
          return box && box.top >= tailBox.top - 1;
        });
      const tailGrowing = (child) => {
        // Read before the growth: a tail may drop the mark in the render that grows it.
        if (!paintAt(child, first)?.appendTail) return false;
        const fromBox = read(child, first),
          toBox = read(child, last);
        if (!fromBox || !toBox) return false;
        // The tail's own growth is the region's whole growth.
        const delta = toBox.bottom - fromBox.bottom;
        if (delta <= 1e-3 || Math.abs(delta - grown) >= 1) return false;
        if (footGrowth(child, delta)) return true;
        // An unfolding tail may also shift its top down by its own active margin animation.
        const own = animations.filter(
          (animation) => continued(animation).effect?.target === child,
        );
        const margin = own.length ? animationMotion(child, first, last, own).top : 0;
        return (
          margin > 1e-3 &&
          Math.abs(toBox.left - fromBox.left) < 1 &&
          Math.abs(toBox.right - fromBox.right) < 1 &&
          Math.abs(toBox.top - fromBox.top - margin) < 1
        );
      };
      if (
        !before.length ||
        (!replaced &&
          (after.length < before.length ||
            !before.every(
              (child, i) =>
                children.every((nodes) => nodes[i] === child) &&
                (after.length === before.length && i === before.length - 1
                  ? tailGrowing(child)
                  : stable(child)),
            ))) ||
        !footGrowth(source, grown)
      )
        return [];
      const onPage = port === document.scrollingElement;
      if (
        !around.every(
          ({ at }) =>
            ancestryAt(source, at).includes(port) &&
            (onPage || containsAppend(port, at)) &&
            ancestryAt(onPage ? source : port, at).some(
              (owner) => paintAt(owner, at)?.runtime,
            ) &&
            ancestryAt(source, at)
              .slice(1, ancestryAt(source, at).indexOf(port) + 1)
              .every((owner) => !paintAt(owner, at)?.reflow),
        ) ||
        !(onPage
          ? around.every(({ at, on }) => growsUnder(on, source, at))
          : stable(port, true) ||
            footGrowth(port, grown + uncovered, true) ||
            (rise && rise + drop(port) < grown + uncovered + 1))
      )
        return [];
      // The boxes standing on their foot with a rising port, each risen and grown
      // down as far.
      let stand = port;
      if (rise)
        for (const owner of ancestryAt(port, first).slice(1)) {
          const ownerRise = headRise(owner);
          if (
            !ownerRise ||
            Math.abs(ownerRise - rise) >= 1 ||
            Math.abs(drop(owner) - drop(port)) >= 1
          )
            break;
          stand = owner;
        }
      if (
        rise &&
        !ancestryAt(stand, first).some((owner) => paintAt(owner, first)?.runtime)
      )
        return [];
      return [
        {
          source,
          port,
          // What follows the turns starts where they stood over it, and moves by what
          // they uncover of it too.
          bottom: prior.bottom - over(first),
          by: grown + uncovered,
          rise,
          placed: placement(port),
          placedOwner,
          stand,
          head: restingBox(port, first).top,
        },
      ];
    });
  };
  const restingBox = boxAt;
  const restingLayout = layoutAt;
  // How far the append growth `growth` carried `node` between `around`'s frames, in
  // layout pixels, where that carry is its whole move; otherwise nothing.
  const permittedAppend = (
    node,
    previousRect,
    currentRect,
    around,
    growth,
    motion = { left: 0, top: 0 },
  ) => {
    const first = around[0].at,
      last = around[2].at;
    const element = node.nodeType === Node.TEXT_NODE ? up(node) : node;
    const ancestry = around.map(({ at }) => ancestryAt(element, at));
    const before = restingLayout(node, first),
      after = restingLayout(node, last);
    if (!before || !after) return false;
    const carries = growth.filter(
      ({ source, port, bottom }) =>
        ancestry.every(
          (parents) => parents.includes(port) && !parents.includes(source),
        ) && before.top >= bottom - 1,
    );
    let by = carries.reduce((sum, each) => sum + each.by, 0);
    // A standing port's rise carries all it holds, and what stands above it in its
    // stand, as its placement does too.
    const rise = growth
      .filter(
        ({ port, stand, head }) =>
          ancestry.every((parents) => parents.includes(port)) ||
          (ancestry.every((parents) => parents.includes(stand)) &&
            restingBox(node, first).bottom <= head + 1),
      )
      .reduce(
        (sum, each) =>
          sum +
          each.rise -
          (ancestry.every((parents) => parents.includes(each.placedOwner))
            ? each.placed
            : 0),
        0,
      );
    if (!by && !rise) return false;
    // A following sticky row receives that carry only until its unchanged inset
    // meets the scrollport's padded content edge. Its descendants keep that exact
    // clamped carry, so extra motion remains an independent finding. A box that sticks
    // only sideways takes the whole carry.
    const sticky = ancestry[2].find((owner) => {
      const paint = paintAt(owner, last);
      return (
        paint?.position === "sticky" &&
        (paint.stickyTop !== null || paint.stickyBottom !== null)
      );
    });
    if (sticky) {
      const binding = paintAt(sticky, first);
      if (
        !around.every(({ at }) => {
          const paint = paintAt(sticky, at);
          return (
            paint?.position === "sticky" &&
            paint.stickyTop === binding.stickyTop &&
            paint.stickyBottom === binding.stickyBottom
          );
        })
      )
        return false;
      const port = ancestryAt(sticky, last).find(
        (owner) => owner !== sticky && paintAt(owner, last)?.scrollportY,
      );
      if (!carries.every((each) => each.port === port)) return false;
      const prior = restingLayout(sticky, first),
        paint = paintAt(sticky, last),
        portPaint = paintAt(port, last),
        portBox = boxAt(port, last),
        portLayout = layoutAt(port, last);
      const edge = (side, inset) =>
        portLayout.top +
        portPaint[side] -
        portBox.top +
        viewportScroll(port, last).top +
        viewportScroll(port, last, { left: 0, top: inset }).top;
      const padTop = port === document.scrollingElement ? 0 : portPaint.paddingTop;
      const padBottom =
        port === document.scrollingElement ? 0 : portPaint.paddingBottom;
      if (paint.stickyTop !== null)
        by =
          Math.max(prior.top + by, edge("clipTop", padTop + paint.stickyTop)) -
          prior.top;
      if (paint.stickyBottom !== null)
        by =
          Math.min(
            prior.bottom + by,
            edge("clipBottom", -padBottom - paint.stickyBottom),
          ) - prior.bottom;
    }
    // Compare each fragment in its retained layout coordinates. A carried container
    // cannot excuse an extra move or repacking by one of its descendants. A text's
    // words may change as it is carried, as a message's state does, so its fragment's
    // end is its own; where it starts is not. A region that grows at its end keeps that
    // growth as it is carried, so its foot is its own too.
    const priorBox = boxAt(node, first),
      nextBox = boxAt(node, last);
    const edges =
      node.nodeType === Node.TEXT_NODE
        ? ["left", "top", "bottom"]
        : paintAt(node, first).reflow === "append"
          ? ["left", "right", "top"]
          : ["left", "right", "top", "bottom"];
    const carry = { left: 0, top: by - rise };
    return edges.every((edge) => {
      const axis = edge === "left" || edge === "right" ? "left" : "top";
      const prior = previousRect[edge] - priorBox[axis] + before[axis];
      const next = currentRect[edge] - nextBox[axis] + after[axis];
      return Math.abs(next - prior - motion[axis] - carry[axis]) < 1;
    })
      ? carry
      : null;
  };
  const paintState = (node, rect, at) => {
    const own = paintAt(node, at);
    if (!own.shown || own.visibility !== "visible" || own.opacity === "0")
      return { paintable: false, visible: false };
    let left = Math.max(0, rect.left),
      top = Math.max(0, rect.top);
    let right = Math.min(innerWidth, rect.right),
      bottom = Math.min(innerHeight, rect.bottom);
    let escaped = false,
      containing = null;
    for (
      let parent = own.reading ? own.parent : node;
      parent instanceof Element;
      parent = paintAt(parent, at)?.parent
    ) {
      const style = paintAt(parent, at);
      if (style.opacity === "0") return { paintable: false, visible: false };
      if (style.shapeLeft !== null) {
        left = Math.max(left, style.shapeLeft);
        right = Math.min(right, style.shapeRight);
        top = Math.max(top, style.shapeTop);
        bottom = Math.min(bottom, style.shapeBottom);
      }
      if (escaped && parent === containing) escaped = false;
      if (!escaped && parent !== node) {
        if (style.clipsX) {
          left = Math.max(left, style.clipLeft);
          right = Math.min(right, style.clipRight);
        }
        if (style.clipsY) {
          top = Math.max(top, style.clipTop);
          bottom = Math.min(bottom, style.clipBottom);
        }
      }
      if (
        !escaped &&
        style.block !== undefined &&
        ["fixed", "absolute"].includes(style.position)
      ) {
        escaped = true;
        containing = style.block;
      }
    }
    const visible = right > left && bottom > top;
    // What the node paints, which a clipping ancestor such as an ellipsis's box cuts,
    // and a clip-path on it or any box holding it (`shapeClip`): the glyphs past it are
    // not painted, so they cannot leave a region.
    return {
      paintable: true,
      visible,
      painted: visible ? { left, top, right, bottom } : rect,
    };
  };
  // Chrome signals a changed painted frame; actual reading/control geometry decides
  // motion. A container can grow at one edge while all protected landmarks stand.
  // Null or decorative pseudo sources do not override those landmark readings.
  const credit = (motion, branch, owner, axis, amount, inputs) => {
    motion[axis] += amount;
    motion.terms.push({ branch, owner, axis, amount, inputs });
  };
  // How far `moved` lies within `[0, travel]` (direction-preserving), or null when
  // `travel` is negligible or `moved` falls outside the 1px rounding margin.
  const clampTravel = (moved, travel) => {
    if (Math.abs(travel) <= 1e-3) return null;
    const low = Math.min(0, travel),
      high = Math.max(0, travel);
    if (moved < low - 1 || moved > high + 1) return null;
    return Math.min(high, Math.max(low, moved));
  };
  const nativeScrollMotion = (node, from, to) => {
    const element = node.nodeType === Node.TEXT_NODE ? up(node) : node;
    const sticky = ancestryAt(element, to).find(
      (owner) => paintAt(owner, to)?.position === "sticky",
    );
    const motion = { left: 0, top: 0, terms: [] };
    if (!sticky) return motion;
    const before = boxAt(sticky, from),
      after = boxAt(sticky, to);
    if (!before || !after) return motion;
    for (const axis of ["left", "top"]) {
      const ancestors = ancestryAt(sticky, to);
      const fixed = ancestors.findIndex(
        (owner) =>
          paintAt(owner, from)?.position === "fixed" ||
          paintAt(owner, to)?.position === "fixed",
      );
      // A sticky header inside a floating surface is carried by that surface,
      // not by the document scroll outside its fixed containing block.
      const carrying = fixed < 0 ? ancestors : ancestors.slice(0, fixed + 1);
      const sources = carrying.flatMap((owner) => {
        const prior = scrollAt(owner, from),
          next = scrollAt(owner, to);
        return prior && next
          ? [
              {
                source: owner,
                before: prior,
                after: next,
                viewport: viewportScroll(owner, to, {
                  left: next.left - prior.left,
                  top: next.top - prior.top,
                }),
              },
            ]
          : [];
      });
      const scroll = sources.reduce((sum, source) => sum + source.viewport[axis], 0);
      const shifted = after[axis] - before[axis];
      // Scroll carries the sticky owner on that axis, through at most its native
      // scroll delta. Descendants retain their local position relative to it.
      const amount = clampTravel(shifted, -scroll);
      if (amount !== null)
        credit(motion, "sticky_scroll", sticky, axis, amount, {
          before,
          after,
          scroll,
          sources,
          fixed_boundary: fixed < 0 ? null : ancestors[fixed],
        });
    }
    return motion;
  };
  const writtenPoint = (selection, axis, size = selection.size) =>
    selection.point[axis] -
    (selection.edges[axis] === axis ? 0 : size[axis === "left" ? "width" : "height"]);
  // How far `anchor` traveled by scrolling alone while `node`, a box it carries, kept
  // its offset from it between `from` and `to`. Chrome applies an anchor's scroll to
  // what it carries in the next rendering update, after the frame's callbacks, where
  // the watch reads, so a reading that finds the anchor scrolled can find the box
  // where the anchor stood at the frame before, whatever a script wrote to the box
  // meanwhile. Readings between frames, as a paint entry's delivery takes, find the
  // anchor scrolled and the box not yet, so the frame after them can too. So the node
  // at each end may stand by the anchor as it stood then, or as it stood before a
  // reading since the previous frame moved it: the reading at that end, or the one
  // that last placed the node, which precedes the end where the anchor scrolled again
  // before the node caught up. The first pairing that keeps the node's offset, the
  // anchor keeping its layout place, answers; null where the node or the anchor moved
  // otherwise.
  const laggedTravel = (node, anchor, from, to, axis) => {
    const ends = (at) => {
      const samples = placed.get(anchor) ?? [];
      const times = [at];
      for (const read of new Set([at, readingAt(node, at)?.at ?? at])) {
        const i = samples.findLastIndex((item) => item.at <= read);
        const before = Math.max(samples[i - 1]?.at, retainedFrom);
        // The anchor moved at `read` or since the frame before it.
        const frame = frames.findLast((entry) => entry.at < read)?.at;
        const moved = samples[i]?.at === read || samples[i]?.at > frame;
        if (moved && before < read) times.push(before);
      }
      return times;
    };
    const offset = (at, by) => boxAt(node, at)?.[axis] - boxAt(anchor, by)?.[axis];
    const place = (at) => layoutAt(anchor, at)?.[axis];
    for (const end of ends(to))
      for (const start of ends(from)) {
        const amount =
          boxAt(anchor, end)?.[axis] -
          boxAt(anchor, start)?.[axis] -
          (place(end) - place(start));
        if (
          Math.abs(amount) > 1e-3 &&
          Math.abs(offset(to, end) - offset(from, start)) < 1 &&
          Math.abs(place(end) - place(start)) < 1
        )
          return { start, end, amount };
      }
    return null;
  };
  const scrollMotion = (node, from, to, animations = []) => {
    const motion = nativeScrollMotion(node, from, to);
    const element = node.nodeType === Node.TEXT_NODE ? up(node) : node;
    const anchored = { left: false, top: false };
    const ancestors = ancestryAt(element, to);
    let crossesFixed = false,
      crossesViewportFixed = false;
    const matchesAttachment = (a, b) =>
      Boolean(a && b) &&
      a.tenure === b.tenure &&
      a.subject === b.subject &&
      a.anchor === b.anchor;
    for (const owner of ancestors) {
      const selections = floating.get(owner);
      const was = selections?.findLast((reading) => reading.at <= from)?.selection;
      const now = selections?.findLast((reading) => reading.at <= to)?.selection;
      const sameAttachment = !crossesFixed && matchesAttachment(was, now);
      if (sameAttachment && was.frame && was.frame === now.frame) {
        const before = readingAt(owner, from)?.nativeOrigin;
        const after = readingAt(owner, to)?.nativeOrigin;
        const afterBox = boxAt(now.frame, to);
        const beforeLayout = layoutAt(was.frame, from);
        const afterLayout = layoutAt(now.frame, to);
        // Step through the holder's own readings rather than every frame's: a limiter
        // that writes its point in answer to a scroll before or after the frame that
        // drew it, but no later than the holder follows that scroll, lands in the same
        // step as the travel it answers. Chrome can scroll the frame a frame or two
        // before it carries the anchored holder, and a change of the holder's own,
        // such as a card growing into place, can give it a reading in between. At that
        // reading the holder's camera still stands apart from its frame, so the step
        // stays open until the camera follows the scroll. A camera within a pixel of
        // its frame has followed it: layout can round the two a fraction apart. A
        // surface in the document follows its frame at once, but its solver hears a
        // scroll that a frame's callback made only in the next frame, so its step stays
        // open until a reading finds its frame where the last frame did.
        const readings = (placed.get(owner) ?? []).filter(
          (reading) => reading.at > from && reading.at < to,
        );
        const follows = (reading, axis) => {
          const last = frames.findLast((entry) => entry.at < reading.at)?.at;
          const camera = paintAt(owner, reading.at)?.rides
            ? boxAt(was.frame, last ?? reading.at)?.[axis]
            : reading.nativeOrigin?.[axis];
          const frame = boxAt(was.frame, reading.at)?.[axis];
          return (
            !Number.isFinite(camera) ||
            !Number.isFinite(frame) ||
            Math.abs(camera - frame) < 1
          );
        };
        for (const axis of ["left", "top"]) {
          const times = [
            from,
            ...readings
              .filter((reading) => follows(reading, axis))
              .map((reading) => reading.at),
            to,
          ];
          if (
            !Number.isFinite(before?.[axis]) ||
            !Number.isFinite(after?.[axis]) ||
            !afterBox ||
            !beforeLayout ||
            !afterLayout ||
            Math.abs(beforeLayout[axis] - afterLayout[axis]) >= 1
          )
            continue;
          // An attachment limiter can release or constrain the same page-plane
          // surface as its target scrolls. Sum each step's bounded credit against
          // the frame's pure scroll travel so later unpermitted drift cannot spend
          // an earlier frame's scroll, nor can a reversing scroll drop it.
          let hadTravel = false;
          let credited = 0;
          let valid = true;
          for (let i = 1; i < times.length; i++) {
            const t0 = times[i - 1],
              t1 = times[i];
            const s0 = selections.findLast((r) => r.at <= t0)?.selection;
            const s1 = selections.findLast((r) => r.at <= t1)?.selection;
            const b0 = boxAt(was.frame, t0),
              b1 = boxAt(was.frame, t1);
            const l0 = layoutAt(was.frame, t0),
              l1 = layoutAt(was.frame, t1);
            if (
              !matchesAttachment(s0, was) ||
              !matchesAttachment(s1, was) ||
              s0.frame !== was.frame ||
              s1.frame !== was.frame ||
              !b0 ||
              !b1 ||
              !l0 ||
              !l1 ||
              Math.abs(l1[axis] - l0[axis]) >= 1
            ) {
              valid = false;
              break;
            }
            // The first step starts where the holder stood rather than where its frame
            // did: travel the frame made before `from` that the holder had not yet
            // followed is still the travel a point written in this run answers.
            const start = i === 1 ? before[axis] : b0[axis];
            const stepTravel = b1[axis] - start - (l1[axis] - l0[axis]);
            if (Math.abs(stepTravel) <= 1e-3) continue;
            hadTravel = true;
            const stepPlaced =
              writtenPoint(s1, axis) - writtenPoint(s0, axis) + stepTravel;
            const stepCredit = clampTravel(stepPlaced, stepTravel);
            if (stepCredit !== null) credited += stepCredit;
          }
          // The steps credit travel up to the frame's box at `to`; the holder lags
          // it by the same frame the camera does, so add the camera's lag there.
          const lag = after[axis] - afterBox[axis];
          if (!valid || (!hadTravel && Math.abs(lag) <= 1e-3)) continue;
          const amount = credited + lag;
          credit(motion, "native_camera", owner, axis, amount, {
            before,
            after,
            before_layout: beforeLayout,
            after_layout: afterLayout,
            before_selection: was,
            after_selection: now,
            crosses_fixed: crossesFixed,
            credited,
            lag,
          });
          // Mark the axis owned even on a 0-credit limiter hold so `native_anchor`
          // below does not credit raw scroll over a stationary clamped surface.
          anchored[axis] = true;
        }
      }
      if (sameAttachment && was.plane !== now.plane) {
        // Credit only the plane switch itself: read the first sample on `now.plane`
        // after `from`, and stand both planes' points at the size it was solved at, so
        // size growth before or after the switch (credited by appendGrowth on its own
        // step) is not double-counted across multi-frame runs.
        const switched = selections.find(
          (reading) =>
            reading.at > from &&
            reading.at <= to &&
            reading.selection?.plane === now.plane &&
            reading.selection.tenure === was.tenure &&
            reading.selection.subject === was.subject &&
            reading.selection.anchor === was.anchor,
        ) ?? { at: to, selection: now };
        // A selection's point is measured from its frame's box: the subject anchor's
        // in the page's plane, the holding region's in a region's, the window's in
        // the window's.
        const origin = (selection, time) => {
          if (!selection.frame) return { left: 0, top: 0 };
          const source = boxAt(selection.frame, time);
          const retained = readingAt(owner, time);
          return (
            source && {
              left: retained?.nativeOrigin?.left ?? source.left,
              top: retained?.nativeOrigin?.top ?? source.top,
              camera: retained?.nativeOrigin ?? null,
              frame: source,
            }
          );
        };
        const before = origin(was, from),
          after = origin(switched.selection, switched.at);
        if (before && after) {
          for (const axis of ["left", "top"]) {
            if (anchored[axis]) continue;
            const predicted = (selection, frame) =>
              writtenPoint(selection, axis, switched.selection.size) + frame[axis];
            const beforePoint = predicted(was, before),
              afterPoint = predicted(switched.selection, after);
            credit(motion, "floating_plane", owner, axis, afterPoint - beforePoint, {
              before: was,
              after: switched.selection,
              before_origin: before,
              after_origin: after,
              crosses_fixed: crossesFixed,
              same_attachment: sameAttachment,
              before_point: beforePoint,
              after_point: afterPoint,
            });
            anchored[axis] = true;
          }
        }
      }
      const prior = paintAt(owner, from),
        next = paintAt(owner, to);
      const anchor = prior?.anchor;
      if (anchor && anchor === next?.anchor && !crossesViewportFixed) {
        // Native anchor layout can follow its scroller in the next frame. Credit the
        // anchor's travel the node kept its place by (`laggedTravel`), and failing that,
        // source scrolling or owned translation between `from` and `to`.
        const before = boxAt(anchor, from),
          after = boxAt(anchor, to);
        const beforeLayout = layoutAt(anchor, from),
          afterLayout = layoutAt(anchor, to);
        if (before && after && beforeLayout && afterLayout) {
          const carried = nativeScrollMotion(anchor, from, to);
          // An anchored surface follows its source's owned native translation too.
          // Effects on a shared ancestor already carry the surface itself, so only the
          // source's independent effects belong to this placement credit.
          const owners = ancestryAt(owner, to);
          const translated = animationMotion(
            anchor,
            from,
            to,
            animations.filter((animation) => !owners.includes(animation.effect.target)),
          );
          for (const [axis, held] of [
            ["left", "anchorX"],
            ["top", "anchorY"],
          ]) {
            if (!prior[held] || !next[held] || anchored[axis]) continue;
            const lag = laggedTravel(node, anchor, from, to, axis);
            if (lag) {
              credit(motion, "native_anchor", owner, axis, lag.amount, {
                anchor,
                ...lag,
              });
              anchored[axis] = true;
              continue;
            }
            const layoutStable =
              Math.abs(afterLayout[axis] - beforeLayout[axis] - translated[axis]) < 1;
            const amount = layoutStable
              ? after[axis] -
                before[axis] -
                (afterLayout[axis] - beforeLayout[axis]) +
                translated[axis]
              : carried[axis] + translated[axis];
            if (Math.abs(amount) <= 1e-3) continue;
            credit(motion, "native_anchor", owner, axis, amount, {
              anchor,
              before,
              after,
              before_layout: beforeLayout,
              after_layout: afterLayout,
              layout_stable: layoutStable,
              sticky_terms: carried.terms,
              animation_terms: translated.terms,
            });
            anchored[axis] = true;
          }
        }
      }
      if (prior?.position === "fixed" || next?.position === "fixed") {
        crossesFixed = true;
        if (
          (prior?.position === "fixed" && !prior.block) ||
          (next?.position === "fixed" && !next.block)
        )
          crossesViewportFixed = true;
      }
    }
    return motion;
  };
  // Only an unchanged trajectory can explain native source travel. Replacing all
  // translation keyframes by the same offset changes its placement origin, not
  // that trajectory; every other keyframe field must retain its meaning.
  const translationRebase = (property, before, after) => {
    if (before.length !== after.length || !before.length) return null;
    let delta = null;
    for (const [i, prior] of before.entries()) {
      const next = after[i];
      const metadata = (frame) =>
        JSON.stringify(
          Object.fromEntries(Object.entries(frame).filter(([key]) => key !== property)),
        );
      if (metadata(prior) !== metadata(next)) return null;
      if (!(property in prior) || !(property in next)) return null;
      const was = animationTranslation(property, prior[property]);
      const now = animationTranslation(property, next[property]);
      if (!was || !now) return null;
      const by = { left: now.left - was.left, top: now.top - was.top };
      if (
        delta &&
        (Math.abs(delta.left - by.left) > 0.01 || Math.abs(delta.top - by.top) > 0.01)
      )
        return null;
      delta = by;
    }
    return delta;
  };
  const viewportTranslation = (property, before, after, by) => {
    // Animated transforms translate in their target's local basis. The individual
    // `translate` applies outside the target's own transform, rotate and scale, so
    // like physical insets and margins it translates in its parent's basis with its
    // own CSS zoom. Every effect uses this same viewport conversion, and a changed
    // basis cannot explain translation with the earlier coordinate system.
    const key = property === "transform" ? "transform" : "layout";
    const axes = before.axes[key];
    if (JSON.stringify(axes) !== JSON.stringify(after.axes[key])) return null;
    return {
      left: by.left * axes.x.x + by.top * axes.y.x,
      top: by.left * axes.x.y + by.top * axes.y.y,
    };
  };
  const scrollEffectMotion = (property, before, after, from, to, by) => {
    const was = before.scroll,
      now = after.scroll;
    if (
      !was ||
      !now ||
      ["timeline", "effect", "target", "source", "subject", "axis", "signature"].some(
        (key) => was[key] !== now[key],
      )
    )
      return null;
    const localRebase = translationRebase(property, before.keyframes, after.keyframes);
    if (!localRebase) return null;
    const rebase = viewportTranslation(property, before, after, localRebase);
    if (!rebase) return null;
    const prior = scrollAt(was.source, from),
      next = scrollAt(was.source, to);
    if (!prior || !next) return null;
    const source = viewportScroll(was.source, from, {
      left: was.axis === "x" ? prior.left - next.left : 0,
      top: was.axis === "y" ? prior.top - next.top : 0,
    });
    const carried = { left: by.left - rebase.left, top: by.top - rebase.top };
    const travel = Math.hypot(source.left, source.top);
    if (!travel) return null;
    const along = (carried.left * source.left + carried.top * source.top) / travel;
    const across = (carried.left * source.top - carried.top * source.left) / travel;
    return Math.abs(across) < 1 && along >= -0.01 && along <= travel + 0.01
      ? {
          motion: carried,
          rebase,
          source,
          travel,
          along,
          across,
          before_scroll: prior,
          after_scroll: next,
        }
      : null;
  };
  // A reading kept for the task that takes it. Each moved box a credit is weighed for
  // asks the same questions of the same animations and ancestors, and nothing the watch
  // does in one task restyles the page or edits an effect, so an answer read once holds
  // until the task ends.
  const forTask = (read) => {
    let kept = null;
    return (key) => {
      if (!kept) {
        kept = new Map();
        endOfTask(() => {
          kept = null;
        });
      }
      if (!kept.has(key)) kept.set(key, read(key));
      return kept.get(key);
    };
  };
  const effectProperties = forTask(animationProperties);
  // Reflow belongs to the layout the size animation started in. Its final task may
  // reparent or hide the folded box before this paint is judged.
  const inFlow = (element, at) => {
    const style = paintAt(element, at);
    return (
      style && !["absolute", "fixed"].includes(style.position) && style.float === "none"
    );
  };
  const boxParent = (element, at) => {
    let parent = paintAt(element, at)?.parent;
    while (parent && paintAt(parent, at)?.display === "contents")
      parent = paintAt(parent, at)?.parent;
    return parent;
  };
  // Retain DOM sibling order as well as ancestry. Named slots can reorder those
  // siblings visually; this has the same limit as compareDocumentPosition did.
  const followsAt = (branch, follower, at) => {
    const ancestors = new Set();
    for (let node = follower; node; node = paintAt(node, at)?.domParent)
      ancestors.add(node);
    let before = branch;
    while (
      paintAt(before, at)?.domParent &&
      !ancestors.has(paintAt(before, at).domParent)
    )
      before = paintAt(before, at).domParent;
    const parent = paintAt(before, at)?.domParent;
    if (!parent) return false;
    let after = follower;
    while (after && paintAt(after, at)?.domParent !== parent)
      after = paintAt(after, at)?.domParent;
    if (!after) return false;
    for (let next = paintAt(before, at)?.next; next; next = paintAt(next, at)?.next)
      if (next === after) return true;
    return false;
  };
  // Why `element` doesn't move with `box`, its ancestor, as `{reason, node}`, or null
  // where it does. An in-flow box moves with its parent, and an absolutely positioned
  // one with its containing block: its nearest positioned ancestor or a box nearer
  // still, such as a transformed one. So an absolute box moves with `box` only where a
  // positioned box at or below `box` holds it, as a diff line holds its comment button.
  const unplacedBy = (element, box, at, axis) => {
    let placed = true;
    const visited = new Set();
    let inner = element;
    while (inner && inner !== box) {
      if (visited.has(inner)) return { reason: "receiver-out-of-flow", node: inner };
      visited.add(inner);
      const style = paintAt(inner, at);
      if (style.display === "contents") {
        inner = style.parent;
        continue;
      }
      if (style.position === "fixed") {
        // A fixed box anchored to `box` (or a descendant of `box`) on `axis` via CSS
        // Anchor Positioning follows that anchor's animated size.
        const anchored = axis === "left" ? style.anchorX : style.anchorY;
        if (anchored && style.anchor && ancestryAt(style.anchor, at).includes(box)) {
          if (style.anchor === box) return null;
          inner = style.anchor;
          placed = true;
          continue;
        }
        return { reason: "receiver-out-of-flow", node: inner };
      }
      if (style.float !== "none")
        return { reason: "receiver-out-of-flow", node: inner };
      if (style.position === "absolute") placed = false;
      else if (!placed && style.position !== "static") placed = true;
      inner = style.parent;
    }
    return placed || paintAt(box, at).position !== "static"
      ? null
      : { reason: "uncontained-absolute-receiver", node: box };
  };
  // Propagates vertical size changes (owned `<details>` closures and size animations)
  // up their `from` layout paths into `element`'s `to` flow, combining sibling changes
  // at shared ancestors. Returns the surviving sources that reach `element`.
  const sizeReflow = (sources, element, from, to) => {
    const reject = (items, reason, node, readings = {}) => {
      for (const item of items) item.proof.rejection = { reason, node, ...readings };
    };
    // The source keeps its old layout path; the receiving box must still belong to
    // that flow in the new reading. Leaving flow cannot borrow the old fold's credit.
    const path = [];
    for (let at = element; at; at = boxParent(at, to)) path.push(at);
    const holding = new Set(path);
    const leafByNode = new Map();
    const children = new Map();
    const roots = new Set();
    for (const source of sources) {
      if (leafByNode.has(source.target)) continue;
      let branch = source.target;
      if (!inFlow(branch, from)) {
        reject([source], "source-out-of-flow", branch);
        continue;
      }
      leafByNode.set(branch, source);
      while (boxParent(branch, from) && !holding.has(boxParent(branch, from))) {
        const parent = boxParent(branch, from);
        if (!inFlow(parent, from)) {
          reject([source], "source-out-of-flow", parent);
          leafByNode.delete(source.target);
          branch = null;
          break;
        }
        let list = children.get(parent);
        if (!list) children.set(parent, (list = new Set()));
        list.add(branch);
        branch = parent;
      }
      if (branch) roots.add(branch);
    }

    const rejectSubtree = (node, blocker) => {
      for (const child of children.get(node) ?? []) {
        const leaf = leafByNode.get(child);
        if (leaf) reject([leaf], "subsumed-by-ancestor", blocker);
        rejectSubtree(child, blocker);
      }
    };
    const propagate = (node) => {
      const leaf = leafByNode.get(node);
      if (leaf) {
        // An outer resizing source's border-box change already includes its subtree.
        rejectSubtree(node, node);
        return { change: leaf.change, items: [leaf] };
      }
      const surviving = [];
      for (const child of children.get(node) ?? []) {
        const result = propagate(child);
        if (result.items.length) surviving.push(result);
      }
      if (!surviving.length) return { change: 0, items: [] };
      const items = surviving.flatMap((entry) => entry.items);
      const change = surviving.reduce((sum, entry) => sum + entry.change, 0);
      if (Math.abs(change) <= 1e-3) {
        reject(items, "source-size-unchanged", node);
        return { change: 0, items: [] };
      }
      const before = boxAt(node, from),
        after = boxAt(node, to);
      if (!before || !after) {
        reject(items, "missing-ancestor-box", node, { before, after });
        return { change: 0, items: [] };
      }
      const actual = after.height - before.height;
      // Scale tolerance below 1px so a fixed-height ancestor with zero change cannot
      // pass a sub-pixel child through to combine with other bounded children.
      const tolerance = Math.abs(change) < 1 ? Math.abs(change) / 2 : 1;
      if (Math.abs(actual - change) >= tolerance) {
        reject(items, "ancestor-size-mismatch", node, { before, after });
        return { change: 0, items: [] };
      }
      return { change, items };
    };

    const reached = [];
    for (const branch of roots) {
      const { items } = propagate(branch);
      if (!items.length) continue;
      const flow = boxParent(branch, from);
      if (!flow) {
        reject(items, "missing-flow", branch);
        continue;
      }
      const reach = path.indexOf(flow);
      if (reach < 1) {
        reject(items, "receiver-outside-flow", flow);
        continue;
      }
      const follower = path[reach - 1];
      const unplaced = unplacedBy(element, follower, to, "top");
      if (unplaced) {
        reject(items, unplaced.reason, unplaced.node);
        continue;
      }
      // A block-level branch ends any preceding line box in a horizontal-writing block
      // flow and stacks vertically above every following in-flow sibling, whether that
      // follower is block-level (such as a grid row) or an inline-level control in an
      // anonymous block box (such as a bare button). An inline branch shares a line
      // box with inline siblings; a flex or grid flow, and vertical writing, have
      // other axes.
      if (
        !["block", "flow-root"].includes(paintAt(flow, to).display) ||
        paintAt(flow, to).writingMode !== "horizontal-tb" ||
        !BLOCK_LEVEL.has(paintAt(branch, from).display)
      ) {
        reject(items, "unsupported-block-flow", flow);
        continue;
      }
      if (!inFlow(follower, to)) {
        reject(items, "receiver-out-of-flow", follower);
        continue;
      }
      if (!followsAt(branch, follower, from)) {
        reject(items, "receiver-not-following", follower);
        continue;
      }
      reached.push(...items);
    }
    return reached;
  };
  // A box places its content between its edges, as a flex box or a button centers its
  // label. So while a native animation changes the box's size, a node inside it moves
  // by an amount between the moves of the box's two edges. Those moves are counted
  // beyond the box's own credits and must grow or shrink it, at one edge or at both
  // apart; a box carried whole credits nothing here. The node's move is counted beyond
  // its other credits, and the node must move with the box (`unplacedBy`). The box's
  // alignment, which would say where in that span the node belongs, is not readable (a
  // button centers its label by no property), so another move within the span is
  // credited too. `boxes` keeps each
  // box's own credits for the comparison, which every node it holds, and every box
  // inside it, asks for.
  //
  // A frame sized by the animated box inside it moves what is pinned to its edges, as a
  // panel's corner mark rides the edge its card grows (`frameOf`). A pinned box keeps its
  // distance from one edge, so its move must match that edge's.
  const frameOf = (target, element, axis, from, to) => {
    const size = axis === "left" ? "width" : "height";
    const change = (box) => {
      const before = boxAt(box, from),
        after = boxAt(box, to);
      return before && after ? after[size] - before[size] : NaN;
    };
    const holding = ancestryAt(element, to);
    const grown = change(target);
    let box = target;
    while (box && !holding.includes(box)) {
      const parent = boxParent(box, to);
      if (
        !parent ||
        !inFlow(box, from) ||
        !inFlow(box, to) ||
        parent !== boxParent(box, from) ||
        !(Math.abs(change(parent) - grown) < 1)
      )
        return null;
      box = parent;
    }
    const pinned = (at) => {
      const path = ancestryAt(element, at);
      const inside = path.slice(0, Math.max(0, path.indexOf(box)));
      const outermost = inside.findLast(
        (held) => paintAt(held, at).position !== "static",
      );
      return outermost && paintAt(outermost, at).position === "absolute";
    };
    return box && paintAt(box, to).position !== "static" && pinned(from) && pinned(to)
      ? box
      : null;
  };
  const innerReflow = (motion, node, element, from, to, animations, boxes) => {
    const resizing = [...new Set(animations.map(continued))].filter(
      (animation) =>
        !appendTailMotion.has(animation) &&
        effectProperties(animation).some((property) => SIZE_GEOMETRY.has(property)),
    );
    if (!resizing.length) return;
    const held = ancestryAt(element, from),
      holding = ancestryAt(element, to);
    const sources = resizing.filter(
      ({ effect: { target } }) =>
        target !== node &&
        held.includes(target) === holding.includes(target) &&
        paintAt(target, from)?.display !== "contents" &&
        paintAt(target, to)?.display !== "contents",
    );
    if (!sources.length) return;
    const first = restingLayout(node, from),
      last = restingLayout(node, to);
    if (!first || !last) return;
    const between = (value, a, b) =>
      value >= Math.min(a, b) - 1 && value <= Math.max(a, b) + 1;
    for (const [axis, end] of [
      ["left", "right"],
      ["top", "bottom"],
    ]) {
      const moved = last[axis] - first[axis] - motion[axis];
      if (Math.abs(moved) < 1) continue;
      for (const animation of sources) {
        const source = animation.effect.target;
        const inline =
          (paintAt(source, to)?.writingMode === "horizontal-tb") === (axis === "left");
        const sizes = [
          axis === "left" ? "width" : "height",
          inline ? "inlineSize" : "blockSize",
        ];
        const properties = effectProperties(animation);
        if (!properties.some((property) => sizes.includes(property))) continue;
        const pinned = !holding.includes(source);
        const target = pinned ? frameOf(source, element, axis, from, to) : source;
        if (!target) continue;
        const before = layoutAt(target, from),
          after = layoutAt(target, to);
        if (!before || !after) continue;
        const proof = { target, axis, inner: true, before, after, first, last };
        motion.sizePropagation.push(proof);
        const change = after[end] - after[axis] - (before[end] - before[axis]);
        if (Math.abs(change) < 1) {
          proof.rejection = { reason: "source-size-unchanged" };
          continue;
        }
        if (!boxes.has(target))
          boxes.set(target, animationMotion(target, from, to, animations, boxes));
        // Where the box's head edge went beyond its own credits; its foot went
        // `change` farther.
        const own = boxes.get(target)[axis];
        const head = after[axis] - before[axis] - own;
        const rides = pinned
          ? [head, head + change].some((edge) => Math.abs(moved - edge) < 1)
          : between(moved, head, head + change);
        const rejection = !between(head, 0, -change)
          ? { reason: "source-carried" }
          : !rides
            ? { reason: "receiver-movement-mismatch" }
            : unplacedBy(element, target, to, axis);
        if (rejection) {
          proof.rejection = { ...rejection, own };
          continue;
        }
        credit(motion, "animation_inner_reflow", target, axis, moved, {
          before,
          after,
          first,
          last,
          own,
          properties,
        });
        break;
      }
    }
  };
  const animationMotion = (node, from, to, animations, boxes = new Map()) => {
    const element = node.nodeType === Node.TEXT_NODE ? up(node) : node;
    const motion = { left: 0, top: 0, terms: [], sizePropagation: [] };
    if (!element) return motion;
    let first = null,
      last = null,
      readLayout = false;
    const endpoints = () => {
      if (!readLayout) {
        readLayout = true;
        first = restingLayout(element, from);
        last = restingLayout(element, to);
      }
      return first && last;
    };
    let toAncestry = null;
    const isAncestor = (target) =>
      (toAncestry ??= ancestryAt(element, to)).includes(target);
    const reflowSources = [];
    for (const [details, closure] of nativeClosures) {
      if (!closure.owned || isAncestor(details)) continue;
      const before = boxAt(details, from),
        after = boxAt(details, to);
      if (!before || !after || !endpoints()) continue;
      const change = after.height - before.height;
      if (change >= -1e-3) continue;
      const proof = { target: details, axis: "top", before, after, first, last };
      motion.sizePropagation.push(proof);
      reflowSources.push({
        branch: "native_details_reflow",
        target: details,
        change,
        proof,
        inputs: { before, after, first, last },
      });
    }
    const seen = new Map();
    for (const animation of new Set(animations.map(continued))) {
      const target = animation.effect.target;
      if (!target) continue;
      const samples = animated.get(animation);
      const earlier = samples?.findLast((reading) => reading.at <= from);
      const later = samples?.findLast((reading) => reading.at <= to);
      for (let index = 0; index < (earlier?.consumers?.length ?? 0); index++) {
        const first = earlier.consumers[index],
          last = later?.consumers?.[index];
        if (
          !first ||
          !last ||
          first.node !== last.node ||
          !ancestryAt(element, from).includes(first.node) ||
          !isAncestor(first.node)
        )
          continue;
        const prior = animationTranslation("translate", first.value);
        const next = animationTranslation("translate", last.value);
        if (!prior || !next) continue;
        const by = viewportTranslation(
          "translate",
          { axes: first.axes },
          { axes: last.axes },
          { left: next.left - prior.left, top: next.top - prior.top },
        );
        if (!by) continue;
        for (const axis of ["left", "top"])
          credit(motion, "inherited_translation", first.node, axis, by[axis], {
            property: first.key,
            before: first.value,
            after: last.value,
          });
      }
      if (!isAncestor(target)) {
        if (appendTailMotion.has(animation)) continue;
        // A vertical size animation can move boxes later in its flow. The size change
        // must propagate through its ancestors to a following in-flow branch.
        const properties = effectProperties(animation);
        if (
          !properties.some(
            (property) => property === "height" || property === "blockSize",
          )
        )
          continue;
        const before = boxAt(target, from),
          after = boxAt(target, to);
        endpoints();
        // Retain the exact rejected proof, including border boxes. Computed
        // animation values alone cannot explain why native reflow lost credit.
        const proof = { target, axis: "top", before, after, first, last };
        motion.sizePropagation.push(proof);
        if (!before || !after || !first || !last) {
          proof.rejection = { reason: "missing-endpoint" };
          continue;
        }
        const change = after.height - before.height;
        if (Math.abs(change) <= 1e-3) {
          proof.rejection = { reason: "source-size-unchanged" };
          continue;
        }
        reflowSources.push({
          branch: "animation_reflow",
          target,
          change,
          proof,
          inputs: { before, after, first, last, properties },
        });
        continue;
      }
      const readings = animated.get(animation);
      const before = readings?.findLast((reading) => reading.at <= from);
      const after = readings?.findLast((reading) => reading.at <= to);
      if (!before || !after) continue;
      const properties = seen.get(target) ?? new Set();
      for (const property of effectProperties(animation)) {
        if (properties.has(property)) continue;
        properties.add(property);
        if (property === "paddingBlockStart" && element === target) continue;
        if (!(property in before.values) || !(property in after.values)) continue;
        const prior = animationTranslation(property, before.values[property]);
        const next = animationTranslation(property, after.values[property]);
        if (!prior || !next) continue;
        const by = viewportTranslation(property, before, after, {
          left: next.left - prior.left,
          top: next.top - prior.top,
        });
        if (!by) continue;
        const scroll =
          before.scroll || after.scroll
            ? scrollEffectMotion(property, before, after, from, to, by)
            : null;
        if ((before.scroll || after.scroll) && !scroll) continue;
        const amount = scroll?.motion ?? by;
        // A timeline binding contains platform objects; the signature already
        // retains its deciding numeric/CSS configuration in serializable form.
        const sample = (reading) => ({
          at: reading.at,
          values: reading.values,
          axes: reading.axes,
          keyframes: reading.keyframes,
          scroll: reading.scroll
            ? {
                source: reading.scroll.source,
                axis: reading.scroll.axis,
                signature: reading.scroll.signature,
              }
            : null,
        });
        // Translation values alone cannot distinguish local travel from motion
        // inherited from the holder. Keep both border-box endpoints from the same
        // comparison, rather than reading geometry later when the report is drawn.
        const parent = paintAt(target, to)?.parent;
        const inputs = {
          property,
          before: sample(before),
          after: sample(after),
          viewport: by,
          scroll,
          geometry: {
            before: boxAt(target, from),
            after: boxAt(target, to),
            parent,
            parent_before: boxAt(parent, from),
            parent_after: boxAt(parent, to),
          },
        };
        for (const axis of ["left", "top"])
          credit(
            motion,
            scroll ? "scroll_animation" : "animation",
            target,
            axis,
            amount[axis],
            inputs,
          );
      }
      seen.set(target, properties);
    }
    if (reflowSources.length && first && last) {
      const reached = sizeReflow(reflowSources, element, from, to);
      const total = reached.reduce((sum, source) => sum + source.change, 0);
      const moved = last.top - first.top - motion.top;
      if (Math.abs(total) < 1) {
        for (const source of reached)
          source.proof.rejection = { reason: "source-size-unchanged" };
      } else if (Math.abs(moved - total) >= 1) {
        for (const source of reached)
          source.proof.rejection = { reason: "receiver-movement-mismatch" };
      } else {
        for (const source of reached)
          credit(
            motion,
            source.branch,
            source.target,
            "top",
            source.change,
            source.inputs,
          );
      }
    }
    innerReflow(motion, node, element, from, to, animations, boxes);
    return motion;
  };
  // The credit owners retain their accepted terms. A failing comparison keeps
  // these exact terms until paint admission; reporting never re-runs the solver.
  // Keep the sampled endpoints even when no term was accepted: otherwise zero
  // credit cannot distinguish a missing owner from a missing or ineligible sample.
  // Size effects can reflow siblings, including after their target leaves that
  // flow. Keep those candidates even when they are not the receiver's ancestors;
  // filtering by successful propagation would hide the rejected proof we need.
  const motionEvidence = (node, from, to, selected) => {
    const ancestors = new Set([
      ...ancestryAt(node, from),
      ...ancestryAt(node, to),
      node,
    ]);
    selected = selected.map(continued);
    const candidates = new Set(
      [...selected, ...renderings.flatMap((rendering) => [...rendering.own])].map(
        continued,
      ),
    );
    const endpoint = (sample) =>
      sample ? { at: sample.at, values: sample.values } : null;
    return [...candidates]
      .filter(
        (animation) =>
          ancestors.has(animation.effect?.target) ||
          effectProperties(animation).some((property) => SIZE_GEOMETRY.has(property)),
      )
      .map((animation) => {
        const samples = animated.get(animation) ?? [];
        return {
          target: animation.effect.target,
          selected: selected.includes(animation),
          properties: effectProperties(animation),
          // Who the motion is credited to and how it ended, so a comparison with no
          // accepted term tells an unowned effect from one whose end went unsampled.
          began: beganAt.get(animation)?.at ?? null,
          owned: renderings.some((rendering) => rendering.own.has(animation)),
          ended: endingOf(animation),
          before: endpoint(samples.findLast((sample) => sample.at <= from)),
          after: endpoint(samples.findLast((sample) => sample.at <= to)),
        };
      });
  };
  const motionComparison = (
    from,
    to,
    before,
    after,
    layoutBefore,
    layoutAfter,
    scroll,
    motion,
    node,
    selected,
  ) => {
    const observed = { left: after.left - before.left, top: after.top - before.top };
    // The page's scroll and, for an anchored box, its anchor at each end, so a move
    // left uncredited shows whether it followed its anchor's scroll a frame late.
    const element = node.nodeType === Node.TEXT_NODE ? up(node) : node;
    const anchorEnd = (at) => {
      const paint = paintAt(element, at);
      if (!paint?.anchor) return null;
      return {
        node: name(paint.anchor),
        anchored: { left: paint.anchorX, top: paint.anchorY },
        rect: boxAt(paint.anchor, at) ?? null,
      };
    };
    const pageScroll = (at) => scrollAt(document.scrollingElement, at) ?? null;
    return {
      before: { at: from, rect: before, layout: layoutBefore },
      after: { at: to, rect: after, layout: layoutAfter },
      page_scroll: { before: pageScroll(from), after: pageScroll(to) },
      anchor: { before: anchorEnd(from), after: anchorEnd(to) },
      observed,
      scroll_credit: { left: scroll.left, top: scroll.top },
      animation_credit: { left: motion.left, top: motion.top },
      residual: {
        left: observed.left - scroll.left - motion.left,
        top: observed.top - scroll.top - motion.top,
      },
      scroll_terms: scroll.terms,
      animation_terms: motion.terms,
      size_propagation: motion.sizePropagation,
      animations: motionEvidence(node, from, to, selected),
    };
  };
  const pendingMotion = [];
  // Whether a frame's reading held `node`. A node that left the page keeps its last
  // reading in the ledger, so a node that returns elsewhere, as a notice taken down
  // and later shown again does, would otherwise read as carried from where it last
  // stood; what returns is a new reading, which no motion compares.
  const frameNodes = new WeakMap();
  const readIn = (frame, node) => {
    let held = frameNodes.get(frame.nodes);
    if (!held) frameNodes.set(frame.nodes, (held = new Set(frame.nodes)));
    return held.has(node);
  };
  // A rect moved back by `by`.
  const unmoved = (rect, by) => ({
    left: rect.left - by.left,
    right: rect.right - by.left,
    top: rect.top - by.top,
    bottom: rect.bottom - by.top,
    width: rect.width,
    height: rect.height,
  });
  // Whether a landmark moved, in layout (`laid`) and on screen (`drawn`), by a pixel more
  // than the credits explain in each. Layout coordinates remove scrolling, so there the
  // animation credit alone answers for a landmark an animated box carries while its
  // scroller scrolls.
  const uncredited = (laid, drawn, scroll, motion) =>
    Math.abs(laid) >= 1 &&
    Math.abs(laid - motion) >= 1 &&
    Math.abs(drawn - scroll - motion) >= 1;
  // Compares each protected node read at frame `to` with its reading at the frame
  // `from` gives it, crediting `animations` across them, less the displacement
  // `permitted` holds for it, and keeps each uncredited move of a node `judged` accepts
  // for admission. A move a declaration permits (append growth, widening, reflow) is
  // added to `permits` instead, so a run takes away what each of its transitions
  // permitted rather than asking whether its endpoints form one permitted transition.
  // `step` is the frame before `to`, whose reading Chrome's painted shift is measured
  // from. A move of a node `reported` accepts stands only on Chrome's report (`judge`),
  // and adds nothing to `permits`.
  const protectedMotion = (
    to,
    {
      from,
      animations,
      step,
      judged = () => true,
      permitted = null,
      permits = null,
      reported = () => false,
    },
  ) => {
    // Append growth is read once for each frame compared from, and only once a move
    // asks for it.
    const growths = new Map();
    for (const node of to.nodes) {
      const start = from(node);
      if (!start || start === to) continue;
      const around = [start, start, to];
      const growth = () => {
        if (!growths.has(start)) growths.set(start, appendGrowth(around, animations));
        return growths.get(start);
      };
      const readings = around.map(({ at }) => readingAt(node, at));
      if (!readings.every(Boolean)) continue;
      if (!readings.some(({ paint }) => paint.reading || paint.control || paint.reflow))
        continue;
      for (const [before, after] of [[0, 2]]) {
        const prior = readings[before],
          next = readings[after];
        if (
          prior.paint.labelOwner &&
          (prior.paint.labelOwner !== next.paint.labelOwner ||
            prior.paint.labelText !== next.paint.labelText)
        )
          continue;
        // A changed text node is a new reading, even when its renderer kept the node
        // and replaced its words. Its old and new glyph fragments are not the same
        // landmark.
        if (node.nodeType === Node.TEXT_NODE && prior.words !== next.words) continue;
        const scroll = scrollMotion(
          node,
          around[before].at,
          around[after].at,
          animations,
        );
        const motion = animationMotion(
          node,
          around[before].at,
          around[after].at,
          animations,
        );
        for (
          let i = 0;
          i < Math.min(prior.fragments.length, next.fragments.length);
          i++
        ) {
          const previousRect = prior.fragments[i],
            drawnRect = next.fragments[i];
          if (
            !previousRect.width ||
            !previousRect.height ||
            !drawnRect.width ||
            !drawnRect.height
          )
            continue;
          // Inner reflow proves the node's whole layout move on its axis. A step
          // already in that move (such as the last fraction of an unfolding reply)
          // cannot be taken away a second time by the run's append permission.
          const permission = permitted?.get(node)?.[i];
          const shift = { left: 0, top: 0, ...permission };
          if (permission)
            for (const { branch, axis } of motion.terms)
              if (branch === "animation_inner_reflow") shift[axis] = 0;
          const currentRect = unmoved(drawnRect, shift);
          const permit = (step) => {
            if (!permits || reported(node)) return;
            const held = permits.get(node) ?? [];
            const by = held[i] ?? { left: 0, top: 0 };
            held[i] = { left: by.left + step.left, top: by.top + step.top };
            permits.set(node, held);
          };
          const from = layoutAt(node, around[before].at),
            to = layoutAt(node, around[after].at);
          const layoutLeft = previousRect.left - prior.rect.left + from.left;
          const layoutTop = previousRect.top - prior.rect.top + from.top;
          const nextLeft = drawnRect.left - next.rect.left + to.left - shift.left;
          const nextTop = drawnRect.top - next.rect.top + to.top - shift.top;
          if (
            !permitted &&
            readIn(around[before], node) &&
            readIn(around[after], node) &&
            Math.abs(nextTop - layoutTop) > 1e-3
          ) {
            // A run's comparison spans transitions a declaration may not permit
            // together, so it takes away only what each step's own comparison found
            // permitted. Ask append growth on sub-pixel steps too so the ease-out
            // tail of a smooth unfold credits its exact carry without crediting drift.
            // Growth that explains the whole step permits it even where a native effect is
            // credited with it too, as a card's opening is with the rise for an answer that
            // comes while the run it began goes on. The run's comparison can credit that
            // effect with nothing, and would then report the rise this step proved.
            const explains = (by) =>
              permittedAppend(node, previousRect, drawnRect, around, growth(), by);
            const appended = explains(motion) || explains({ left: 0, top: 0 });
            // Append growth measures the node's layout move, which the placement and
            // anchor credits the step took away already make part of, as a placed
            // card's rise is both its placement's and its standing port's.
            if (appended) {
              permit({
                left: appended.left - scroll.left,
                top: appended.top - scroll.top,
              });
              continue;
            }
          }
          // A box is carried where both its edges moved, less what the credits explain: one
          // whose foot only its placement moved grew at its head.
          const owed = unmoved(currentRect, {
            left: scroll.left + motion.left,
            top: scroll.top + motion.top,
          });
          const carried = (axis) =>
            carriedBy(previousRect, currentRect, axis) !== 0 &&
            carriedBy(previousRect, owed, axis) !== 0;
          const permitStep = () =>
            permit({
              left: currentRect.left - previousRect.left - scroll.left - motion.left,
              top: currentRect.top - previousRect.top - scroll.top - motion.top,
            });
          if (!carried("y") && !carried("x")) {
            // The reflow a box declares permits its steps under a pixel too, since an
            // ease-out's tail of them adds up to more over the run. What has to stand
            // still has to there as well, or its own small steps would add up unseen.
            const stepped =
              Math.abs(nextLeft - layoutLeft) > 1e-3 ||
              Math.abs(nextTop - layoutTop) > 1e-3;
            const step = { node, previousRect, currentRect };
            if (!permitted && stepped && permittedReflow(step, around, 1e-3))
              permitStep();
            continue;
          }
          const x =
            carried("x") &&
            uncredited(
              nextLeft - layoutLeft,
              currentRect.left - previousRect.left,
              scroll.left,
              motion.left,
            );
          const y =
            carried("y") &&
            uncredited(
              nextTop - layoutTop,
              currentRect.top - previousRect.top,
              scroll.top,
              motion.top,
            );
          if (!x && !y) continue;
          const fromPaint = paintState(node, previousRect, around[before].at);
          const toPaint = paintState(node, drawnRect, around[after].at);
          if (
            !fromPaint.paintable ||
            !toPaint.paintable ||
            !(fromPaint.visible || toPaint.visible) ||
            !readIn(around[before], node) ||
            !readIn(around[after], node)
          )
            continue;
          const painted = {
            node,
            previousRect: fromPaint.painted,
            currentRect: toPaint.painted,
          };
          // Widening and reflow say only that the node stayed inside the box declaring
          // them, so the step's move is theirs.
          if (
            !permitted &&
            (permittedWidening(painted, around) || permittedReflow(painted, around))
          ) {
            permitStep();
            continue;
          }
          if (judged(node))
            pendingMotion.push({
              node,
              fragment: i,
              previousRect,
              currentRect,
              drawnRect,
              permitted,
              reported: reported(node),
              stepAt: step.at,
              stepRect: readingAt(node, step.at)?.fragments[i] ?? previousRect,
              before: around[before].at,
              after: around[after].at,
              evidence: motionComparison(
                around[before].at,
                around[after].at,
                previousRect,
                currentRect,
                { left: layoutLeft, top: layoutTop },
                { left: nextLeft, top: nextTop },
                scroll,
                motion,
                node,
                animations,
              ),
            });
        }
      }
    }
  };
  const inputOwns = (at) =>
    renderings.some((gesture) => at >= gesture.start && at <= gesture.through);
  // A run of motion without input: the frame before it, from which each of its frames
  // is judged, and the motion credited across it. It ends at a frame that reads no
  // change while no box moves on its own clock, or where input, typing or the page's
  // presentation takes the frame (the header's "Runs of motion").
  let run = null;
  const audit = () => {
    const scrollers = [...scrolledSince];
    scrolledSince.clear();
    if (frames.length < 2) return;
    const at = nativePerformance.now(),
      before = frames.at(-2),
      after = frames.at(-1);
    const rendering = renderings.findLast(({ start }) => start <= at);
    // Gesture ownership is its bounded rendering, not Chrome's half-second credit.
    if (
      (rendering?.typing && at <= rendering.typing.until) ||
      presenting({ startTime: at }) ||
      inputOwns(after.at)
    ) {
      run = null;
      return;
    }
    // No pose was appended between the two readings, so none moved.
    const changed = before.written !== after.written;
    if (!changed && !after.moving) {
      run = null;
      return;
    }
    run ??= {
      from: before,
      motion: new Set(before.motion),
      permitted: new Map(),
      arrived: new Map(),
    };
    for (const animation of after.motion) run.motion.add(animation);
    if (!changed) return;
    const animations = [...run.motion];
    const { from, permitted, arrived } = run;
    // Whether a scroll may have moved the node this frame: a box holding it changed its
    // scroll offset (the header's "Runs of motion"). Each box is asked on its own,
    // since scrolls opposite ways cancel in a sum. The walk ends at a box fixed to the
    // window, which no scroll carries; one fixed inside a transformed box names that box
    // as its offset parent, and goes with it.
    const shifted = new Set(
      scrollers.filter((box) => {
        const was = scrollAt(box, before.at),
          now = scrollAt(box, after.at);
        return (
          Boolean(was && now) &&
          (Math.abs(now.left - was.left) >= 0.5 || Math.abs(now.top - was.top) >= 0.5)
        );
      }),
    );
    const scrolls = (node) => {
      for (let box = shifted.size ? node : null; box;) {
        const paint = paintAt(box, after.at);
        if (paint?.position === "fixed" && !paint.block) return false;
        box = paint?.parent;
        if (shifted.has(box)) return true;
      }
      return false;
    };
    // A node first read during the run, read again after it left the page or in a
    // popover that opened again, newly shown (such as in a modal dialog that opened),
    // or moved by a scroll this frame is judged from the frame that read it then.
    const fresh = (node) =>
      !readIn(before, node) ||
      reopened(node, before.at) ||
      (!paintAt(node, before.at)?.shown && Boolean(paintAt(node, after.at)?.shown));
    for (const node of after.nodes)
      if (fresh(node) || scrolls(node)) {
        arrived.set(node, after);
        permitted.delete(node);
      }
    const origin = (node) => arrived.get(node) ?? (readIn(from, node) ? from : null);
    // This frame's step records what a declaration permits, and judges a node a scroll
    // moved, on Chrome's report. On the run's first frame it is the run's own
    // comparison too.
    protectedMotion(after, {
      from: (node) => (fresh(node) ? null : before),
      animations,
      step: before,
      judged: (node) => from === before || scrolls(node),
      permits: permitted,
      reported: scrolls,
    });
    // The run's comparison judges each node from where it stood when the run began.
    if (from !== before)
      protectedMotion(after, { from: origin, animations, step: before, permitted });
  };
  // A move stands where the reading after it still finds the node away from where the
  // run began (the header's "Runs of motion" says what that proves). Each move is
  // judged so once, on the next reading, since a later one can find the node moved by
  // something else, such as input. One the next reading no longer finds, a roundtrip,
  // stands only where Chrome reports painting it, so it waits for that report
  // (`judge`), as do a move whose next reading input owns, which leaves its pose
  // ambiguous, and a move a scroll made (`reported`).
  const standingMotion = () => {
    const previous = frames.at(-2)?.at,
      next = frames.at(-1).at;
    if (presenting({ startTime: next }) || inputOwns(next)) return;
    admittedMotion(
      pendingMotion.filter((move) => move.after === previous && !move.reported),
      next,
    );
  };
  // Typing's own frames are judged the same way, from the key's poses to each reading
  // its rendering owns, while no newer input or presentation has closed it.
  const standingTyping = () => {
    const previous = frames.at(-2)?.at,
      next = frames.at(-1).at;
    const typing = renderings.findLast(({ start }) => start <= previous)?.typing;
    if (typing && previous >= typing.at && next <= typing.until)
      typed(null, typing, previous, next);
  };
  // Chrome's source list never selects which landmarks get checked; with a painted
  // layout shift (`entry`), source geometry corroborates a sampled roundtrip already
  // undone by the time it is heard.
  const admittedMotion = (admitted, next, entry = null) => {
    const sources = entry?.sources ?? [];
    const groups = new Map();
    for (const move of admitted) {
      const byFragment = groups.get(move.node) ?? new Map();
      const chain = byFragment.get(move.fragment) ?? [];
      chain.push(move);
      byFragment.set(move.fragment, chain);
      groups.set(move.node, byFragment);
    }
    // Chrome measures a shift from the paint before, so its source moved as far as the
    // node did in its last frame.
    const confirms = (move) =>
      sources.some((source) => {
        const element =
          move.node.nodeType === Node.TEXT_NODE ? up(move.node) : move.node;
        if (source.node !== move.node && source.node !== element) return false;
        return (
          Math.abs(
            source.currentRect.left -
              source.previousRect.left -
              (move.drawnRect.left - move.stepRect.left),
          ) < 1 &&
          Math.abs(
            source.currentRect.top -
              source.previousRect.top -
              (move.drawnRect.top - move.stepRect.top),
          ) < 1
        );
      });
    const settled = new Set(entry ? admitted : []);
    for (const [node, fragments] of groups)
      for (const [fragment, chain] of fragments) {
        const first = chain[0],
          last = chain.at(-1);
        // Where the next reading finds the node, less what the run's transitions
        // permitted it, as its moves are measured.
        const drawn = readingAt(node, next)?.fragments[fragment];
        const current =
          drawn &&
          unmoved(drawn, last.permitted?.get(node)?.[fragment] ?? { left: 0, top: 0 });
        const net =
          carriedBy(first.previousRect, last.currentRect, "y") !== 0 ||
          carriedBy(first.previousRect, last.currentRect, "x") !== 0;
        // A node gone from the next reading stood only if Chrome painted its move.
        const stable =
          net && (current ? moved(current, first.previousRect) : entry !== null);
        const proof = stable
          ? { previousRect: first.previousRect, currentRect: last.currentRect }
          : chain.find(confirms);
        if (!proof) continue;
        for (const move of chain) settled.add(move);
        report(JSON.stringify(["moved", name(node)]), {
          code: "moved-without-input",
          node: name(node),
          by: by(proof.previousRect, proof.currentRect),
          beside: beside(sources, node),
          evidence: {
            kind: "passive",
            node: name(node),
            fragment,
            // The paint Chrome reported, or the reading that found the move standing.
            paint_at: entry?.startTime ?? next,
            comparisons: (stable ? chain : [proof]).map((move) => move.evidence),
          },
        });
      }
    for (let i = pendingMotion.length - 1; i >= 0; i--)
      if (settled.has(pendingMotion[i])) pendingMotion.splice(i, 1);
  };
  // Chrome's rects are what a node paints, clipped to the viewport, so they are held
  // against the frame's own reading, never against the key's.
  // With no painted shift (`entry`), a node is judged where the reading after
  // `painted`, at `held`, still finds it away from where the key found it, as a run's
  // move is (`standingMotion`).
  const typed = (entry, typing, painted, held = null) => {
    painted = Math.min(painted, typing.until);
    for (const [node, before] of typing.found) {
      const after = before && boxAt(node, painted);
      // A box the page stopped drawing, as a closed editor's, has no place to move to;
      // words_watch.js judges the words it held.
      if (!before || !after || !paintAt(node, painted)?.shown) continue;
      const standing = entry ? after : boxAt(node, held);
      if (!standing || !moved(standing, before)) continue;
      const from = layoutAt(node, typing.at),
        to = layoutAt(node, painted);
      if (!from || !to) continue;
      const scroll = scrollMotion(node, typing.at, painted, typing.moving);
      const motion = animationMotion(node, typing.at, painted, typing.moving);
      const x =
        carriedBy(before, after, "x") !== 0 &&
        uncredited(
          to.left - from.left,
          after.left - before.left,
          scroll.left,
          motion.left,
        );
      const y =
        carriedBy(before, after, "y") !== 0 &&
        uncredited(to.top - from.top, after.top - before.top, scroll.top, motion.top);
      if (!x && !y) continue;
      const field = name(typing.field),
        place = name(node);
      report(JSON.stringify(["typing", field, place]), {
        code: "typing-moved",
        node: place,
        field,
        by: by(before, after),
        found: box(before),
        painted: box(after),
        beside: beside(entry?.sources ?? [], node),
        evidence: {
          kind: "typing",
          node: name(node),
          field: name(typing.field),
          // The paint Chrome reported, or the reading that found the move standing.
          paint_at: entry?.startTime ?? held,
          comparisons: [
            motionComparison(
              typing.at,
              painted,
              before,
              after,
              from,
              to,
              scroll,
              motion,
              node,
              typing.moving,
            ),
          ],
        },
      });
    }
  };
  // Native observer delivery can precede the next health frame. Its passive pose
  // belongs to the native paint it reports; a later input cannot replace that pose
  // with its own geometry merely because health-frame sampling was delayed.
  const observedPaint = new WeakMap();
  const judge = (entries) => {
    for (const entry of entries) {
      const at = entry.startTime;
      // The frame that painted the shift, and the next, whose start reads what it
      // painted. Readings older than are kept are gone (-1).
      const frame = frames.findLastIndex(({ start: time }) => time <= at);
      const observed = observedPaint.get(entry);
      const next = observed?.at ?? frames[frame + 1]?.at;
      if (frame !== -1 && next === undefined) {
        waiting.push(entry);
        continue;
      }
      const rendering = renderings.findLast(({ start }) => start <= at);
      if (observed && frame !== -1)
        protectedMotion(observed, {
          from: () => frames[frame],
          animations: frames[frame].motion,
          step: frames[frame],
        });
      const typing = rendering?.typing;
      if (typing && at <= typing.until) {
        // A later frame may include the next gesture; typed() caps its reading at
        // the closing pose captured before that gesture began.
        if (frame !== -1) typed(entry, typing, next);
      }
      if (!presenting(entry)) {
        const painted = next ?? nativePerformance.now();
        admittedMotion(
          pendingMotion.filter(
            (move) => move.before <= entry.startTime && move.after <= painted,
          ),
          painted,
          entry,
        );
      }
    }
  };
  // Native records, delivered to the observer or taken at a paint checkpoint. A
  // painted shift is the evidence every verdict starts from, so the reading that
  // judges it is complete whatever changed the page, announced or not.
  const received = (entries) => {
    announce();
    presentationChanged();
    for (const entry of entries) {
      const frame = frames.findLastIndex(({ start }) => start <= entry.startTime);
      // Layout follows the entering frame callback. Counted work can still own
      // that frame when the paint's timestamp is newer than its sampled pose. A
      // following frame that kept an unchanged reading has not read this paint.
      if (
        frame === -1 ||
        frames[frame + 1]?.complete ||
        presenting(entry) ||
        inputOwns(entry.startTime) ||
        inputOwns(frames[frame].at)
      )
        continue;
      // A newer input already dispatched makes this observation an ambiguous
      // endpoint. Retain the native entry for the ordinary frame ledger instead.
      if (renderings.some(({ start }) => start > entry.startTime)) continue;
      // The population the reading at `at` covers, whether that reading was taken
      // now or kept from the last complete one.
      const at = read(nativePerformance.now(), false);
      observedPaint.set(entry, {
        at,
        on: focusHeld(),
        nodes: held,
        motion: frames[frame].motion,
      });
    }
    judge(entries);
  };
  // Firefox and WebKit lack layout-shift entries and warn on observing them.
  const observer = PerformanceObserver.supportedEntryTypes.includes("layout-shift")
    ? new PerformanceObserver((list) => received(list.getEntries()))
    : null;
  observer?.observe({ type: "layout-shift" });
  // Once two native frames and their task checkpoint complete, Chrome has painted
  // the work preceding `through`. Drain its native records before retiring that
  // history. Keep the entering pose and active typing's origin, whose comparison
  // can outlive any number of paint checkpoints. Unadmitted movement before this
  // checkpoint was not painted as a layout shift (e.g. a transform-only move).
  const retire = (through) => {
    // `drained` judges native shift records before retiring their closing motion.
    // A settled closure can leave only after the paint checkpoint that followed
    // its final size has passed.
    for (const [node, { settledAt }] of nativeClosures)
      if (settledAt !== null && settledAt <= through) nativeClosures.delete(node);
    for (let i = pendingMotion.length - 1; i >= 0; i--)
      if (
        pendingMotion[i].after <= through &&
        !waiting.some((entry) => pendingMotion[i].before <= entry.startTime)
      )
        pendingMotion.splice(i, 1);
    // A run judged from `run.from` still reads the frame before it for a carried
    // box's one-frame anchor lag (`laggedTravel`), so keep that frame while the run
    // stays open.
    const runPrior = run ? frames.findLast((entry) => entry.at < run.from.at) : null;
    const needed = Math.min(
      through,
      runPrior?.start ?? Infinity,
      ...waiting.map((entry) => entry.startTime),
      ...pendingMotion.map((move) => move.stepAt),
      ...renderings
        .filter(
          (rendering) =>
            rendering.typing &&
            (rendering.typing.until === Infinity ||
              waiting.some(
                (entry) =>
                  entry.startTime >= rendering.start &&
                  entry.startTime <= rendering.typing.until,
              )),
        )
        .map((rendering) => rendering.typing.at),
    );
    while (frames.length > 2 && frames[1].start < needed) frames.shift();
    // Native frame starts associate painted shifts; poses are sampled later in the
    // callback's synchronous turn. Retaining that frame cannot retire an earlier
    // input pose its readers still need. All coordinate histories keep the same
    // earliest required reading, back to the frame a run is judged from. It never goes
    // back: a frame can start before the poses of the one before it, and histories
    // have already dropped what preceded the last floor.
    retainedFrom = Math.max(
      retainedFrom,
      Math.min(
        needed,
        runPrior?.at ?? run?.from.at ?? Infinity,
        frames[0]?.at ?? -Infinity,
      ),
    );
    for (let i = renderings.length - 1; i >= 0; i--) {
      const rendering = renderings[i];
      if (
        rendering !== open &&
        !landing.has(rendering) &&
        rendering.through < retainedFrom &&
        (rendering.typing?.until ?? -Infinity) < retainedFrom &&
        ![...rendering.own].some(activeMotion)
      )
        renderings.splice(i, 1);
    }
  };
  const drained = (through) => {
    judge(waiting.splice(0));
    const records = observer?.takeRecords() ?? [];
    if (records.length) received(records);
    retire(through);
  };
  // Paint checkpoints keep the ledger bounded by outstanding evidence, even on a
  // page that stays still and therefore sends no layout-shift observer callbacks.
  // Only tick() samples poses and classifies their input ownership; a task between
  // frames must not manufacture another frame with a different ownership reading.
  const checkpoint = () => {
    const through = nativePerformance.now();
    nativeFrame(() =>
      nativeFrame(() =>
        nativeTask(() => {
          drained(through);
          checkpoint();
        }),
      ),
    );
  };
  // A new document also has its own animation frame queue. The browser
  // discarded the old document's scheduled readings along with its DOM.
  onDocument((doc) => {
    watchTree(doc);
    doc.fonts?.addEventListener("loadingdone", announce);
    hear(window, true);
    readings.observe(doc, { subtree: true, attributeFilter: ["data-lf-reading"] });
    presentationStamp.observe(doc, {
      subtree: true,
      attributeFilter: ["data-lf-presented"],
    });
    nativeFrame(tick);
    checkpoint();
  });
  // The fixture awaits actual paint and observer drainage. An outer hang watchdog
  // may fail this wait; no elapsed-time fallback can turn unfinished paint green.
  window.lfShiftsJudged = () => {
    // The next unannounced frame is checked, so a test that ends before the
    // periodic check still has its last change compared.
    quiet = VERIFY - 1;
    const through = nativePerformance.now();
    // A document nobody can see has no paint pending on screen: Chrome stops
    // rendering a hidden tab, and a child frame its embedding page hides, clips or
    // scrolls out of the viewport, as it does a gallery's samples below the fold.
    // Its existing records are still judged against a fresh pose; whether it is on
    // screen is a native fact, not a time limit.
    const unseen = () => {
      read(nativePerformance.now());
      drained(through);
    };
    // Firefox stops requestAnimationFrame, IntersectionObserver and resize in a child
    // frame its embedding page hides (`display: none`) and tells the frame nothing, so
    // only the frame's size, zero, says it is hidden: read here, and on a task while
    // the judgement waits.
    const unsized = () => window !== top && (!innerWidth || !innerHeight);
    if (document.hidden || unsized()) {
      unseen();
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      let complete = false;
      const leftScreen = () => {
        if (complete) return;
        try {
          unseen();
        } finally {
          finish();
        }
      };
      const tabHidden = () => {
        if (document.hidden) leftScreen();
      };
      // Intersection with the top-level viewport covers every way an embedding page
      // takes a frame off screen, across origins, and Chrome delivers it to a frame
      // whose rendering it has stopped. It is read through a box the watch stands
      // over the frame's own viewport while it waits, since the root's box can scroll
      // out of that viewport, as a live page's does. Its first entry reports the
      // present state. The runtime instead asks the page holding the frame
      // (runtime/base/frame-visibility.js), which no page's own styles can mislead; the
      // watch runs in every frame, Leaf's or not, before that runtime, and has no
      // holder to ask. A page whose styles transform `html` carries this box off
      // screen with its root, so the watch judges it as hidden.
      let screen = null;
      let onScreen = null;
      if (window !== top) {
        screen = document.createElement("lf-shift-screen");
        screen.style.cssText =
          "all:initial;position:fixed;inset:0;visibility:hidden;pointer-events:none";
        cameraNodes.add(screen);
        document.documentElement.append(screen);
        onScreen = new NativeIntersectionObserver((entries) => {
          if (!entries.at(-1).isIntersecting) leftScreen();
        });
        onScreen.observe(screen);
        // The interval bounds only how soon a frame hidden meanwhile ends its wait.
        const sized = () => {
          if (complete) return;
          if (unsized()) leftScreen();
          else nativeTask(sized, 100);
        };
        nativeTask(sized, 100);
      }
      const finish = () => {
        if (complete) return;
        complete = true;
        onScreen?.disconnect();
        screen?.remove();
        cameraNodes.delete(screen);
        document.removeEventListener("visibilitychange", tabHidden);
        resolve();
      };
      document.addEventListener("visibilitychange", tabHidden);
      nativeFrame(() =>
        nativeFrame(() =>
          nativeTask(() => {
            if (complete) return;
            drained(through);
            // Records of this checkpoint's latest paint need the following native
            // frame's pose. tick() judges them there before this task resolves.
            nativeFrame(() => nativeTask(finish));
          }),
        ),
      );
    });
  };
}
