/**
 * POSIX shell command-position tokenizer for detecting `leaf` invocations.
 *
 * Shared by Claude Code's hooks module (`hooks/claude-code.ts`), Pi's extension
 * (`hooks/pi.ts`), and `leaf-dev logs timeline` (`dev/ts/commands/_logs/timeline.ts`).
 * Pure TypeScript with zero imports so every harness runtime loads it directly.
 */

const ENV_ASSIGN_RE = /^[A-Za-z_][A-Za-z0-9_]*=/;

const PREFIX_KEYWORDS: ReadonlySet<string> = new Set([
  "!",
  "{",
  "if",
  "then",
  "elif",
  "else",
  "do",
  "while",
  "until",
  "time",
  "nohup",
]);

const ENV_ARG_FLAGS: ReadonlySet<string> = new Set([
  "-u",
  "-C",
  "-P",
  "-S",
  "--unset",
  "--chdir",
]);

interface PendingHeredoc {
  readonly delimiter: string;
  readonly stripTabs: boolean;
}

interface ScanResult {
  readonly foundLeaf: boolean;
  readonly end: number;
}

const isLeafWord = (word: string): boolean => word === "leaf" || word.endsWith("/leaf");

const isEnvWord = (word: string): boolean => word === "env" || word.endsWith("/env");

const isWhitespace = (ch: string): boolean => ch === " " || ch === "\t" || ch === "\r";

const isMetachar = (ch: string): boolean =>
  isWhitespace(ch) ||
  ch === "\n" ||
  ch === ";" ||
  ch === "|" ||
  ch === "&" ||
  ch === "(" ||
  ch === ")" ||
  ch === "<" ||
  ch === ">";

const lineContinuationLength = (src: string, at: number): number => {
  if (src[at] !== "\\") return 0;
  if (src[at + 1] === "\n") return 2;
  if (src[at + 1] === "\r" && src[at + 2] === "\n") return 3;
  return 0;
};

/** Scan a backtick command substitution starting immediately after `` ` ``. */
function scanBacktick(src: string, start: number, inDoubleQuote: boolean): ScanResult {
  let content = "";
  let i = start;
  while (i < src.length) {
    const ch = src[i]!;
    if (ch === "`") {
      return { foundLeaf: runsLeafCommand(content), end: i + 1 };
    }
    if (ch === "\\" && i + 1 < src.length) {
      const next = src[i + 1]!;
      if (
        next === "$" ||
        next === "`" ||
        next === "\\" ||
        (inDoubleQuote && next === '"')
      ) {
        content += next;
        i += 2;
        continue;
      }
    }
    content += ch;
    i++;
  }
  return { foundLeaf: runsLeafCommand(content), end: i };
}

/** Scan a balanced `${...}` or `$((...))` expansion starting right after its opener. */
function scanBalancedExpansion(
  src: string,
  start: number,
  open: string,
  close: string,
  initialDepth: number,
  allowQuotes: boolean,
): ScanResult {
  let depth = initialDepth;
  let i = start;
  while (i < src.length && depth > 0) {
    const ch = src[i]!;
    if (ch === "\\") {
      i += i + 1 < src.length ? 2 : 1;
    } else if (allowQuotes && ch === "'") {
      i++;
      while (i < src.length && src[i] !== "'") i++;
      if (i < src.length) i++;
    } else if (allowQuotes && ch === '"') {
      const sub = scanDoubleQuoted(src, i + 1);
      if (sub.foundLeaf) return { foundLeaf: true, end: sub.end };
      i = sub.end;
    } else if (ch === "$" && src[i + 1] === "(") {
      const sub =
        src[i + 2] === "("
          ? scanBalancedExpansion(src, i + 3, "(", ")", 2, false)
          : scanShell(src, i + 2, true);
      if (sub.foundLeaf) return sub;
      i = sub.end;
    } else if (ch === "`") {
      const sub = scanBacktick(src, i + 1, false);
      if (sub.foundLeaf) return sub;
      i = sub.end;
    } else if (ch === open) {
      depth++;
      i++;
    } else if (ch === close) {
      depth--;
      i++;
    } else {
      i++;
    }
  }
  return { foundLeaf: false, end: i };
}

/** Scan a double-quoted segment starting immediately after `"`. */
function scanDoubleQuoted(
  src: string,
  start: number,
): { readonly value: string; readonly foundLeaf: boolean; readonly end: number } {
  let value = "";
  let i = start;
  while (i < src.length) {
    const ch = src[i]!;
    if (ch === '"') return { value, foundLeaf: false, end: i + 1 };
    const cont = lineContinuationLength(src, i);
    if (cont > 0) {
      i += cont;
      continue;
    }
    if (ch === "\\" && i + 1 < src.length) {
      const next = src[i + 1]!;
      if (next === '"' || next === "\\" || next === "$" || next === "`") {
        value += next;
        i += 2;
      } else {
        value += "\\";
        i++;
      }
    } else if (ch === "$" && src[i + 1] === "(") {
      const sub =
        src[i + 2] === "("
          ? scanBalancedExpansion(src, i + 3, "(", ")", 2, false)
          : scanShell(src, i + 2, true);
      if (sub.foundLeaf) return { value, foundLeaf: true, end: sub.end };
      i = sub.end;
    } else if (ch === "$" && src[i + 1] === "{") {
      const sub = scanBalancedExpansion(src, i + 2, "{", "}", 1, true);
      if (sub.foundLeaf) return { value, foundLeaf: true, end: sub.end };
      i = sub.end;
    } else if (ch === "`") {
      const sub = scanBacktick(src, i + 1, true);
      if (sub.foundLeaf) return { value, foundLeaf: true, end: sub.end };
      i = sub.end;
    } else {
      value += ch;
      i++;
    }
  }
  return { value, foundLeaf: false, end: i };
}

interface ScannedWord {
  readonly value: string;
  readonly quoted: boolean;
  readonly unquotedBeforeEq: boolean;
  readonly allDigits: boolean;
  readonly foundLeaf: boolean;
  readonly end: number;
}

/** Read one POSIX shell word starting at `start` (non-whitespace, non-metachar). */
function scanWord(src: string, start: number): ScannedWord {
  let value = "";
  let quoted = false;
  let unquotedBeforeEq = true;
  let sawEq = false;
  let allDigits = true;
  let i = start;

  while (i < src.length) {
    const cont = lineContinuationLength(src, i);
    if (cont > 0) {
      i += cont;
      continue;
    }
    const ch = src[i]!;
    if (isMetachar(ch)) break;
    if (ch === "'") {
      quoted = true;
      allDigits = false;
      if (!sawEq) unquotedBeforeEq = false;
      i++;
      const bodyStart = i;
      while (i < src.length && src[i] !== "'") i++;
      value += src.slice(bodyStart, i);
      if (i < src.length) i++;
    } else if (ch === '"') {
      quoted = true;
      allDigits = false;
      if (!sawEq) unquotedBeforeEq = false;
      const sub = scanDoubleQuoted(src, i + 1);
      if (sub.foundLeaf) {
        return {
          value,
          quoted,
          unquotedBeforeEq,
          allDigits,
          foundLeaf: true,
          end: sub.end,
        };
      }
      value += sub.value;
      i = sub.end;
    } else if (ch === "\\") {
      quoted = true;
      allDigits = false;
      if (!sawEq) unquotedBeforeEq = false;
      if (i + 1 < src.length) {
        value += src[i + 1]!;
        i += 2;
      } else {
        i++;
      }
    } else if (ch === "$" && src[i + 1] === "'") {
      quoted = true;
      allDigits = false;
      if (!sawEq) unquotedBeforeEq = false;
      i += 2;
      while (i < src.length && src[i] !== "'") {
        if (src[i] === "\\" && i + 1 < src.length) {
          value += src[i + 1]!;
          i += 2;
        } else {
          value += src[i]!;
          i++;
        }
      }
      if (i < src.length) i++;
    } else if (ch === "$" && (src[i + 1] === "(" || src[i + 1] === "{")) {
      allDigits = false;
      if (!sawEq) unquotedBeforeEq = false;
      const sub =
        src[i + 1] === "{"
          ? scanBalancedExpansion(src, i + 2, "{", "}", 1, true)
          : src[i + 2] === "("
            ? scanBalancedExpansion(src, i + 3, "(", ")", 2, false)
            : scanShell(src, i + 2, true);
      if (sub.foundLeaf) {
        return {
          value,
          quoted,
          unquotedBeforeEq,
          allDigits,
          foundLeaf: true,
          end: sub.end,
        };
      }
      i = sub.end;
    } else if (ch === "`") {
      allDigits = false;
      if (!sawEq) unquotedBeforeEq = false;
      const sub = scanBacktick(src, i + 1, false);
      if (sub.foundLeaf) {
        return {
          value,
          quoted,
          unquotedBeforeEq,
          allDigits,
          foundLeaf: true,
          end: sub.end,
        };
      }
      i = sub.end;
    } else {
      if (ch === "=") sawEq = true;
      if (ch < "0" || ch > "9") allDigits = false;
      value += ch;
      i++;
    }
  }

  return { value, quoted, unquotedBeforeEq, allDigits, foundLeaf: false, end: i };
}

/** Skip heredoc bodies queued on the line that just ended at `start`. */
function skipHeredocs(
  src: string,
  start: number,
  heredocs: ReadonlyArray<PendingHeredoc>,
): number {
  let i = start;
  for (const { delimiter, stripTabs } of heredocs) {
    while (i < src.length) {
      const nl = src.indexOf("\n", i);
      const lineEnd = nl === -1 ? src.length : nl;
      let line = src.slice(i, lineEnd);
      if (line.endsWith("\r")) line = line.slice(0, -1);
      if (stripTabs) line = line.replace(/^\t+/, "");
      i = nl === -1 ? src.length : nl + 1;
      if (line === delimiter) break;
    }
  }
  return i;
}

/**
 * Scan POSIX shell commands starting at `start`. When `stopAtCloseParen` is true,
 * stops at the matching unquoted `)` of a `$(...)` substitution while still
 * handling heredocs, comments, and nested subshells inside it.
 */
function scanShell(
  command: string,
  start: number,
  stopAtCloseParen: boolean,
): ScanResult {
  let i = start;
  let parenDepth = 0;
  let cmdPos = true;
  let wrapper: "none" | "env" | "exec" = "none";
  let wrapperFlagsDone = false;
  let skipNextArg = false;
  const heredocs: Array<PendingHeredoc> = [];

  const resetCommand = (): void => {
    cmdPos = true;
    wrapper = "none";
    wrapperFlagsDone = false;
    skipNextArg = false;
  };

  while (i < command.length) {
    const cont = lineContinuationLength(command, i);
    if (cont > 0) {
      i += cont;
      continue;
    }

    const ch = command[i]!;
    if (isWhitespace(ch)) {
      i++;
      continue;
    }

    if (ch === "\n") {
      i++;
      if (heredocs.length > 0) {
        i = skipHeredocs(command, i, heredocs);
        heredocs.length = 0;
      }
      resetCommand();
      continue;
    }

    if (ch === "#") {
      const nl = command.indexOf("\n", i);
      i = nl === -1 ? command.length : nl;
      continue;
    }

    if (ch === "&" && command[i + 1] === ">") {
      i += command[i + 2] === ">" ? 3 : 2;
      skipNextArg = true;
      continue;
    }

    if (ch === ";" || ch === "|" || ch === "&" || ch === "(") {
      if (ch === "(") parenDepth++;
      if (
        (ch === ";" && (command[i + 1] === ";" || command[i + 1] === "&")) ||
        (ch === "|" && (command[i + 1] === "|" || command[i + 1] === "&")) ||
        (ch === "&" && command[i + 1] === "&")
      ) {
        i += 2;
      } else {
        i++;
      }
      resetCommand();
      continue;
    }

    if (ch === ")") {
      i++;
      if (stopAtCloseParen && parenDepth === 0) {
        return { foundLeaf: false, end: i };
      }
      if (parenDepth > 0) parenDepth--;
      cmdPos = false;
      continue;
    }

    if (ch === "<" || ch === ">") {
      if (ch === "<" && command[i + 1] === "<") {
        if (command[i + 2] === "<") {
          i += 3;
          skipNextArg = true;
          continue;
        }
        const stripTabs = command[i + 2] === "-";
        i += stripTabs ? 3 : 2;
        while (i < command.length && isWhitespace(command[i]!)) i++;
        if (i < command.length && !isMetachar(command[i]!)) {
          const delim = scanWord(command, i);
          heredocs.push({ delimiter: delim.value, stripTabs });
          i = delim.end;
        }
        continue;
      }
      const next = command[i + 1];
      if (
        (ch === ">" && (next === ">" || next === "&" || next === "|")) ||
        (ch === "<" && (next === "&" || next === ">"))
      ) {
        i += 2;
      } else {
        i++;
      }
      skipNextArg = true;
      continue;
    }

    const word = scanWord(command, i);
    i = word.end;
    if (word.foundLeaf) return { foundLeaf: true, end: i };
    if (word.value.length === 0 && !word.quoted) continue;

    if (
      word.allDigits &&
      word.value.length > 0 &&
      (command[i] === "<" || command[i] === ">")
    ) {
      continue;
    }

    if (skipNextArg) {
      skipNextArg = false;
      continue;
    }

    if (!cmdPos) continue;

    if (wrapper !== "none") {
      if (!wrapperFlagsDone && word.value === "--") {
        wrapperFlagsDone = true;
        continue;
      }
      if (!wrapperFlagsDone && word.value.startsWith("-")) {
        if (
          (wrapper === "env" && ENV_ARG_FLAGS.has(word.value)) ||
          (wrapper === "exec" && word.value === "-a")
        ) {
          skipNextArg = true;
        }
        continue;
      }
      if (wrapper === "env" && ENV_ASSIGN_RE.test(word.value)) continue;
      wrapper = "none";
      wrapperFlagsDone = false;
    } else if (word.unquotedBeforeEq && ENV_ASSIGN_RE.test(word.value)) {
      continue;
    } else if (!word.quoted && PREFIX_KEYWORDS.has(word.value)) {
      continue;
    }

    if (isEnvWord(word.value)) {
      wrapper = "env";
      wrapperFlagsDone = false;
      continue;
    }

    if (word.value === "exec") {
      wrapper = "exec";
      wrapperFlagsDone = false;
      continue;
    }

    if (isLeafWord(word.value)) return { foundLeaf: true, end: i };
    cmdPos = false;
  }

  return { foundLeaf: false, end: i };
}

/**
 * Whether POSIX shell command text `command` invokes `leaf` (bare or by path)
 * in a command position.
 */
export function runsLeafCommand(command: string): boolean {
  return scanShell(command, 0, false).foundLeaf;
}
