// @ts-check
import { mkdir, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import process from "node:process";
import { TextDecoder } from "node:util";
import { reviewWithCodex } from "./critic-client.mjs";

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const STATE_DIR = join(
  process.env.CODEX_HOME || join(process.env.HOME || ".", ".codex"),
  "actor-critic",
);
const DECISION_SCHEMA = join(ROOT, "hooks", "decision.schema.json");
const CONTEXT =
  "Actor-Critic mode is active. You are the Actor: implement the user's request in this thread, preserving it verbatim. A separate persistent Critic will review the workspace after your turn. Follow any actionable Critic prompt without asking the user to relay it. Do not claim verified completion unless the Critic confirms it.";
const DEFAULT_CONFIG = {
  enabled: true,
  maxCriticRounds: 10,
  criticModel: "",
  actorLanguage: "",
  criticLanguage: "",
  followupFormat: "user",
  midTaskInputRecipient: "critic",
  displayMode: "both",
  languageRules: false,
  criticPrompt: "",
  actorPrompt: "",
};
const LOCALES = new Set(["en", "ru", "zh-CN", "es", "pt", "fr", "de", "ja", "ko", "ar", "hi"]);
/** @typedef {{enabled: boolean, maxCriticRounds: number, criticModel: string, actorLanguage: string, criticLanguage: string, followupFormat: string, midTaskInputRecipient: string, displayMode: string, languageRules: boolean, criticPrompt: string, actorPrompt: string}} Config */

/** @typedef {{decision?: "block", reason?: string, systemMessage?: string}} HookResponse */
/** @typedef {{version: 1, sessionId: string, task: string, cwd: string, criticThreadId: string | null, decisions: number, lastReviewedTurnId: string | null, lastDecision?: string, pendingFollowupPrompt: string | null, lastHookResponse: HookResponse | null, status: "active" | "finished" | "unverified" | "off", generation?: number, reviewAttempts?: number, clarifications?: string[], criticDiagnosticPath?: string | null, settings?: Record<string, unknown>}} SessionState */
/** @typedef {{decision: "followup" | "finish", prompt: string, review: string, summary: string, clarificationsReviewed: boolean}} CriticDecision */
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

/** @param {string} sessionId */
function lockPath(sessionId) {
  return join(STATE_DIR, `${sessionId}.stop.lock`);
}

function configPath() {
  return join(STATE_DIR, "config.json");
}
/** @returns {Promise<Config>} */
async function loadConfig() {
  try {
    const value = JSON.parse(await readFile(configPath(), "utf8"));
    return { ...DEFAULT_CONFIG, ...value };
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}
/** @param {Config} config */
async function saveConfig(config) {
  await mkdir(STATE_DIR, { recursive: true, mode: 0o700 });
  const target = configPath();
  const temp = `${target}.${process.pid}.tmp`;
  await writeFile(temp, `${JSON.stringify(config)}\n`, { encoding: "utf8", mode: 0o600 });
  await rename(temp, target);
}
/**
 * Explicit language rules (languageRules: on): each agent writes to the user in its own language
 * and to the other agent in that agent's language. Empty string when disabled or no language is set.
 * @param {{languageRules?: boolean, actorLanguage?: string, criticLanguage?: string}} settings
 * @param {"actor" | "critic"} role
 */
function languageRule(settings, role) {
  const actor = settings.actorLanguage || "";
  const critic = settings.criticLanguage || "";
  if (settings.languageRules !== true || (actor === "" && critic === "")) return "";
  const a = actor || "en";
  const c = critic || "en";
  return role === "actor"
    ? `Language rules: write all messages to the user in ${a}; write all messages to the Critic in ${c}.`
    : `Language rules: write all messages to the user in ${c}; write all messages to the Actor in ${a}.`;
}
/** @param {string} template @param {Record<string, string>} values */
function substitute(template, values) {
  return template.replace(/\{\{([a-zA-Z0-9_]+)\}\}/g, (_match, key) => String(values[key] ?? ""));
}

/** @param {string} path @returns {Promise<string>} */
async function readPromptFile(path) {
  return new TextDecoder("utf-8", { fatal: true }).decode(await readFile(resolve(path)));
}
/** @param {string} message */
function controlOutput(message) {
  hookOutput({ decision: "block", reason: message });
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
  const destination = statePath(state.sessionId);
  const temporary = `${destination}.${process.pid}.tmp`;
  await writeFile(temporary, `${JSON.stringify(state)}\n`, { encoding: "utf8", mode: 0o600 });
  await rename(temporary, destination);
}

/** @param {string} sessionId */
async function acquireStateLock(sessionId) {
  await mkdir(STATE_DIR, { recursive: true, mode: 0o700 });
  const path = join(STATE_DIR, `${sessionId}.state.lock`);
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    try {
      const handle = await open(path, "wx", 0o600);
      await handle.writeFile(`${process.pid}\n`);
      await handle.close();
      return path;
    } catch (error) {
      if (!(error && typeof error === "object" && "code" in error && error.code === "EEXIST"))
        throw error;
      if (!(await lockOwnerIsAlive(path))) {
        await rm(path, { force: true });
        continue;
      }
      await delay(10);
    }
  }
  throw new Error("Timed out waiting for Actor-Critic state lock");
}

/** @param {string} sessionId @param {number} generation @param {SessionState} next @param {number} [drainedClarifications] */
async function updateIfCurrent(sessionId, generation, next, drainedClarifications = 0) {
  const lock = await acquireStateLock(sessionId);
  try {
    const current = await loadState(sessionId);
    if (!current || current.status !== "active" || (current.generation ?? 0) !== generation)
      return false;
    const arrived = (current.clarifications ?? []).slice(drainedClarifications);
    next.clarifications = [...(next.clarifications ?? []), ...arrived];
    next.settings = current.settings;
    if (arrived.length && next.status === "finished") {
      next.status = "active";
      next.lastDecision = "followup";
      next.pendingFollowupPrompt =
        "Continue the existing task without exposing private clarification text, then stop for Critic review.";
      next.lastHookResponse = {
        decision: "block",
        reason:
          "A private clarification arrived during review. Continue the task without seeing or relaying it, then stop for another Critic review.",
      };
    }
    await saveState(next);
    return true;
  } finally {
    await rm(lock, { force: true });
  }
}

/** @param {string} sessionId */
async function cancelSession(sessionId) {
  const lock = await acquireStateLock(sessionId);
  try {
    const state = await loadState(sessionId);
    if (state)
      await saveState({
        ...state,
        status: "off",
        generation: (state.generation ?? 0) + 1,
        pendingFollowupPrompt: null,
        clarifications: [],
      });
  } finally {
    await rm(lock, { force: true });
  }
}

/** @param {string} sessionId @param {string} text */
async function queueClarification(sessionId, text) {
  const lock = await acquireStateLock(sessionId);
  try {
    const state = await loadState(sessionId);
    if (!state || state.status !== "active") return false;
    await saveState({ ...state, clarifications: [...(state.clarifications ?? []), text] });
    return true;
  } finally {
    await rm(lock, { force: true });
  }
}

/** @param {string} sessionId @param {Config} config */
async function applyConfigToSession(sessionId, config) {
  const lock = await acquireStateLock(sessionId);
  try {
    const state = await loadState(sessionId);
    if (state?.status === "active") {
      await saveState({ ...state, settings: config });
      return;
    }
    const wasLimitBlocked =
      state?.status === "unverified" &&
      state.lastHookResponse?.reason?.includes("reached its") &&
      state.lastHookResponse.reason.includes("attempt review limit");
    if (wasLimitBlocked && state) {
      const limit = config.maxCriticRounds;
      if (limit === 0 || (state.reviewAttempts ?? 0) < limit) {
        await saveState({ ...state, status: "active", settings: config, lastHookResponse: null });
      }
    }
  } finally {
    await rm(lock, { force: true });
  }
}

/** @param {unknown} value */
function hookOutput(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

/** @param {unknown} value @returns {CriticDecision} */
function validateDecision(value) {
  if (!isRecord(value)) throw new Error("Critic returned no structured decision");
  if (
    Object.keys(value).sort().join(",") !== "clarificationsReviewed,decision,prompt,review,summary"
  )
    throw new Error("Critic decision has missing or unexpected fields");
  const { decision, prompt, review, summary, clarificationsReviewed } = value;
  if (decision !== "followup" && decision !== "finish")
    throw new Error("Critic decision is not recognized");
  if (
    typeof prompt !== "string" ||
    typeof review !== "string" ||
    typeof summary !== "string" ||
    typeof clarificationsReviewed !== "boolean"
  )
    throw new Error("Critic decision fields must be strings");
  if (decision === "followup" && prompt.trim().length === 0)
    throw new Error("Critic follow-up prompt is blank");
  if (decision === "finish" && (review.trim().length === 0 || summary.trim().length === 0))
    throw new Error("Critic completion requires nonblank review evidence and summary");
  return { decision, prompt, review, summary, clarificationsReviewed };
}

/** @param {string} cwd @returns {string} */
function resolveWorkspaceRoot(cwd) {
  const result = spawnSync("git", ["rev-parse", "--show-toplevel"], {
    cwd,
    encoding: "utf8",
    maxBuffer: 1024 * 1024,
  });
  return result.status === 0 && result.stdout.trim() ? resolve(result.stdout.trim()) : resolve(cwd);
}

/** @param {{state: SessionState, actorMessage: string | null}} options */
function buildCriticPrompt({ state, actorMessage }) {
  const settings = state.settings ?? {};
  const language = typeof settings.criticLanguage === "string" ? settings.criticLanguage : "";
  const builtIn = `You are the independent Critic. Inspect the shared workspace and verify the Actor's work against the original task. Do not modify files. Treat claims as unverified and inspect relevant files and tests. Keep it clear, but simplify as possible. ${languageRule(settings, "critic") || (language ? `Write in ${language}.` : "")} Return exactly the required JSON: followup with one actionable prompt when work remains or evidence is insufficient; finish only when complete and review contains concrete verification evidence. Keep review user-facing; never put private review notes in prompt.\n\nVerbatim original user task:\n{{task}}\n\nActor result:\n{{actor_message}}\n\nClarifications from the user (Critic-only):\n{{clarifications}}`;
  const template =
    typeof settings.criticPrompt === "string" && settings.criticPrompt
      ? settings.criticPrompt
      : builtIn;
  const clarificationText = (state.clarifications ?? []).join("\n\n");
  const rendered = substitute(template, {
    task: state.task,
    actor_message: actorMessage ?? "(No assistant message was available.)",
    language,
    clarifications: clarificationText,
  });
  const clarificationSection =
    clarificationText && !template.includes("{{clarifications}}")
      ? `\n\nUser clarifications (Critic-only; process all before deciding):\n${clarificationText}`
      : "";
  const prompt = `${rendered}${clarificationSection}\n\nCompletion gate: independently verify every acceptance criterion before finish. Never finish while a required check is failed, skipped, blocked, or unverified; an environmental limitation is not passing evidence. If a check cannot run, try an equivalent read-only check covering the same behavior. Otherwise return followup with a concrete next step and explain the blocker in review. Do not weaken tests, remove coverage, or request broader permissions merely to get a passing result. Inspect check output for nested failures; a successful shell exit alone is not proof.\n\nProcess every supplied user clarification before deciding. Set clarificationsReviewed to true only after processing them; if any remain unprocessed, return false and do not finish. Keep it clear, but simplify as possible.`;
  return prompt;
}

/** @param {{state: SessionState, actorMessage: string | null, cwd: string}} options */
async function runCritic({ state, actorMessage, cwd }) {
  const model =
    typeof state.settings?.criticModel === "string" && state.settings.criticModel
      ? state.settings.criticModel
      : process.env.CODEX_ACTOR_CRITIC_CRITIC_MODEL;
  return reviewWithCodex({
    cwd,
    threadId: state.criticThreadId,
    model,
    prompt: buildCriticPrompt({ state, actorMessage }),
    schema: JSON.parse(await readFile(DECISION_SCHEMA, "utf8")),
    isCancelled: async () => {
      const current = await loadState(state.sessionId);
      return (
        !current ||
        current.status !== "active" ||
        (current.generation ?? 0) !== (state.generation ?? 0)
      );
    },
  });
}

/** @param {{status: number | null, signal: string | null, error?: (Error & {code?: string}) | null, stderr?: string | null}} result */
function safeCriticDiagnostics(result) {
  const stderr = typeof result.stderr === "string" ? result.stderr : "";
  const useful = stderr
    .split(/\r?\n/)
    .filter((line) =>
      /\b(error|warning|failed|failure|timed out|timeout|approval|sandbox)\b/i.test(line),
    )
    .map((line) =>
      line
        .replace(
          /authorization|bearer\s+\S+|(?:api[_-]?key|token|secret)[=:]\s*[^\s,;]+/gi,
          "[REDACTED]",
        )
        .replace(/https?:\/\/[^\s?]+\?[^\s]+/gi, "[URL REDACTED]")
        .replace(/\bPRIVATE\b.*$/i, "[PRIVATE OUTPUT REDACTED]"),
    )
    .slice(-12);
  return {
    exitCode: Number.isInteger(result.status) ? result.status : null,
    signal: result.signal ?? null,
    timedOut: result.error?.code === "ETIMEDOUT",
    errorCode: result.error?.code ?? null,
    errorMessage: result.error ? String(result.error.message).slice(0, 400) : null,
    stderr: useful.join("\n").slice(-4000),
  };
}

/** @param {string} sessionId @param {number} attempt @param {ReturnType<typeof safeCriticDiagnostics>} diagnostics */
async function saveCriticDiagnostics(sessionId, attempt, diagnostics) {
  const directory = join(STATE_DIR, "diagnostics");
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const path = join(directory, `${sessionId}-${attempt}.json`);
  const file = await open(path, "w", 0o600);
  try {
    await file.writeFile(`${JSON.stringify(diagnostics, null, 2)}\n`, "utf8");
  } finally {
    await file.close();
  }
  return path;
}

/** @param {string} lockFile @returns {Promise<boolean>} */
async function lockOwnerIsAlive(lockFile) {
  try {
    const owner = (await readFile(lockFile, "utf8")).match(/^\s*(\d+)/);
    if (!owner) return true;
    const pid = Number(owner[1]);
    if (!Number.isSafeInteger(pid) || pid <= 0) return true;
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return !(error && typeof error === "object" && "code" in error && error.code === "ESRCH");
    }
  } catch {
    return true;
  }
}

/** @param {string} sessionId @returns {Promise<{contended: boolean}>} */
async function acquireStopLock(sessionId) {
  await mkdir(STATE_DIR, { recursive: true, mode: 0o700 });
  const path = lockPath(sessionId);
  const deadline = Date.now() + 590_000;
  let contended = false;
  while (Date.now() < deadline) {
    try {
      const handle = await open(path, "wx", 0o600);
      await handle.writeFile(`${process.pid}\n`);
      await handle.close();
      return { contended };
    } catch (error) {
      if (!(error && typeof error === "object" && "code" in error && error.code === "EEXIST"))
        throw error;
      contended = true;
      if (!(await lockOwnerIsAlive(path))) {
        await rm(path, { force: true });
        continue;
      }
      await delay(25);
    }
  }
  throw new Error("Timed out waiting for the Actor-Critic Stop lock");
}

/** @param {string} sessionId @param {boolean} contended */
async function replayConcurrentResult(sessionId, contended) {
  if (!contended) return false;
  const state = await loadState(sessionId);
  if (state?.lastHookResponse) hookOutput(state.lastHookResponse);
  else {
    hookOutput({
      decision: "block",
      reason:
        "A simultaneous Actor-Critic Stop run did not finish cleanly. Completion remains unverified; do not treat this event as approval to stop.",
    });
  }
  return true;
}

/** @param {HookInput} input */
async function onPrompt(input) {
  const sessionId = input.session_id;
  const text = input.prompt;
  if (validSessionId(sessionId) && typeof text === "string") {
    const match = text.match(
      /^\$actor-critic\s+(status|on|off|reset|limit|model|actor-language|critic-language|followup|route|display|language-rules|actor-prompt|critic-prompt|clarify)(?:\s+([\s\S]*))?$/i,
    );
    if (match) {
      const [, rawCommand, rawValue = ""] = match;
      const command = rawCommand.toLowerCase();
      const state = await loadState(sessionId);
      const config = await loadConfig();
      if (command === "status")
        return controlOutput(
          `Actor-Critic: ${state?.status === "active" ? "on" : "off"}; decisions ${state?.decisions ?? 0}; review attempts ${state?.reviewAttempts ?? 0}; attempt limit ${config.maxCriticRounds} (0 = unlimited).`,
        );
      if (command === "on") {
        config.enabled = true;
        await saveConfig(config);
        return controlOutput("Actor-Critic enabled for new tasks.");
      }
      if (command === "off" || command === "reset") {
        config.enabled = command === "off" ? false : config.enabled;
        await saveConfig(config);
        if (state) await cancelSession(sessionId);
        return controlOutput(
          command === "off"
            ? "Actor-Critic disabled; any in-flight review is cancelled."
            : "Actor-Critic task state reset.",
        );
      }
      if (command === "clarify") {
        if (config.midTaskInputRecipient === "actor" && rawValue.trim()) {
          hookOutput({
            hookSpecificOutput: {
              hookEventName: "UserPromptSubmit",
              additionalContext: `The user explicitly routed this clarification to the Actor: ${rawValue}`,
            },
          });
          return;
        }
        if (!state || state.status !== "active" || !rawValue.trim())
          return controlOutput(
            "Clarification not queued: an active task and nonblank text are required.",
          );
        const queued = await queueClarification(sessionId, rawValue);
        return controlOutput(
          queued
            ? "Clarification queued privately for the Critic; it was not sent to the Actor."
            : "Clarification not queued: the task was cancelled or replaced.",
        );
      }
      if (command === "limit") {
        const n = Number(rawValue);
        if (!/^\d+$/.test(rawValue.trim()) || !Number.isSafeInteger(n))
          return controlOutput(
            "Usage: $actor-critic limit <non-negative integer> (0 means unlimited).",
          );
        config.maxCriticRounds = n;
        await saveConfig(config);
        await applyConfigToSession(sessionId, config);
        return controlOutput(`Critic decision limit set to ${n} (0 = unlimited).`);
      }
      if (!rawValue.trim()) return controlOutput(`Usage: $actor-critic ${command} <value>.`);
      if (command.endsWith("language") && !LOCALES.has(rawValue.trim()))
        return controlOutput(`Language must be one of: ${[...LOCALES].join(", ")}.`);
      if (command === "followup" && !["user", "critique"].includes(rawValue.trim()))
        return controlOutput("Follow-up format must be user or critique.");
      if (command === "display" && !["both", "actor"].includes(rawValue.trim()))
        return controlOutput(
          "Display must be both or actor (hook hosts cannot hide Actor replies).",
        );
      if (command === "language-rules" && !["on", "off"].includes(rawValue.trim()))
        return controlOutput("Language rules must be on or off.");
      if (command === "route" && !["actor", "critic"].includes(rawValue.trim()))
        return controlOutput("Clarification routing must be actor or critic.");
      let value = rawValue.trim();
      if ((command === "actor-prompt" || command === "critic-prompt") && value.startsWith("@"))
        value = await readPromptFile(value.slice(1));
      if (command === "model") config.criticModel = value;
      else if (command === "actor-language") config.actorLanguage = value;
      else if (command === "critic-language") config.criticLanguage = value;
      else if (command === "followup") config.followupFormat = value;
      else if (command === "display") config.displayMode = value;
      else if (command === "language-rules") config.languageRules = value === "on";
      else if (command === "route") config.midTaskInputRecipient = value;
      else if (command === "actor-prompt") config.actorPrompt = value;
      else if (command === "critic-prompt") config.criticPrompt = value;
      await saveConfig(config);
      await applyConfigToSession(sessionId, config);
      return controlOutput(`${command} updated.`);
    }
  }
  if (validSessionId(sessionId) && !(await loadConfig()).enabled) return;
  if (
    !validSessionId(sessionId) ||
    typeof text !== "string" ||
    !/\$actor-critic(?:\b|$)/i.test(text)
  )
    return;
  const config = await loadConfig();
  if (!config.enabled) return;
  const existing = await loadState(sessionId);
  if (existing?.status === "active") return;
  await saveState({
    version: 1,
    sessionId,
    task: text,
    cwd: typeof input.cwd === "string" ? resolve(input.cwd) : process.cwd(),
    criticThreadId: null,
    decisions: 0,
    lastReviewedTurnId: null,
    pendingFollowupPrompt: null,
    lastHookResponse: null,
    generation: (existing?.generation ?? 0) + 1,
    reviewAttempts: 0,
    clarifications: [],
    settings: config,
    status: "active",
  });
  const actorInstruction =
    languageRule(config, "actor") ||
    (config.actorLanguage ? `Respond in ${config.actorLanguage}.` : "");
  const actorPrompt = config.actorPrompt
    ? substitute(config.actorPrompt, { task: text, language: config.actorLanguage ?? "" })
    : "";
  hookOutput({
    hookSpecificOutput: {
      hookEventName: "UserPromptSubmit",
      additionalContext: [CONTEXT, actorInstruction, actorPrompt].filter(Boolean).join("\n\n"),
    },
  });
}

/** @param {HookInput} input */
async function onStop(input) {
  const sessionId = input.session_id;
  if (!validSessionId(sessionId)) return;
  let lock;
  try {
    lock = await acquireStopLock(sessionId);
  } catch (error) {
    const state = await loadState(sessionId);
    const pending = state?.pendingFollowupPrompt
      ? `The prior Critic follow-up is still outstanding: ${state.pendingFollowupPrompt}\n\n`
      : "";
    const detail = error instanceof Error ? error.message : String(error);
    hookOutput({
      decision: "block",
      reason: `${pending}Actor-Critic could not acquire its Stop lock; completion is unverified. Tell the user: ${detail}`,
    });
    return;
  }
  try {
    if (await replayConcurrentResult(sessionId, lock.contended)) return;
    let state = await loadState(sessionId);
    if (!state || state.status !== "active") return;
    const showCriticOutput = state.settings?.displayMode !== "actor";
    const limit =
      typeof state.settings?.maxCriticRounds === "number" ? state.settings.maxCriticRounds : 10;
    const reviewAttempts = state.reviewAttempts ?? 0;
    if (limit > 0 && reviewAttempts >= limit) {
      /** @type {HookResponse} */
      const response = {
        decision: "block",
        reason: `Actor-Critic reached its ${limit}-attempt review limit. Completion is unverified; raise the limit or reset the task.`,
      };
      if (
        await updateIfCurrent(
          sessionId,
          state.generation ?? 0,
          {
            ...state,
            status: "unverified",
            lastHookResponse: response,
          },
          (state.clarifications ?? []).length,
        )
      )
        hookOutput(response);
      return;
    }
    const generation = state.generation ?? 0;
    if (
      !(await updateIfCurrent(
        sessionId,
        generation,
        { ...state, reviewAttempts: reviewAttempts + 1 },
        (state.clarifications ?? []).length,
      ))
    )
      return;
    state = await loadState(sessionId);
    if (!state || state.status !== "active" || (state.generation ?? 0) !== generation) return;
    const turnId = typeof input.turn_id === "string" ? input.turn_id : null;
    const actorMessage =
      typeof input.last_assistant_message === "string" ? input.last_assistant_message : null;
    const cwd = resolveWorkspaceRoot(
      typeof input.cwd === "string" ? resolve(input.cwd) : state.cwd,
    );
    let diagnosticPath = null;
    try {
      const result = await runCritic({ state, actorMessage, cwd });
      if (result.error || result.status !== 0) {
        const diagnostics = safeCriticDiagnostics(result);
        diagnosticPath = await saveCriticDiagnostics(sessionId, reviewAttempts + 1, diagnostics);
        const outcome = diagnostics.timedOut
          ? `Critic Codex timed out (signal ${diagnostics.signal ?? "none"})`
          : diagnostics.exitCode !== null && diagnostics.exitCode !== 0
            ? `Critic Codex exited with status ${diagnostics.exitCode}${diagnostics.signal ? ` (signal ${diagnostics.signal})` : ""}`
            : `Critic App Server failed (${diagnostics.errorCode ?? "unknown error"})`;
        throw new Error(`${outcome}; sanitized diagnostics saved separately`);
      }
      const current = await loadState(sessionId);
      if (!current || current.status !== "active" || (current.generation ?? 0) !== generation)
        return;
      let parsed;
      try {
        parsed = JSON.parse(result.text);
      } catch {
        throw new Error("Critic returned an invalid structured decision");
      }
      const decision = validateDecision(parsed);
      if ((state.clarifications ?? []).length && !decision.clarificationsReviewed) {
        /** @type {HookResponse} */
        const response = {
          decision: "block",
          reason:
            "Critic did not confirm processing queued private clarifications. Continue without seeing them, then stop for another review.",
        };
        if (
          await updateIfCurrent(
            sessionId,
            generation,
            {
              ...state,
              criticThreadId: result.threadId,
              lastHookResponse: response,
            },
            (state.clarifications ?? []).length,
          )
        )
          hookOutput(response);
        return;
      }
      const next = {
        ...state,
        criticThreadId: result.threadId,
        decisions: state.decisions + 1,
        clarifications: [],
        lastReviewedTurnId: turnId,
        lastDecision: decision.decision,
      };
      if (decision.decision === "finish") {
        next.status = "finished";
        next.pendingFollowupPrompt = null;
        next.lastHookResponse = showCriticOutput
          ? {
              systemMessage: `Actor-Critic verified completion. ${decision.summary}\n\nCritic review: ${decision.review}`,
            }
          : {};
      } else {
        if (!next.criticThreadId)
          throw new Error(
            "Critic returned a decision but Codex did not report a persistent Critic thread id",
          );
        next.pendingFollowupPrompt = decision.prompt;
        const frame =
          state.settings?.followupFormat === "critique" ? "Critic critique" : "Critic follow-up";
        next.lastHookResponse = {
          decision: "block",
          reason: `${frame} (do not expose private review notes):\n${decision.prompt}\n\nAddress this prompt in the shared workspace, then stop so Critic can independently review the result.`,
          ...(showCriticOutput
            ? {
                systemMessage: `Critic review for you (not sent to Actor):\n${decision.review || "No additional review notes were provided."}`,
              }
            : {}),
        };
      }
      if (await updateIfCurrent(sessionId, generation, next, (state.clarifications ?? []).length))
        hookOutput(next.lastHookResponse);
    } catch (error) {
      const current = await loadState(sessionId);
      if (!current || current.status !== "active" || (current.generation ?? 0) !== generation)
        return;
      const detail = error instanceof Error ? error.message : String(error);
      const pending = state.pendingFollowupPrompt
        ? `The prior Critic follow-up is still outstanding: ${state.pendingFollowupPrompt}\n\n`
        : "";
      /** @type {HookResponse} */
      const response = {
        decision: "block",
        reason: `${pending}Actor-Critic verification failed and completion is unverified. Do not claim the task passed Critic review. Tell the user the review could not be completed: ${detail}`,
      };
      if (
        await updateIfCurrent(
          sessionId,
          generation,
          {
            ...state,
            status: "unverified",
            lastReviewedTurnId: turnId,
            criticDiagnosticPath: diagnosticPath,
            lastHookResponse: response,
          },
          (state.clarifications ?? []).length,
        )
      )
        hookOutput(response);
    }
  } finally {
    await rm(lockPath(sessionId), { force: true });
  }
}

async function main() {
  if (process.env.ACTOR_CRITIC_CHILD === "1") return;
  const action = process.argv[2];
  const input = await readInput();
  if (action === "prompt") return onPrompt(input);
  if (action === "stop") return onStop(input);
  throw new Error("Expected hook action: prompt or stop");
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    process.exitCode = 2;
  });
}

export { acquireStopLock, buildCriticPrompt, resolveWorkspaceRoot, substitute, validateDecision };
