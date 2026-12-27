**No: nothing met today should hold the announcement.** Every fault below but one is on the commit of 25 December too, and that one is a requirement Leaf states: today's needs Bun 1.5.0 (on 1.4.5 it says so and pauses until Bun is updated). No sent comment, answer or drawing was lost, doubled or sent to the wrong Claude; the only words lost were a few typed into the wrong box (fault 1). If one thing is fixed first, make it fault 1.

What this person would tell a colleague: "It never lost a comment, and Undo takes back exactly what I'd expect. But press Escape and look before you type, because now and then it doesn't take, and don't trust a circle round a word when you open the page on your phone."

Counts are times seen in times tried, all in Firefox at 1440x900 unless said. Pictures are in `pics/`.

1. **One Escape does nothing, and the next words go into the wrong box** (`d16ee71`, `4be9818`). Send a comment, start another on the same thing, Escape, and the *next* Escape is swallowed. In page search, `g i` and the words after it land in the search box and are lost with it (today 3 of 4 things, old 3 of 4). In a comment box, "gi" lands in the comment (4 of 4, old 4 of 4; also Chromium). Cause not found; Escape's step is picked in `browser/runtime/dom/keyboard/key-reading.ts:407`. `search-takes-words.jpg`, `escape-stays.jpg`
2. **A circle round a word stands round another word on the phone, or off the screen** (`bbe8e96`, `96be401`). "few" became "the". Today 4 of 4 where the line breaks moved, old 3 of 3. It is a stated limit (`browser/runtime/annotations/composing/drawing-ink.ts:15`). Claude's own picture, drawn in another browser, was off too; it measured again and answered right. `few-becomes-the.jpg`
3. **A circle stays round nothing when the badge in it moves** (`e392cce`). It belongs to what lay under the stroke's first point (`drawing.ts:6`), and comes off only if that changes (`server/serving/served-page.ts:280`). Today 2 of 2, old 3 of 3. `circle-stays.jpg`
4. **An answer typed in your own words can't be changed in chat** (`a8784cf`). The page keeps "Settled:" with the old words under Claude's new heading. Today 3 of 3, old 1 of 1. By design (`browser/registry.json:180`), but untrue to the reader. `typed-answer.jpg`
5. **In Firefox a circle on a bare table never shows**, though Claude gets it (`b0a4de7`). Today 3 of 3, old 1 of 1; Chromium and WebKit show it. Cause not found. `table-ring.jpg`
6. **Undo does nothing, silently, after a circle is sent with Draw still on** (`74a6e08`). Today 3 of 3 and once in Chromium, old 2 of 2. On purpose (`drawing.ts:309`); it could say so. `draw-undo.jpg`
7. **"Undone: Chose Red" stays after Red is picked again** (`fb758c9`). Today 2 of 2 and once in Chromium, old 1 of 1. A new act within four seconds doesn't clear it (`browser/runtime/transport/notifications.ts:213`). `undone-stays.jpg`
8. **Escape or the cross leaves page search at the match, not where they were** (`e22f5d0`). Today 3 of 3, old 3 of 3. The words stay selected now, out of sight. Back returns them only if the match was under another tab; otherwise it leaves the page. `search-place.jpg`

`origin/main` has two later commits, on Effect and on joining modules; neither is about these.

| Rebuilt part | Acts | Lost or wrong | New? |
|---|---|---|---|
| Comment box | 310 | Escape swallowed once after a comment (1) | older |
| Circles and drawings | 110 | Wrong word on the phone (2), round nothing (3), unseen on a table (5) | older |
| Undo | 54, and 26 presses in random runs | Silent in Draw (6), stale notice (7) | older |
| Page search | 41 | Place not given back (8), takes the comment's words (1) | older; Back and the kept selection are better today |

**Held up.** The update kept both circles, all comments and the half-written one. Two quits with `claude --resume`, one with a drawing and half a comment open: all kept, sent once. About 290 comments and drawings in random runs, each interrupted (closed, other tab, scrolled, new version, search, turned phone), arrived whole and on the right thing, apart from fault 1. 26 undos in random order matched the state before, and undo after another tab's pick, offline and on a slow line did too. A circle came off and came back live as Claude changed "few" and put it back. Picks changed in chat showed right 2 of 3 (the third is fault 4). Over ten versions landed mid-act.

**Not reached, or done otherwise.** No redo exists in Leaf, so none was tried. A finger can't drag or scroll in this WebKit, so the phone's circles used a mouse press and its scrolling was done by script. Runs marked `rig` in `acts.md` used a small page with no Claude behind it. The branch with the old install script is gone, so I wrote the set-up. Claude ran in auto mode.
