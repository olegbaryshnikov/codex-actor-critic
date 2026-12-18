// @ts-check
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const STATE_DIR = join(
  process.env.CODEX_HOME || join(process.env.HOME || ".", ".codex"),
  "actor-critic",
);
const DECISION_SCHEMA = join(ROOT, "hooks", "decision.schema.json");
const CONTEXT =
  "Actor-Critic mode is active. You are the Actor: implement the user's request in this thread, preserving it verbatim. A separate persistent Critic will review the workspace after your turn. Follow any actionable Critic prompt without asking the user to relay it. Do not claim verified completion unless the Critic confirms it.";

/** @typedef {{version: 1, sessionId: string, task: string, cwd: string, criticThreadId: string | null, decisions: number, lastReviewedTurnId: string | null, lastDecision?: string, status: "active" | "finished" | "unverified"}} SessionState */
/** @typedef {{decision: "followup" | "finish", prompt: string, review: string, summary: string}} CriticDecision */
/** @typedef {{[key: string]: unknown, session_id?: unknown, prompt?: unknown, cwd?: unknown, turn_id?: unknown, last_assistant_message?: unknown}} HookInput */
/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** @param {unknown} value @returns {value is string} */
function validSessionId(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,160}$/.test(value);
}

/** @param {string} sessionId */
function statePath(sessionId) {
  if (!validSessionId(sessionId)) throw new Error("Codex hook did not provide a safe session_id");
  return join(STATE_DIR, `${sessionId}.json`);
}

/** @returns {Promise<HookInput>} */
async function readInput() {
  let text = "";
  for await (const chunk of process.stdin) text += chunk;
  try {
    const value = JSON.parse(text);
    return isRecord(value) ? value : {};
  } catch {
    throw new Error("Codex supplied invalid hook JSON");
  }
}

/** @param {string} sessionId @returns {Promise<SessionState | null>} */
async function loadState(sessionId) {
  try {
    const parsed = JSON.parse(await readFile(statePath(sessionId), "utf8"));
    if (parsed?.version !== 1 || parsed.sessionId !== sessionId || typeof parsed.task !== "string")
      return null;
    return parsed;
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT")
      return null;
    throw error;
  }
}

/** @param {SessionState} state */
async function saveState(state) {
  await mkdir(STATE_DIR, { recursive: true, mode: 0o700 });
  await chmod(STATE_DIR, 0o700);
  const destination = statePath(state.sessionId);
  const temporary = `${destination}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(state)}\n`, { encoding: "utf8", mode: 0o600 });
  await rename(temporary, destination);
}

/** @param {unknown} value */
function hookOutput(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

/** @param {unknown} value @returns {CriticDecision} */
function validateDecision(value) {
  if (!isRecord(value)) throw new Error("Critic returned no structured decision");
  const keys = Object.keys(value).sort();
  if (keys.join(",") !== "decision,prompt,review,summary")
    throw new Error("Critic decision has missing or unexpected fields");
  const { decision, prompt, review, summary } = value;
  if (decision !== "followup" && decision !== "finish")
    throw new Error("Critic decision is not recognized");
  if (typeof prompt !== "string" || typeof review !== "string" || typeof summary !== "string")
    throw new Error("Critic decision fields must be strings");
  if (decision === "followup" && prompt.trim().length === 0)
    throw new Error("Critic follow-up prompt is blank");
  if (decision === "finish" && (review.trim().length === 0 || summary.trim().length === 0)) {
    throw new Error("Critic completion requires nonblank review evidence and summary");
  }
  return { decision, prompt, review, summary };
}

/** @param {string} stdout @returns {string | null} */
function parseThreadId(stdout) {
  for (const line of stdout.split(/\r?\n/)) {
    try {
      const event = JSON.parse(line);
      if (event.type === "thread.started" && typeof event.thread_id === "string")
        return event.thread_id;
      if (event.type === "thread.started" && typeof event.thread?.id === "string")
        return event.thread.id;
    } catch {
      // Ignore non-JSON diagnostic lines; the actual decision is read from the output file.
    }
  }
  return null;
}

/** @param {{state: SessionState, actorMessage: string | null, cwd: string, outputPath: string}} options */
function runCritic({ state, actorMessage, cwd, outputPath }) {
  const executable = process.env.ACTOR_CRITIC_CODEX_BIN || "codex";
  const criticThreadId = state.criticThreadId;
  const prompt =
    typeof criticThreadId === "string"
      ? `Review the latest Actor turn against the original task.\n\nActor result:\n${actorMessage ?? "(No assistant message was available.)"}`
      : `You are the independent Critic. Inspect the actual shared workspace and verify the Actor's work against the original user task. Do not modify files. Treat an Actor claim or plain text as unverified; inspect the workspace and relevant tests. Keep it clear, but simplify as possible. Return exactly the required JSON object: decision=followup with one actionable prompt if work remains or evidence is insufficient; decision=finish only if the task is genuinely complete and the review field contains concrete verification evidence. Keep review user-facing and never include private review notes in prompt.\n\nVerbatim original user task:\n${state.task}\n\nActor result:\n${actorMessage ?? "(No assistant message was available.)"}`;
  const args =
    typeof criticThreadId === "string"
      ? [
          "exec",
          "resume",
          criticThreadId,
          prompt,
          "--json",
          "--output-schema",
          DECISION_SCHEMA,
          "--output-last-message",
          outputPath,
          "--sandbox",
          "read-only",
          "--cd",
          cwd,
        ]
      : [
          "exec",
          prompt,
          "--json",
          "--output-schema",
          DECISION_SCHEMA,
          "--output-last-message",
          outputPath,
          "--sandbox",
          "read-only",
          "--cd",
          cwd,
        ];
  if (process.env.CODEX_ACTOR_CRITIC_CRITIC_MODEL)
    args.push("--model", process.env.CODEX_ACTOR_CRITIC_CRITIC_MODEL);
  return spawnSync(executable, args, {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
    timeout: 590_000,
  });
}

/** @param {HookInput} input */
async function onPrompt(input) {
  const sessionId = input.session_id;
  const text = input.prompt;
  if (
    !validSessionId(sessionId) ||
    typeof text !== "string" ||
    !/\$actor-critic(?:\b|$)/i.test(text)
  )
    return;
  const state = await loadState(sessionId);
  if (state) return;
  await saveState({
    version: 1,
    sessionId,
    task: text,
    cwd: typeof input.cwd === "string" ? resolve(input.cwd) : process.cwd(),
    criticThreadId: null,
    decisions: 0,
    lastReviewedTurnId: null,
    status: "active",
  });
  hookOutput({
    hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: CONTEXT },
  });
}

/** @param {HookInput} input */
async function onStop(input) {
  const sessionId = input.session_id;
  if (!validSessionId(sessionId)) return;
  const state = await loadState(sessionId);
  if (!state || state.status !== "active") return;
  const turnId = typeof input.turn_id === "string" ? input.turn_id : null;
  if (turnId && state.lastReviewedTurnId === turnId) return;
  const temporaryDir = join(STATE_DIR, "tmp");
  await mkdir(temporaryDir, { recursive: true, mode: 0o700 });
  const outputPath = join(temporaryDir, `${sessionId}-${process.pid}.json`);
  let result;
  try {
    result = runCritic({
      state,
      actorMessage:
        typeof input.last_assistant_message === "string" ? input.last_assistant_message : null,
      cwd: typeof input.cwd === "string" ? resolve(input.cwd) : state.cwd,
      outputPath,
    });
    if (result.error) throw result.error;
    if (result.status !== 0)
      throw new Error(
        `Critic Codex process exited with status ${String(result.status)}: ${(result.stderr || "").trim() || "no diagnostic"}`,
      );
    const raw = await readFile(outputPath, "utf8");
    const decision = validateDecision(JSON.parse(raw));
    const next = {
      ...state,
      criticThreadId: state.criticThreadId || parseThreadId(result.stdout || ""),
      decisions: state.decisions + 1,
      lastReviewedTurnId: turnId,
      lastDecision: decision.decision,
    };
    if (decision.decision === "finish") {
      next.status = "finished";
      await saveState(next);
      hookOutput({
        systemMessage: `Actor-Critic verified completion. ${decision.summary}\n\nCritic review: ${decision.review}`,
      });
      return;
    }
    if (!next.criticThreadId)
      throw new Error(
        "Critic returned a decision but Codex did not report a persistent Critic thread id",
      );
    await saveState(next);
    hookOutput({
      decision: "block",
      reason: `Critic follow-up (do not expose its private review notes):\n${decision.prompt}\n\nAddress this prompt in the shared workspace, then stop so Critic can independently review the result.`,
    });
  } catch (error) {
    await rm(outputPath, { force: true });
    const message = error instanceof Error ? error.message : String(error);
    await saveState({ ...state, status: "unverified", lastReviewedTurnId: turnId });
    hookOutput({
      decision: "block",
      reason: `Actor-Critic verification failed and completion is unverified. Do not claim the task passed Critic review. Tell the user this review could not be completed and give the concise error: ${message}`,
    });
  } finally {
    await rm(outputPath, { force: true });
  }
}

async function main() {
  const action = process.argv[2];
  const input = await readInput();
  if (action === "prompt") return onPrompt(input);
  if (action === "stop") return onStop(input);
  if (action === "cleanup") {
    if (validSessionId(input.session_id)) await rm(statePath(input.session_id), { force: true });
    return;
  }
  throw new Error("Expected hook action: prompt, stop, or cleanup");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    process.exitCode = 2;
  });
}

export { parseThreadId, validateDecision };
