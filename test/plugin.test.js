import test from "node:test";
import assert from "node:assert/strict";
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { URL } from "node:url";
import { fileURLToPath } from "node:url";
import process from "node:process";
import { validateDecision } from "../hooks/actor-critic-hook.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const manifest = JSON.parse(await readFile(join(root, "plugin.json"), "utf8"));
const compat = JSON.parse(await readFile(join(root, ".codex-plugin/plugin.json"), "utf8"));
const hooks = JSON.parse(await readFile(join(root, "hooks/hooks.json"), "utf8"));
const skill = await readFile(join(root, "skills/actor-critic/SKILL.md"), "utf8");
const readme = await readFile(join(root, "README.md"), "utf8");
const hookScript = join(root, "hooks/actor-critic-hook.mjs");

function invoke(action, input, env) {
  return execFileSync(process.execPath, [hookScript, action], {
    cwd: root,
    env: { ...process.env, ...env },
    input: JSON.stringify(input),
    encoding: "utf8",
  });
}

async function createScriptedCodex(directory) {
  const fake = join(directory, "codex-scripted.mjs");
  await writeFile(
    fake,
    `#!/usr/bin/env node\nimport { writeFileSync } from "node:fs";\nconst args = process.argv.slice(2);\nconst out = args[args.indexOf("--output-last-message") + 1];\nconst decision = process.env.FAKE_DECISION;\nconst response = decision === "invalid" ? "plain text is not a decision" : JSON.stringify({ decision, prompt: decision === "followup" ? "Run the missing regression test." : "", review: decision === "finish" ? "Inspected changed files and confirmed the regression test passes." : "PRIVATE: internal reasoning detail", summary: decision === "finish" ? "Implementation verified." : "" });\nwriteFileSync(out, response);\nprocess.stdout.write(JSON.stringify({ type: "thread.started", thread_id: "critic-thread-1" }) + "\\n");\n`,
    "utf8",
  );
  await chmod(fake, 0o700);
  return fake;
}

test("portable plugin manifest and Codex hook entry point are packaged", () => {
  assert.equal(manifest.name, "actor-critic");
  assert.equal(compat.hooks, "./hooks/hooks.json");
  assert.ok(hooks.hooks.UserPromptSubmit);
  assert.ok(hooks.hooks.Stop);
  assert.ok(hooks.hooks.SessionEnd);
});

test("Critic decisions require structured fields and evidence to finish", () => {
  assert.throws(() => validateDecision("finished"));
  assert.throws(() =>
    validateDecision({ decision: "finish", prompt: "", review: "", summary: "" }),
  );
  assert.throws(() =>
    validateDecision({ decision: "followup", prompt: " ", review: "", summary: "" }),
  );
  assert.equal(
    validateDecision({ decision: "finish", prompt: "", review: "evidence", summary: "done" })
      .decision,
    "finish",
  );
});

test("scripted hook integration persists separate Critic thread and withholds review from Actor", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "codex-ac-scripted-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const profile = join(directory, "profile");
  const codex = await createScriptedCodex(directory);
  const common = { CODEX_HOME: profile, ACTOR_CRITIC_CODEX_BIN: codex };
  const prompt = "$actor-critic Implement the exact user task.";
  const input = { session_id: "actor-thread-1", turn_id: "actor-turn-1", cwd: root, prompt };
  const activation = JSON.parse(invoke("prompt", input, common));
  assert.match(activation.hookSpecificOutput.additionalContext, /persistent Critic/);
  const statePath = join(profile, "actor-critic", "actor-thread-1.json");
  const saved = JSON.parse(await readFile(statePath, "utf8"));
  assert.equal(saved.task, prompt);

  const followup = JSON.parse(
    invoke(
      "stop",
      { ...input, last_assistant_message: "I implemented the feature." },
      { ...common, FAKE_DECISION: "followup" },
    ),
  );
  assert.equal(followup.decision, "block");
  assert.match(followup.reason, /Run the missing regression test/);
  assert.doesNotMatch(followup.reason, /PRIVATE/);
  const continued = JSON.parse(await readFile(statePath, "utf8"));
  assert.equal(continued.criticThreadId, "critic-thread-1");
  assert.equal(continued.decisions, 1);
  assert.equal(
    invoke(
      "stop",
      { ...input, last_assistant_message: "Repeated stop event." },
      { ...common, FAKE_DECISION: "followup" },
    ),
    "",
  );
  const stillOneDecision = JSON.parse(await readFile(statePath, "utf8"));
  assert.equal(stillOneDecision.decisions, 1);

  const finished = JSON.parse(
    invoke(
      "stop",
      { ...input, turn_id: "actor-turn-2", last_assistant_message: "The test now passes." },
      { ...common, FAKE_DECISION: "finish" },
    ),
  );
  assert.match(finished.systemMessage, /Critic review: Inspected changed files/);
  const completed = JSON.parse(await readFile(statePath, "utf8"));
  assert.equal(completed.status, "finished");
  assert.equal(completed.decisions, 2);
});

test("scripted invalid Critic output is explicitly unverified, not completion", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "codex-ac-invalid-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const profile = join(directory, "profile");
  const codex = await createScriptedCodex(directory);
  const common = { CODEX_HOME: profile, ACTOR_CRITIC_CODEX_BIN: codex };
  const input = {
    session_id: "invalid-thread",
    turn_id: "turn-1",
    cwd: root,
    prompt: "$actor-critic Check task",
  };
  invoke("prompt", input, common);
  const output = JSON.parse(
    invoke(
      "stop",
      { ...input, last_assistant_message: "Done." },
      { ...common, FAKE_DECISION: "invalid" },
    ),
  );
  assert.equal(output.decision, "block");
  assert.match(output.reason, /unverified/);
  const state = JSON.parse(
    await readFile(join(profile, "actor-critic", "invalid-thread.json"), "utf8"),
  );
  assert.equal(state.status, "unverified");
});

test("docs distinguish scripted checks from live Codex/provider verification", () => {
  assert.match(skill, /do not silently fall back/);
  assert.match(readme, /No provider or authentication was involved in those checks/);
});
