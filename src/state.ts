/** What a session remembers between hook processes. The same in every hook-based port. */
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type SessionLayer, STATE_DIR } from "./config.ts";
import { isRecord } from "./core/settings.ts";
import { Store } from "./core/store.ts";

/** The task being worked on. Work that finishes after it was replaced or cancelled is dropped. */
export interface Task {
	readonly id: string;
	/** The user's request; "" once the Critic has seen it. */
	request: string;
	/** Follow-ups sent to the Actor so far. */
	round: number;
	/** The Critic planned this task and its first prompt is on the way to the Actor. */
	isPlanned: boolean;
	/** Process that reviews this task now, 0 if none. Hosts may fire the same event twice. */
	reviewer: number;
}

export interface State {
	readonly version: 2;
	/** Settings changed with commands in this session. */
	changes: SessionLayer;
	/** The Critic's own session in the host; "" until it has started. */
	criticSession: string;
	task: Task | null;
	/** Notes for the Critic that it has not seen yet. */
	notes: string[];
	lastOutcome: string;
	lastError: string;
}

export interface HookInput {
	readonly session_id: string;
	readonly cwd: string;
	readonly [key: string]: unknown;
}

/** Reads the JSON object that the host passes on stdin. */
export function readInput(): HookInput {
	const input: unknown = JSON.parse(readFileSync(0, "utf8"));
	if (!isRecord(input) || typeof input["session_id"] !== "string") {
		throw new Error("expected hook input with a session_id");
	}
	const { session_id, cwd } = input;
	return { ...input, session_id, cwd: typeof cwd === "string" ? cwd : process.cwd() };
}

export function createState(): State {
	return {
		version: 2,
		changes: {},
		criticSession: "",
		task: null,
		notes: [],
		lastOutcome: "",
		lastError: "",
	};
}

export function createTask(request: string): Task {
	return { id: randomUUID(), request, round: 0, isPlanned: false, reviewer: 0 };
}

function isState(value: unknown): value is State {
	return isRecord(value) && value["version"] === 2;
}

export function openState({ session_id }: HookInput): Store<State> {
	const key = createHash("sha256").update(session_id).digest("hex");
	return new Store(join(STATE_DIR, `${key}.json`), createState, isState);
}

export function endTask(state: State, outcome = "", error = ""): void {
	state.task = null;
	state.notes = [];
	if (outcome !== "") {
		state.lastOutcome = outcome;
		state.lastError = error;
	}
}
