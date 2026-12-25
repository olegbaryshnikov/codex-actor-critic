/** Runs the installed plugin with the real Codex CLI. A scripted local API replaces the model. */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { after, it } from "node:test";
import { fileURLToPath } from "node:url";
import { AppServer } from "../src/app-server.ts";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const CODEX = join(ROOT, "node_modules", ".bin", "codex");
const directories: string[] = [];

/** Codex refuses to load plugins from the system's temporary directory. */
function makeDirectory(): string {
	const directory = mkdtempSync(join(homedir(), ".codex-ac-test-"));
	directories.push(directory);
	return directory;
}
after(() => {
	for (const directory of directories) {
		rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
	}
});

interface ApiRequest {
	readonly input: readonly { readonly type: string; readonly output?: string }[];
}

function runCommand(cmd: string, extra = {}): object {
	const id = Math.random().toString(36).slice(2);
	const call = {
		type: "function_call",
		id: `fc_${id}`,
		call_id: `call_${id}`,
		name: "exec_command",
	};
	return { ...call, arguments: JSON.stringify({ cmd, ...extra }) };
}

function decide(decision: string, fields: Readonly<Record<string, string>>): object {
	const text = JSON.stringify({ decision, prompt: "", review: "", summary: "", ...fields });
	const content = [{ type: "output_text", text, annotations: [] }];
	return { type: "message", id: "msg_1", role: "assistant", status: "completed", content };
}

function stream(response: ServerResponse, item: object): void {
	const usage = { input_tokens: 1, output_tokens: 1, total_tokens: 2 };
	const events = [
		{ type: "response.created", response: { id: "r", status: "in_progress", output: [] } },
		{ type: "response.output_item.done", output_index: 0, item },
		{
			type: "response.completed",
			response: { id: "r", status: "completed", output: [item], usage },
		},
	];
	response.writeHead(200, { "content-type": "text/event-stream" });
	response.end(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""));
}

it("reviews read-only, resumes its thread and leaves the user's config alone", {
	timeout: 60_000,
}, async () => {
	const directory = makeDirectory();
	const home = join(directory, "home");
	const workspace = join(directory, "workspace");
	mkdirSync(home);
	mkdirSync(join(workspace, "nested"), { recursive: true });
	execFileSync("git", ["init", "-q"], { cwd: workspace });
	const write = "printf forbidden > probe.txt";
	const escalate = { sandbox_permissions: "require_escalated", justification: "test" };
	const script = [
		decide("submit_followup", {
			prompt: "Implement the requested change.",
			review: "Private formulation note.",
		}),
		runCommand(write),
		runCommand(write, escalate),
		decide("submit_followup", { prompt: "Add the missing test.", review: "A test is missing." }),
		runCommand("echo checked"),
		decide("finish_task", { summary: "Verified." }),
	];
	const requests: ApiRequest[] = [];
	const answer = async (request: IncomingMessage, response: ServerResponse) => {
		const chunks: Buffer[] = [];
		for await (const chunk of request) {
			chunks.push(chunk as Buffer);
		}
		requests.push(JSON.parse(Buffer.concat(chunks).toString("utf8")) as ApiRequest);
		stream(response, script[requests.length - 1] ?? decide("finish_task", { summary: "EXTRA" }));
	};
	const server = createServer((request, response) => void answer(request, response));
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	const { port } = server.address() as AddressInfo;
	// The user's own Codex may be allowed to do anything; the Critic still must not be.
	const config = `
model = "scripted"
model_provider = "local"
approval_policy = "on-request"
sandbox_mode = "danger-full-access"
[model_providers.local]
name = "Scripted local API"
base_url = "http://127.0.0.1:${port}/v1"
wire_api = "responses"
`;
	writeFileSync(join(home, "config.toml"), config);
	const env = {
		PATH: process.env["PATH"],
		HOME: directory,
		CODEX_HOME: home,
		ACTOR_CRITIC_CODEX_BIN: CODEX,
	};
	const hook = async (script: string, input: object): Promise<Record<string, string>> => {
		const child = spawn(process.execPath, [join(ROOT, "src", script)], { env });
		let stdout = "";
		child.stdout.on("data", (chunk) => {
			stdout += String(chunk);
		});
		child.stdin.end(
			JSON.stringify({ session_id: "real", cwd: join(workspace, "nested"), ...input }),
		);
		const [code] = await once(child, "close");
		assert.equal(code, 0);
		return JSON.parse(stdout) as Record<string, string>;
	};
	try {
		mkdirSync(join(home, "actor-critic"), { recursive: true });
		writeFileSync(join(home, "actor-critic", "config.json"), JSON.stringify({ criticFirst: true }));
		// Longer than a command-line argument may be on Linux.
		const task = `Verbatim {{task}} ${"x".repeat(140_000)}`;
		const formulated = await hook("prompt-hook.ts", { prompt: `$actor-critic ${task}` });
		assert.match(JSON.stringify(formulated), /Implement the requested change/);
		assert.match(
			JSON.stringify(formulated),
			/original user request remains visible and authoritative/i,
		);
		assert.doesNotMatch(JSON.stringify(formulated), /Private formulation note/);
		const first = await hook("stop-hook.ts", { last_assistant_message: "First pass." });
		assert.equal(first["reason"], "Add the missing test.");
		assert.match(first["systemMessage"] ?? "", /✗ shell .*probe\.txt.*\n\nA test is missing\.$/s);
		const second = await hook("stop-hook.ts", { last_assistant_message: "Second pass." });
		assert.match(second["systemMessage"] ?? "", /✓ shell .*echo checked.*\n\nVerified\.$/s);
	} finally {
		server.close();
	}

	const outputs = requests.map(({ input }) => input.findLast(({ output }) => output !== undefined));
	assert.match(outputs[2]?.output ?? "", /Permission denied|Read-only file system/i);
	assert.match(outputs[3]?.output ?? "", /approval policy is Never/i);
	assert.ok(JSON.stringify(requests[0]).includes("x".repeat(140_000)));
	assert.ok(
		JSON.stringify(requests[4]).includes("Add the missing test."),
		"the thread was resumed",
	);
	assert.equal(existsSync(join(workspace, "probe.txt")), false);
	assert.equal(readFileSync(join(home, "config.toml"), "utf8"), config);
	assert.match(
		readFileSync(join(home, "actor-critic", "critic.log"), "utf8"),
		/✓ shell .*echo checked/,
	);
});

it("records finish_task during native criticFirst as a successful no-work outcome", {
	timeout: 60_000,
}, async () => {
	const directory = makeDirectory();
	const home = join(directory, "home");
	const workspace = join(directory, "workspace");
	mkdirSync(home);
	mkdirSync(workspace);
	const requests: ApiRequest[] = [];
	const server = createServer(async (request, response) => {
		const chunks: Buffer[] = [];
		for await (const chunk of request) chunks.push(chunk as Buffer);
		requests.push(JSON.parse(Buffer.concat(chunks).toString("utf8")) as ApiRequest);
		stream(response, decide("finish_task", { summary: "No work is needed." }));
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	const { port } = server.address() as AddressInfo;
	try {
		mkdirSync(join(home, "actor-critic"), { recursive: true });
		writeFileSync(join(home, "actor-critic", "config.json"), JSON.stringify({ criticFirst: true }));
		writeFileSync(
			join(home, "config.toml"),
			`model = "scripted"\nmodel_provider = "local"\n[model_providers.local]\nname = "Scripted local API"\nbase_url = "http://127.0.0.1:${port}/v1"\nwire_api = "responses"\n`,
		);
		const sessionId = "finish-planning";
		const child = spawn(process.execPath, [join(ROOT, "src", "prompt-hook.ts")], {
			env: { ...process.env, HOME: directory, CODEX_HOME: home, ACTOR_CRITIC_CODEX_BIN: CODEX },
		});
		let stdout = "";
		child.stdout.on("data", (chunk) => (stdout += String(chunk)));
		child.stdin.end(
			JSON.stringify({
				session_id: sessionId,
				cwd: workspace,
				prompt: "$actor-critic Check whether work is needed.",
			}),
		);
		const [code] = await once(child, "close");
		assert.equal(code, 0);
		const hookOutput = JSON.parse(stdout) as Record<string, unknown>;
		assert.equal(hookOutput["decision"], "block");
		assert.match(String(hookOutput["reason"]), /no Actor work is needed\. No work is needed\./i);
		assert.equal(requests.length, 1, "only the Critic made a provider request");
		const statePath = join(
			home,
			"actor-critic",
			"sessions",
			`${createHash("sha256").update(sessionId).digest("hex")}.json`,
		);
		const state = JSON.parse(readFileSync(statePath, "utf8")) as {
			task: unknown;
			lastOutcome: string;
		};
		assert.equal(state.task, null);
		assert.equal(state.lastOutcome, "finished");
	} finally {
		server.close();
	}
});

it("installs as a plugin with both hooks, which still need the user's trust", {
	timeout: 60_000,
}, async () => {
	const directory = makeDirectory();
	const home = join(directory, "home");
	const source = join(directory, "source");
	mkdirSync(home);
	mkdirSync(source);
	writeFileSync(join(home, "config.toml"), "[features]\nplugins = true\nhooks = true\n");
	const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard"], { cwd: ROOT });
	execFileSync("tar", ["-cf", "source.tar", "-C", ROOT, "-T", "-"], {
		cwd: directory,
		input: files,
	});
	execFileSync("tar", ["-xf", "source.tar", "-C", source], { cwd: directory });
	const env = { ...process.env, CODEX_HOME: home };
	execFileSync(CODEX, ["plugin", "marketplace", "add", source], { env });
	execFileSync(CODEX, ["plugin", "add", "actor-critic@codex-actor-critic"], { env });

	process.env["CODEX_HOME"] = home;
	process.env["ACTOR_CRITIC_CODEX_BIN"] = CODEX;
	const server = new AppServer(
		directory,
		() => {},
		() => {},
	);
	try {
		const clientInfo = { name: "test", version: "1" };
		await server.call("initialize", { clientInfo, capabilities: { experimentalApi: false } });
		server.notify("initialized");
		const { data } = (await server.call("hooks/list", { cwds: [directory] })) as {
			data: [{ hooks: { eventName: string; trustStatus: string; sourcePath: string }[] }];
		};
		const { hooks } = data[0];
		assert.deepEqual(hooks.map(({ eventName }) => eventName).sort(), ["stop", "userPromptSubmit"]);
		for (const { trustStatus, sourcePath } of hooks) {
			assert.equal(trustStatus, "untrusted");
			assert.match(sourcePath, /plugins\/cache/);
			assert.doesNotMatch(sourcePath, /node_modules/);
		}
	} finally {
		await server.close();
	}
});
