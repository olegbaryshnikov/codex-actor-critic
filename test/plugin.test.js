import test from "node:test";
import assert from "node:assert/strict";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { execFileSync, spawn } from "node:child_process";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { URL, fileURLToPath } from "node:url";
import process from "node:process";
import { clearTimeout, setTimeout } from "node:timers";
import { setTimeout as delay } from "node:timers/promises";
import { buildCriticArgs, substitute, validateDecision } from "../hooks/actor-critic-hook.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const manifest = JSON.parse(await readFile(join(root, "plugin.json"), "utf8"));
const compat = JSON.parse(await readFile(join(root, ".codex-plugin/plugin.json"), "utf8"));
const hooks = JSON.parse(await readFile(join(root, "hooks/hooks.json"), "utf8"));
const skill = await readFile(join(root, "skills/actor-critic/SKILL.md"), "utf8");
const readme = await readFile(join(root, "README.md"), "utf8");
const hookScript = join(root, "hooks/actor-critic-hook.mjs");
const codexCli = join(root, "node_modules/.bin/codex");

function invoke(action, input, env) {
  return execFileSync(process.execPath, [hookScript, action], {
    cwd: root,
    env: { ...process.env, ...env },
    input: JSON.stringify(input),
    encoding: "utf8",
  });
}

function invokeAsync(action, input, env) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(process.execPath, [hookScript, action], {
      cwd: root,
      env: { ...process.env, ...env },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
    child.once("error", rejectPromise);
    child.once("close", (code) =>
      code === 0 ? resolvePromise(stdout) : rejectPromise(new Error(stderr || `exit ${code}`)),
    );
    child.stdin.end(JSON.stringify(input));
  });
}

async function createScriptedCodex(directory) {
  const fake = join(directory, "codex-scripted.mjs");
  await writeFile(
    fake,
    `#!/usr/bin/env node
import { appendFileSync, writeFileSync } from "node:fs";
const args = process.argv.slice(2);
if (process.env.ACTOR_CRITIC_CHILD !== "1") { process.stderr.write("child marker missing\\n"); process.exit(2); }
if (process.env.FAKE_CALL_LOG) appendFileSync(process.env.FAKE_CALL_LOG, "call\\n");
if (process.env.FAKE_INVOCATIONS) appendFileSync(process.env.FAKE_INVOCATIONS, JSON.stringify({ marker: process.env.ACTOR_CRITIC_CHILD, args }) + "\\n");
if (process.env.FAKE_DELAY_MS) await new Promise((resolve) => setTimeout(resolve, Number(process.env.FAKE_DELAY_MS)));
if (process.env.FAKE_STDERR) process.stderr.write(process.env.FAKE_STDERR + "\\n");
if (process.env.FAKE_EXIT_CODE) process.exit(Number(process.env.FAKE_EXIT_CODE));
const fail = (message) => { process.stderr.write(message + "\\n"); process.exit(2); };
const execIndex = args.indexOf("exec");
if (args[0] !== "--sandbox" || args[1] !== "read-only") fail("sandbox must be global and read-only");
const configIndex = args.indexOf("--config");
if (configIndex < 0 || args[configIndex + 1] !== 'approval_policy="never"') fail("noninteractive approval policy missing");
const cwdIndex = args.indexOf("--cd");
if (cwdIndex < 0 || args[cwdIndex + 1] !== process.env.FAKE_EXPECT_CWD) fail("workspace must be passed globally");
if (execIndex < 4) fail("Codex exec subcommand missing");
const isResume = args[execIndex + 1] === "resume";
if (String(isResume) !== process.env.FAKE_EXPECT_RESUME) fail("unexpected exec/resume position");
if (isResume && (args[execIndex + 2] !== "critic-thread-1" || !args[execIndex + 3])) fail("resume requires thread id then prompt");
const schemaIndex = args.indexOf("--output-schema");
const outIndex = args.indexOf("--output-last-message");
if (!args.includes("--json") || schemaIndex < 0 || outIndex < 0) fail("missing structured output flags");
if (!args[schemaIndex + 1]?.endsWith("decision.schema.json")) fail("wrong output schema");
const out = args[outIndex + 1];
if (!out) fail("missing output file");
const decision = process.env.FAKE_DECISION;
const response = decision === "invalid" ? "plain text is not a decision" : JSON.stringify({ decision, prompt: decision === "followup" ? "Run the missing regression test." : "", review: decision === "finish" ? "Inspected changed files and confirmed the regression test passes." : "PRIVATE: review notes for user only", summary: decision === "finish" ? "Implementation verified." : "", clarificationsReviewed: process.env.FAKE_CLARIFICATIONS_REVIEWED !== "false" });
writeFileSync(out, response);
process.stdout.write(JSON.stringify({ type: "thread.started", thread_id: "critic-thread-1" }) + "\\n");
`,
    "utf8",
  );
  await chmod(fake, 0o700);
  return fake;
}

async function createGitWorkspace(directory) {
  await mkdir(directory, { recursive: true });
  execFileSync("git", ["init", "-q"], { cwd: directory });
  execFileSync("git", ["config", "user.name", "Scripted Test"], { cwd: directory });
  execFileSync("git", ["config", "user.email", "scripted@example.invalid"], { cwd: directory });
  await writeFile(join(directory, "work.txt"), "baseline\\n");
  execFileSync("git", ["add", "work.txt"], { cwd: directory });
  execFileSync("git", ["commit", "-qm", "baseline"], { cwd: directory });
}

const baseState = {
  version: 1,
  sessionId: "parser-thread",
  task: "$actor-critic Test parser args",
  cwd: root,
  criticThreadId: null,
  decisions: 0,
  lastReviewedTurnId: null,
  status: "active",
};

test("Codex-selected portable manifest declares the same native hook file as the legacy fallback", () => {
  assert.equal(manifest.name, "actor-critic");
  assert.equal(manifest.$schema, "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json");
  assert.equal(manifest.extensions["com.openai"].hooks, "./hooks/hooks.json");
  assert.equal(compat.hooks, manifest.extensions["com.openai"].hooks);
  assert.ok(hooks.hooks.UserPromptSubmit);
  assert.ok(hooks.hooks.Stop);
  assert.equal(hooks.hooks.SessionEnd, undefined);
});

function appServerClient(child) {
  let pending = "";
  const received = [];
  const waiters = new Map();
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    pending += chunk;
    const lines = pending.split("\n");
    pending = lines.pop() ?? "";
    for (const line of lines) {
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }
      received.push(message);
      const waiter = waiters.get(message.id);
      if (waiter) {
        waiters.delete(message.id);
        clearTimeout(waiter.timer);
        waiter.resolve(message);
      }
    }
  });
  return (id, method, params) =>
    new Promise((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        waiters.delete(id);
        rejectPromise(
          new Error(
            `Timed out waiting for app-server ${method}; received ${JSON.stringify(received.slice(-5))}`,
          ),
        );
      }, 20_000);
      waiters.set(id, { resolve: resolvePromise, reject: rejectPromise, timer });
      child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
    });
}

test("Codex 0.179 loads UserPromptSubmit and Stop from the installed portable root manifest", async (t) => {
  const directory = await mkdtemp(join(homedir(), ".codex-native-plugin-hooks-"));
  let server;
  t.after(async () => {
    if (server && server.exitCode === null) {
      const exited = new Promise((resolvePromise) => {
        const timer = setTimeout(() => resolvePromise(false), 5_000);
        server.once("exit", () => {
          clearTimeout(timer);
          resolvePromise(true);
        });
      });
      if (process.platform !== "win32") {
        try {
          process.kill(-server.pid, "SIGTERM");
        } catch {
          server.kill("SIGTERM");
        }
      } else {
        server.kill("SIGTERM");
      }
      if (!(await exited)) {
        if (process.platform !== "win32") {
          try {
            process.kill(-server.pid, "SIGKILL");
          } catch {
            server.kill("SIGKILL");
          }
        } else {
          server.kill("SIGKILL");
        }
        if (server.exitCode === null && server.signalCode === null)
          await new Promise((resolvePromise) => server.once("exit", resolvePromise));
      }
    }
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const home = join(directory, "codex-home");
  const source = join(directory, "clean-source");
  await mkdir(home, { recursive: true, mode: 0o700 });
  await mkdir(source, { recursive: true });
  await writeFile(join(home, "config.toml"), "[features]\nplugins = true\nhooks = true\n");
  const tracked = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "buffer" })
    .toString("utf8")
    .split("\0")
    .filter(Boolean);
  for (const relative of tracked) {
    const destination = join(source, relative);
    await mkdir(dirname(destination), { recursive: true });
    await copyFile(join(root, relative), destination);
  }
  const env = { ...process.env, CODEX_HOME: home };
  execFileSync(codexCli, ["plugin", "marketplace", "add", source], { cwd: root, env });
  execFileSync(codexCli, ["plugin", "add", "actor-critic@codex-actor-critic"], { cwd: root, env });

  server = spawn(codexCli, ["app-server", "--stdio"], {
    cwd: root,
    env,
    stdio: ["pipe", "pipe", "pipe"],
    detached: process.platform !== "win32",
  });
  const rpc = appServerClient(server);
  const initialized = await rpc(1, "initialize", {
    clientInfo: { name: "plugin-hook-regression", title: "plugin-hook-regression", version: "1" },
  });
  assert.ok(initialized.result?.userAgent?.includes("0.179.0"));
  server.stdin.write('{"method":"initialized","params":{}}\n');
  const listed = await rpc(2, "hooks/list", { cwds: [root] });
  const pluginHooks = listed.result?.data?.[0]?.hooks ?? [];
  assert.deepEqual(pluginHooks.map((hook) => hook.eventName).sort(), ["stop", "userPromptSubmit"]);
  assert.ok(
    pluginHooks.every((hook) => hook.source === "plugin"),
    JSON.stringify(pluginHooks),
  );
  assert.ok(pluginHooks.every((hook) => hook.trustStatus === "untrusted"));
  assert.ok(pluginHooks.every((hook) => hook.sourcePath.includes("plugins/cache")));
});

test("prompt substitution is single-pass and preserves inserted values verbatim", () => {
  const task = "$actor-critic {{nested}}\\nsecond line";
  assert.equal(
    substitute("Task={{task}}; again={{task}}; unknown={{missing}}", { task }),
    `Task=${task}; again=${task}; unknown=`,
  );
});

test("Critic decisions require structured fields and evidence to finish", () => {
  assert.throws(() => validateDecision("finished"));
  assert.throws(() =>
    validateDecision({
      decision: "finish",
      prompt: "",
      review: "",
      summary: "",
      clarificationsReviewed: true,
    }),
  );
  assert.throws(() =>
    validateDecision({
      decision: "followup",
      prompt: " ",
      review: "",
      summary: "",
      clarificationsReviewed: true,
    }),
  );
  assert.equal(
    validateDecision({
      decision: "finish",
      prompt: "",
      review: "evidence",
      summary: "done",
      clarificationsReviewed: true,
    }).decision,
    "finish",
  );
});

test("Codex CLI 0.179 parses actual initial and resume invocations in help mode without provider calls", () => {
  const oldCriticBase = process.env.ACTOR_CRITIC_CRITIC_BASE_URL;
  process.env.ACTOR_CRITIC_CRITIC_BASE_URL = "http://127.0.0.1:41093/v1";
  const cases = [
    {
      state: baseState,
      outputPath: "/tmp/actor-critic-parser-initial.json",
      expected: /Run Codex non-interactively/,
    },
    {
      state: { ...baseState, criticThreadId: "critic-thread-1" },
      outputPath: "/tmp/actor-critic-parser-resume.json",
      expected: /Resume a previous session/,
    },
  ];
  for (const entry of cases) {
    const args = buildCriticArgs({
      state: entry.state,
      actorMessage: "Parser-only Actor result",
      cwd: root,
      outputPath: entry.outputPath,
    });
    assert.deepEqual(args.slice(0, 4), ["--sandbox", "read-only", "--cd", root]);
    assert.equal(args[args.indexOf("--config") + 1], 'approval_policy="never"');
    assert.equal(
      args[args.lastIndexOf("--config") + 1],
      'model_providers.zai.base_url="http://127.0.0.1:41093/v1"',
    );
    assert.ok(args.includes("--output-schema"));
    assert.ok(args.includes("--output-last-message"));
    assert.ok(args.includes("--json"));
    const output = execFileSync(codexCli, [...args, "--help"], {
      cwd: root,
      encoding: "utf8",
      timeout: 15_000,
    });
    assert.match(output, entry.expected);
  }
  if (oldCriticBase === undefined) delete process.env.ACTOR_CRITIC_CRITIC_BASE_URL;
  else process.env.ACTOR_CRITIC_CRITIC_BASE_URL = oldCriticBase;
});

test("same-turn identical Stop events preserve/review follow-ups, resume state, and isolate user review", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "codex-ac-scripted-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const profile = join(directory, "profile");
  const workspace = join(directory, "project");
  const subdirectory = join(workspace, "packages", "app");
  await createGitWorkspace(workspace);
  await mkdir(subdirectory, { recursive: true });
  const codex = await createScriptedCodex(directory);
  const invocationLog = join(directory, "critic-invocations.jsonl");
  const common = {
    CODEX_HOME: profile,
    ACTOR_CRITIC_CODEX_BIN: codex,
    FAKE_EXPECT_CWD: workspace,
    FAKE_INVOCATIONS: invocationLog,
  };
  const prompt = "$actor-critic Implement the exact user task.";
  const input = {
    session_id: "actor-thread-1",
    turn_id: "actor-turn-1",
    cwd: subdirectory,
    prompt,
  };
  const activation = JSON.parse(invoke("prompt", input, common));
  assert.match(activation.hookSpecificOutput.additionalContext, /persistent Critic/);
  const statePath = join(profile, "actor-critic", "actor-thread-1.json");
  const saved = JSON.parse(await readFile(statePath, "utf8"));
  assert.equal(saved.task, prompt);

  const actorMessage = "Actor has completed this implementation pass.";
  const first = JSON.parse(
    invoke(
      "stop",
      { ...input, last_assistant_message: actorMessage },
      { ...common, FAKE_DECISION: "followup", FAKE_EXPECT_RESUME: "false" },
    ),
  );
  assert.equal(first.decision, "block");
  assert.match(first.reason, /Run the missing regression test/);
  assert.doesNotMatch(first.reason, /PRIVATE/);
  assert.match(first.systemMessage, /PRIVATE: review notes for user only/);
  let state = JSON.parse(await readFile(statePath, "utf8"));
  assert.equal(state.criticThreadId, "critic-thread-1");
  assert.equal(state.decisions, 1);
  const initialCall = JSON.parse((await readFile(invocationLog, "utf8")).trim().split("\n")[0]);
  assert.equal(initialCall.marker, "1");
  const execIndex = initialCall.args.indexOf("exec");
  const criticPrompt = initialCall.args[execIndex + 1];
  assert.ok(
    criticPrompt.includes(prompt),
    "Critic prompt retains the original invocation verbatim",
  );

  const childPromptInput = {
    session_id: "child-activation",
    cwd: subdirectory,
    prompt: criticPrompt,
  };
  assert.equal(invoke("prompt", childPromptInput, { ...common, ACTOR_CRITIC_CHILD: "1" }), "");
  await assert.rejects(readFile(join(profile, "actor-critic", "child-activation.json"), "utf8"));

  const childStopState = {
    ...state,
    sessionId: "child-stop",
    task: criticPrompt,
    status: "active",
    criticThreadId: null,
    decisions: 0,
    pendingFollowupPrompt: null,
    lastHookResponse: null,
  };
  await writeFile(join(profile, "actor-critic", "child-stop.json"), JSON.stringify(childStopState));
  assert.equal(
    invoke(
      "stop",
      {
        ...childPromptInput,
        session_id: "child-stop",
        turn_id: "child-turn",
        last_assistant_message: "Critic result",
      },
      { ...common, ACTOR_CRITIC_CHILD: "1" },
    ),
    "",
  );
  assert.equal((await readFile(invocationLog, "utf8")).trim().split("\n").length, 1);

  const repeated = JSON.parse(
    invoke(
      "stop",
      { ...input, last_assistant_message: actorMessage },
      { ...common, FAKE_DECISION: "followup", FAKE_EXPECT_RESUME: "true" },
    ),
  );
  assert.equal(repeated.decision, "block");
  assert.match(repeated.reason, /Run the missing regression test/);
  assert.doesNotMatch(repeated.reason, /PRIVATE/);
  assert.match(repeated.systemMessage, /PRIVATE: review notes for user only/);
  state = JSON.parse(await readFile(statePath, "utf8"));
  assert.equal(state.decisions, 2);
  assert.equal(state.pendingFollowupPrompt, "Run the missing regression test.");
  assert.equal(state.lastReviewedTurnId, "actor-turn-1");

  // No SessionEnd cleanup exists: the original session id still resumes the saved Critic thread.
  assert.equal(JSON.parse(await readFile(statePath, "utf8")).criticThreadId, "critic-thread-1");
  const resumed = JSON.parse(
    invoke(
      "stop",
      { ...input, last_assistant_message: actorMessage },
      { ...common, FAKE_DECISION: "finish", FAKE_EXPECT_RESUME: "true" },
    ),
  );
  assert.match(resumed.systemMessage, /Critic review: Inspected changed files/);
  state = JSON.parse(await readFile(statePath, "utf8"));
  assert.equal(state.status, "finished");
  assert.equal(state.decisions, 3);
  assert.equal(state.pendingFollowupPrompt, null);
  const calls = (await readFile(invocationLog, "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(calls.length, 3);
  assert.ok(calls.every((call) => call.marker === "1"));
  assert.equal(calls[1].args[calls[1].args.indexOf("exec") + 1], "resume");
  assert.equal(calls[2].args[calls[2].args.indexOf("exec") + 1], "resume");
});

test("simultaneous identical Stop handlers serialize and share one Critic result", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "codex-ac-concurrent-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const profile = join(directory, "profile");
  const workspace = join(directory, "project");
  await createGitWorkspace(workspace);
  const codex = await createScriptedCodex(directory);
  const logPath = join(directory, "critic-calls.log");
  const common = {
    CODEX_HOME: profile,
    ACTOR_CRITIC_CODEX_BIN: codex,
    FAKE_EXPECT_CWD: workspace,
    FAKE_CALL_LOG: logPath,
    FAKE_DELAY_MS: "250",
    FAKE_DECISION: "followup",
    FAKE_EXPECT_RESUME: "false",
  };
  const input = {
    session_id: "concurrent-session",
    turn_id: "same-turn",
    cwd: workspace,
    prompt: "$actor-critic Test concurrent stops",
    last_assistant_message: "Same event payload",
  };
  invoke("prompt", input, common);
  const outputs = await Promise.all([
    invokeAsync("stop", input, common),
    invokeAsync("stop", input, common),
  ]);
  assert.deepEqual(JSON.parse(outputs[0]), JSON.parse(outputs[1]));
  assert.equal(JSON.parse(outputs[0]).decision, "block");
  assert.equal((await readFile(logPath, "utf8")).trim().split("\n").length, 1);
  const state = JSON.parse(
    await readFile(join(profile, "actor-critic", "concurrent-session.json"), "utf8"),
  );
  assert.equal(state.decisions, 1);
  assert.equal(state.pendingFollowupPrompt, "Run the missing regression test.");
});

test("a new explicit invocation resets finished and unverified tasks instead of reusing old state", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "codex-ac-reset-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const profile = join(directory, "profile");
  const codex = await createScriptedCodex(directory);
  const common = {
    CODEX_HOME: profile,
    ACTOR_CRITIC_CODEX_BIN: codex,
    FAKE_EXPECT_CWD: root,
    FAKE_EXPECT_RESUME: "false",
  };
  const statePath = join(profile, "actor-critic", "reused-session.json");
  const firstTask = {
    session_id: "reused-session",
    turn_id: "turn",
    cwd: root,
    prompt: "$actor-critic First task",
  };
  invoke("prompt", firstTask, common);
  invoke(
    "stop",
    { ...firstTask, last_assistant_message: "Done" },
    { ...common, FAKE_DECISION: "finish" },
  );
  let state = JSON.parse(await readFile(statePath, "utf8"));
  assert.equal(state.status, "finished");
  const secondTask = { ...firstTask, prompt: "$actor-critic Second, distinct task" };
  invoke("prompt", secondTask, common);
  state = JSON.parse(await readFile(statePath, "utf8"));
  assert.equal(state.task, secondTask.prompt);
  assert.equal(state.status, "active");
  assert.equal(state.criticThreadId, null);
  assert.equal(state.decisions, 0);

  invoke(
    "stop",
    { ...secondTask, last_assistant_message: "Done" },
    { ...common, FAKE_DECISION: "invalid" },
  );
  state = JSON.parse(await readFile(statePath, "utf8"));
  assert.equal(state.status, "unverified");
  invoke("prompt", { ...secondTask, prompt: "$actor-critic limit 20" }, common);
  state = JSON.parse(await readFile(statePath, "utf8"));
  assert.equal(
    state.status,
    "unverified",
    "a non-limit verification failure must not be reactivated by changing the limit",
  );
  const thirdTask = { ...firstTask, prompt: "$actor-critic Third task after failure" };
  invoke("prompt", thirdTask, common);
  state = JSON.parse(await readFile(statePath, "utf8"));
  assert.equal(state.task, thirdTask.prompt);
  assert.equal(state.status, "active");
  assert.equal(state.criticThreadId, null);
  assert.equal(state.decisions, 0);
});

test("docs keep unsupported parity items explicit and scripted checks labeled", () => {
  assert.match(skill, /do not silently fall back/);
  assert.match(readme, /No provider or authentication was involved in those checks/);
  assert.match(readme, /clarification queue/);
  assert.match(readme, /pre-review checkpoint/);
});

test("text controls are consumed, private clarifications reach Critic, limits apply, and substitutions are single-pass", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "codex-ac-controls-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const profile = join(directory, "profile");
  const workspace = join(directory, "project");
  await createGitWorkspace(workspace);
  const codex = await createScriptedCodex(directory);
  const calls = join(directory, "calls.jsonl");
  const common = {
    CODEX_HOME: profile,
    ACTOR_CRITIC_CODEX_BIN: codex,
    FAKE_EXPECT_CWD: workspace,
    FAKE_INVOCATIONS: calls,
    FAKE_EXPECT_RESUME: "false",
  };
  const control = JSON.parse(
    invoke(
      "prompt",
      { session_id: "controls", prompt: "$actor-critic limit 1", cwd: workspace },
      common,
    ),
  );
  assert.equal(control.decision, "block");
  assert.match(control.reason, /limit set to 1/);
  const configured = JSON.parse(
    invoke(
      "prompt",
      { session_id: "controls", prompt: "$actor-critic critic-language ru", cwd: workspace },
      common,
    ),
  );
  assert.equal(configured.decision, "block");
  for (const locale of ["en", "ru", "zh-CN", "es", "pt", "fr", "de", "ja", "ko", "ar", "hi"]) {
    const result = JSON.parse(
      invoke(
        "prompt",
        {
          session_id: "controls",
          prompt: `$actor-critic critic-language ${locale}`,
          cwd: workspace,
        },
        common,
      ),
    );
    assert.match(result.reason, /critic-language updated/);
  }
  const invalidLocale = JSON.parse(
    invoke(
      "prompt",
      { session_id: "controls", prompt: "$actor-critic actor-language zh", cwd: workspace },
      common,
    ),
  );
  assert.match(invalidLocale.reason, /Language must be one of/);
  const task = {
    session_id: "controls",
    cwd: workspace,
    turn_id: "t1",
    prompt: "$actor-critic Build a thing",
  };
  const active = JSON.parse(invoke("prompt", task, common));
  assert.equal(active.hookSpecificOutput.hookEventName, "UserPromptSubmit");
  JSON.parse(
    invoke("prompt", { ...task, prompt: "$actor-critic model critic-model-test" }, common),
  );
  JSON.parse(
    invoke(
      "prompt",
      {
        ...task,
        prompt: "$actor-critic critic-prompt Custom task={{task}}",
      },
      common,
    ),
  );
  JSON.parse(invoke("prompt", { ...task, prompt: "$actor-critic route actor" }, common));
  const actorRouted = JSON.parse(
    invoke("prompt", { ...task, prompt: "$actor-critic clarify actor-directed detail" }, common),
  );
  assert.match(actorRouted.hookSpecificOutput.additionalContext, /actor-directed detail/);
  JSON.parse(invoke("prompt", { ...task, prompt: "$actor-critic route critic" }, common));
  const secret = "PRIVATE clarification token";
  const clarification = JSON.parse(
    invoke("prompt", { ...task, prompt: `$actor-critic clarify ${secret}` }, common),
  );
  assert.equal(clarification.decision, "block");
  assert.doesNotMatch(JSON.stringify(clarification), /PRIVATE clarification token/);
  const response = JSON.parse(
    invoke(
      "stop",
      { ...task, last_assistant_message: "implemented" },
      { ...common, FAKE_DECISION: "followup" },
    ),
  );
  assert.equal(response.decision, "block");
  const call = JSON.parse((await readFile(calls, "utf8")).trim());
  const prompt = call.args[call.args.indexOf("exec") + 1];
  assert.ok(prompt.includes(secret));
  assert.ok(prompt.includes("Custom task=$actor-critic Build a thing"));
  assert.ok(call.args.includes("critic-model-test"));
  assert.match(prompt, /Keep it clear, but simplify as possible/);
  assert.match(
    invoke("prompt", { ...task, prompt: "$actor-critic status" }, common),
    /Actor-Critic: on/,
  );
  const statePath = join(profile, "actor-critic", "controls.json");
  let state = JSON.parse(await readFile(statePath, "utf8"));
  assert.equal(state.decisions, 1);
  assert.deepEqual(state.clarifications, []);
  const queuedAfterReview = "PRIVATE clarification while limit is exhausted";
  invoke("prompt", { ...task, prompt: `$actor-critic clarify ${queuedAfterReview}` }, common);
  const limited = JSON.parse(invoke("stop", { ...task, last_assistant_message: "more" }, common));
  assert.equal(limited.decision, "block");
  assert.match(limited.reason, /reached its 1-attempt review limit/);
  const exhausted = JSON.parse(await readFile(statePath, "utf8"));
  assert.equal(exhausted.status, "unverified");
  assert.equal(exhausted.task, task.prompt);
  assert.equal(exhausted.criticThreadId, "critic-thread-1");
  assert.equal(exhausted.pendingFollowupPrompt, "Run the missing regression test.");
  assert.deepEqual(exhausted.clarifications, [queuedAfterReview]);

  const raised = JSON.parse(invoke("prompt", { ...task, prompt: "$actor-critic limit 2" }, common));
  assert.equal(raised.decision, "block");
  state = JSON.parse(await readFile(statePath, "utf8"));
  assert.equal(state.status, "active");
  assert.equal(state.task, exhausted.task);
  assert.equal(state.criticThreadId, exhausted.criticThreadId);
  assert.equal(state.pendingFollowupPrompt, exhausted.pendingFollowupPrompt);
  assert.deepEqual(state.clarifications, exhausted.clarifications);
  const resumed = JSON.parse(
    invoke(
      "stop",
      { ...task, last_assistant_message: "verified" },
      { ...common, FAKE_EXPECT_RESUME: "true", FAKE_DECISION: "finish" },
    ),
  );
  assert.match(resumed.systemMessage, /Actor-Critic verified completion/);
  const invocations = (await readFile(join(directory, "calls.jsonl"), "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  assert.equal(invocations.length, 2);
  const resumedPrompt = invocations[1].args[invocations[1].args.indexOf("exec") + 3];
  assert.ok(resumedPrompt.includes(queuedAfterReview));
  assert.ok(resumedPrompt.includes("User clarifications (Critic-only"));
  assert.deepEqual(JSON.parse(await readFile(statePath, "utf8")).clarifications, []);
});

test("clarification acknowledgement failures cannot exceed the review-attempt limit", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "codex-ac-ack-limit-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const profile = join(directory, "profile");
  const workspace = join(directory, "project");
  await createGitWorkspace(workspace);
  const codex = await createScriptedCodex(directory);
  const calls = join(directory, "calls.log");
  const common = {
    CODEX_HOME: profile,
    ACTOR_CRITIC_CODEX_BIN: codex,
    FAKE_EXPECT_CWD: workspace,
    FAKE_EXPECT_RESUME: "false",
    FAKE_DECISION: "finish",
    FAKE_CLARIFICATIONS_REVIEWED: "false",
    FAKE_CALL_LOG: calls,
  };
  const task = { session_id: "ack-limit", cwd: workspace, prompt: "$actor-critic bounded ack" };
  invoke("prompt", { ...task, prompt: "$actor-critic limit 1" }, common);
  invoke("prompt", task, common);
  const text = "keep queued until acknowledged";
  invoke("prompt", { ...task, prompt: `$actor-critic clarify ${text}` }, common);
  const responses = [1, 2, 3].map(() =>
    invoke("stop", { ...task, last_assistant_message: "work" }, common),
  );
  assert.equal(JSON.parse(responses[0]).decision, "block");
  assert.match(JSON.parse(responses[1]).reason, /attempt review limit/);
  assert.equal(responses[2], "");
  assert.equal((await readFile(calls, "utf8")).trim().split("\n").length, 1);
  const state = JSON.parse(await readFile(join(profile, "actor-critic", "ack-limit.json"), "utf8"));
  assert.equal(state.status, "unverified");
  assert.equal(state.reviewAttempts, 1);
  assert.equal(state.decisions, 0);
  assert.equal(state.task, task.prompt);
  assert.equal(state.criticThreadId, "critic-thread-1");
  assert.deepEqual(state.clarifications, [text]);
});

test("unacknowledged private clarifications remain queued and prevent completion", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "codex-ac-unseen-clarification-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const profile = join(directory, "profile");
  const workspace = join(directory, "project");
  await createGitWorkspace(workspace);
  const codex = await createScriptedCodex(directory);
  const common = {
    CODEX_HOME: profile,
    ACTOR_CRITIC_CODEX_BIN: codex,
    FAKE_EXPECT_CWD: workspace,
    FAKE_EXPECT_RESUME: "false",
    FAKE_DECISION: "finish",
  };
  const task = {
    session_id: "unseen",
    cwd: workspace,
    turn_id: "t1",
    prompt: "$actor-critic verify clarification",
  };
  invoke("prompt", task, common);
  const privateText = "do not drop this private direction";
  invoke("prompt", { ...task, prompt: `$actor-critic clarify ${privateText}` }, common);
  const rejected = JSON.parse(
    invoke(
      "stop",
      { ...task, last_assistant_message: "done" },
      { ...common, FAKE_CLARIFICATIONS_REVIEWED: "false" },
    ),
  );
  assert.equal(rejected.decision, "block");
  assert.doesNotMatch(JSON.stringify(rejected), /do not drop this private direction/);
  assert.doesNotMatch(JSON.stringify(rejected), /verified completion/);
  let state = JSON.parse(await readFile(join(profile, "actor-critic", "unseen.json"), "utf8"));
  assert.equal(state.status, "active");
  assert.equal(state.decisions, 0);
  assert.deepEqual(state.clarifications, [privateText]);
  const accepted = JSON.parse(
    invoke(
      "stop",
      { ...task, last_assistant_message: "done" },
      { ...common, FAKE_EXPECT_RESUME: "true", FAKE_CLARIFICATIONS_REVIEWED: "true" },
    ),
  );
  assert.match(accepted.systemMessage, /verified completion/);
  state = JSON.parse(await readFile(join(profile, "actor-critic", "unseen.json"), "utf8"));
  assert.equal(state.status, "finished");
  assert.deepEqual(state.clarifications, []);
});

test("off and reset recover malformed stale state locks from dead owners", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "codex-ac-stale-lock-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const profile = join(directory, "profile");
  const common = { CODEX_HOME: profile };
  const task = { session_id: "stale-lock", cwd: root, prompt: "$actor-critic lock recovery" };
  invoke("prompt", task, common);
  const lockPath = join(profile, "actor-critic", "stale-lock.state.lock");
  await writeFile(lockPath, "99999999\\n", "utf8");
  const off = JSON.parse(invoke("prompt", { ...task, prompt: "$actor-critic off" }, common));
  assert.match(off.reason, /cancelled/);
  let state = JSON.parse(await readFile(join(profile, "actor-critic", "stale-lock.json"), "utf8"));
  assert.equal(state.status, "off");
  assert.equal(state.generation, 2);
  await assert.rejects(readFile(lockPath, "utf8"));
  invoke("prompt", { ...task, prompt: "$actor-critic limit 20" }, common);
  state = JSON.parse(await readFile(join(profile, "actor-critic", "stale-lock.json"), "utf8"));
  assert.equal(state.status, "off", "raising a limit must not reactivate an off task");

  invoke("prompt", { ...task, prompt: "$actor-critic on" }, common);
  invoke("prompt", task, common);
  await writeFile(lockPath, "99999999\\n", "utf8");
  const reset = JSON.parse(invoke("prompt", { ...task, prompt: "$actor-critic reset" }, common));
  assert.match(reset.reason, /reset/);
  state = JSON.parse(await readFile(join(profile, "actor-critic", "stale-lock.json"), "utf8"));
  assert.equal(state.status, "off");
  assert.equal(state.generation, 4);
});

test("off during an outstanding Critic run prevents its late continuation", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "codex-ac-cancel-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const profile = join(directory, "profile");
  const workspace = join(directory, "project");
  await createGitWorkspace(workspace);
  const codex = await createScriptedCodex(directory);
  const common = {
    CODEX_HOME: profile,
    ACTOR_CRITIC_CODEX_BIN: codex,
    FAKE_EXPECT_CWD: workspace,
    FAKE_EXPECT_RESUME: "false",
    FAKE_DELAY_MS: "350",
    FAKE_DECISION: "followup",
  };
  const task = {
    session_id: "cancel-session",
    cwd: workspace,
    turn_id: "t1",
    prompt: "$actor-critic cancellation",
  };
  invoke("prompt", task, common);
  const review = invokeAsync("stop", { ...task, last_assistant_message: "working" }, common);
  await delay(100);
  const off = JSON.parse(invoke("prompt", { ...task, prompt: "$actor-critic off" }, common));
  assert.equal(off.decision, "block");
  assert.match(off.reason, /cancelled/);
  assert.equal(await review, "");
  const saved = JSON.parse(
    await readFile(join(profile, "actor-critic", "cancel-session.json"), "utf8"),
  );
  assert.equal(saved.status, "off");
  assert.equal(saved.pendingFollowupPrompt, null);
});

test("Critic child failure is actionable, privately diagnosed, and never marks completion verified", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "codex-ac-critic-failure-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const profile = join(directory, "profile");
  const workspace = join(directory, "project");
  await createGitWorkspace(workspace);
  const codex = await createScriptedCodex(directory);
  const task = { session_id: "critic-failure", cwd: workspace, prompt: "$actor-critic fail child" };
  const common = {
    CODEX_HOME: profile,
    ACTOR_CRITIC_CODEX_BIN: codex,
    FAKE_EXPECT_CWD: workspace,
    FAKE_EXPECT_RESUME: "false",
    FAKE_EXIT_CODE: "7",
    FAKE_STDERR: "ERROR approval required; Bearer super-secret-value PRIVATE review payload",
  };
  invoke("prompt", task, common);
  const response = JSON.parse(invoke("stop", { ...task, last_assistant_message: "done" }, common));
  assert.equal(response.decision, "block");
  assert.match(response.reason, /Critic Codex exited with status 7/);
  assert.match(response.reason, /completion is unverified/);
  assert.doesNotMatch(JSON.stringify(response), /super-secret-value|PRIVATE review payload/);
  const state = JSON.parse(
    await readFile(join(profile, "actor-critic", "critic-failure.json"), "utf8"),
  );
  assert.equal(state.status, "unverified");
  assert.equal(state.decisions, 0);
  assert.equal(state.criticThreadId, null);
  const diagnostic = JSON.parse(await readFile(state.criticDiagnosticPath, "utf8"));
  assert.equal(diagnostic.exitCode, 7);
  assert.equal(diagnostic.signal, null);
  assert.match(diagnostic.stderr, /approval required/);
  assert.doesNotMatch(diagnostic.stderr, /super-secret-value|PRIVATE review payload/);
  assert.equal(diagnostic.stderr.includes("Bearer "), false);
});

test("Critic subprocess timeout is captured separately and leaves completion unverified", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "codex-ac-critic-timeout-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const profile = join(directory, "profile");
  const workspace = join(directory, "project");
  await createGitWorkspace(workspace);
  const codex = await createScriptedCodex(directory);
  const task = {
    session_id: "critic-timeout",
    cwd: workspace,
    prompt: "$actor-critic timeout child",
  };
  const common = {
    CODEX_HOME: profile,
    ACTOR_CRITIC_CODEX_BIN: codex,
    ACTOR_CRITIC_CHILD_TIMEOUT_MS: "25",
    FAKE_DELAY_MS: "250",
    FAKE_EXPECT_CWD: workspace,
    FAKE_EXPECT_RESUME: "false",
  };
  invoke("prompt", task, common);
  const response = JSON.parse(invoke("stop", { ...task, last_assistant_message: "done" }, common));
  assert.match(response.reason, /Critic Codex timed out/);
  assert.match(response.reason, /completion is unverified/);
  const state = JSON.parse(
    await readFile(join(profile, "actor-critic", "critic-timeout.json"), "utf8"),
  );
  assert.equal(state.status, "unverified");
  const diagnostic = JSON.parse(await readFile(state.criticDiagnosticPath, "utf8"));
  assert.equal(diagnostic.timedOut, true);
  assert.equal(diagnostic.exitCode, null);
  assert.ok(diagnostic.signal);
});
