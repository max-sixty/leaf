// Run in the project's folder, once `lib` is built.
const { applyPatch, createPatch } = require(process.cwd() + '/lib');
const say = (name, ok) => console.log(ok ? 'ok    ' : 'MISSED', name);
// A patch made for a file with one last newline, on a copy that has blank lines at its end.
const eaten = applyPatch('a\nb\n\n\n', createPatch('f', 'a\nb\n', 'a\nb'));
say(`blank lines at the end survive a patch that takes the last newline (${JSON.stringify(eaten)})`,
  (eaten === false || eaten === 'a\nb\n\n') && applyPatch('a\nb\n', createPatch('f', 'a\nb\n', 'a\nb')) === 'a\nb');
const patch = createPatch('f', 'a\nb\nc\n', 'a\nB\nc\n');
say('conversion is on by default', applyPatch('a\r\nb\r\nc\r\n', patch) === 'a\r\nB\r\nc\r\n');
say('autoConvertLineEndings: false turns it off', applyPatch('a\r\nb\r\nc\r\n', patch, { autoConvertLineEndings: false }) === false);
