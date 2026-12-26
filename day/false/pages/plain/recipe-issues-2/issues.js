// Copied from files/recipe-issues/issues.json, unchanged.
window.ISSUES = [
 {
  "number": 12,
  "title": "User accounts",
  "opened": "2025-02-11",
  "labels": [
   "feature",
   "size/L"
  ],
  "thumbs_up": 14,
  "by": "plumjam",
  "body": "Would be good if everyone in the house could log in as themselves instead of sharing the one password.",
  "comments": [
   {
    "by": "maintainer",
    "text": "Yes, one day. It touches nearly every table."
   }
  ]
 },
 {
  "number": 17,
  "title": "Dark mode",
  "opened": "2025-02-26",
  "labels": [
   "feature",
   "size/M"
  ],
  "thumbs_up": 9,
  "by": "okra_oscar",
  "body": "Cooking at night with a white screen is rough.",
  "comments": []
 },
 {
  "number": 23,
  "title": "Phone app",
  "opened": "2025-03-09",
  "labels": [
   "feature",
   "size/L"
  ],
  "thumbs_up": 31,
  "by": "tinned-tom",
  "body": "An actual app for iPhone and Android, with offline.",
  "comments": [
   {
    "by": "fennelfan",
    "text": "+1"
   },
   {
    "by": "maintainer",
    "text": "The site works on a phone but I know it isn't the same thing."
   }
  ]
 },
 {
  "number": 26,
  "title": "Nutrition info per serving",
  "opened": "2025-03-22",
  "labels": [
   "feature",
   "size/L"
  ],
  "thumbs_up": 12,
  "by": "kcalcarla",
  "body": "Calories, protein, etc. worked out from the ingredients.",
  "comments": []
 },
 {
  "number": 29,
  "title": "Docs: how to put it behind a reverse proxy",
  "opened": "2025-04-02",
  "labels": [
   "docs",
   "size/S"
  ],
  "thumbs_up": 6,
  "by": "rackmount",
  "body": "Took me an evening to find out I had to set BASE_URL. A paragraph and an nginx example would have saved me.",
  "comments": []
 },
 {
  "number": 33,
  "title": "Import from a photo of a cookbook page",
  "opened": "2025-04-19",
  "labels": [
   "feature",
   "size/L"
  ],
  "thumbs_up": 17,
  "by": "grannys-binder",
  "body": "I have two binders of clippings. Could it read them?",
  "comments": []
 },
 {
  "number": 38,
  "title": "Sort by date added",
  "opened": "2025-05-06",
  "labels": [
   "feature",
   "size/S"
  ],
  "thumbs_up": 7,
  "by": "okra_oscar",
  "body": "Only A to Z at the moment. I can never find the one I added last week.",
  "comments": []
 },
 {
  "number": 41,
  "title": "Imported recipes lose the half",
  "opened": "2025-05-14",
  "labels": [
   "bug",
   "size/M"
  ],
  "thumbs_up": 5,
  "by": "batterbowl",
  "body": "Saved a pancake recipe from a blog by pasting the link. The blog says 1½ cups of milk, Larderbook says 1 cup. Typed it in by hand with 1.5 and that's fine.",
  "comments": [
   {
    "by": "maintainer",
    "text": "Thanks, I can see it here too. Any fraction written as one character gets thrown away when the page is read."
   }
  ]
 },
 {
  "number": 44,
  "title": "Weekly meal planner",
  "opened": "2025-05-30",
  "labels": [
   "feature",
   "size/L"
  ],
  "thumbs_up": 22,
  "by": "tinned-tom",
  "body": "Drag recipes onto days, get one shopping list out of it.",
  "comments": []
 },
 {
  "number": 47,
  "title": "Button text runs over in German",
  "opened": "2025-06-08",
  "labels": [
   "bug",
   "size/S"
  ],
  "thumbs_up": 2,
  "by": "kartoffelkai",
  "body": "\"Zur Einkaufsliste hinzufügen\" sticks out of the button on the recipe page.",
  "comments": []
 },
 {
  "number": 49,
  "title": "Import fails on sites with a cookie banner",
  "opened": "2025-06-21",
  "labels": [
   "bug",
   "size/M"
  ],
  "thumbs_up": 8,
  "by": "fennelfan",
  "body": "About one in five of the links I try gives \"no recipe found\". They all have a big cookie thing in front.",
  "comments": []
 },
 {
  "number": 52,
  "title": "Move search to sqlite full text",
  "opened": "2025-07-03",
  "labels": [
   "chore",
   "size/M"
  ],
  "thumbs_up": 3,
  "by": "maintainer",
  "body": "Search is a LIKE '%...%' over every recipe and it crawls once people have a thousand. sqlite has FTS5 built in, use that.",
  "comments": [
   {
    "by": "maintainer",
    "text": "Started a branch, search-fts. 1,400 recipes went from 900 ms to 6 ms. The default tokenizer folds accents as well, so typing jalapeno finds jalapeño. Still to do: keep the index in step when a recipe is edited or deleted."
   }
  ]
 },
 {
  "number": 55,
  "title": "Ingredients in the order you use them",
  "opened": "2025-07-18",
  "labels": [
   "feature",
   "size/M"
  ],
  "thumbs_up": 4,
  "by": "batterbowl",
  "body": "Let me drag the ingredients about after importing.",
  "comments": []
 },
 {
  "number": 58,
  "title": "Windows: installer stops at \"creating service\"",
  "opened": "2025-07-29",
  "labels": [
   "bug",
   "windows",
   "size/M"
  ],
  "thumbs_up": 11,
  "by": "desk-dan",
  "body": "Windows 11, 2.4. Gets to creating service and sits there for good.",
  "comments": [
   {
    "by": "mossy",
    "text": "Same on 2.5."
   },
   {
    "by": "okra_oscar",
    "text": "Same, on Windows 10."
   }
  ]
 },
 {
  "number": 60,
  "title": "Print view: photo pushes the method to page 2",
  "opened": "2025-08-10",
  "labels": [
   "bug",
   "size/S"
  ],
  "thumbs_up": 5,
  "by": "grannys-binder",
  "body": "One recipe, two sheets of paper, and the first is all photo.",
  "comments": []
 },
 {
  "number": 63,
  "title": "Tag pages have no title",
  "opened": "2025-08-24",
  "labels": [
   "bug",
   "size/S"
  ],
  "thumbs_up": 1,
  "by": "rackmount",
  "body": "The browser tab just says \"Larderbook\" for every tag.",
  "comments": []
 },
 {
  "number": 66,
  "title": "Own favourites for each person",
  "opened": "2025-09-05",
  "labels": [
   "feature",
   "size/S"
  ],
  "thumbs_up": 10,
  "by": "plumjam",
  "body": "My husband and I keep unstarring each other's things. The star is there already, it only has to remember who clicked it.",
  "comments": [
   {
    "by": "mossy",
    "text": "Had a go at this one because it looked easy. The app doesn't know who anybody is, there's one shared password and one session, and the star is a yes/no column on the recipe. I don't see how you do it without #12 first. Gave up, sorry."
   }
  ]
 },
 {
  "number": 68,
  "title": "Ask before deleting a recipe",
  "opened": "2025-09-13",
  "labels": [
   "feature",
   "size/S"
  ],
  "thumbs_up": 13,
  "by": "kcalcarla",
  "body": "Delete sits right beside Edit and there's no way back. Lost my sister's curry that way.",
  "comments": []
 },
 {
  "number": 70,
  "title": "Export everything as PDF",
  "opened": "2025-09-27",
  "labels": [
   "feature",
   "size/M"
  ],
  "thumbs_up": 6,
  "by": "grannys-binder",
  "body": "For the relatives who won't use a website.",
  "comments": []
 },
 {
  "number": 72,
  "title": "Timer in the method",
  "opened": "2025-10-04",
  "labels": [
   "feature",
   "size/M"
  ],
  "thumbs_up": 8,
  "by": "tinned-tom",
  "body": "Where the step says 20 minutes, let me tap it and start a timer.",
  "comments": []
 },
 {
  "number": 74,
  "title": "Docker image is 1.3 GB",
  "opened": "2025-10-12",
  "labels": [
   "chore",
   "size/M"
  ],
  "thumbs_up": 7,
  "by": "rackmount",
  "body": "The build tools are all still in there. A second stage would drop most of it.",
  "comments": []
 },
 {
  "number": 76,
  "title": "Typo on the settings page",
  "opened": "2025-10-15",
  "labels": [
   "bug",
   "size/S"
  ],
  "thumbs_up": 0,
  "by": "kartoffelkai",
  "body": "\"Prefered units\" should be \"Preferred units\".",
  "comments": []
 },
 {
  "number": 79,
  "title": "Can't find crème brûlée",
  "opened": "2025-10-29",
  "labels": [
   "bug",
   "size/S"
  ],
  "thumbs_up": 4,
  "by": "fennelfan",
  "body": "If I type creme brulee I get nothing. I don't know how to type the accents on my keyboard so I scroll to it every time.",
  "comments": []
 },
 {
  "number": 81,
  "title": "Windows: photos upload sideways",
  "opened": "2025-11-02",
  "labels": [
   "bug",
   "windows",
   "size/S"
  ],
  "thumbs_up": 2,
  "by": "desk-dan",
  "body": "Only when I upload from the Windows box. The same photo from my phone is the right way up.",
  "comments": []
 },
 {
  "number": 84,
  "title": "Photos not in the backup?",
  "opened": "2025-11-16",
  "labels": [
   "bug",
   "size/S"
  ],
  "thumbs_up": 1,
  "by": "mossy",
  "body": "Moved to a new machine using Settings > Backup and then Restore. All the recipes came over, every photo is a grey box. I opened the zip and there's just the one database file in it. I still had the old disk so I'm fine.",
  "comments": [
   {
    "by": "maintainer",
    "text": "Oh no. You're right, it only ever zips the database, the photos folder isn't in there. Restore will need to put them back as well but that part's easy."
   }
  ]
 },
 {
  "number": 86,
  "title": "Keep the screen on while cooking",
  "opened": "2025-11-30",
  "labels": [
   "feature",
   "size/S"
  ],
  "thumbs_up": 16,
  "by": "okra_oscar",
  "body": "My phone goes dark when my hands are covered in dough.",
  "comments": [
   {
    "by": "fennelfan",
    "text": "Yes please"
   },
   {
    "by": "maintainer",
    "text": "Browsers have a wake lock for this now, it's a few lines on the recipe page."
   }
  ]
 },
 {
  "number": 88,
  "title": "Link to share one recipe without the password",
  "opened": "2025-12-14",
  "labels": [
   "feature",
   "size/M"
  ],
  "thumbs_up": 15,
  "by": "kcalcarla",
  "body": "I send screenshots to my mum at the moment.",
  "comments": []
 },
 {
  "number": 91,
  "title": "Grams / cups switch",
  "opened": "2026-01-20",
  "labels": [
   "feature",
   "size/L"
  ],
  "thumbs_up": 19,
  "by": "batterbowl",
  "body": "A cup of flour isn't the same weight as a cup of sugar so I know it isn't only a multiplication.",
  "comments": []
 },
 {
  "number": 93,
  "title": "Units in the wrong case",
  "opened": "2026-02-08",
  "labels": [
   "bug",
   "size/S"
  ],
  "thumbs_up": 1,
  "by": "kartoffelkai",
  "body": "It writes 500 G flour, after import only.",
  "comments": []
 },
 {
  "number": 95,
  "title": "Two recipes with the same name overwrite each other's photo",
  "opened": "2026-03-17",
  "labels": [
   "bug",
   "size/M"
  ],
  "thumbs_up": 3,
  "by": "grannys-binder",
  "body": "I have \"Apple cake\" from my aunt and \"Apple cake\" from a magazine. Whichever photo I add last shows up on both.",
  "comments": [
   {
    "by": "maintainer",
    "text": "The photo file is named after the recipe title. It should be named after the id, and the ones people have already need renaming."
   }
  ]
 },
 {
  "number": 97,
  "title": "Doubling a recipe gives the wrong amounts",
  "opened": "2026-04-25",
  "labels": [
   "bug",
   "size/M"
  ],
  "thumbs_up": 6,
  "by": "sundaybaker",
  "body": "Made a sponge for 12 and it came out like soup. I put the link in, set it from 6 people to 12, and it told me 2 cups of flour. The website has 1½ for 6 so it ought to be 3. The eggs and the sugar doubled fine. Please fix the servings thing, it can't be trusted.",
  "comments": [
   {
    "by": "okra_oscar",
    "text": "I use the servings buttons all the time and never had this, but I type my recipes in."
   }
  ]
 },
 {
  "number": 99,
  "title": "Shopping list: tick things off",
  "opened": "2026-06-02",
  "labels": [
   "feature",
   "size/S"
  ],
  "thumbs_up": 12,
  "by": "tinned-tom",
  "body": "You can make a list but you can't cross anything out in the shop.",
  "comments": []
 },
 {
  "number": 101,
  "title": "Say in the README which Python you need",
  "opened": "2026-07-11",
  "labels": [
   "docs",
   "size/S"
  ],
  "thumbs_up": 2,
  "by": "rackmount",
  "body": "It dies with a syntax error on 3.10. Took me a while to work out why.",
  "comments": []
 },
 {
  "number": 103,
  "title": "Log in again every day",
  "opened": "2026-08-19",
  "labels": [
   "bug",
   "size/S"
  ],
  "thumbs_up": 9,
  "by": "plumjam",
  "body": "The kitchen tablet asks for the password every single morning.",
  "comments": [
   {
    "by": "maintainer",
    "text": "The cookie is set to 24 hours. No good reason for that."
   }
  ]
 },
 {
  "number": 105,
  "title": "Spanish translation",
  "opened": "2026-10-06",
  "labels": [
   "feature",
   "size/M"
  ],
  "thumbs_up": 3,
  "by": "limonera",
  "body": "I can do the words if somebody shows me where they go.",
  "comments": []
 },
 {
  "number": 107,
  "title": "Import from Paprika",
  "opened": "2026-11-21",
  "labels": [
   "feature",
   "size/M"
  ],
  "thumbs_up": 10,
  "by": "sundaybaker",
  "body": "I've got 600 recipes in there and I'm not typing them again.",
  "comments": []
 }
];
