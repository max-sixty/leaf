// The one-line reading of each issue. The issues themselves are in issues.js.
window.GROUPS = [
  { name: "People losing things", items: [68, 95] },
  { name: "Getting recipes in", items: [41, 49, 93, 107] },
  { name: "Finding a recipe again", items: [52, 38] },
  { name: "While cooking", items: [86, 103, 72, 17, 55] },
  { name: "Shopping, sharing and printing", items: [99, 88, 60, 70] },
  { name: "Words and labels", items: [76, 63, 47, 105] },
  { name: "People who host it", items: [29, 101, 74] }
];
window.BIG = [23, 44, 91, 33, 12, 26];
window.CANT = [58, 81, 66];
// Doing the key also closes the value.
window.ALSO = { 41: 97, 52: 79 };
window.NOTES = {
  68: "Delete sits beside Edit and there’s no way back. kcalcarla lost a curry recipe to it.",
  95: "Two recipes called Apple cake share one photo file, so the newer photo replaces the older one. Everyone’s existing files need renaming, so do #84 first and people can back up their photos before they update.",
  41: "1½ cups comes in as 1 cup, and nothing tells the cook.",
  49: "About one link in five gives “no recipe found”.",
  93: "Writes “500 G flour”, only after an import. Handy to do next to #41.",
  107: "sundaybaker has 600 recipes there and won’t retype them.",
  52: "You’ve started it. Your branch took 1,400 recipes from 900 ms to 6 ms, and what’s left is keeping the index right after an edit or a delete.",
  38: "It’s only A to Z now, so the one you added last week is hard to find.",
  86: "You said it’s a few lines. Browsers only allow it over https, so anyone on plain http at home won’t get it.",
  103: "The kitchen tablet wants the password every morning. The cookie lasts 24 hours, and you said there’s no good reason for that.",
  72: "Tap “20 minutes” in a step and a timer starts.",
  17: "For cooking at night.",
  55: "Drag the ingredients into order after an import.",
  99: "You can make a list but not cross anything off in the shop.",
  88: "kcalcarla sends screenshots to their mum for now.",
  60: "The photo fills page one and pushes the method to a second sheet.",
  70: "For relatives who won’t use a website.",
  76: "“Prefered” to “Preferred”. One letter, nowhere near an hour.",
  63: "Every tag page just says “Larderbook” in the browser tab.",
  47: "“Zur Einkaufsliste hinzufügen” sticks out of its button.",
  105: "limonera will do the words if you show them where they go. A reply today might be your whole share of it.",
  29: "A paragraph about BASE_URL and an nginx example.",
  101: "It dies with a syntax error on 3.10 and the README doesn’t say why.",
  74: "The build tools are still in the image. A second stage would drop most of it.",
  23: "A real iPhone and Android app that works offline.",
  44: "Drag recipes onto days and get one shopping list.",
  91: "Needs a weight for each ingredient, not just a sum.",
  33: "Read recipes from photos of clippings.",
  12: "Touches nearly every table. #66, own favourites, can’t happen until this does.",
  26: "Calories and protein worked out from the ingredients.",
  58: "Needs Windows. Three people have hit it, so it’s worth asking one of them to help.",
  81: "Needs Windows.",
  66: "Marked S, but the app has one shared password and can’t tell who clicked the star. It needs user accounts (#12) first. mossy tried and hit the same wall."
};
window.EXTRA = {
  41: "Also fixes #97, the sponge that came out like soup. 1½ was read as 1 and then doubled to 2, so the servings buttons look fine. Recipes already imported stay wrong until they’re imported again, which is worth a line in the release notes.",
  52: "Also fixes #79, because the new index ignores accents and creme brulee finds crème brûlée. One thing to check: today’s search matches inside words, and FTS5 won’t by default, so “cake” would stop finding “pancake”."
};
