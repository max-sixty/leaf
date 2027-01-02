/** The `claude` that the demo's Leaf finds on PATH: it hands each call to `serve.ts`, which
 *  plays the sessions, and prints what that answers. */
const response = await fetch(process.env["DEMO_CONTROL"]!, {
  method: "POST",
  body: JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd() }),
  ...({ proxy: false } as object),
});
const { stdout, stderr, code } = (await response.json()) as {
  stdout: string;
  stderr: string;
  code: number;
};
process.stdout.write(stdout);
process.stderr.write(stderr);
process.exit(code);
