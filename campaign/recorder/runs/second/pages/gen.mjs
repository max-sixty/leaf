// Writes ten-questions.html, whose ten questions share one shape.
import { writeFileSync } from "node:fs";
const Q = [
  ["scan", "Scan the concert programmes?", "There are 312 of them, from 1958 on. Scanning takes me about two days with the feeder.", ["Scan them all", "Scan only the covers", "Leave them in boxes"]],
  ["tapes", "What should happen to the cassettes?", "Forty-one tapes, and nobody has played them since 1997. Some will have faded.", ["Copy all of them", "Copy the six with soloists", "Give them to the county archive"]],
  ["names", "Show members’ full names on the website?", "The lists from before 1980 have addresses beside the names. I would leave the addresses out.", ["Show full names", "Show initials and surname", "Show no names"]],
  ["photos", "Who may use the photographs?", "The choir paid for about half of them. The rest came from members’ own cameras.", ["Anyone, with a credit", "Members only", "Ask us each time"]],
  ["music", "Keep the worn vocal scores?", "We have 60 copies of the Messiah and use 45. The other 15 have loose pages.", ["Keep all 60", "Mend ten of the 15", "Recycle the 15"]],
  ["where", "Where should the boxes live?", "The vestry floods about once in six years. The school would lend us a dry cupboard.", ["Stay in the vestry", "Move to the school", "Split them between two homes"]],
  ["minutes", "Publish the committee minutes?", "Nothing in them is private after 1990. Two meetings before that discuss one member’s illness.", ["Publish all but those two", "Publish from 1990 on", "Keep them closed"]],
  ["robes", "What about the blue robes?", "Thirty-two robes, last worn in 2003. The theatre group has asked for some.", ["Lend them to the theatre group", "Sell them", "Keep six and give the rest away"]],
  ["talk", "Record the older members talking?", "Five of them sang in the first concert. I can lend a recorder and write the questions.", ["Record all five this spring", "Start with Joan and Peter", "Write to them instead"]],
  ["open", "When should the archive open?", "The anniversary is on 14 November. Opening before it means fewer things are scanned.", ["On the anniversary", "In September, as it stands", "Next spring, when all is done"]],
];
const html = `<!doctype html>
<html lang="en">
  <head>
    <title>Ten questions about the choir’s archive</title>
    <meta name="description" content="Ten small decisions about sixty years of a choir’s papers, tapes and robes, each answered on its own." />
  </head>
  <body>
    <main class="layout-column">
      <h1>Ten questions about the choir’s archive</h1>
      <p class="lf-lede" id="ar-lede">Each answer starts its own piece of work, so take them in any order. I begin on each as you answer it.</p>
${Q.map(([id, h, p, o]) => `      <lf-group id="${id}-q">
        <h2>${h}</h2>
        <p id="${id}-why">${p}</p>
        <lf-options id="${id}-pick">
${o.map((t, i) => `          <lf-option id="${id}-${i + 1}" label="${t}"><strong>${t}</strong></lf-option>`).join("\n")}
        </lf-options>
      </lf-group>`).join("\n")}
    </main>
  </body>
</html>
`;
writeFileSync(new URL("ten-questions.html", import.meta.url), html);
