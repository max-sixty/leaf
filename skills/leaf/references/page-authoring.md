# Page authoring

## Design

What would make this page exceptionally useful to the person opening it?
Someone checking a service all day needs to spot the one thing that changed
without hunting for it each time.

Give that experience the best space on the page. Keep titles, introductions,
callouts, and navigation compact so the first screen on desktop shows the
main finding, visual, comparison, or decision controls. Let size, weight and
space say what matters most, not a colored edge on a box. Choose type,
color, spacing and tone that belong to the subject. A draft or screenshot can
tell you exactly what the page must hold while leaving its whole design open.

## Something they already have

Where the user brings a finished page, report or document to read and comment on, show
it as it is: its own look, words, order and every part of it, with its controls working.
They know it already, and go on using it after yours is gone. Put what you notice about
it in your message or in a thread on its words, and add nothing around it.

- **HTML** becomes `index.html` with its own styles and scripts, changed only where Leaf
  needs it, such as an `id` or a path.
- **A file it loads or links to** goes under `page/`, and the link to it names
  `/page/…`. Copy the whole folder where it links within itself.
- **Markdown or text**: show each file with `leaf file bind` in a text document widget
  (`authoring-evidence.md`, "Source files and media"). Its pictures and links work, and
  the page shows each edit to the file as it is saved, the user's own included.

## Show the subject

Give people the thing they came to judge. Let them try a proposed interaction,
see a change on a real example, or read the exact words in question. A draft of
a screen that exists holds everything that screen holds, at its real size. A
plan shows what it changes before it asks anything. Where that is the path a request, a
record or a person takes, draw the current path, with what the plan adds or removes
marked on it. Then it says the worst it could do, such as what someone would lose or be
locked out of, whether that can be undone, and what you will do to prevent it.

Explain through one case, from the first sentence under the title. Start with what a
person does and what they see now, then the same case after any change, and only then
how it works and what you measured. A page or section that answers “Why does the upload
fail?” opens “You drop in a 3 GB video and the bar stops at 99%”, and gives the cause
after that. The reader doesn't know the names you have been working with.

Choose each figure by what the reader will look for in it. Quantities they compare by
length, position or slope, such as how long each step took, go in a chart widget. It
draws the scale, which says what a length or a gap stands for, and the reader can point at
a mark to read its value or comment on it. Bars you size yourself leave all of that to
you. A table suits looking up exact figures, and a diagram package lays out a network.
Draw a schematic whose layout carries the meaning in `svg.lf-drawing`, which follows the
page’s theme.

Show a change to a file in a diff package's widget (`leaf package list`), not in a
`<pre>` or `<ins>` and `<del>` of your own. For a Markdown document, use the one that
draws both versions as prose. Edits to words the user wrote go up one by one as
suggestions instead (`authoring-revisions.md`, "Revisions and user-owned words").

Arrange the page around the comparisons people make. What should they see
together? What should hold still as they change one thing? Put what they
compare side by side in a container with the class `lf-compare` (its entry in
the page reference says how), which keeps matching parts, such as captions and
pictures, level when one side’s text wraps to more lines. Let them see the
effect of what they set wherever the page states the result, its heading and
opening included, and make it clear which action sends you an answer
(`authoring-questions.md`). A control for exploring the page can stay local.

## Show what a claim rests on

Let the reader check a claim on the spot. Show the decisive case beside it, or
quote the deciding lines from the source itself, in context and with their
conditions. Keep the rest of the supporting material whole on the page, a
disclosure away when long. When size or privacy prevents that, say how to
reach the rest. Distinguish illustrative material from observations, and
check calculations and units against the inputs. Call out conflicts in the
evidence.

## Reading cost

Give someone arriving now enough to act or understand the result, including
any caveat that could change their mind. Let someone scanning the headings
find the result they need. What would they have to remember across a
scroll or a click? Weigh that cost against the attention a detail takes
when it stays in view.

The user may open the page days after you wrote it, from among dozens of others, when
they no longer remember what they sent you. An opening written as your next message to
them, such as “Yes, and two more like it are fixed”, then tells them nothing. So let the
title, the heading and the first lines say what the page is about and what raised it, in
words that need no earlier message, and with that where it now stands.

A “Today” or “23 days to go” that you typed, or that your script drew once, is wrong by
then too, as it is in a tab left open overnight. So type neither, even over the list of
what to do today. Name the day by its date, and let an `lf-age` beside it or around it say
how far off it is, in a label as much as in a heading:

```html
<h2>Sunday 10 January <lf-age datetime="2027-01-10"></lf-age></h2>
<li>
  Call the broadband company
  <span class="due"><lf-age datetime="2027-01-10">Sun 10 Jan</lf-age></span>
</li>
```

Link each pull request, issue, commit, URL, and file or source line with a known
destination in every section, decision and reply that names it, since the user may reach
that one first and opens what it names to check it. A link to an `id` on the page
previews its target on hover or focus. For a saved file you cite, link the path that
`leaf page media <page> <file>` prints, followed by `#:~:text=` and the words you rest on,
percent-encoded, which the browser opens it at. For a PDF, put the page first, as in
`#page=2:~:text=`. Say beside the link which page or section the words are in, for a
browser that opens the file at its start or downloads it. A saved web page opens as its
markup, so pick words with no tag or entity among them. The command copies the whole
file, so whoever opens the page can read all of it.

## Read the page reference

Read the selected packages' instructions, scan the page's elements and unselected
packages (`$available-packages`), and read the entry of each element you use, with those
of the other Leaf elements its `example` uses:

```bash
leaf page reference <page> | jq -r '.["$instructions"] | to_entries[] | .key as $audience | .value | to_entries[] | "# \(.key) (\($audience))\n\n\(.value)"'
leaf page reference <page> | jq -r '(to_entries[] | select(.key | startswith("$") | not) | "\(.key): \(.value.description?)"), (.["$available-packages"][] | "--package \(.name)\(if .installed then " (installed)" else "" end): \(.description)\(if (.entries | length) > 0 then " [\(.entries | join(", "))]" else "" end)")'
leaf page reference <page> lf-options lf-option
```

Where an entry's `inputs` name a data contract, `.["$data"].contracts["<id>"]` says how to
supply it. Where the packages' instructions exceed your tool's output limit, read one at a
time, at `.["$instructions"]["<audience>"]["<package>"]`.

## Style the page

Write a complete HTML document with a `<title>` of about 24 characters, so that a browser
tab shows it whole, the same subject in full in `<h1>`, a
`<meta name="description" content="…">` for link previews, and an explicit `<head>` and
`<body>`. Close custom tags explicitly. Leaf supplies the viewport, the runtime and the
selected themes. Past a short draft, keep CSS and scripts in files under `page/`, linked
as `/page/styles.css`, so that a later edit touches only the file it changes.

Where the page has no theme, choose the type, colors and spacing that suit this subject,
in the page's own CSS. Leaf adds none of its own there, so what you leave unstyled shows
in the browser's black Times, and a picture shows at its own size however narrow its box.
Leave about 8px between a table's left and right edges and the words in its first and last
columns: the user can point at a whole row, and its highlight follows those edges.
Set `--lf-paper`, `--lf-ink` and `--lf-accent` on `:root` to carry your palette through to
Leaf’s controls. Leaf derives `--lf-muted` for secondary text and `--lf-rule` for
hairlines from `--lf-paper` and `--lf-ink`. A page with light colors only opens white for
someone who keeps their browser dark: set `color-scheme: light dark` on `:root` and write
each color as `light-dark(<light>, <dark>)`, or, for a palette in one scheme, set
`color-scheme` to that scheme, so controls, status text and syntax colors match. The font
tokens are `--lf-serif`, `--lf-sans` and `--lf-mono`, and `$public-styling` in the page
reference lists the rest.

On a page with a theme, your own buttons, text fields, selects, and radio and checkbox
labels already match Leaf’s controls, and a submit button is outlined in the accent, so
leave their look alone unless the design calls for another. Give a control you do restyle
a class and style that (`.card .action`). A bare rule for `button`, `details` or `pre`
leaves Leaf’s own as they are, but one for `a`, `label` or `code` reaches a widget’s plain
links, labels and inline code, and a heavier one (`button:hover`, `.card button`) or an
`!important` reaches all of them. To restyle one widget, name its id (`#triage button`).

On `<main>`, directly inside `<body>`, `layout-column` gives a prose-led document a reading
measure, with `data-width="available"` for a chart or comparison that needs the window,
and `layout-workspace` gives a dashboard or tool regions that scroll by themselves
(`page-layout.md`). Or write a layout of your own. Leaf’s panel floats over the foot of
the window and reserves no space.

## Markup

Put filenames, paths, symbol or test names, commands and flags in `<code>`, so that they
break cleanly inside narrow boxes. Source, or a command to run, goes in
`<pre><code class="language-…">`, which Leaf gives a Copy button; a log or other output
goes in a plain `<pre>`. A formula goes in `<code class="language-math">`, which stands
on a line of its own inside `<pre id="…">`. A widget whose body is data or Markdown (such as `lf-code`)
holds it in an inline `<script type="text/plain">`, unescaped, or in a `<pre>` with `&`,
then `<` and `>`, escaped; use `<pre>` inside a thread reply or where the text contains
`</script>`.

Prose the user will send to someone else, such as an email or a message to their team,
goes on the page as an editable draft, wherever they asked for it, a thread included. Then
there is one version to send: correct it there, and link to it from your reply rather than
repeat it.

Wrap a wide drawing, picture, video or timeline in `.lf-scroll`, and on a page
with no theme a wide `<table>` too: a theme scrolls that by itself.

## Stable anchors

The reader can select any words, but can point at a whole element only if it has an `id`.
Give one to each section, figure and Leaf element, and to each entry (`<tr>`, `<li>`, or an
`<article>` that opens with its heading) of a set the reader would respond to one entry at
a time. A dense lookup table needs only one, on the whole. A heading gets a link from its
own id or that of the section it opens. Keep ids stable through revisions, so comments,
reading position and comparisons follow the work.

## Code reviews on a page

A code review still to be done is two jobs: finding what is wrong, and showing it. Do
both yourself, and hand over the page with your verdict, only where you can't start a
subagent or where every case worth testing runs at once from what is already set up:
reviews done beside a page have missed the cases that take setting up. Otherwise give
the first to a background subagent without this session's history, in the same turn as
the request. Decide from what you read, without running the project's tests to find out:
until you have decided, nobody is reviewing and the user has no page.

The subagent's brief is the user's request in their own words and where the change is,
leaving out anything about showing it on a Leaf page. It reviews as it would have for
them in chat. Have it message you each fault as soon as it has shown it, with what shows
it, before it looks for the next, and its whole review at the end.

Meanwhile put the change itself on the page: what its author says it does, as their
claim, and its diff with the parts that matter first. You have tested none of it, so say
that there is no verdict yet and add nothing of your own about how it works. Give the
verdict and the faults their places from the start, so that they fill in without moving
what the user is reading. Run `leaf page check`, serve the page, send its URL in one
short line ("Hand over the page") and open a task for the review. Put each fault on the
page as it comes. The subagent has done the checking, so say what it says, no more
widely, and don't review the change again. The user hasn't met it, so write the review
as yours. When its whole review is in, add the verdict, the small faults in a closed
list, what it couldn't check, and any decision left to the user. When a question about
the review needs more than it sent you, ask the same subagent.
