import test from "node:test";
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));

function invoke(action, input, env, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(root, "hooks/actor-critic-hook.mjs"), action], {
      cwd,
      env,
      stdio: ["pipe", "pipe", "pipe"],
      timeout: 15_000,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
    child.once("error", reject);
    child.once("close", (code) => (code === 0 ? resolve(stdout) : reject(new Error(stderr))));
    child.stdin.end(JSON.stringify(input));
  });
}

for (const mode of ["off", "reset", "timeout"]) {
  const timeout = mode === "timeout";
  test(
    `real App Server ${mode} stops a pending loopback turn without accepting completion`,
    { timeout: 25_000 },
    async (t) => {
      const directory = await mkdtemp(join(homedir(), ".codex-critic-cancel-"));
      t.after(() =>
        rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }),
      );
      const home = join(directory, "home");
      const workspace = join(directory, "workspace");
      await mkdir(home);
      await mkdir(workspace);
      execFileSync("git", ["init", "-q"], { cwd: workspace });
      let markStarted;
      const started = new Promise((resolve) => {
        markStarted = resolve;
      });
      let disconnected = false;
      const server = createServer(async (request, response) => {
        for await (const chunk of request) void chunk;
        response.writeHead(200, { "Content-Type": "text/event-stream" });
        response.write(
          'data: {"type":"response.created","response":{"id":"pending","status":"in_progress","output":[]}}\n\n',
        );
        response.on("close", () => {
          disconnected = true;
        });
        markStarted();
      });
      await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
      t.after(
        () =>
          new Promise((resolve) => {
            server.closeAllConnections();
            server.close(resolve);
          }),
      );
      await writeFile(
        join(home, "config.toml"),
        `
model="scripted-cli-test"
model_provider="loopback"
[model_providers.loopback]
name="Pending scripted loopback turn"
base_url="http://127.0.0.1:${server.address().port}/v1"
wire_api="responses"
request_max_retries=0
stream_max_retries=0
`,
      );
      const env = {
        PATH: process.env.PATH,
        HOME: directory,
        CODEX_HOME: home,
        TERM: "dumb",
        NO_COLOR: "1",
        ACTOR_CRITIC_CODEX_BIN: join(root, "node_modules/.bin/codex"),
        ACTOR_CRITIC_CHILD_TIMEOUT_MS: timeout ? "3000" : "10000",
      };
      const task = { session_id: "pending", cwd: workspace, prompt: "$actor-critic pending turn" };
      await invoke("prompt", task, env, workspace);
      const review = invoke("stop", { ...task, last_assistant_message: "done" }, env, workspace);
      await Promise.race([
        started,
        review.then(() => {
          throw new Error("Review ended before the local API request");
        }),
      ]);
      if (!timeout)
        await invoke("prompt", { ...task, prompt: `$actor-critic ${mode}` }, env, workspace);
      const output = await review;
      const state = JSON.parse(await readFile(join(home, "actor-critic/pending.json"), "utf8"));
      assert.equal(state.status, timeout ? "unverified" : "off");
      assert.equal(state.decisions, 0);
      assert.equal(state.pendingFollowupPrompt, null);
      assert.equal(disconnected, true, "the pending API connection was closed");
      if (timeout) {
        assert.match(JSON.parse(output).reason, /timed out/);
        const diagnostic = JSON.parse(await readFile(state.criticDiagnosticPath, "utf8"));
        assert.equal(diagnostic.timedOut, true);
      } else assert.equal(output, "");
    },
  );
}
