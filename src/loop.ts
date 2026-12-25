/** The review loop. The same in every hook-based port; `critic.ts` runs the host's own CLI. */
import { spawnSync } from "node:child_process";
import { watch } from "node:fs";
import { dirname } from "node:path";
import { loadSettings, SESSION_SETTINGS, type Settings } from "./config.ts";
import { type Decision, failed, isBlank, isLimitReached } from "./core/decision.ts";
import type { Feed } from "./core/feed.ts";
import {
	critiquePrompt,
	finishedMessage,
	firstReviewPrompt,
	notesPrompt,
	type Prompts,
	planPrompt,
	resolvePrompts,
	reviewPrompt,
} from "./core/prompts.ts";
import { describeValues, readCommand } from "./core/settings.ts";
import type { Store } from "./core/store.ts";
import { runCritic } from "./critic.ts";
import { openLog } from "./live.ts";
import { createState, endTask, type HookInput, openState, type State, type Task } from "./state.ts";

/** Resolve the project root so formulation and later reviews share one Critic thread context. */
export function workspaceRoot(cwd: string): string {
	const git = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd, encoding: "utf8" });
	return git.status === 0 ? git.stdout.trim() : cwd;
}

/** Extra Critic turns for notes that arrive while it reviews. Only a flood of input reaches this. */
const MAX_NOTE_PASSES = 4;
/** Slightly less than the hook timeout, so that the user still gets a message. */
const TIME_LIMIT_MS = 590_000;

/** Aborts when the task is cancelled or replaced, when time is up, or when the hook is killed. */
export function watchTask(
	store: Store<State>,
	task: Task,
): { signal: AbortSignal; close: () => void } {
	const controller = new AbortController();
	const abort = () => controller.abort();
	const cancel = () => {
		store.update((state) => {
			if (state.task?.id === task.id) {
				endTask(state);
			}
		});
		abort();
	};
	const timer = setTimeout(abort, TIME_LIMIT_MS);
	const watcher = watch(dirname(store.path), () => {
		if (store.read().task?.id !== task.id) {
			abort();
		}
	});
	process.once("SIGTERM", cancel);
	process.once("SIGINT", cancel);
	return {
		signal: controller.signal,
		close: () => {
			clearTimeout(timer);
			watcher.close();
			process.removeListener("SIGTERM", cancel);
			process.removeListener("SIGINT", cancel);
		},
	};
}

function applyDecision(state: State, task: Task, decision: Decision, maxRounds: number): void {
	if (decision.kind === "failed") {
		endTask(state, decision.inconclusive ? "inconclusive" : "error", decision.reason);
	} else if (decision.kind === "finished") {
		endTask(state, "finished");
	} else if (isLimitReached(task.round, maxRounds)) {
		endTask(state, "max_rounds");
	} else {
		state.task = { ...task, request: "", round: task.round + 1, reviewer: 0 };
	}
}

export interface Consultation {
	readonly store: Store<State>;
	readonly task: Task;
	readonly settings: Settings;
	readonly cwd: string;
	readonly prompt: string;
	readonly feed: Feed;
}

/**
 * Runs the Critic until it has seen every note, then records its decision. Returns undefined
 * when the task was cancelled meanwhile.
 */
export async function consult(consultation: Consultation): Promise<Decision | undefined> {
	const { store, task, settings, cwd, feed } = consultation;
	const prompts = resolvePrompts(settings);
	const watcher = watchTask(store, task);
	const { signal } = watcher;
	let { prompt } = consultation;
	try {
		for (let pass = 0; ; pass += 1) {
			const { criticSession: session } = store.read();
			const result = await runCritic({ prompt, cwd, session, settings, feed, signal });
			const step = store.update((state): Decision | readonly string[] | undefined => {
				if (state.task?.id !== task.id) {
					return undefined;
				}
				state.criticSession = result.session;
				const notes = state.notes.splice(0);
				const hasNotes = notes.length > 0 && result.decision.kind !== "failed";
				if (hasNotes && pass < MAX_NOTE_PASSES) {
					return notes;
				}
				const decision = hasNotes
					? failed(`Notes kept arriving; ${notes.length} did not reach the Critic.`, true)
					: result.decision;
				applyDecision(state, task, decision, settings.maxRounds);
				return decision;
			});
			if (step === undefined || "kind" in step) {
				return step;
			}
			prompt = notesPrompt(prompts, step);
		}
	} finally {
		watcher.close();
	}
}

export interface Formulation {
	readonly prompt?: string;
	readonly review?: string;
	readonly noWork?: string;
	readonly error?: string;
}

/** Runs the Critic before the Actor's first turn. Formulation is not a review round. */
export async function formulate(
	store: Store<State>,
	task: Task,
	settings: Settings,
	input: HookInput,
	query: string,
): Promise<Formulation> {
	const prompts = resolvePrompts(settings);
	const isFirst = store.read().criticSession === "";
	const feed = openLog(workspaceRoot(input.cwd));
	feed.notice("Critic is formulating the Actor's task.");
	const decision = await consult({
		store,
		task,
		settings,
		cwd: workspaceRoot(input.cwd),
		prompt: planPrompt(prompts, query, isFirst),
		feed,
	});
	if (decision?.kind === "finished") {
		// consult has already recorded `finished` and cleared the task. Keep the hook outcome aligned.
		return { noWork: decision.summary || "The Critic sees nothing to do." };
	}
	if (decision?.kind !== "followup") {
		store.update((state) => {
			if (state.task?.id === task.id) {
				endTask(
					state,
					decision?.kind === "failed" ? "failed" : "formulation_failed",
					decision?.kind === "failed" ? decision.reason : "No valid formulation was returned.",
				);
			}
		});
		return {
			error:
				decision?.kind === "failed"
					? decision.reason
					: "Critic formulation was cancelled or replaced; the Actor was not started.",
		};
	}
	if (decision.review !== "") {
		feed.text(decision.review);
	}
	const current = store.update((state) => {
		if (state.task?.id !== task.id) {
			return false;
		}
		// The initial formulation does not consume maxRounds. The original request remains in the
		// user message; the Critic thread has already recorded it and will continue on review.
		state.task = { ...state.task, request: "", round: 0, isPlanned: false, reviewer: 0 };
		return true;
	});
	return current
		? { prompt: decision.prompt, review: decision.review }
		: { error: "Critic formulation was replaced; the Actor was not started." };
}

/** Hook output: `reason` sends the Actor back to work, `systemMessage` is shown to the user. */
export interface StopOutput {
	readonly decision?: "block";
	readonly reason?: string;
	readonly systemMessage?: string;
}

function respond(decision: Decision, task: Task, settings: Settings, prompts: Prompts): StopOutput {
	const isShown = settings.show !== "actor";
	if (decision.kind === "failed") {
		return { systemMessage: `The Critic could not review this: ${decision.reason}` };
	}
	if (decision.kind === "finished") {
		return isShown ? { systemMessage: finishedMessage(prompts, decision.summary) } : {};
	}
	const { prompt, review } = decision;
	if (isLimitReached(task.round, settings.maxRounds)) {
		// The Actor never gets this follow-up, so the user should see what is still open.
		const open = isShown ? [review, prompt].filter((text) => text !== "") : [];
		const limit = `Actor-Critic reached maxRounds (${settings.maxRounds}).`;
		return { systemMessage: [limit, ...open].join("\n\n") };
	}
	return {
		decision: "block",
		reason: settings.followupAs === "critique" ? critiquePrompt(prompts, prompt) : prompt,
		...(isShown && review !== "" ? { systemMessage: review } : {}),
	};
}

function isAlive(pid: number): boolean {
	try {
		return pid !== 0 && process.kill(pid, 0);
	} catch {
		return false;
	}
}

export interface Review {
	readonly input: HookInput;
	/** What the Actor wrote in this turn. */
	readonly output: string;
	/** Where the Critic works. */
	readonly cwd: string;
	readonly feed: Feed;
}

/** The Actor finished a turn. Returns undefined when there is nothing to review. */
export async function review(turn: Review): Promise<StopOutput | undefined> {
	const store = openState(turn.input);
	const { settings } = loadSettings(store.read().changes);
	const prompts = resolvePrompts(settings);
	const job = store.update((state) => {
		if (state.task === null || !settings.enabled || isAlive(state.task.reviewer)) {
			return undefined;
		}
		state.task.reviewer = process.pid;
		const isFirst = state.criticSession === "";
		return { task: { ...state.task }, notes: state.notes.splice(0), isFirst };
	});
	if (job === undefined) {
		return undefined;
	}
	const { task, notes, isFirst } = job;
	const output = isBlank(turn.output) ? prompts.text.emptyOutputPlaceholder : turn.output;
	// A Critic that already knows its role gets a new request as just another message from the user.
	const prompt = isFirst
		? firstReviewPrompt(prompts, task.request, notes, output)
		: reviewPrompt(prompts, [task.request, ...notes], output);
	const { cwd, feed } = turn;
	const decision = await consult({ store, task, settings, cwd, prompt, feed });
	return decision === undefined ? undefined : respond(decision, task, settings, prompts);
}

function describe(state: State): string {
	const { settings, problems } = loadSettings(state.changes);
	return [
		describeValues(settings),
		`task: ${state.task === null ? "none" : `running, round ${state.task.round + 1}`}`,
		`criticSession: ${state.criticSession || "not started"}`,
		`lastOutcome: ${state.lastOutcome || "none"}`,
		...(state.lastError === "" ? [] : [`lastError: ${state.lastError}`]),
		...problems,
	].join("\n");
}

/** Runs the text after the command name and returns the reply. Throws on wrong input. */
export function runCommand(store: Store<State>, text: string): string {
	const command = readCommand(SESSION_SETTINGS, text);
	return store.update((state) => {
		if (command.kind === "status") {
			return describe(state);
		}
		if (command.kind === "reset") {
			Object.assign(state, createState());
			return "Actor-Critic was reset.";
		}
		state.changes = { ...state.changes, ...command.layer };
		if (!loadSettings(state.changes).settings.enabled) {
			endTask(state);
		}
		return command.reply;
	});
}
