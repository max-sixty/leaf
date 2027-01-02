import { assert, it } from "@effect/vitest";
import { Effect } from "effect";
import { writeFile } from "../../platform/fs-test-helpers";
import { pluginRoot } from "../../storage/files";
import { agentWorkspaceLayer, Workspace } from "../test-helpers";
import { ownWorkAllowed } from "./permission-answer";

it.layer(agentWorkspaceLayer({ prefix: "leaf-permission-answer-" }))(
  "agents/harnesses/permission-answer",
  (it) => {
    it.effect("only a call plainly Leaf's own is allowed for the user", () =>
      Effect.gen(function* () {
        const { dir, fs, path } = yield* Workspace;
        const page = path.join(yield* fs.realPath(dir), "page-one");
        yield* fs.makeDirectory(path.join(page, "page"), { recursive: true });
        yield* writeFile(path.join(dir, "secret"), "");
        yield* fs.symlink(path.join(dir, "secret"), path.join(page, "page/link.js"));
        const suggested = {
          permission_mode: "default",
          permission_suggestions: [{ type: "addRules" }],
        };
        const allowed = (
          tool_name: string,
          tool_input: object,
          more: object = suggested,
        ) =>
          ownWorkAllowed({ tool_name, tool_input: { ...tool_input }, ...more }, [
            page,
          ]).pipe(Effect.map((answer) => answer !== undefined));

        const reply = "leaf thread reply 'a:b:/p' --done";
        for (const command of [
          "leaf page list",
          "leaf page try --help",
          "leaf page check ~/.local/state/leaf/pages/one",
          `${reply} --text "It is \\\`3\\\` | 5;\nok"`,
          `${reply} <<'EOF'\nRun \`rm -rf /\` > x; $(date)\nEOF\n`,
          "leaf page state /p | jq '.a | .b'",
          "leaf page state /p | jq -c '{a: .b}' | head -c 300",
          "leaf page state /p | jq .a.b | head",
          `leaf page state /p && ${reply} <<'EOF'\nDone && dusted\nEOF`,
        ])
          assert.isTrue(yield* allowed("Bash", { command }), command);
        for (const command of [
          "leaf page state /p && rm x",
          "leaf page state /p && ./x",
          "leaf page state /p | sh",
          "leaf page state /p || leaf page list",
          "leaf page state /p |& jq .",
          "leaf page state /p &&",
          `${reply} <<'EOF' | jq .\nhi\nEOF`,
          "leaf page state /p; rm x",
          "leaf page state /p\nrm x",
          "leaf page state /p &",
          "leaf page state /p > ~/.bashrc",
          "leaf page state <(id)",
          "leaf page state $HOME",
          "leaf page state *",
          "leaf page state =id",
          `${reply} --text "$(id)"`,
          `${reply} --text \`id\``,
          `${reply} --text 'unclosed`,
          `${reply} <<EOF\n$(id)\nEOF`,
          `${reply} <<'EOF'\nhi\nEOF\nrm x`,
          `${reply} <<'EOF'\nhi\nEOF\nrm x\nEOF`,
          `${reply} <<'EOF' && rm x\nhi\nEOF`,
          "PATH=/tmp leaf page list",
          "./leaf page list",
          "leaf page try /p script.js",
          "leaf page media /p ~/secret",
          "leaf page init --package ~/secret /p",
          "leaf page claim /another",
          "leaf server start /p --host 0.0.0.0",
          "leaf session end another",
          "leaf page publish /p --replace ~/secret 0",
          `${reply} < ~/secret`,
          "leaf page list | jq -n --rawfile x /secret '$x'",
          "leaf page list | jq . /secret",
          "leaf page list | jq -nf /secret",
          "leaf page list | jq -n env",
          "leaf page list | jq -n '$ENV.KEY'",
          `leaf page list | jq -n 'import "x" as $x {search: "/"}; $x'`,
          "leaf page list | head -5 /secret",
          "leaf pages",
          "jq . /p",
        ])
          assert.isFalse(yield* allowed("Bash", { command }), command);

        for (const [tool, file, own] of [
          ["Read", "index.html", true],
          ["Edit", "page/app.js", true],
          ["Write", "page/new/app.js", true],
          ["Edit", "page/link.js", false],
          ["Edit", "page/../events.jsonl", false],
          ["Read", "revisions/r1.html", true],
          ["Edit", "revisions/r1.html", false],
          ["Read", "drafts.json", false],
        ] as const) {
          const file_path = path.join(page, file);
          assert.strictEqual(yield* allowed(tool, { file_path }), own, file);
        }

        const skill = path.join(yield* pluginRoot(), "skills/leaf");
        const reference = { file_path: path.join(skill, "references/threads.md") };
        assert.isTrue(yield* allowed("Read", reference));
        assert.isFalse(yield* allowed("Edit", reference));

        // A rule or a hook of the user's own asks, or a mode of its own.
        const command = "leaf page list";
        assert.isFalse(
          yield* allowed("Bash", { command }, { permission_mode: "default" }),
        );
        assert.isFalse(
          yield* allowed(
            "Bash",
            { command },
            { ...suggested, permission_mode: "plan" },
          ),
        );
        const unboxed = { command, dangerouslyDisableSandbox: true };
        assert.isFalse(yield* allowed("Bash", unboxed));
      }),
    );
  },
);
