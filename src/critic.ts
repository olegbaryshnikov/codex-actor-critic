import { AppServer, type Message, record } from "./app-server.ts";
import type { Settings } from "./config.ts";
import {
	type Decision,
	FINISH_TOOL,
	FOLLOWUP_TOOL,
	failed,
	messageOf,
	readDecision,
} from "./core/decision.ts";
import type { Feed } from "./core/feed.ts";
import { isRecord } from "./core/settings.ts";

/** Codex has no custom tools here, so the Critic decides with a JSON answer of this shape. */
const ANSWER_SCHEMA = {
	type: "object",
	additionalProperties: false,
	properties: {
		decision: { type: "string", enum: [FOLLOWUP_TOOL, FINISH_TOOL] },
		prompt: { type: "string" },
		review: { type: "string" },
		summary: { type: "string" },
	},
	required: ["decision", "prompt", "review", "summary"],
};

const RULES = `Do not modify files. End with the required JSON: set decision to ${FOLLOWUP_TOOL} and fill prompt (and review), or set decision to ${FINISH_TOOL} and fill summary with your evidence. Leave the other fields empty.

Before ${FINISH_TOOL}, independently verify every acceptance criterion. Never finish while a required check is failed, skipped, blocked or unverified; an environmental limitation is not passing evidence. If a check cannot run, try an equivalent read-only check covering the same behavior. Otherwise submit a follow-up with a concrete next step and explain the blocker in review. Do not weaken tests, remove coverage or request broader permissions merely to get a passing result. Inspect check output for nested failures; a successful shell exit alone is not proof.`;

export interface CriticRequest {
	readonly prompt: string;
	readonly cwd: string;
	/** The Critic thread to continue; "" starts a new one. */
	readonly session: string;
	readonly settings: Settings;
	readonly feed: Feed;
	readonly signal: AbortSignal;
}

export interface CriticResult {
	readonly decision: Decision;
	readonly session: string;
}

function readAnswer(text: string): Decision {
	let answer: unknown;
	try {
		answer = JSON.parse(text);
	} catch {
		return failed("Critic did not answer with a decision", true);
	}
	if (!isRecord(answer)) {
		return failed("Critic did not answer with a decision", true);
	}
	const { decision } = answer;
	return decision === FOLLOWUP_TOOL || decision === FINISH_TOOL
		? readDecision(decision, answer)
		: failed(`Critic answered with an unknown decision "${String(decision)}"`, true);
}

/** The Critic must not be able to change the workspace, whatever the user's own Codex config says. */
function checkPermissions(thread: Message): void {
	const sandbox = record(thread["sandbox"]);
	if (
		thread["approvalPolicy"] !== "never" ||
		sandbox["type"] !== "readOnly" ||
		sandbox["networkAccess"] !== false
	) {
		throw new Error("Codex did not start the Critic with read-only permissions");
	}
}

/** Follows the notifications of one turn. */
class Turn {
	readonly #feed: Feed;
	readonly #finish: (answer: string) => void;
	readonly fail: (error: Error) => void;
	/** The Critic's final message. Rejects when the turn cannot finish. */
	readonly answer: Promise<string>;
	#text = "";

	constructor(feed: Feed) {
		const { promise, resolve, reject } = Promise.withResolvers<string>();
		this.#feed = feed;
		this.answer = promise;
		this.#finish = resolve;
		this.fail = reject;
		// `answer` is awaited later; until then a failure must not count as unhandled.
		promise.catch(() => {});
	}

	read(method: string, params: Message): void {
		if (method === "error") {
			const message = String(record(params["error"])["message"]);
			if (params["willRetry"] === true) {
				this.#feed.notice(`${message} (retrying)`);
			} else {
				this.fail(new Error(message));
			}
		} else if (method === "item/started") {
			const item = record(params["item"]);
			if (item["type"] === "commandExecution") {
				this.#feed.toolStarted(String(item["id"]), "shell", item);
			}
		} else if (method === "item/completed") {
			const item = record(params["item"]);
			if (item["type"] === "commandExecution") {
				this.#feed.toolEnded(String(item["id"]), item["exitCode"] !== 0);
			} else if (item["type"] === "agentMessage" && item["phase"] === "commentary") {
				this.#feed.text(String(item["text"]));
			} else if (item["type"] === "agentMessage") {
				this.#text = String(item["text"]);
			}
		} else if (method === "turn/completed") {
			const { status } = record(params["turn"]);
			if (status === "completed") {
				this.#finish(this.#text);
			} else {
				this.fail(new Error(`Critic turn ended as ${String(status)}`));
			}
		}
	}
}

/** One Critic turn: a read-only `codex app-server` process that continues the Critic's thread. */
export async function runCritic(request: CriticRequest): Promise<CriticResult> {
	const { prompt, cwd, settings, feed, signal } = request;
	let { session } = request;
	const turn = new Turn(feed);
	const server = new AppServer(cwd, (method, params) => turn.read(method, params), turn.fail);
	const stop = () => turn.fail(new Error("Critic was stopped or took too long"));
	signal.addEventListener("abort", stop, { once: true });
	// Every step ends early when the turn fails or is stopped.
	const orFail = <T>(step: Promise<T>): Promise<T> =>
		Promise.race([step, turn.answer.then(() => step)]);
	try {
		await orFail(
			server.call("initialize", {
				clientInfo: { name: "actor-critic", version: "0.1.0" },
				capabilities: { experimentalApi: false },
			}),
		);
		server.notify("initialized");
		const thread = await orFail(
			server.call(session === "" ? "thread/start" : "thread/resume", {
				cwd,
				approvalPolicy: "never",
				sandbox: "read-only",
				...(session === "" ? {} : { threadId: session }),
				...(settings.criticModel === undefined ? {} : { model: settings.criticModel }),
			}),
		);
		checkPermissions(thread);
		session = String(record(thread["thread"])["id"]);
		const started = await orFail(
			server.call("turn/start", {
				threadId: session,
				cwd,
				approvalPolicy: "never",
				sandboxPolicy: { type: "readOnly", networkAccess: false },
				input: [{ type: "text", text: `${prompt}\n\n${RULES}` }],
				outputSchema: ANSWER_SCHEMA,
				...(settings.criticThinking === undefined ? {} : { effort: settings.criticThinking }),
			}),
		);
		const turnId = record(started["turn"])["id"];
		signal.addEventListener("abort", () => {
			server.call("turn/interrupt", { threadId: session, turnId }).catch(() => {});
		});
		return { decision: readAnswer(await turn.answer), session };
	} catch (error) {
		return { decision: failed(messageOf(error)), session };
	} finally {
		signal.removeEventListener("abort", stop);
		await server.close();
	}
}
