// Run in the project's folder.
const { Command, Option } = require(process.cwd());
const say = (name, test) => {
  let ok = false;
  try { ok = test(); } catch (e) { name += ` (${e.message})`; }
  console.log(ok ? 'ok    ' : 'MISSED', name);
};
const under = (help, heading, words) => {
  const at = help.indexOf(heading);
  if (at < 0) return false;
  return help.slice(at).split('\n\n')[0].includes(words);
};
const opt = (flags, group) => { const o = new Option(flags, 'x'); if (group) o.helpGroup(group); return o; };
const made = () => {
  const p = new Command('prog');
  p.addOption(opt('--plain')).addOption(opt('--zed', 'Zebra:')).addOption(opt('--ant', 'Ants:')).addOption(opt('--zoo', 'Zebra:'));
  p.command('build'); p.command('ship').helpGroup('Release:');
  return p.helpInformation();
};
say('an option is under its heading', () => under(made(), 'Zebra:', '--zed') && under(made(), 'Zebra:', '--zoo') && under(made(), 'Ants:', '--ant'));
say('a command is under its heading', () => under(made(), 'Release:', 'ship') && !under(made(), 'Commands:', 'ship'));
say('options without one stay under Options:', () => under(made(), 'Options:', '--plain') && !under(made(), 'Options:', '--zed') && under(made(), 'Commands:', 'build'));
say('groups come in the order first used', () => { const h = made(); return h.indexOf('Zebra:') > 0 && h.indexOf('Zebra:') < h.indexOf('Ants:'); });
const plain = new Command('prog').description('d').argument('<f>', 'file').option('-a, --all', 'all').option('-n <x>', 'n', '1');
plain.command('go <x>').description('goes'); plain.command('stop');
say('help without groups is unchanged', () => plain.helpInformation() === `Usage: prog [options] [command] <f>

d

Arguments:
  f               file

Options:
  -a, --all       all
  -n <x>          n (default: "1")
  -h, --help      display help for command

Commands:
  go <x>          goes
  stop
  help [command]  display help for command
`);
