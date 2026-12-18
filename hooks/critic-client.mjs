// @ts-check
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { clearInterval, clearTimeout, setInterval, setTimeout } from "node:timers";
import process from "node:process";

/** @typedef {{status: number | null, signal: NodeJS.Signals | null, stderr: string, error?: Error & {code?: string}, threadId: string | null, text: string}} CriticResult */
/** @typedef {{cwd: string, threadId: string | null, model?: string, prompt: string, schema: unknown, isCancelled: () => Promise<boolean>}} ReviewRequest */

/** @param {unknown} value @returns {Record<string, unknown>} */
function record(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new Error("Malformed App Server message");
  return /** @type {Record<string, unknown>} */ (value);
}

/** @param {ReviewRequest} request @returns {Promise<CriticResult>} */
export function reviewWithCodex(request) {
  return new Promise((resolve) => {
    const child = spawn(
      process.env.ACTOR_CRITIC_CODEX_BIN || "codex",
      ["app-server", "--listen", "stdio://"],
      {
        cwd: request.cwd,
        env: { ...process.env, ACTOR_CRITIC_CHILD: "1" },
        stdio: ["pipe", "pipe", "pipe"],
        detached: process.platform !== "win32",
      },
    );
    /** @type {CriticResult} */
    const result = { status: null, signal: null, stderr: "", threadId: null, text: "" };
    let closing = false;
    let closed = false;
    let completed = false;
    let shuttingDown = false;
    let checking = false;
    let bytes = 0;
    let step = 1;
    /** @type {string | null} */
    let turnId = null;
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let shutdownTimer;
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let killTimer;
    const lines = createInterface({ input: child.stdout });

    /** @param {NodeJS.Signals} signal */
    function kill(signal) {
      if (process.platform !== "win32" && child.pid) {
        try {
          process.kill(-child.pid, signal);
          return;
        } catch {
          /* Already exited. */
        }
      }
      child.kill(signal);
    }
    /** @param {unknown} message */
    function send(message) {
      if (!child.stdin.destroyed) child.stdin.write(`${JSON.stringify(message)}\n`);
    }
    function shutdown() {
      if (shuttingDown) return;
      shuttingDown = true;
      child.stdin.end();
      shutdownTimer = setTimeout(() => {
        kill("SIGTERM");
        killTimer = setTimeout(() => kill("SIGKILL"), 250);
      }, 1_000);
    }
    /** @param {string} message @param {string} [code] */
    function fail(message, code = "EPROTO") {
      if (closing) return;
      result.error = Object.assign(new Error(message), { code });
      closing = true;
      if (result.threadId && turnId && !completed) {
        send({ id: 4, method: "turn/interrupt", params: { threadId: result.threadId, turnId } });
        shutdownTimer = setTimeout(shutdown, 1_000);
      } else shutdown();
    }
    function onSignal() {
      fail("Critic review interrupted", "ECANCELED");
    }
    function onExit() {
      if (!closed) kill("SIGKILL");
    }
    process.once("SIGTERM", onSignal);
    process.once("SIGINT", onSignal);
    process.once("exit", onExit);
    const configuredTimeout = Number(process.env.ACTOR_CRITIC_CHILD_TIMEOUT_MS);
    const timeout = setTimeout(
      () => fail("Critic Codex timed out", "ETIMEDOUT"),
      Number.isFinite(configuredTimeout) && configuredTimeout > 0 ? configuredTimeout : 590_000,
    );
    const cancellation = setInterval(async () => {
      if (checking || closing) return;
      checking = true;
      try {
        if (await request.isCancelled()) fail("Critic review cancelled", "ECANCELED");
      } catch {
        fail("Could not check Critic cancellation state");
      } finally {
        checking = false;
      }
    }, 100);
    child.stderr.setEncoding("utf8").on("data", (chunk) => {
      result.stderr = (result.stderr + chunk).slice(-32_768);
    });
    child.stdin.on("error", () => fail("Critic App Server input closed", "EPIPE"));
    child.once("error", (error) => {
      result.error = error;
      closing = true;
    });
    child.once("close", (status, signal) => {
      closed = true;
      result.status = status;
      result.signal = signal;
      if (!completed && !result.error && status === 0)
        result.error = Object.assign(new Error("Critic exited without a completed turn"), {
          code: "EPROTO",
        });
      clearTimeout(timeout);
      clearTimeout(shutdownTimer);
      clearTimeout(killTimer);
      clearInterval(cancellation);
      process.removeListener("SIGTERM", onSignal);
      process.removeListener("SIGINT", onSignal);
      process.removeListener("exit", onExit);
      lines.close();
      resolve(result);
    });
    lines.on("line", (line) => {
      try {
        const message = record(JSON.parse(line));
        if (closing) {
          if (message.method === "turn/completed") {
            clearTimeout(shutdownTimer);
            shutdown();
          }
          return;
        }
        bytes += line.length;
        if (bytes > 32 * 1024 * 1024) {
          fail("Critic output exceeded the review buffer", "ENOBUFS");
          return;
        }
        if ("id" in message && "method" in message) {
          send({
            id: message.id,
            error: { code: -32601, message: "Interactive requests are disabled for Critic." },
          });
          fail("Critic requested interactive approval or input", "EINTERACTIVE");
          return;
        }
        if ("id" in message) {
          if (message.id !== step) throw new Error("Unexpected App Server response");
          if (message.error) {
            fail("Critic App Server request failed", "ERPC");
            return;
          }
          const response = record(message.result);
          if (step === 1) {
            step = 2;
            send({ method: "initialized", params: {} });
            send({
              id: 2,
              method: request.threadId ? "thread/resume" : "thread/start",
              params: {
                cwd: request.cwd,
                approvalPolicy: "never",
                sandbox: "read-only",
                ...(request.threadId ? { threadId: request.threadId } : {}),
                ...(request.model ? { model: request.model } : {}),
              },
            });
          } else if (step === 2) {
            const sandbox = record(response.sandbox);
            const id = record(response.thread).id;
            if (
              response.approvalPolicy !== "never" ||
              sandbox.type !== "readOnly" ||
              sandbox.networkAccess !== false
            )
              throw new Error("Critic App Server did not enforce read-only/never permissions");
            if (typeof id !== "string" || !id || (request.threadId && id !== request.threadId))
              throw new Error("Critic App Server returned an unexpected thread id");
            result.threadId = id;
            step = 3;
            send({
              id: 3,
              method: "turn/start",
              params: {
                threadId: id,
                cwd: request.cwd,
                approvalPolicy: "never",
                sandboxPolicy: { type: "readOnly", networkAccess: false },
                input: [{ type: "text", text: request.prompt }],
                outputSchema: request.schema,
              },
            });
          } else {
            const id = record(response.turn).id;
            if (typeof id !== "string" || !id || (turnId && id !== turnId))
              throw new Error("Critic App Server returned an unexpected turn id");
            turnId = id;
            step = 0;
          }
          return;
        }
        if (message.method === "error") {
          fail("Critic App Server reported a turn error", "ETURN");
          return;
        }
        if (!["turn/started", "item/completed", "turn/completed"].includes(String(message.method)))
          return;
        const params = record(message.params);
        if (params.threadId !== result.threadId) return;
        if (message.method === "turn/started") {
          const id = record(params.turn).id;
          if (typeof id !== "string" || !id || (turnId && id !== turnId))
            throw new Error("Unexpected Critic turn");
          turnId = id;
        } else if (message.method === "item/completed") {
          if (params.turnId !== turnId) return;
          const item = record(params.item);
          if (
            item.type === "agentMessage" &&
            typeof item.text === "string" &&
            (item.phase == null || item.phase === "final_answer")
          )
            result.text = item.text;
        } else {
          const turn = record(params.turn);
          if (!turnId || turn.id !== turnId) throw new Error("Unexpected completed Critic turn");
          completed = true;
          if (turn.status !== "completed") {
            fail("Critic turn failed or was interrupted", "ETURN");
            return;
          }
          if (!result.text.trim()) {
            fail("Critic completed without a decision");
            return;
          }
          closing = true;
          shutdown();
        }
      } catch {
        fail("Invalid Critic App Server response", "EPROTO");
      }
    });
    send({
      id: 1,
      method: "initialize",
      params: {
        clientInfo: { name: "actor-critic", version: "0.2.0" },
        capabilities: { experimentalApi: false },
      },
    });
  });
}
