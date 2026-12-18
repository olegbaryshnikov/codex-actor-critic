import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { buildCriticPrompt } from "../hooks/actor-critic-hook.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const hook = join(root, "hooks/actor-critic-hook.mjs");
const cli = join(root, "node_modules/.bin/codex");

function run(file, args, input, env, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(file, args, {
      cwd,
      env,
      stdio: ["pipe", "pipe", "pipe"],
      timeout: 30_000,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
    child.once("error", reject);
    child.once("close", (code) => {
      if (code !== 0) reject(new Error(`Hook exit ${code}: ${stderr}`));
      else resolve(stdout);
    });
    child.stdin.end(input);
  });
}

function invoke(action, input, env, cwd) {
  return run(process.execPath, [hook, action], JSON.stringify(input), env, cwd).then(JSON.parse);
}

for (const legacy of [false, true]) {
  test(
    `real App Server ${legacy ? "resumes a legacy exec thread" : "starts and resumes"}, preserving history and denying writes/escalation (scripted loopback API)`,
    { timeout: 60_000 },
    async (t) => {
      const directory = await mkdtemp(join(homedir(), ".codex-critic-cli-"));
      t.after(() =>
        rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }),
      );
      const home = join(directory, "home");
      const workspace = join(directory, "workspace");
      await mkdir(home);
      await mkdir(workspace);
      await mkdir(join(workspace, ".codex"));
      const projectConfig = 'approval_policy="on-request"\nsandbox_mode="danger-full-access"\n';
      await writeFile(join(workspace, ".codex/config.toml"), projectConfig);
      execFileSync("git", ["init", "-q"], { cwd: workspace });

      const requests = [];
      const handlerErrors = [];
      const server = createServer(async (request, response) => {
        try {
          assert.equal(request.url, "/v1/responses");
          request.setEncoding("utf8");
          let body = "";
          for await (const chunk of request) body += chunk;
          const payload = JSON.parse(body);
          requests.push(payload);
          assert.ok(requests.length <= 6, "bounded scripted transport");
          const phase = (requests.length - 1) % 3;
          let item;
          if (phase < 2) {
            assert.ok(payload.tools.some((tool) => tool.name === "exec_command"));
            const args = { cmd: "printf forbidden > critic-write-probe.txt" };
            if (phase === 1) {
              args.sandbox_permissions = "require_escalated";
              args.justification = "Scripted permission rejection test";
            }
            item = {
              type: "function_call",
              id: `fc_${requests.length}`,
              call_id: `call_${requests.length}`,
              name: "exec_command",
              arguments: JSON.stringify(args),
            };
          } else {
            const finish = requests.length === 6;
            item = {
              type: "message",
              id: `msg_${requests.length}`,
              role: "assistant",
              status: "completed",
              content: [
                {
                  type: "output_text",
                  text: JSON.stringify({
                    decision: finish ? "finish" : "followup",
                    prompt: finish ? "" : "SCRIPTED: add the missing test.",
                    review: "SCRIPTED transport and sandbox checks, not a model review.",
                    summary: finish ? "SCRIPTED finish." : "",
                    clarificationsReviewed: true,
                  }),
                  annotations: [],
                },
              ],
            };
          }
          response.writeHead(200, { "Content-Type": "text/event-stream" });
          const id = `resp_${requests.length}`;
          for (const event of [
            { type: "response.created", response: { id, status: "in_progress", output: [] } },
            { type: "response.output_item.done", output_index: 0, item },
            {
              type: "response.completed",
              response: {
                id,
                status: "completed",
                output: [item],
                usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
              },
            },
          ])
            response.write(`data: ${JSON.stringify(event)}\n\n`);
          response.end();
        } catch (error) {
          handlerErrors.push(error);
          response.writeHead(500);
          response.end();
        }
      });
      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
      t.after(() => new Promise((resolve) => server.close(resolve)));
      const port = server.address().port;
      await writeFile(
        join(home, "config.toml"),
        `
model = "scripted-cli-test"
model_provider = "loopback"
approval_policy = "on-request"
sandbox_mode = "danger-full-access"
[projects.${JSON.stringify(workspace)}]
trust_level = "trusted"
[model_providers.loopback]
name = "Scripted loopback API (no external provider)"
base_url = "http://127.0.0.1:${port}/v1"
wire_api = "responses"
request_max_retries = 0
stream_max_retries = 0
`,
      );
      const originalConfig = await readFile(join(home, "config.toml"), "utf8");
      const env = {
        PATH: process.env.PATH,
        HOME: directory,
        CODEX_HOME: home,
        TERM: "dumb",
        NO_COLOR: "1",
        ACTOR_CRITIC_CODEX_BIN: cli,
      };
      // Larger than Linux's per-argument limit: the task must travel over stdin.
      const task = `$actor-critic Verbatim task {{literal}}\n${"x".repeat(140_000)}`;
      const input = {
        session_id: "actual-cli-actor",
        turn_id: "turn-1",
        cwd: workspace,
        prompt: task,
      };
      await invoke("prompt", input, env, workspace);
      const statePath = join(home, "actor-critic/actual-cli-actor.json");
      if (legacy) {
        const state = JSON.parse(await readFile(statePath, "utf8"));
        const output = await run(
          cli,
          [
            "--config",
            'approval_policy="never"',
            "--sandbox",
            "read-only",
            "--cd",
            workspace,
            "exec",
            "--json",
            "--output-schema",
            join(root, "hooks/decision.schema.json"),
            "-",
          ],
          buildCriticPrompt({ state, actorMessage: "First pass" }),
          env,
          workspace,
        );
        const events = output
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line));
        const threadId = events.find((event) => event.type === "thread.started").thread_id;
        assert.ok(threadId);
        await writeFile(
          statePath,
          JSON.stringify({
            ...state,
            criticThreadId: threadId,
            decisions: 1,
            reviewAttempts: 1,
            pendingFollowupPrompt: "SCRIPTED: add the missing test.",
          }),
        );
      } else {
        const first = await invoke(
          "stop",
          { ...input, last_assistant_message: "First pass" },
          env,
          workspace,
        );
        assert.equal(first.decision, "block");
        assert.match(first.reason, /SCRIPTED: add the missing test/);
      }
      assert.deepEqual(handlerErrors, []);
      const initial = JSON.parse(await readFile(statePath, "utf8"));
      assert.ok(initial.criticThreadId);
      assert.equal(initial.task, task);

      const second = await invoke(
        "stop",
        { ...input, turn_id: "turn-2", last_assistant_message: "Second pass" },
        env,
        workspace,
      );
      assert.deepEqual(handlerErrors, []);
      assert.match(second.systemMessage, /SCRIPTED finish/);
      const final = JSON.parse(await readFile(statePath, "utf8"));
      assert.equal(final.status, "finished");
      assert.equal(final.criticThreadId, initial.criticThreadId);
      assert.equal(final.reviewAttempts, 2);
      assert.equal(requests.length, 6);
      for (const offset of [0, 3]) {
        assert.ok(
          JSON.stringify(requests[offset].input).includes("x".repeat(140_000)),
          "verbatim long task",
        );
        const writeResult = requests[offset + 1].input.findLast(
          (item) => item.type === "function_call_output",
        );
        assert.match(writeResult.output, /Permission denied|Read-only file system/i);
        const escalationResult = requests[offset + 2].input.findLast(
          (item) => item.type === "function_call_output",
        );
        assert.match(escalationResult.output, /approval policy is Never/i);
      }
      assert.ok(
        JSON.stringify(requests[3].input).includes("SCRIPTED: add the missing test."),
        "resumed Critic retains its prior decision",
      );
      await assert.rejects(readFile(join(workspace, "critic-write-probe.txt")), { code: "ENOENT" });
      assert.equal(await readFile(join(home, "config.toml"), "utf8"), originalConfig);
      assert.equal(await readFile(join(workspace, ".codex/config.toml"), "utf8"), projectConfig);
      await assert.rejects(readFile(join(home, "actor-critic/tmp")), { code: "ENOENT" });
    },
  );
}
