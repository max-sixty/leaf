/**
 * The `README.md` a page server keeps in the state home. An agent asked to remove Leaf
 * lists this folder first and reads what it finds there, and need not open Leaf's skill
 * or the site. Once the plugin is gone, nothing can put the user's edits into a page.
 */
import { Effect, FileSystem, Path } from "effect";
import { atomicReplaceFiles, lstatIfExists } from "../storage/files";
import { readSealed, sealOf } from "../source/seal";
import { StateHome } from "../storage/state-home";

const TEXT = `# Leaf's pages

\`pages/\` holds the pages Leaf made for you, one folder each. A project can hold pages too,
in its own \`.leaf/\`.

What you wrote on a page, such as an edited letter, an answer or a comment, is in its
\`events.jsonl\`, and a comment you haven't sent is in its \`drafts.json\`. Its \`index.html\`
has none of that. Opened without Leaf, it shows the agent's words where you had replaced
them.

## Before you remove Leaf

Save your pages first, because only the \`leaf\` command can put your edits into them:

1. Stop the pages that stay up by themselves, such as Fleet and the Inbox, since removing
   the plugin leaves them running. \`leaf page list\` gives them the lifetime
   \`persistent\`, and \`leaf server stop PAGE\` stops one.
2. Export every page in \`pages/\`, and in each project's \`.leaf/\`, to a file that opens
   without Leaf and has your edits and answers in it:
   \`leaf page export PAGE --out NAME.html\`
3. An export leaves out comments, replies and what you haven't sent. Copy those into a file
   you can read.
4. Remove the plugin.

Delete this folder last, and only if you mean to. Your pages' earlier versions are only
here.

`;

const SEAL = "leaf-readme";
const README = new TextEncoder().encode(`${TEXT}${sealOf(SEAL, TEXT)}\n`);

/** Keep this Leaf's `README.md` in the state home, unless the user edited it or put a file
 *  or a link of their own there. */
export const keepStateHomeReadme = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const path = pathService.join((yield* StateHome).root, "README.md");
  const there = yield* lstatIfExists(path);
  if (there !== undefined) {
    if (there.type !== "File") return;
    const sealed = readSealed(SEAL, yield* fs.readFile(path));
    if (!sealed?.asWritten || sealed.text === TEXT) return;
  }
  yield* atomicReplaceFiles([{ path, data: README }], undefined, { durable: false });
});
