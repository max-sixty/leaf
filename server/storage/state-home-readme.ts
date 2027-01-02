/**
 * The `README.md` a page server keeps in the state home. An agent asked to remove Leaf
 * lists this folder first and reads what it finds there, and need not open Leaf's skill
 * or the site. Once the plugin is gone, nothing can put the user's edits into a page.
 */
import { Effect, FileSystem, Path } from "effect";
import { StateHome } from "./state-home";

const README = `# Leaf's pages

\`pages/\` holds the pages Leaf made for you, one folder each.

What you wrote on a page, such as an edited letter, an answer or a comment, is in its
\`events.jsonl\`, and a comment you haven't sent is in its \`drafts.json\`. Its \`index.html\`
has none of that. Opened without Leaf, it shows the agent's words where you had replaced
them.

## Before you remove Leaf

Save your pages first, because only the \`leaf\` command can put your edits into them:

1. Export each page that \`leaf page list\` names, to a file that opens without Leaf and has
   your edits and answers in it: \`leaf page export PAGE --out NAME.html\`
2. An export leaves out comments, replies and what you haven't sent. Copy those into a file
   you can read.
3. Remove the plugin.

Delete this folder last, and only if you mean to. Your pages' earlier versions are only
here.
`;

/** Write this Leaf's `README.md` into the state home. */
export const writeStateHomeReadme = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const pathService = yield* Path.Path;
  const { root } = yield* StateHome;
  yield* fs.writeFileString(pathService.join(root, "README.md"), README);
});
