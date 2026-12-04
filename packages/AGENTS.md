# Packages

`../skills/leaf/references/extending-leaf.md` owns the package contract, what a behavior
module must do, the public browser API, and the interface goals other authors' packages get.
`../browser/AGENTS.md` holds the browser-wide rules a module must keep, including "Leaf's
interface", which binds the bundled packages, and "Renderers", which Effect UI widgets follow.

## The package interface

A package leans on Leaf only through the package interface: the keys of an element
declaration, the widget protocol, Leaf's own elements, the data contracts Leaf's
packages declare, the public modules and the names each exports, and the styling names
`$public-styling` in `kernel-registry.json` declares (and the idiom classes in
`browser/registry.json`), with the rules for using all of these. The public modules are
those `$public-modules` lists outside the library: Leaf's own (`widget-api.js`,
`effect-widget.js`) and the dependencies Leaf serves (Effect UI). Another author's
package has nothing else, so bundled widgets use nothing else. `browser/runtime/lib/` is
no part of the interface: it holds shared web code that calls nothing of Leaf's
(`../browser/runtime/AGENTS.md`, "The library of shared web code").

Where a name's work is to keep a look, first paint or behaviour exactly as it was,
remove it and show what a user will see differently. A shift as a widget first draws on
a loading page breaks no guarantee. Leaf keeps `SOUL.md` promises that hold on every
widget, such as keeping focus on the control in use across redraws, in `defineWidget`
or runtime code so widget authors write nothing for them. A row a widget moves to
another parent is the exception: only the widget knows both places hold one row, so it
writes such a row as a bound child. A helper name kept only for such a promise stays
only until Leaf can keep the promise itself.

## A widget's need of Leaf

The bundled widgets are written beside the runtime, where exporting one more name, or
having each widget follow one more rule, is often the quickest way to finish a change.
So a change that finds a widget needing something of Leaf asks:

- **Whether it is a need.** A look matched exactly and a final box before the module
  draws are wants ("The package interface", above). A widget
  meets one with its own stylesheet and the library, or goes without.
- **Whether the widget needs Leaf for this at all.** HTML, CSS and the browser's own
  APIs add nothing to the interface. Neither does shared web code that keeps none of
  the page's state, which belongs in the library (`../browser/runtime/AGENTS.md`, "The library
  of shared web code").
- **Whether Leaf can do it without the widget's help.** Every widget that draws moves
  to `defineWidget` (`../browser/AGENTS.md`, "Renderers"), and Leaf sets the properties
  of the element it defines, hears its events, and reads what the element and its
  stylesheet state. Work Leaf does there holds for every widget with no code in the
  widget, so prefer it to a function or service the widget calls, and to a rule that
  every widget with the need follows.
- **Which kind of thing it is.** Each kind of thing a package leans on Leaf for takes
  one form ("Interface kinds" below). A need
  takes its kind's form. A need that fits no kind shows a gap in the contract, and
  adding a kind to fill it grows the interface.
- **Who else would use it.** A name only one bundled widget uses is usually in the wrong
  place: the promise belongs to Leaf, kept for every element, or the code belongs to
  that widget. A need a page's author has too, who writes no module, is an element both
  can write, weighed as any new tag is (root `AGENTS.md`, "Weigh what a change adds").

The commit that adds a name says what the name replaces, such as a rule widgets
followed, or why nothing in the interface already carries the need. When a change that
tried to remove a name keeps it, the header of the name's owner says why, so the next
attempt starts from that: a guarantee of `SOUL.md` that removing it broke, something
only Leaf holds that no property, event or attribute could carry, or a rule Leaf would
rely on every widget with the need to follow in its place. Other lines a widget would
write instead are not such a reason.

## Interface kinds

Each capability a package leans on Leaf for takes one form:

| A package leans on Leaf for                    | The form it takes                                      | Described in (`extending-leaf.md`)                    |
| ---------------------------------------------- | ------------------------------------------------------ | ----------------------------------------------------- |
| What Leaf must know before any module runs     | A key of the tag's declaration                         | "Declaring a widget"                                  |
| What changes while the page runs               | A prop, a Command, a shared `UiAtom`, or a declaration | "Widget components and lifecycle"                     |
| What a widget and a page's author both need    | An element Leaf defines on every page                  | "Time readings"                                       |
| What only Leaf can do or know                  | A function, a Command service, or a shared `UiAtom`    | "Component shape and inputs"; `widget-api.ts`         |
| A theme's choice                               | A custom property the sheet reads                      | "Cascade layers, sheets, and tokens"                  |
| A fact about where the widget's box stands     | A custom property Leaf or a Layout sets                | "Bounded boxes, definite height, and container width" |
| What the widget's box tells Leaf               | A custom property the sheet sets                       | "Cascade layers, sheets, and tokens"                  |
| Leaf's look for a part the widget draws        | A control built by its role, or a class                | "Commands and keyboard routes"                        |
| A part of an element Leaf builds in the widget | A class on that part                                   | "Focus, step landings, and popovers"                  |

Standard HTML, CSS, and browser APIs belong to the platform, not Leaf's interface, and
nor does `/runtime/lib/` (shared web code). Scroll and sticky-header custom properties
are under "Reading regions, sticky headers, motion, and notices", and resolved-thread
parts under "Threads, visual parts, and margin contributions".
