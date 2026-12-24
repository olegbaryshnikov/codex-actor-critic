/** JSON-RPC client for one `codex app-server` process. */
import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { isRecord } from "./core/settings.ts";
import { writeLog } from "./live.ts";

const HAS_PROCESS_GROUPS = process.platform !== "win32";
const EXIT_GRACE_MS = 1000;
const KILL_GRACE_MS = 250;

export type Message = Readonly<Record<string, unknown>>;

interface Call {
	readonly resolve: (result: Message) => void;
	readonly reject: (error: Error) => void;
}

export function record(value: unknown): Message {
	if (!isRecord(value)) {
		throw new Error("Codex sent an unexpected message");
	}
	return value;
}

export class AppServer {
	readonly #child: ChildProcessWithoutNullStreams;
	readonly #calls = new Map<number, Call>();
	readonly #closed: Promise<void>;
	readonly #onNotification: (method: string, params: Message) => void;
	readonly #onFailure: (error: Error) => void;
	#lastId = 0;

	/** `onFailure` is called when the server can no longer finish its work. */
	constructor(
		cwd: string,
		onNotification: (method: string, params: Message) => void,
		onFailure: (error: Error) => void,
	) {
		this.#onNotification = onNotification;
		this.#onFailure = onFailure;
		this.#child = spawn(
			process.env["ACTOR_CRITIC_CODEX_BIN"] ?? "codex",
			["app-server", "--listen", "stdio://"],
			// Its own process group, so that commands started by the Critic can be stopped too.
			{ cwd, env: { ...process.env, ACTOR_CRITIC_CHILD: "1" }, detached: HAS_PROCESS_GROUPS },
		);
		this.#child.stderr.setEncoding("utf8").on("data", writeLog);
		// Writing to a dead process fails here first; "close" reports the reason.
		this.#child.stdin.on("error", () => {});
		this.#child.once("error", (error) => this.#fail(error));
		this.#closed = new Promise((resolve) => {
			this.#child.once("close", (code) => {
				this.#fail(new Error(`Codex exited with code ${code}`));
				resolve();
			});
		});
		createInterface({ input: this.#child.stdout }).on("line", (line) => {
			try {
				this.#receive(record(JSON.parse(line)));
			} catch (error) {
				this.#fail(error instanceof Error ? error : new Error(String(error)));
			}
		});
	}

	call(method: string, params: Message): Promise<Message> {
		this.#lastId += 1;
		const id = this.#lastId;
		return new Promise((resolve, reject) => {
			this.#calls.set(id, { resolve, reject });
			this.#send({ id, method, params });
		});
	}

	notify(method: string): void {
		this.#send({ method, params: {} });
	}

	/** Lets the server exit by itself, then stops it and everything it started. */
	async close(): Promise<void> {
		this.#child.stdin.end();
		await Promise.race([this.#closed, delay(EXIT_GRACE_MS, undefined, { ref: false })]);
		if (this.#child.exitCode === null) {
			this.#kill("SIGTERM");
			await Promise.race([this.#closed, delay(KILL_GRACE_MS, undefined, { ref: false })]);
			this.#kill("SIGKILL");
		}
	}

	#kill(signal: NodeJS.Signals): void {
		const { pid } = this.#child;
		if (pid === undefined || !HAS_PROCESS_GROUPS) {
			this.#child.kill(signal);
			return;
		}
		try {
			process.kill(-pid, signal);
		} catch {
			// The process group is already gone.
		}
	}

	#send(message: Message): void {
		this.#child.stdin.write(`${JSON.stringify(message)}\n`);
	}

	#fail(error: Error): void {
		for (const { reject } of this.#calls.values()) {
			reject(error);
		}
		this.#calls.clear();
		this.#onFailure(error);
	}

	#receive(message: Message): void {
		const { id, method } = message;
		if (typeof method !== "string") {
			const call = this.#calls.get(Number(id));
			this.#calls.delete(Number(id));
			if (isRecord(message["error"])) {
				call?.reject(new Error(String(message["error"]["message"])));
			} else {
				call?.resolve(record(message["result"]));
			}
		} else if (id === undefined) {
			this.#onNotification(method, record(message["params"]));
		} else {
			// The Critic works unattended, so nobody can answer a request for approval or input.
			this.#send({ id, error: { code: -32601, message: "The Critic runs without a user." } });
			this.#fail(new Error("Critic asked for approval or input"));
		}
	}
}
