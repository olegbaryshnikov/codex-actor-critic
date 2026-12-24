/** A temporary Codex session: runs the real hook scripts against a scripted `codex app-server`. */
import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SRC = fileURLToPath(new URL("../src", import.meta.url));

/** What the scripted Critic does in one turn. */
export interface CriticTurn {
	readonly commentary?: string;
	/** The final message: a decision, or any text. */
	readonly answer?: string | Readonly<Record<string, string>>;
	readonly retry?: string;
	readonly error?: string;
	readonly status?: "failed" | "interrupted";
	readonly crash?: string;
	readonly hang?: true;
	readonly asksForApproval?: true;
	readonly canWrite?: true;
	/** The user sends `$critic <note>` while the Critic works. */
	readonly note?: string;
}

/** One request that the scripted server received. */
export interface Call {
	readonly method: string;
	readonly params: Readonly<Record<string, unknown>>;
}

const FAKE_CODEX = `#!/usr/bin/env node
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");
const dir = __dirname;
const turns = JSON.parse(fs.readFileSync(dir + "/turns.json", "utf8"));
const turn = turns.shift();
fs.writeFileSync(dir + "/turns.json", JSON.stringify(turns));
const send = (message) => console.log(JSON.stringify(message));
const thread = { threadId: "critic-1", turnId: "turn-1" };
const item = (method, value) => send({ method, params: { ...thread, item: value } });
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
	const { id, method, params } = JSON.parse(line);
	fs.appendFileSync(dir + "/calls.jsonl", JSON.stringify({ method, params }) + "\\n");
	if (method === "initialize") send({ id, result: {} });
	if (method === "thread/start" || method === "thread/resume") {
		if (turn.crash) { console.error(turn.crash); process.exit(3); }
		send({ id, result: { thread: { id: "critic-1" }, approvalPolicy: "never", sandbox: { type: turn.canWrite ? "workspaceWrite" : "readOnly", networkAccess: false } } });
	}
	if (method !== "turn/start") return;
	send({ id, result: { turn: { id: "turn-1" } } });
	if (turn.hang) return;
	if (turn.asksForApproval) return send({ id: 99, method: "item/commandExecution/requestApproval", params: {} });
	if (turn.note) spawnSync(process.execPath, [${JSON.stringify(join(SRC, "prompt-hook.ts"))}], { input: JSON.stringify({ session_id: "s", cwd: dir, prompt: "$critic " + turn.note }), env: { ...process.env, ACTOR_CRITIC_CHILD: "" } });
	if (turn.retry) send({ method: "error", params: { ...thread, willRetry: true, error: { message: turn.retry } } });
	if (turn.error) return send({ method: "error", params: { ...thread, willRetry: false, error: { message: turn.error } } });
	if (turn.commentary) item("item/completed", { type: "agentMessage", id: "m1", phase: "commentary", text: turn.commentary });
	item("item/started", { type: "commandExecution", id: "c1", command: "npm test" });
	item("item/completed", { type: "commandExecution", id: "c1", command: "npm test", exitCode: 0 });
	const answer = typeof turn.answer === "string" ? turn.answer : JSON.stringify({ decision: "", prompt: "", review: "", summary: "", ...turn.answer });
	item("item/completed", { type: "agentMessage", id: "m2", phase: "final_answer", text: answer });
	send({ method: "turn/completed", params: { ...thread, turn: { id: "turn-1", status: turn.status ?? "completed" } } });
}).on("close", () => process.exit(0));
`;

export class Session {
	readonly dir = mkdtempSync(join(tmpdir(), "codex-ac-"));
	readonly #env: NodeJS.ProcessEnv;

	constructor(config: Readonly<Record<string, unknown>> = {}) {
		mkdirSync(join(this.dir, "actor-critic"));
		writeFileSync(join(this.dir, "actor-critic", "config.json"), JSON.stringify(config));
		writeFileSync(join(this.dir, "codex"), FAKE_CODEX, { mode: 0o755 });
		const { ACTOR_CRITIC_CHILD: _child, ...env } = process.env;
		this.#env = { ...env, CODEX_HOME: this.dir, ACTOR_CRITIC_CODEX_BIN: join(this.dir, "codex") };
	}

	critic(...turns: readonly CriticTurn[]): void {
		writeFileSync(join(this.dir, "turns.json"), JSON.stringify(turns));
	}

	#run(script: string, input: Readonly<Record<string, unknown>>): Record<string, unknown> {
		const { status, stdout, stderr } = spawnSync(process.execPath, [join(SRC, script)], {
			input: JSON.stringify({ session_id: "s", cwd: this.dir, ...input }),
			encoding: "utf8",
			env: this.#env,
		});
		if (status !== 0) {
			throw new Error(`${script} failed: ${stderr}`);
		}
		return stdout === "" ? {} : (JSON.parse(stdout) as Record<string, unknown>);
	}

	/** The user submits a prompt. */
	prompt(prompt: string): Record<string, unknown> {
		return this.#run("prompt-hook.ts", { prompt });
	}

	/** Runs `$actor-critic <text>` and returns the reply to the user. */
	command(text: string): string {
		return String(this.prompt(`$actor-critic ${text}`)["reason"]);
	}

	/** The Actor finishes a turn. */
	stop(last_assistant_message: string): Record<string, unknown> {
		return this.#run("stop-hook.ts", { last_assistant_message });
	}

	/** Like `stop`, but does not wait. */
	startStop(last_assistant_message: string): ChildProcess {
		const child = spawn(process.execPath, [join(SRC, "stop-hook.ts")], { env: this.#env });
		child.stdin.end(JSON.stringify({ session_id: "s", cwd: this.dir, last_assistant_message }));
		return child;
	}

	calls(method: string): Call["params"][] {
		const path = join(this.dir, "calls.jsonl");
		return existsSync(path)
			? readFileSync(path, "utf8")
					.trim()
					.split("\n")
					.map((line) => JSON.parse(line) as Call)
					.filter((call) => call.method === method)
					.map(({ params }) => params)
			: [];
	}

	/** Everything the Critic was told, one text per turn. */
	prompts(): string[] {
		return this.calls("turn/start").map(({ input }) => (input as [{ text: string }])[0].text);
	}

	log(): string {
		return readFileSync(join(this.dir, "actor-critic", "critic.log"), "utf8");
	}

	close(): void {
		rmSync(this.dir, { recursive: true, force: true });
	}
}
